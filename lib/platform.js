const crypto = require('node:crypto')
const derive = require('node:util').promisify(crypto.scrypt)
const {context,transaction,provision,schema,initialize} = require('./tenants')
const {startWorker} = require('./sync')
const {page,loginPage,operations,branchPage} = require('./platformView')
const {updateBranch,getBranches,attendance} = require('./branches')
const random = () => crypto.randomBytes(32).toString('hex')
const route = fn => (req,res,next) => Promise.resolve(fn(req,res,next)).catch(next)

async function passwordHash(password,salt=random()) {
  const key = await derive(password,salt,64)
  return salt + ':' + key.toString('hex')
}

async function change(c,actor,body) {
  const {action,login,company,feed,device,employee,target} = body
  if (Object.values(body).some(value=>typeof value!=='string')) throw Error('Invalid fields')
  const detail = {...body}
  delete detail.password
  delete detail.apiKey
  switch(action) {
    case 'branch':
    case 'branchGrant':
    case 'branchRemove':
    case 'assign':
      await updateBranch(c,body)
      break
    case 'company': {
      const created = await c.query('INSERT INTO public.companies(name) VALUES($1) RETURNING id',[body.name.trim()])
      await provision(c,created.rows[0].id)
      break
    }
    case 'toggle':
      await c.query('UPDATE public.companies SET active=NOT active WHERE id=$1',[company])
      break
    case 'account':
      if (!login.trim() || typeof body.password !== 'string' || !body.password) throw Error('Invalid account')
      await c.query('INSERT INTO public.accounts(login,password,platform) VALUES($1,$2,$3)',
        [login.trim(),await passwordHash(body.password),body.role==='platform'])
      break
    case 'reset':
      if (typeof body.password !== 'string' || !body.password) throw Error('Password required')
      await c.query('UPDATE public.accounts SET password=$2 WHERE login=$1',[login,await passwordHash(body.password)])
      break
    case 'disable':
      if (actor === login) throw Error('Cannot disable self')
      await c.query('UPDATE public.accounts SET active=NOT active WHERE login=$1',[login])
      break
    case 'move': {
      if (company===target) throw Error('Choose another company')
      await c.query('DELETE FROM public.branch_access WHERE login=$1 AND branch IN (SELECT id FROM public.branches WHERE company=$2)',[login,company])
      const removed = await c.query('DELETE FROM public.memberships WHERE login=$1 AND company=$2',[login,company])
      if (!removed.rowCount) throw Error('No membership')
      await c.query('UPDATE public.devices SET manager=NULL WHERE manager=$1 AND feed IN (SELECT id FROM public.smartpay_feeds WHERE tenant=$2)',[login,company])
      await c.query('INSERT INTO public.memberships VALUES($1,$2) ON CONFLICT DO NOTHING',[login,target])
      break
    }
    case 'grant':
      await c.query('INSERT INTO public.memberships VALUES($1,$2) ON CONFLICT DO NOTHING',[login,company])
      break
    case 'remove':
      await c.query('DELETE FROM public.branch_access WHERE login=$1 AND branch IN (SELECT id FROM public.branches WHERE company=$2)',[login,company])
      await c.query('DELETE FROM public.memberships WHERE login=$1 AND company=$2',[login,company])
      await c.query(`UPDATE public.devices SET manager=NULL WHERE manager=$1 AND feed IN
        (SELECT id FROM public.smartpay_feeds WHERE tenant=$2)`,[login,company])
      break
    case 'retry':
      await c.query("UPDATE public.smartpay_inbox SET state='waiting',error=NULL WHERE feed=$1 AND state='failed'",[feed])
      break
    case 'alias': {
      const result = await c.query('SELECT tenant FROM public.smartpay_feeds WHERE id=$1',[feed])
      const name = schema(result.rows[0].tenant)
      if (!body.source.trim() || !employee.trim()) throw Error('Employee IDs required')
      await c.query(`INSERT INTO ${name}.device_aliases VALUES($1,$2,$3,$4)
        ON CONFLICT(feed,device,source_employee) DO UPDATE SET employee=excluded.employee`,
        [feed,device,body.source.trim(),employee.trim()])
      break
    }
    case 'unalias': {
      const result = await c.query('SELECT tenant FROM public.smartpay_feeds WHERE id=$1',[feed])
      const name = schema(result.rows[0].tenant)
      await c.query(`DELETE FROM ${name}.device_aliases WHERE feed=$1 AND device=$2 AND source_employee=$3`,[feed,device,body.source])
      break
    }
    case 'transfer': {
      const from = schema(company)
      const to = schema(target)
      if (from === to) throw Error('Choose different companies')
      const fields = 'id,firstname,lastname,phonenumber,daily_rate,provider'
      const moved = await c.query(`WITH moved AS (DELETE FROM ${from}.employeex WHERE id=$1 RETURNING ${fields})
        INSERT INTO ${to}.employeex(${fields}) SELECT * FROM moved`,[employee])
      if (!moved.rowCount) throw Error('Unknown employee')
      break
    }
    case 'settings': {
      const settings = {}
      for (const key of ['sender','currency','country','paymentProvider']) {
        if (body[key]?.trim()) settings[key] = body[key].trim()
      }
      for (const key of ['sms','payments']) {
        if (body[key]) settings[key] = body[key] === 'on'
      }
      if (settings.currency && !/^[A-Z]{3}$/.test(settings.currency)) throw Error('Use a three-letter currency')
      if (body.apiKey) settings.apiKey = body.apiKey
      if (body.clearKey) await c.query('UPDATE public.'+(company?'companies':'defaults')+" SET settings=settings-'apiKey' WHERE id=$1",[company||1])
      const table = company ? 'companies' : 'defaults'
      await c.query(`UPDATE public.${table} SET settings=(settings - 'sms' - 'payments' - 'sender'
        - 'currency' - 'country' - 'paymentProvider') || $1::jsonb WHERE id=$2`,[settings,company || 1])
      break
    }
    default: throw Error('Unknown action')
  }
  await c.query('INSERT INTO public.audit VALUES(now(),$1,$2,$3)',[actor,action,detail])
}

