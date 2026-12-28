const esc = value => String(value ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;')
const layout = content => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>SmartPay | Administration</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f4f7fa;color:#13324a;font:15px system-ui}
main{width:min(1260px,94%);margin:3vh auto}header,form,nav{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
header{justify-content:space-between}section,details{background:white;border:1px solid #dbe4eb;border-radius:12px;padding:18px;margin:16px 0;overflow:auto}
summary{font-weight:650;cursor:pointer}input,select,button{padding:10px;border:1px solid #becdd9;border-radius:6px;font:inherit;max-width:100%}
button{cursor:pointer;color:white;background:#126457;border:none}form{margin:9px 0}label{display:grid;gap:5px}
table{width:100%;border-collapse:collapse}td,th{text-align:left;padding:10px;border-bottom:1px solid #e4ebef;vertical-align:top}
small{display:block;color:#526779}a{color:#126457}.login{max-width:400px;margin:15vh auto}.login form,.login label{display:grid;width:100%}
</style><main>${content}</main>`
const input = (key,title,type='text',value='',required=true) =>
  `<label>${title}<input name="${key}" type="${type}" value="${esc(value)}" ${required?'required':''}></label>`
const hidden = (key,value) => `<input type="hidden" name="${key}" value="${esc(value)}">`
const form = (action,label,fields='',url='/platform') =>
  `<form method="post" action="${url}">${hidden('action',action)}${fields}<button>${label}</button></form>`
const select = (key,title,options) => `<label>${title}<select name="${key}">${options.map(([id,name]) =>
  `<option value="${esc(id)}">${esc(name)}</option>`).join('')}</select></label>`
const table = (titles,rows) => '<table><tr>'+titles.map(title=>'<th>'+title+'</th>').join('')+'</tr>'+
  rows.map(row=>'<tr>'+row.map(cell=>'<td>'+cell+'</td>').join('')+'</tr>').join('')+'</table>'
const date = time => time ? time.toISOString().slice(0,19).replace('T',' ') : '—'
const loginPage = (message='') => layout(`<section class="login"><h1>SmartPay</h1>${esc(message)}
  ${form('login','Sign in',input('login','Username')+input('password','Password','password'),'/login')}</section>`)

function settings(id,name,values) {
  const toggle = (key,title) => select(key,title,[[ '', 'Inherit'],['on','Enabled'],['off','Disabled']]
    .sort(([a],[b])=>Number(b===(values[key]===undefined?'':values[key]?'on':'off'))-Number(a===(values[key]===undefined?'':values[key]?'on':'off'))))
  const field = (key,title) => input(key,title,'text',values[key],false)
  return '<details><summary>'+esc(name)+'</summary>'+form('settings','Save',
    hidden('company',id)+toggle('sms','Textify SMS')+field('sender','Sender')+
    input('apiKey','Replace Textify key','password','',false)+'<label>Clear stored key<input type=checkbox name=clearKey></label>'+field('country','Dial code')+
    toggle('payments','Payment queue')+field('paymentProvider','Payment provider')+field('currency','Currency'))+'</details>'
}

async function operations(db,company,login,platform) {
  const tenant = require('./tenants').schema(company.id)
  const devices = await db.query(`SELECT f.label,d.name,d.manager,d.approved,d.seen,
      count(*) FILTER(WHERE i.state='waiting') AS waiting,count(*) FILTER(WHERE i.state='failed') AS failed
    FROM public.devices d JOIN public.smartpay_feeds f ON f.id=d.feed
    LEFT JOIN public.smartpay_inbox i ON i.feed=d.feed AND i.device=d.name AND i.state<>'done'
    WHERE f.tenant=$1 AND ($2 OR d.manager=$3)
    GROUP BY f.label,d.feed,d.name,d.manager,d.approved,d.seen`,[company.id,platform,login])
  const payments = await db.query(`SELECT employee_id,event_date::text AS day,amount,currency,provider,status
    FROM ${tenant}.payment_queue ORDER BY event_date DESC,employee_id LIMIT 100`)
  const messages = await db.query(`SELECT status,count(*) AS total,min(updated_at) AS oldest
    FROM ${tenant}.sms_log WHERE status IN ('queued','failed','sending') GROUP BY status`)
  return layout(`<header><h1>${esc(company.name)} &middot; Operations</h1>
    <a href="/">Attendance</a><a href="/platform">Companies</a>${form('logout','Sign out','','/logout')}</header>
    <section><h2>Managed devices</h2>${table(['Feed','Device','Manager','Status','Latest UTC','Waiting','Failed'],
      devices.rows.map(d=>[esc(d.label),esc(d.name),esc(d.manager),d.approved?'Approved':'Pending',date(d.seen),d.waiting,d.failed]))}</section>
    <section><h2>Payment queue</h2>${table(['Employee','Date','Amount','Currency','Provider','Status'],
      payments.rows.map(p=>Object.values(p).map(esc)))}</section>
    <section><h2>SMS delivery</h2>${table(['Status','Count','Oldest UTC'],messages.rows.map(m=>[esc(m.status),m.total,date(m.oldest)]))}</section>`)
}

async function page(db,companies,platform,login) {
  let html = `<header><h1>SmartPay · ${platform?'Platform':'Companies'}</h1>
    ${esc(login)} ${form('logout','Sign out','','/logout')}</header>`
  const hasBranches = await require('./branches').getBranches(db,login,platform)
  if (hasBranches.length) html+='<nav><a href="/branches">Branch attendance</a></nav>'
  const choices = companies.map(row=>[row.id,row.name])
  const company = select('company','Company',choices)
  if (platform) {
    const totals = (await db.query(`SELECT
      (SELECT count(*) FROM public.smartpay_feeds WHERE tenant IS NULL AND NOT revoked) AS feeds,
      (SELECT count(*) FROM public.devices WHERE NOT approved) AS devices,
      (SELECT count(*) FROM public.smartpay_inbox WHERE state='waiting') AS waiting,
      (SELECT count(*) FROM public.smartpay_inbox WHERE state='failed') AS failed`)).rows[0]
    html += '<nav><a href="#devices">'+totals.feeds+' unassigned devices</a><a href="#devices">'+totals.devices+
      ' pending devices</a><a href="#devices">'+totals.waiting+' waiting scans</a><a href="#logs">'+totals.failed+' failed scans</a></nav>'
  }
  html += '<section><h2>Companies</h2>'+companies.map(row =>
    '<nav><strong>'+esc(row.name)+'</strong><small>ID '+row.id+'</small>'+
    (row.active ? form('select','Open dashboard',hidden('company',row.id),'/select') : 'Suspended')+
    (platform ? form('toggle',row.active?'Suspend':'Reactivate',hidden('company',row.id)) : '')+'</nav>').join('')+'</section>'
  if (!platform) {
    if (!companies.length && !hasBranches.length) html+='<section>Your account has no active companies. Contact the platform administrator for access.</section>'
    return layout(html)
  }
  html += '<nav><a href="#access">Accounts</a><a href="#branches">Branches</a><a href="#devices">Devices</a><a href="#settings">Configuration</a><a href="#logs">Logs</a></nav>'
  const rows = async sql => (await db.query(sql)).rows
  const users = await rows(`SELECT a.login,a.platform,a.active,coalesce(string_agg(c.name,', '),'') companies
    FROM public.accounts a LEFT JOIN public.memberships m USING(login)
    LEFT JOIN public.companies c ON c.id=m.company GROUP BY a.login ORDER BY a.login`)
  const account = select('login','Account',users.map(user=>[user.login,user.login]))
  const password = input('password','Password (12+ characters)','password')
  html += '<section id="access"><h2>Access</h2>'+form('company','Create company',input('name','Company name'))+
    form('account','Create account',input('login','Username')+password+select('role','Role',[['admin','Admin (assign access below)'],['platform','Platform admin']]))+
    form('grant','Grant full company access',account+company)+form('remove','Remove company and branch access',account+company)+
    form('move','Transfer access',account+company+select('target','Destination',choices))+
    form('reset','Reset password',account+password)+table(['Account','Role','Companies','Access'],users.map(user=>
      [esc(user.login),user.platform?'Platform':'Admin',user.platform?'All':esc(user.companies),
       form('disable',user.active?'Disable':'Enable',hidden('login',user.login))]))+'</section>'
  const branches = await rows(`SELECT b.*,c.name AS company_name FROM public.branches b JOIN public.companies c ON b.company=c.id ORDER BY c.name,b.name`)
  const branchChoices = branches.map(b=>[b.id,b.company_name+' / '+b.name])
  const access = await rows('SELECT login,branch FROM public.branch_access ORDER BY login,branch')
  const managers = users.filter(u=>!u.platform && u.active).map(u=>[u.login,u.login])
  html += '<section id="branches"><h2>Branches and attendance access</h2>'+
    form('branch','Create branch',company+input('name','Branch name'))+
    '<p>Branch access covers attendance logs only. Full company access covers every branch. Grant only branch access for a restricted login.</p>'+
    (branchChoices.length && managers.length ? form('branchGrant','Grant branch access',select('login','Account',managers)+select('branch','Branch',branchChoices)):'')+
    table(['Company','Branch','Accounts'],branches.map(b=>[esc(b.company_name),esc(b.name),
      access.filter(a=>a.branch===b.id).map(a=>form('branchRemove','Remove '+esc(a.login),hidden('login',a.login)+hidden('branch',b.id))).join('')]))+'</section>'
  const central = await rows(`SELECT d.*,f.label,f.tenant,c.name company,b.name branch_name,
    (SELECT count(*) FROM public.smartpay_inbox i WHERE i.feed=d.feed AND i.state='waiting') waiting
    FROM public.devices d JOIN public.smartpay_feeds f ON f.id=d.feed
    LEFT JOIN public.branches b ON b.id=d.branch LEFT JOIN public.companies c ON c.id=f.tenant
    WHERE d.feed LIKE 'attlog:%' ORDER BY d.approved,d.seen DESC`)
  html += '<section id="devices"><h2>Devices discovered in central attlog</h2><p>Verify the serial number before approval. Waiting scans go to the chosen branch. Imported scans keep their original branch.</p>'+
    table(['Name / serial number','Company / branch','Last detected UTC','Waiting','Assignment'],central.map(d=>{
      const key = hidden('device',d.name)
      const options = branches.filter(b=>!d.tenant || b.company===d.tenant)
        .sort((a,b)=>Number(b.id===d.branch)-Number(a.id===d.branch)).map(b=>[b.id,b.company_name+' / '+b.name])
      if (!d.branch && options.length) options.unshift(['','Select company / branch'])
      const controls = !d.name ? 'Missing serial number. Check the source column.' : !options.length ? 'Create a branch to assign this device.' :
        form('assign','Save assignment',key+select('branch','Destination',options)+
          select('approved','Device status',d.approved?[['yes','Approved'],['no','Paused']]:[['no','Pending'],['yes','Approve']])+
          select('login','Manager',[[d.manager||'',d.manager || 'Unassigned'],['','Unassigned'],...managers]))+
          (d.branch?form('alias','Map new ID',key+hidden('feed',d.feed)+input('source','Device ID for employee')+input('employee','Company employee ID')):'')+
          form('retry','Retry failed scans',hidden('feed',d.feed))
      return [esc(d.label)+'<small>'+esc(d.name)+'</small>',d.branch?esc(d.company)+' / '+esc(d.branch_name):'Unassigned',date(d.seen),d.waiting,controls]
    }))+'</section>'
  const mappings = []
  for (const item of companies) {
    const tenant = require('./tenants').schema(item.id)
    const aliases = await rows(`SELECT a.*,f.label FROM ${tenant}.device_aliases a JOIN public.smartpay_feeds f ON f.id=a.feed`)
    for (const alias of aliases) {
      mappings.push([esc(item.name),esc(alias.label),esc(alias.device),esc(alias.source_employee),esc(alias.employee),
        form('unalias','Remove mapping',hidden('feed',alias.feed)+hidden('device',alias.device)+hidden('source',alias.source_employee))])
    }
  }
  if (mappings.length) html += '<section><h2>Employee mappings</h2>'+table(['Company','Device name','Serial','Source ID','Employee',''],mappings)+'</section>'
  html += '<section><h2>Transfer employee profile</h2>Attendance stays with the original company. Assign a new shift at the destination.'+
    form('transfer','Move profile',company+input('employee','Employee ID')+select('target','Destination',choices))+'</section>'
  const defaults = (await rows("SELECT settings-'apiKey' AS settings FROM public.defaults"))[0]
  html += '<section id="settings"><h2>SMS and payment settings</h2>Blank fields inherit defaults. A blank API key keeps the stored key.'+
    settings('','Platform defaults',defaults.settings)+companies.map(c=>settings(c.id,c.name,c.settings)).join('')+'</section>'
  const backlog = await rows(`SELECT c.name company,f.label,d.name device,d.approved,count(*) pending,min(i.received) oldest
    FROM public.smartpay_inbox i JOIN public.smartpay_feeds f ON f.id=i.feed
    JOIN public.devices d ON d.feed=i.feed AND d.name=i.device JOIN public.companies c ON c.id=f.tenant
    WHERE i.state='waiting' GROUP BY c.name,f.label,d.name,d.approved ORDER BY oldest LIMIT 100`)
  html += '<section><h2>Device backlog</h2>'+table(['Company','Device','Serial','Stage','Records','Oldest UTC'],
    backlog.map(r=>[esc(r.company),esc(r.label),esc(r.device),r.approved?'Waiting for import':'Awaiting approval',r.pending,date(r.oldest)]))+'</section>'
  const failures = await rows("SELECT feed,source_id,error,received FROM public.smartpay_inbox WHERE state='failed' ORDER BY received DESC LIMIT 100")
  const logs = await rows('SELECT * FROM public.audit ORDER BY created DESC LIMIT 100')
  const errors = await rows('SELECT created,company,operation,sqlstate FROM public.database_events ORDER BY created DESC LIMIT 100')
  const stats = await rows('SELECT datname,numbackends,xact_commit,xact_rollback,deadlocks FROM pg_stat_database WHERE datname=current_database()')
  html += '<section id="logs"><h2>Database activity</h2>'+table(['Database','Connections','Commits','Rollbacks','Deadlocks'],stats.map(s=>Object.values(s).map(esc)))+
    '<h2>Database error log</h2>'+table(['UTC','Company ID','Operation','SQLSTATE'],errors.map(e=>[date(e.created),esc(e.company),esc(e.operation),esc(e.sqlstate)]))+
    '<h2>Import errors</h2>'+table(['Time','Device serial','Source ID','Error'],failures.map(f=>[date(f.received),esc(f.feed.replace(/^attlog:/,'')),esc(f.source_id),esc(f.error)]))+
    '<h2>Audit history</h2>'+table(['UTC','Account','Action','Details'],logs.map(l=>[date(l.created),esc(l.actor),esc(l.action),esc(JSON.stringify(l.detail))]))+'</section>'
  return layout(html)
}

function branchPage(branches,result,offset) {
  const {company,branch,day,allowed,rows,more} = result
  const choices = new Map(branches.map(b=>[b.company,b.company_name]))
  const start = Math.max(0,Number.parseInt(offset,10)||0)
  const link = index=>'/branches?company='+company+'&amp;branch='+(branch||'')+'&amp;date='+day+'&amp;offset='+index
  return layout(`<header><h1>Branch attendance</h1>
    <a href="/platform">Companies</a>${form('logout','Sign out','','/logout')}</header>
    <nav>${[...choices].map(([id,name])=>id===company?'<strong>'+esc(name)+'</strong>':
      '<a href="/branches?company='+id+'">'+esc(name)+'</a>').join('')}</nav>
    <section><form method="get" action="/branches">${hidden('company',company)}
      ${select('branch','Branch',[[ '', 'All authorized branches'],...allowed.map(b=>[b.id,b.name])]
        .sort(([a],[b])=>Number(b===(branch||''))-Number(a===(branch||''))))}
      ${input('date','Attendance date','date',day)}<button>Show scans</button></form>
      <h2>${esc(choices.get(company))} / ${esc(allowed.find(b=>b.id===branch)?.name || 'All authorized branches')}</h2>
      ${rows.length?table(['Time','Branch','Employee ID','Name','Device','Serial number','Status'],
        rows.map(r=>[esc(r.scan_time),esc(r.branch),esc(r.employee_id),esc(r.employee_name),esc(r.device),esc(r.serial),esc(r.status)])):
        '<p>No scans for the selected date and branches.</p>'}
      <nav>${start?'<a href="'+link(Math.max(0,start-500))+'">Previous</a>':''}
      ${more?'<a href="'+link(start+500)+'">Next</a>':''}</nav></section>`)
}
module.exports = {page,loginPage,operations,branchPage}
