const {transaction} = require('./tenants')

// Read the central vendor table without writing to it. Installations use both
// quoted camelCase and lowercase identifiers. Only catalog names enter SQL.
function columns(names) {
  const lookup = new Map(names.map(name=>[name.toLowerCase().replaceAll('_',''),name]))
  function column(...keys) {
    const name = keys.map(k=>lookup.get(k)).find(Boolean)
    return name ? 'a."' + name.replaceAll('"','""') + '"' : 'NULL'
  }
  const serial = process.env.ATTLOG_SERIAL_COLUMN ? column(process.env.ATTLOG_SERIAL_COLUMN.toLowerCase().replaceAll('_','')) : column(
    'devicesn','deviceserialnumber','deviceserialno','deviceserial','serialnumber','serialno','terminalserialno','sn')
  const employee = column('employeeid','personid','employeeno')
  const stamp = column('authdatetime','authtime','eventtime')
  const id = process.env.SOURCE_ID ? column(process.env.SOURCE_ID.toLowerCase().replaceAll('_','')) : column('eventid','id')
  const device = column('devicename','terminalname')
  const card = column('cardno','cardnumber')
  const first = column('firstname')
  const last = column('lastname')
  const display = column('personname','employeename','name')
  const person = "coalesce(nullif(trim("+display+"::text),''),nullif(trim(concat_ws(' ',"+first+"::text,"+last+"::text)),''))"
  const status = column('attstatus','attendancestatus')
  if (process.env.SOURCE_ID && id==='NULL') throw Error('Configured SOURCE_ID missing from central attlog')
  if (employee==='NULL' || stamp==='NULL') throw Error('Check the employee and timestamp columns of public.attlog')
  return {serial,employee,stamp,id,device,card,person,status}
}

async function collect(db) {
  return transaction(db,async c=>{
    const lock = await c.query('SELECT pg_try_advisory_xact_lock(7652302) AS locked')
    if (!lock.rows[0].locked) return 0
    const fields = await c.query("SELECT attname FROM pg_attribute WHERE attrelid='public.attlog'::regclass AND attnum>0 AND NOT attisdropped")
    const {serial,employee,stamp,id,device,card,person,status} = columns(fields.rows.map(r=>r.attname))
    const result = await c.query(`
      WITH source AS (
        SELECT 'attlog:' || coalesce(nullif(trim(${serial}::text),''),'') AS feed,
          coalesce(nullif(${id}::text,''),jsonb_build_array(${employee}::text,${stamp}::text,${card}::text)::text) AS source,
          ${stamp} AS scanned, ${employee}::text AS employee,${card}::text AS card,
          ${person} AS person,${device}::text AS label, ${status}::text AS status
        FROM public.attlog a
      )
      SELECT * FROM source s WHERE NOT EXISTS (
        SELECT FROM public.smartpay_inbox i WHERE i.feed=s.feed AND i.source_id=s.source
      ) LIMIT 500`)
    if (!result.rowCount) return 0
    const batch = result.rows.map(event=>({
      feed:event.feed,source:event.source,serial:event.feed.slice(7),
      label:event.label?.trim() || event.feed.slice(7) || 'Missing device serial',
      payload:{employeeid:event.employee,authdatetime:event.scanned,cardno:event.card,
        personname:event.person,devicename:event.label,attstatus:event.status}
    }))
    const data = JSON.stringify(batch)
    await c.query(`INSERT INTO public.smartpay_feeds(id,label,last_batch)
      SELECT DISTINCT ON (item->>'feed') item->>'feed',item->>'label',now()
      FROM jsonb_array_elements($1) WITH ORDINALITY AS a(item,n) ORDER BY item->>'feed',n DESC
      ON CONFLICT(id) DO UPDATE SET label=excluded.label,seen=now(),last_batch=now()`,[data])
    await c.query(`INSERT INTO public.devices(feed,name)
      SELECT DISTINCT item->>'feed',item->>'serial' FROM jsonb_array_elements($1) item
      ON CONFLICT(feed,name) DO UPDATE SET seen=now()`,[data])
    const inserted = await c.query(`INSERT INTO public.smartpay_inbox(feed,source_id,payload,device)
      SELECT item->>'feed',item->>'source',item->'payload',item->>'serial'
      FROM jsonb_array_elements($1) item ON CONFLICT DO NOTHING`,[data])
    return inserted.rowCount
  })
}
module.exports={collect}
