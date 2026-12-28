const test = require('node:test')
const assert = require('node:assert/strict')
const {Pool} = require('pg')
const crypto = require('node:crypto')
const {once} = require('node:events')

test('central attlog routing, branch grants, tenant boundaries and device history', {
  skip: !process.env.TEST_PG_PORT && 'Set TEST_PG_PORT for a disposable PostgreSQL cluster'
}, async t=>{
  const database = 'smartpay_test_'+crypto.randomBytes(8).toString('hex')
  const options = {
    host:'127.0.0.1',port:Number(process.env.TEST_PG_PORT),user:process.env.TEST_PG_USER,
    password:process.env.TEST_PG_PASSWORD || '',database:'postgres'
  }
  const admin = new Pool(options)
  await admin.query('CREATE DATABASE '+database)
  const resources = []
  t.after(async ()=>{
    for (const resource of resources) await resource.end()
    await admin.query('DROP DATABASE '+database)
    await admin.end()
  })
  const password = crypto.randomBytes(20).toString('hex')
  Object.assign(process.env,{
    ADMIN_PASSWORD:password,DB_HOST:options.host,DB_PORT:options.port,DB_USER:options.user,
    DB_PASSWORD:options.password,DB_NAME:database,BIND_HOST:'127.0.0.1',NODE_ENV:'test',PORT:'0',ATTLOG_SERIAL_COLUMN:'devicesn',SOURCE_ID:''
  })
  const {start,db}=require('../server')
  resources.push(db)
  await db.query(`CREATE TABLE public.attlog(employeeid text,authdatetime text,authdate text,authtime text,
    devicename text,devicesn text,firstname text,lastname text,attstatus text,phonenumber text)`)
  const server=await start()
  if (!server.listening) await once(server,'listening')
  const worker=require('../lib/sync')
  resources.unshift({end:()=>new Promise(resolve=>server.close(resolve))})
  const base = 'http://127.0.0.1:'+server.address().port
  const feed='attlog:SN-A'
  let cookie=''
  async function request(path,body,status=200,headers={}) {
    const json=path.startsWith('/api/')
    const response=await fetch(base+path,{
      redirect:'manual',method:body?'POST':'GET',
      headers:{cookie,'Content-Type':json?'application/json':'application/x-www-form-urlencoded',...headers},
      body:body?(json?JSON.stringify(body):new URLSearchParams(body)):undefined
    })
    const token=response.headers.get('set-cookie')
    if (token) cookie=token.split(';')[0]
    const content=await response.text()
    assert.equal(response.status,status,path+' '+content.slice(0,100))
    return content
  }
  const change=body=>request('/platform',body,302)
  const select=company=>request('/select',{company},302)
  await request('/api/attendance/live',null,401)
  await request('/login',{login:'admin',password},302)
  const root=cookie
  await change({action:'company',name:'North'})
  await change({action:'account',login:'manager',password,role:'admin'})
  await change({action:'grant',login:'manager',company:2})
  await select(2)
  assert.match(await request('/'),/North/)
  await request('/api/admin/shifts',{shift_name:'Day',checkin_start:'07:00',checkin_end:'09:00',checkout_start:'16:00',checkout_end:'18:00'})
  await request('/api/admin/employees',{id:'A',firstname:'Jane',lastname:'Doe',daily_rate:100,provider:'Cash'})
  await change({action:'settings',company:2,sms:'off',payments:'on',currency:'KES',paymentProvider:'Local'})
  const batch={label:'Office',pending:2,records:['08:00','17:00'].map((time,i)=>({
    sourceId:String(i+1),data:{employeeid:'A',authdatetime:'2025-03-01T'+time,devicename:'Gate'}
  }))}
  const push = async records=>{
    for (const {data} of records) await db.query(
      'INSERT INTO public.attlog(employeeid,authdatetime,devicename,devicesn,firstname,lastname,attstatus) VALUES($1,$2,$3,$4,$5,$6,$7)',
      [data.employeeid,data.authdatetime,data.devicename,data.serial ?? 'SN-A','Jane','Doe','IN'])
  }
  await push(batch.records)
  assert.equal(await worker.importBatch(db),0)
  assert.match(await request('/platform'),/SN-A/)
  assert.equal((await db.query('SELECT FROM public.tenant_attlog')).rowCount,0)
  await change({action:'branch',company:2,name:'East'})
  await change({action:'branch',company:2,name:'West'})
  await change({action:'branch',company:1,name:'South'})
  await change({action:'account',login:'regional',password,role:'admin'})
  await change({action:'branchGrant',login:'regional',branch:1})
  await change({action:'assign',device:'SN-A',branch:1,approved:'yes',login:'regional'})
  assert.equal(await worker.importBatch(db),2)
  await worker.resolve(db,2)
  assert.equal((await db.query('SELECT FROM company_2.attendance_log')).rowCount,2)
  assert.equal((await db.query('SELECT FROM public.attendance_log')).rowCount,0)
  assert.match(await request('/'),/KES/)
  const payment=await db.query('SELECT currency,provider FROM company_2.payment_queue')
  assert.deepEqual(payment.rows,[{currency:'KES',provider:'Local'}])
  assert.equal((await db.query('SELECT FROM company_2.sms_log')).rowCount,0)
  assert.match(await request('/operations'),/Local/)
  await push(batch.records)
  assert.equal(await worker.importBatch(db),0)
  await change({action:'settings',company:2,sms:'on',sender:'SmartPay',apiKey:'test-key',payments:'on',currency:'KES'})
  assert.doesNotMatch(await request('/platform'),/test-key/)
  const today=(await db.query('SELECT CURRENT_DATE::text AS day')).rows[0].day
  await db.query("UPDATE company_2.employeex SET phonenumber='0712345678' WHERE id='A'")
  await change({action:'alias',feed,device:'SN-A',source:'newid',employee:'A'})
  assert.match(await request('/platform'),/newid/)
  const replacement=batch.records.map((record,i)=>({sourceId:'next'+i,data:{...record.data,
    employeeid:'newid',authdatetime:today+record.data.authdatetime.slice(10)}}))
  await push(replacement)
  assert.equal(await worker.importBatch(db),2)
  await worker.resolve(db,2)
  const providerFetch=global.fetch
  let sent=0
  global.fetch=async (url,options)=>{
    sent++
    assert.equal(options.headers.Authorization,'test-key')
    return {ok:true,json:async()=>({success:true,message:[{id:'fake-message'}]})}
  }
  try {
    assert.equal(await worker.dispatch(db,2),1)
    assert.equal(await worker.dispatch(db,2),0)
    assert.equal(sent,1)
    assert.equal((await db.query("SELECT status FROM company_2.sms_log")).rows[0].status,'sent')
  } finally { global.fetch=providerFetch }
  await push([{data:{employeeid:'private',devicename:'Gate',serial:'SN-B',authdatetime:'2025-03-01T10:00'}}])
  assert.equal(await worker.importBatch(db),0)
  await change({action:'assign',device:'SN-B',branch:2,approved:'yes',login:''})
  assert.equal(await worker.importBatch(db),1)
  await request('/platform')
  await select(1)
  assert.doesNotMatch(await request('/api/attlog/recent'),/SN-B|private/)
  await request('/platform',{action:'assign',device:'SN-B',branch:3,approved:'yes',login:''},400)
  await change({action:'assign',device:'SN-B',branch:1,approved:'yes',login:''})
  await push([{data:{employeeid:'moved',serial:'SN-B',devicename:'Gate renamed',authdatetime:'2025-03-01T11:00'}},
    {data:{employeeid:'unknown',serial:'',devicename:'Gate',authdatetime:'2025-03-01T12:00'}}])
  assert.equal(await worker.importBatch(db),1)
  await request('/platform',{action:'assign',device:'',branch:1,approved:'yes',login:''},400)
  await request('/sync',{records:[]},410)
  assert.match(await request('/platform'),/Gate renamed/)
  await request('/login',{login:'regional',password},302)
  await request('/platform',null,302)
  const log='/api/branches/attendance?company=2&date=2025-03-01'
  assert.match(await request('/branches?company=2&date=2025-03-01'),/SN-A/)
  assert.doesNotMatch(await request(log),/private/)
  assert.match(await request(log),/Jane Doe/)
  assert.match(await request(log),/moved/)
  assert.doesNotMatch(await request(log),/unknown/)
  assert.match(await request(log),/"status":"IN"/)
  await request(log+'&branch=2',null,403)
  await request('/api/branches/attendance?company=1',null,403)
  await request('/api/attlog/recent',null,403)
  await request('/api/admin/employees',null,403)
  await request('/api/reports/daily?date=2025-03-01',null,403)
  const regional=cookie
  cookie=root
  await change({action:'branchGrant',login:'regional',branch:2})
  assert.match(await request('/platform'),/Gate renamed/)
  cookie=regional
  assert.match(await request(log),/private/)
  assert.doesNotMatch(await request(log+'&branch=2'),/SN-A|moved/)
  cookie=root
  await change({action:'branchRemove',login:'regional',branch:1})
  cookie=regional
  await request(log+'&branch=1',null,403)
  assert.doesNotMatch(await request(log),/SN-A/)
  cookie=root
  await select(2)
  await request('/login',{login:'manager',password},302)
  await request('/platform',null,302)
  assert.match(await request('/api/admin/employees'),/Jane/)
  await request('/api/admin/employees',null,409,{'X-Company':'1'})
  await request('/select',{company:1},403)
  await request('/platform',{action:'grant',login:'manager',company:1},403)
  const manager=cookie
  cookie=root
  await change({action:'move',company:2,target:1,login:'manager'})
  cookie=manager
  await request('/api/admin/employees',null,403)
  await request('/platform',null,302)
  assert.doesNotMatch(await request('/api/admin/employees'),/Jane/)
  cookie=root
  await change({action:'transfer',company:2,target:1,employee:'A'})
  assert.match(await request('/api/reports/daily?date=2025-03-01'),/"employee_id":"A"/)
  await select(1)
  assert.match(await request('/api/admin/employees'),/Jane/)
  assert.doesNotMatch(await request('/api/reports/daily?date=2025-03-01'),/"employee_id":"A"/)

  assert.ok((await db.query('SELECT FROM public.attlog')).rowCount>=5)
  await require('../lib/tenants').initialize(db)
  assert.equal(await worker.importBatch(db),0)
  assert.equal((await db.query('SELECT FROM company_2.tenant_attlog')).rowCount,6)
})
