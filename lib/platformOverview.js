const number = value => Number(value).toLocaleString('en-US')

// Imported payloads are cleared, so use the retained inbox receipt time for all states.
async function activity(db) {
  const result = await db.query(`
    WITH daily AS (
      SELECT received::date AS day, count(*) AS total,
        count(*) FILTER (WHERE state='waiting') AS pending,
        count(*) FILTER (WHERE state='failed') AS failed,
        count(*) FILTER (WHERE state='done') AS imported
      FROM public.smartpay_inbox
      WHERE received >= CURRENT_DATE - 29 AND received < CURRENT_DATE + 1
      GROUP BY received::date
    )
    SELECT (CURRENT_DATE - n)::text AS day, coalesce(total,0) AS total,
      coalesce(pending,0) AS pending, coalesce(failed,0) AS failed,
      coalesce(imported,0) AS imported
    FROM generate_series(29,0,-1) AS days(n)
    LEFT JOIN daily ON daily.day=CURRENT_DATE - n ORDER BY n DESC`)
  return result.rows
}

function trend(days,range) {
  const rows = days.slice(-range)
  const maximum = Math.max(...rows.map(row=>Number(row.total)))
  const peak = maximum || 1
  const sum = rows.reduce((total,row)=>total+Number(row.total),0)
  const bars = rows.map((row,index)=>{
    const segments = ['imported','pending','failed'].map(key =>
      '<span class="'+key+'" style="height:'+100*Number(row[key])/Math.max(1,Number(row.total))+'%"></span>'
    ).join('')
    const description = row.day+' · '+number(row.total)+' received, '+number(row.imported)+
      ' imported, '+number(row.pending)+' pending, '+number(row.failed)+' failed'
    const label = index===rows.length-1 ? 'Today' : row.day.slice(5)
    return `<div class="day" tabindex="0" aria-label="${description}">
      <span class="tip">${description}</span>
      <div class="plot"><i style="height:${100*Number(row.total)/peak}%">${segments}</i></div>
      <small>${(index%Math.ceil(range/5)===0 && index<range-2) || index===rows.length-1 ? label : ''}</small>
    </div>`
  }).join('')
  return `<div data-range="${range}" ${range===7?'':'hidden'}>
    <b>${number(sum)}</b> logs received in ${range} days
    <div class="legend"><span class="imported">Imported</span><span class="pending">Pending</span><span class="failed">Failed</span></div>
    ${sum ? '' : '<p>No logs received during this period.</p>'}
    <div class="bars"><div class="axis"><small>${number(maximum)}</small><small>0</small></div>${bars}</div>
    <details><summary>Daily breakdown</summary><table>
      <tr><th>Date</th><th>Received</th><th>Imported</th><th>Pending</th><th>Failed</th></tr>
      ${rows.slice().reverse().map(row=>'<tr><td>'+row.day+'</td><td>'+number(row.total)+'</td><td>'+number(row.imported)+'</td><td>'+number(row.pending)+'</td><td>'+number(row.failed)+'</td></tr>').join('')}
    </table></details></div>`
}

function breakdown(title,items) {
  return '<article><h3>'+title+'</h3>'+items.map(([label,count,total,target,color]) =>
    `<a class="breakdown" href="#${target}">${label}<b>${number(count)} / ${number(total)}</b>
    <meter min="0" max="${Number(total)||1}" value="${Number(count)}" style="--tone:${color}" aria-label="${label}"></meter></a>`
  ).join('')+'</article>'
}

async function overview(db,companies,users,branches,devices) {
  const days = await activity(db)
  const counts = (await db.query(`SELECT count(*) AS total,
    count(*) FILTER (WHERE state='waiting') AS pending,
    count(*) FILTER (WHERE state='done') AS imported,
    count(*) FILTER (WHERE state='failed') AS failed,
    min(received) FILTER (WHERE state='waiting') AS oldest
    FROM public.smartpay_inbox`)).rows[0]
  const feeds = (await db.query('SELECT count(*) AS total,count(*) FILTER (WHERE tenant IS NULL AND NOT revoked) AS unassigned FROM public.smartpay_feeds')).rows[0]
  const pending = devices.filter(d=>!d.approved).length
  const cards = [
    ['logs','Logs today',days.at(-1).total,'Received since midnight','#346bea'],
    ['backlog','Pending logs',counts.pending,counts.oldest?'Oldest '+counts.oldest.toLocaleString('en-GB',{timeZone:'Africa/Nairobi'}):'Queue empty','#cf7900'],
    ['failures','Failed logs',counts.failed,'Import errors','#d44055'],
    ['devices','Pending devices',pending,'Awaiting approval or paused','#7954d6']
  ]
  return '<nav class="metrics">'+cards.map(([target,label,value,hint,tone])=>
    `<a href="#${target}" style="--tone:${tone}">${label}<b>${number(value)}</b><small>${hint}</small></a>`).join('')+
    `</nav><div class="analytics"><section><header><h2>Daily attendance logs</h2>
      <select id="period" aria-label="Log period"><option value="7">Last 7 days</option>
      <option value="14">Last 14 days</option><option value="30">Last 30 days</option></select></header>
      ${[7,14,30].map(range=>trend(days,range)).join('')}
      <small>Grouped by receipt date · GMT+3</small></section>`+
    breakdown('Log status',[
      ['Imported',counts.imported,counts.total,'logs','#15986c'],
      ['Pending',counts.pending,counts.total,'backlog','#df9009'],
      ['Failed',counts.failed,counts.total,'failures','#dc4754']
    ])+'</div>'+
    '<div class="inventory">'+breakdown('Workspace',[
      ['Suspended companies',companies.filter(c=>!c.active).length,companies.length,'companies','#dc4754'],
      ['Active companies',companies.filter(c=>c.active).length,companies.length,'companies','#346bea'],
      ['Enabled accounts',users.filter(u=>u.active).length,users.length,'access','#7954d6'],
      ['Platform admins',users.filter(u=>u.platform).length,users.length,'access','#15986c']
    ])+breakdown('Device coverage',[
      ['Unassigned feeds',feeds.unassigned,feeds.total,'devices','#df9009'],
      ['Approved devices',devices.length-pending,devices.length,'devices','#15986c'],
      ['Assigned devices',devices.filter(d=>d.branch).length,devices.length,'devices','#346bea'],
      ['Branches with devices',new Set(devices.map(d=>d.branch).filter(Boolean)).size,branches.length,'branches','#7954d6']
    ])+'</div>'
}

module.exports = overview
