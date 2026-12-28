const esc = value => String(value ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;')
// Lucide icons, rendered inline for authenticated pages.
const icons = {
  'building-2': '<path d="M10 12h4" /> <path d="M10 8h4" /> <path d="M14 21v-3a2 2 0 0 0-4 0v3" /> <path d="M6 10H4a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-2" /> <path d="M6 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16" />',
  'users': '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /> <path d="M16 3.128a4 4 0 0 1 0 7.744" /> <path d="M22 21v-2a4 4 0 0 0-3-3.87" /> <circle cx="9" cy="7" r="4" />',
  'network': '<rect x="16" y="16" width="6" height="6" rx="1" /> <rect x="2" y="16" width="6" height="6" rx="1" /> <rect x="9" y="2" width="6" height="6" rx="1" /> <path d="M5 16v-3a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v3" /> <path d="M12 12V8" />',
  'monitor': '<rect width="20" height="14" x="2" y="3" rx="2" /> <line x1="8" x2="16" y1="21" y2="21" /> <line x1="12" x2="12" y1="17" y2="21" />',
  'settings': '<path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915" /> <circle cx="12" cy="12" r="3" />',
  'scroll-text': '<path d="M15 12h-5" /> <path d="M15 8h-5" /> <path d="M19 17V5a2 2 0 0 0-2-2H4" /> <path d="M8 21h12a2 2 0 0 0 2-2v-1a1 1 0 0 0-1-1H11a1 1 0 0 0-1 1v1a2 2 0 1 1-4 0V5a2 2 0 1 0-4 0v2a1 1 0 0 0 1 1h3" />',
  'clock': '<circle cx="12" cy="12" r="10" /> <path d="M12 6v6l4 2" />',
  'check': '<path d="M20 6 9 17l-5-5" />'
}
const icon = name => '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'+icons[name]+'</svg>'
const sidebar = (showAttendance,login) => {
  const links = [
    ['#overview','monitor','Overview'],
    ['#companies','building-2','Companies'],
    ['#access','users','Accounts'],
    ['#branches','network','Branches'],
    ['#devices','monitor','Devices'],
    ['#settings','settings','Configuration'],
    ['#logs','scroll-text','Logs']
  ]
  if (showAttendance) links.push(['/branches','clock','Branch attendance'])
  return '<aside aria-label="Platform navigation"><strong><em>'+icon("check")+'</em>Smart<span>Pay</span></strong>'+
    links.map(([url,symbol,label],index)=>(index===0?'<small>Workspace</small>':index===4?'<small>System</small>':'')+'<a href="'+url+'">'+icon(symbol)+label+'</a>').join('')+
    '<footer><b>'+esc(login.slice(0,1).toUpperCase())+'</b><div>'+esc(login)+'<small>Platform admin</small></div>'+
    form('logout','Sign out','','/logout')+'</footer></aside>'
}
const components = require('node:fs').readFileSync(require('node:path').join(__dirname,'platform.css'),'utf8')
const layout = (content, navigation="") => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>SmartPay | Administration</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f4f7fa;color:#13324a;font:15px system-ui}
main{width:min(1260px,94%);margin:3vh auto}header,form,nav{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
header{justify-content:space-between}section,details{background:white;border:1px solid #dbe4eb;border-radius:12px;padding:18px;margin:16px 0;overflow:auto}
summary{font-weight:650;cursor:pointer}input,select,button{padding:10px;border:1px solid #becdd9;border-radius:6px;font:inherit;max-width:100%}
button{cursor:pointer;color:white;background:#126457;border:none}form{margin:9px 0}label{display:grid;gap:5px}
table{width:100%;border-collapse:collapse}td,th{text-align:left;padding:10px;border-bottom:1px solid #e4ebef;vertical-align:top}
small{display:block;color:#526779}a{color:#126457}
body:has(.login) {
  background:radial-gradient(ellipse at top left,#deebff,transparent 60%),#f4f6fa;
}
main:has(.login) {
  display:grid;
  place-items:center;
  min-height:100vh;
  min-height:100dvh;
  margin:0 auto;
  padding:24px 0;
}
main section.login {
  width:min(420px,100%);
  margin:0;
  padding:clamp(22px,6vw,38px);
  border-radius:20px;
  box-shadow:0 16px 50px #233d7012;
}
.login strong { display:flex; align-items:center; font-size:22px; margin-bottom:30px }
.login strong span { color:var(--blue) }

.login form { display:grid; gap:18px; margin:22px 0 0 }
.login input,.login button { min-height:46px; font-size:16px }
.login :focus-visible { outline:3px solid #94bfff; outline-offset:2px }
.login button { margin-top:6px }
.login [role=alert] { background:#fff1f0; color:#a92a24; padding:12px; border-radius:8px }


:root { --blue:#1762da; --line:#e5eaf2; --muted:#607089 }
body { background:#f4f6fa; color:#182337; font:14px/1.5 system-ui,sans-serif }
main { margin:24px auto }
header { gap:16px; margin-bottom:22px }
h1 { font-size:26px; letter-spacing:-.6px; margin:0 auto 0 0 }
h2 { font-size:17px; margin:0 0 16px }
table + h2 { margin-top:28px }
section,details,.metrics a {
  border:1px solid var(--line);
  border-radius:14px;
  background:white;
  padding:22px;
  box-shadow:0 2px 5px #24395c06;
}
a { color:var(--blue); font-weight:500; text-decoration:none }
a:hover { text-decoration:underline }
button,input,select { border-radius:8px; padding:9px 13px }
button { background:var(--blue); font-weight:600 }
button:hover { filter:brightness(.93) }
input,select { background:white; border-color:#d6deea; color:inherit; min-width:0 }
label { max-width:100%; color:#40506a; font-weight:500 }
form { align-items:end; gap:14px; margin:16px 0 }
header form,.companies form { margin:0 }
header button,.companies form[action="/platform"] button {
  background:white; color:#40506a; border:1px solid #dae1eb;
}
.companies nav { border-top:1px solid var(--line); padding:14px 0 }
.companies nav:last-child { padding-bottom:0 }
.companies small { margin-right:auto }
th { background:#f5f7fb; font-weight:600; white-space:nowrap }
td,th { padding:13px; border-color:var(--line) }
tr:hover td { background:#f8faff }
aside { background:white; padding:20px 14px; border-right:1px solid var(--line) }
aside strong { display:block; font-size:22px; padding:0 12px 28px }
aside strong span { color:var(--blue) }
aside a { display:flex; align-items:center; gap:12px; padding:11px 14px; color:#51617a; border-radius:9px }
aside a:hover { background:#f4f4f5; text-decoration:none }
.metrics { display:grid; grid-template-columns:repeat(4,1fr); gap:16px }
.metrics a { color:var(--muted); border-top:3px solid var(--tone) }
.metrics a:hover { border-color:var(--tone); text-decoration:none }
.metrics b { display:block; font-size:30px; color:#182337 }
@media(min-width:901px) {
  aside { position:fixed; inset:0 auto 0 0; width:224px; overflow:auto }
  aside ~ main { width:calc(100% - 224px); padding:0 28px; margin-left:224px }
}
@media(max-width:900px) {
  aside { display:flex; align-items:center; overflow:auto; padding:10px; white-space:nowrap }
  aside strong { padding:0 12px }
  .metrics { grid-template-columns:repeat(2,1fr); gap:10px }
  section,details,.metrics a { padding:14px }
  header { gap:8px }
  h1 { width:100%; font-size:22px }
  .companies strong { width:100% }
  .companies button { font-size:13px; padding:8px }
}
</style>
<style>${components}</style>${navigation}<main>${content}</main>
<script>
  for (const field of document.querySelectorAll('input[type="password"]')) {
    const wrapper = document.createElement('span')
    wrapper.className = 'password-field'
    field.before(wrapper)
    const toggle = document.createElement('button')
    toggle.type = 'button'
    const label = field.name === 'apiKey' ? 'API key' : 'password'
    toggle.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M2 12Q12 -4 22 12Q12 28 2 12Z"/><circle cx="12" cy="12" r="3"/><path class="slash" d="M3 3L21 21"/></svg>'
    function setVisible(visible) {
      field.type = visible ? 'text' : 'password'
      toggle.title = (visible ? 'Hide ' : 'Show ') + label
      toggle.setAttribute('aria-label', toggle.title)
    }
    setVisible(false)
    toggle.addEventListener('click', () => setVisible(field.type === 'password'))
    wrapper.append(field, toggle)
  }
  const search = document.getElementById('company-search')
  if (search) search.addEventListener('input', () => {
    const query = search.value.trim().toLowerCase()
    const rows = document.querySelectorAll('.companies nav')
    for (const row of rows) {
      row.hidden = !row.querySelector('strong').textContent.toLowerCase().includes(query)
    }
    document.getElementById('no-companies').hidden = Array.from(rows).some(row => !row.hidden)
  })
  const menu = document.getElementById('menu')
  function highlightSection() {
    for (const link of document.querySelectorAll('aside a[href^="#"]')) {
      if (link.hash === (location.hash || '#overview')) link.setAttribute('aria-current','location')
      else link.removeAttribute('aria-current')
    }
  }
  highlightSection()
  window.addEventListener('hashchange', highlightSection)
  if (menu) menu.addEventListener('click', () => {
    const collapsed = document.body.classList.toggle('collapsed')
    menu.setAttribute('aria-expanded', String(!collapsed))
  })
</script>`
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
const loginPage = (message='') => layout(`<section class="login">
  <strong><em>${icon("check")}</em>Smart<span>Pay</span></strong>
  <h1>Sign in</h1>
  ${message ? '<p role="alert">'+esc(message)+'</p>' : ''}
  ${form('login','Sign in',
    '<label>Username<input name="login" autocomplete="username" autocapitalize="none" required></label>'+
    '<label>Password<input name="password" type="password" autocomplete="current-password" required></label>',
    '/login')}</section>`)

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
  let html = platform ? `<header id="overview">
    <button type="button" id="menu" aria-label="Toggle navigation" aria-expanded="true">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/></svg>
    </button>
    <span>Platform admin</span> / Overview
    <a href="#access">Manage accounts</a>
  </header><h1>Platform overview</h1>` : `<header><h1>SmartPay · ${platform?'Platform':'Companies'}</h1>
    ${esc(login)} ${form('logout','Sign out','','/logout')}</header>`
  const hasBranches = await require('./branches').getBranches(db,login,platform)
  if (!platform && hasBranches.length) html+='<nav><a href="/branches">Branch attendance</a></nav>'
  const choices = companies.map(row=>[row.id,row.name])
  const company = select('company','Company',choices)
  if (platform) {
    const totals = (await db.query(`SELECT
      (SELECT count(*) FROM public.smartpay_feeds WHERE tenant IS NULL AND NOT revoked) AS feeds,
      (SELECT count(*) FROM public.devices WHERE NOT approved) AS devices,
      (SELECT count(*) FROM public.smartpay_inbox WHERE state='waiting') AS waiting,
      (SELECT count(*) FROM public.smartpay_inbox WHERE state='failed') AS failed`)).rows[0]
    const metrics = [
      ['devices', totals.feeds, 'Unassigned devices', '#1769ed'],
      ['devices', totals.devices, 'Pending devices', '#8356db'],
      ['devices', totals.waiting, 'Waiting scans', '#db830b'],
      ['logs', totals.failed, 'Failed scans', '#db4157']
    ]
    html += '<nav class="metrics">'+metrics.map(([target,count,label,color],index) =>
      '<a href="#'+target+'" style="--tone:'+color+'">'+icon(['network','monitor','clock','scroll-text'][index])+label+'<b>'+count+'</b></a>').join('')+'</nav>'
  }
  html += '<section class="companies" id="companies"><header><h2>Companies <small>'+companies.length+'</small></h2>'+
    '<input type="search" aria-label="Search companies" placeholder="Search companies" id="company-search"></header>'+
    '<p hidden id="no-companies">No matching companies</p>'+companies.map(row =>
    '<nav><b aria-hidden="true">'+esc(row.name.slice(0,1).toUpperCase())+'</b><strong>'+esc(row.name)+'</strong><small>ID '+row.id+'</small>'+
    (row.active ? '<span class="active">Active</span>'+form('select','Open dashboard',hidden('company',row.id),'/select') : '<span class="suspended">Suspended</span>')+
    (platform ? form('toggle',row.active?'Suspend':'Reactivate',hidden('company',row.id)) : '')+'</nav>').join('')+'</section>'
  if (!platform) {
    if (!companies.length && !hasBranches.length) html+='<section>Your account has no active companies. Contact the platform administrator for access.</section>'
    return layout(html)
  }
  const rows = async sql => (await db.query(sql)).rows
  const users = await rows(`SELECT a.login,a.platform,a.active,coalesce(string_agg(c.name,', '),'') companies
    FROM public.accounts a LEFT JOIN public.memberships m USING(login)
    LEFT JOIN public.companies c ON c.id=m.company GROUP BY a.login ORDER BY a.login`)
  const account = select('login','Account',users.map(user=>[user.login,user.login]))
  const password = '<label>Password<input type="password" name="password" autocomplete="new-password" required></label>'
  html += '<section id="access"><h2>Accounts</h2><div class="account-grid">'+
    '<article><h3>'+icon('users')+'Create account</h3>'+
    form('account','Create account',
      '<label>Username<input name="login" autocomplete="username" required></label>'+
      password+
      select('role','Role',[['admin','Admin'],['platform','Platform admin']])+
      '<small>Assign company access below. Platform admins can manage all companies.</small>')+
    '</article><article><h3>'+icon('building-2')+'Company access</h3>'+
    form('company','Create company',input('name','Company name'))+
    form('grant','Grant full company access',account+company)+form('remove','Remove company and branch access',account+company)+
    form('move','Transfer access',account+company+select('target','Destination',choices))+
    form('reset','Reset password',account+password)+'</article></div>'+table(['Account','Role','Companies','Access'],users.map(user=>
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
  return layout(html, sidebar(hasBranches.length,login))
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