module.exports = async function install(app,db) {
  await initialize(db)
  db.on('error',error=>console.error('Idle database connection',error.code))
  db.on('connect',client=>{
    client.on('error',error=>console.error('Database connection lost',error.code))
  })
  const bootstrap = process.env.ADMIN_PASSWORD
  if (!(await db.query('SELECT FROM public.accounts LIMIT 1')).rowCount) {
    if (!bootstrap) throw Error('Set ADMIN_PASSWORD to create the first platform admin')
    await db.query("INSERT INTO public.accounts VALUES('admin',$1,true,true) ON CONFLICT DO NOTHING",[await passwordHash(bootstrap)])
  }
  const sessions = new Map()
  const attempts = new Map()
  setInterval(() => {
    for (const [key,value] of sessions) if (value.until <= Date.now()) sessions.delete(key)
    attempts.clear()
  },60000).unref()
  app.use(require('express').urlencoded({extended:false}))
  app.use((req,res,next) => {
    if (req.get('Sec-Fetch-Site')==='cross-site' && req.method!=='GET') return res.sendStatus(403)
    res.set({'Cache-Control':'no-store','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer'})
    next()
  })

  app.post('/sync',(req,res)=>res.sendStatus(410))
  app.post('/api/webhooks/textify', (req,res,next)=>{
    const secret = process.env.TEXTIFY_WEBHOOK_SECRET
    if (!secret || (req.get('x-textify-secret') || req.query.secret)!==secret) return res.sendStatus(401)
    const id = req.query.company || '1'
    if (!/^[1-9]\d{0,8}$/.test(String(id))) return res.sendStatus(400)
    schema(id)
    req.callbackCompany = Number(id)
    next()
  })
  app.post('/login',route(async (req,res) => {
    const count = (attempts.get(req.ip) || 0)+1
    attempts.set(req.ip,count)
    if (count>30) return res.sendStatus(429)
    const {login,password} = req.body || {}
    if (typeof login!=='string' || typeof password!=='string') return res.sendStatus(400)
    const account = (await db.query('SELECT * FROM public.accounts WHERE login=$1 AND active',[login])).rows[0]
    const expected = account?.password || 'missing:' + '0'.repeat(128)
    const actual = await passwordHash(String(password),expected.split(':')[0])
    if (!account || !crypto.timingSafeEqual(Buffer.from(actual),Buffer.from(expected))) {
      return res.status(401).send(loginPage('Invalid login or password'))
    }
    await db.query("INSERT INTO public.audit VALUES(now(),$1,'sign in','{}')",[login])
    const token = random()
    sessions.set(token,{login,until:Date.now()+28800000})
    res.cookie('smartpay',token,{httpOnly:true,sameSite:'strict',secure:process.env.NODE_ENV==='production'})
    res.redirect('/platform')
  }))
  app.use(route(async (req,res,next) => {
    if (req.callbackCompany) return context.run(req.callbackCompany,next)
    const token = /(?:^|; *)smartpay=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1]
    const session = sessions.get(token)
    if (!session || session.until<=Date.now()) {
      if (req.path.startsWith('/api/')) return res.sendStatus(401)
      return res.status(401).send(loginPage())
    }
    if (req.method==='POST' && req.path==='/logout') {
      sessions.delete(token)
      return res.clearCookie('smartpay').redirect('/')
    }
    const account = (await db.query('SELECT platform FROM public.accounts WHERE login=$1 AND active',[session.login])).rows[0]
    if (!account) return res.clearCookie('smartpay').status(403).send(loginPage('Account disabled'))
    const companies = (await db.query(`SELECT id,name,active,settings-'apiKey' AS settings FROM public.companies
      WHERE $1 OR (active AND id IN (SELECT company FROM public.memberships WHERE login=$2)) ORDER BY id`,
      [account.platform,session.login])).rows
    if (req.path==='/branches' || req.path==='/api/branches/attendance') {
      const branches = await getBranches(db,session.login,account.platform)
      if (!branches.length && req.path==='/branches') return res.redirect('/platform')
      const result = await attendance(db,session.login,account.platform,branches,req.query)
      if (!result) return req.path==='/branches' ? res.redirect('/platform') : res.sendStatus(403)
      if (req.path.startsWith('/api/')) return res.json({success:true,data:result.rows,more:result.more})
      return res.send(branchPage(branches,result,req.query.offset))
    }
    if (req.path==='/platform') {
      if (req.method==='POST') {
        if (!account.platform) return res.sendStatus(403)
        await transaction(db,c=>change(c,session.login,req.body))
        if (['disable','reset'].includes(req.body.action)) {
          for (const [key,s] of sessions) if (s.login===req.body.login) sessions.delete(key)
        }
        return res.redirect('/platform')
      }
      const grants = await db.query(`SELECT FROM public.branch_access a JOIN public.branches b ON b.id=a.branch
        JOIN public.companies t ON t.id=b.company WHERE a.login=$1 AND t.active LIMIT 1`,[session.login])
      if (!account.platform && grants.rowCount && !companies.length) return res.redirect('/branches')
      if (!account.platform && !grants.rowCount && companies.length===1) {
        session.company=companies[0].id
        return res.redirect('/')
      }
      return res.send(await page(db,companies,account.platform,session.login))
    }
    if (req.method==='POST' && req.path==='/select') {
      const selected = companies.find(item=>item.active && item.id===Number(req.body.company))
      if (!selected) return res.sendStatus(403)
      session.company=selected.id
      return res.redirect('/')
    }
    if (!companies.some(item=>item.id===session.company && item.active)) {
      return req.path.startsWith('/api/') ? res.sendStatus(403) : res.redirect('/platform')
    }
    const selected = companies.find(item=>item.id===session.company)
    if (req.path==='/operations') return res.send(await operations(db,selected,session.login,account.platform))
    res.set('X-Company',String(selected.id))
    if (req.path.startsWith('/api/') && req.get('X-Company') && req.get('X-Company')!==String(selected.id)) {
      return res.sendStatus(409)
    }
    if (req.path==='/' || req.path==='/index.html') {
      const html = require('node:fs').readFileSync(require.resolve('../public/index.html'),'utf8')
      const fallback = (await db.query("SELECT settings->>'currency' AS currency FROM public.defaults")).rows[0]
      const currency = selected.settings.currency || fallback.currency || 'TZS'
      const name = selected.name.replaceAll('&','&amp;').replaceAll('<','&lt;')
      return res.send(html.replaceAll('COMPANY_NUMBER',String(selected.id)).replaceAll('TZS',/^[A-Z]{3}$/.test(currency)?currency:'TZS').replace('COMPANY_CONTEXT',()=>name))
    }
    if (req.method!=='GET' && req.path.startsWith('/api/')) {
      await db.query("INSERT INTO public.audit VALUES(now(),$1,$2,$3)",
        [session.login,req.method+' '+req.path,{company:selected.id}])
    }
    req.company = session.company
    context.run(session.company,next)
  }))
  app.use((error,req,res,next)=>{
    console.error('Platform request failed',error.code || error.name)
    res.status(400).send('Request failed. Check the values and access rights. <a href="/platform">Return</a>')
  })
  if (process.env.NODE_ENV!=='test') startWorker(db)
}
