const {schema} = require('./tenants')

async function updateBranch(c,body) {
  const {action,login,company,branch,device} = body
  switch (action) {
    case 'branch':
      await c.query('INSERT INTO public.branches(company,name) VALUES($1,$2)',[company,body.name.trim()])
      break
    case 'branchGrant':
      await c.query(`INSERT INTO public.branch_access(login,branch)
        SELECT login,$2 FROM public.accounts WHERE login=$1 AND active AND NOT platform
        ON CONFLICT DO NOTHING`,[login,branch])
      break
    case 'branchRemove':
      await c.query('DELETE FROM public.branch_access WHERE login=$1 AND branch=$2',[login,branch])
      await c.query('UPDATE public.devices SET manager=NULL WHERE branch=$1 AND manager=$2',[branch,login])
      break
    case 'assign': {
      if (!device.trim()) throw Error('Device serial required')
      const feed = 'attlog:'+device
      const destination = await c.query('SELECT company FROM public.branches WHERE id=$1',[branch])
      if (!destination.rowCount) throw Error('Unknown branch')
      const tenant = destination.rows[0].company
      const changed = await c.query(`UPDATE public.smartpay_feeds SET tenant=$2 WHERE id=$1
        AND (tenant IS NULL OR tenant=$2) RETURNING id`,[feed,tenant])
      if (!changed.rowCount) throw Error('Device belongs to another company')
      const saved = await c.query(`UPDATE public.devices SET branch=$3,approved=$4,manager=NULLIF($5,'')
        WHERE feed=$1 AND name=$2 AND ($5='' OR EXISTS(
          SELECT FROM public.memberships WHERE login=$5 AND company=$6
          UNION ALL SELECT FROM public.branch_access WHERE login=$5 AND branch=$3
        ))`,[feed,device,branch,body.approved==='yes',login,tenant])
      if (!saved.rowCount) throw Error('Manager needs access to the selected branch')
      break
    }
    default: throw Error('Invalid branch change')
  }
}

async function getBranches(db,login,platform) {
  return (await db.query(`SELECT b.id,b.company,b.name,c.name AS company_name FROM public.branches b
    JOIN public.companies c ON c.id=b.company
    WHERE c.active AND ($2 OR EXISTS(SELECT FROM public.memberships m WHERE m.login=$1 AND m.company=c.id)
      OR EXISTS(SELECT FROM public.branch_access a WHERE a.login=$1 AND a.branch=b.id))
    ORDER BY c.name,b.name`,[login,platform])).rows
}

async function attendance(db,login,platform,branches,query) {
  if (Object.values(query).some(v=>typeof v!=='string')) throw Error('Invalid filters')
  const company = Number(query.company || branches[0]?.company)
  const allowed = branches.filter(b=>b.company===company)
  const ids = allowed.map(b=>b.id)
  const branch = query.branch ? Number(query.branch) : null
  if (!allowed.length || (query.branch && !ids.includes(branch))) return null
  if (query.offset && !/^\d{1,8}$/.test(query.offset)) throw Error('Invalid offset')
  const day = query.date || (await db.query('SELECT CURRENT_DATE::text AS day')).rows[0].day
  if (typeof day!=='string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw Error('Invalid date')
  const parsed = new Date(day+'T00:00:00Z')
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0,10)!==day) throw Error('Invalid day')
  const tenant = schema(company)
  // Check the grant again in the data query, including when the user requests all branches.
  const {rows} = await db.query(`SELECT b.name AS branch,a.employeeid AS employee_id,
      a.personname AS employee_name,to_char(a.authdatetime,'YYYY-MM-DD HH24:MI:SS') AS scan_time,
      a.devicename AS device,a.device_serial AS serial,a.attstatus AS status
    FROM ${tenant}.tenant_attlog a JOIN public.branches b ON b.id=a.branch_id AND b.company=$1
    JOIN public.companies t ON t.id=b.company AND t.active
    WHERE b.id=ANY($2::int[]) AND a.authdatetime >= $3::date AND a.authdatetime < $3::date + 1
      AND ($4 OR EXISTS(SELECT FROM public.memberships WHERE company=b.company AND login=$5)
         OR EXISTS(SELECT FROM public.branch_access WHERE branch=b.id AND login=$5))
    ORDER BY a.authdatetime DESC,a.source_id DESC LIMIT 501 OFFSET $6`,
    [company,branch?[branch]:ids,day,platform,login,Math.max(0,Number.parseInt(query.offset,10)||0)])
  return {company,branch,day,allowed,rows:rows.slice(0,500),more:rows.length>500}
}

module.exports = {updateBranch,getBranches,attendance}
