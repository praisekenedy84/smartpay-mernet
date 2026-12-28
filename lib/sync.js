const {collect} = require('./central')
const {sendSms} = require('./textify')
const {transaction,schema} = require('./tenants')
const {processRow,loadEmployeeShiftMap,getDefaultShiftId,resolveDailyEvents} = require('../poller')

async function importBatch(db) {
  await collect(db)
  return transaction(db,async c=>{
    const result = await c.query(`SELECT f.tenant,d.branch,i.* FROM public.smartpay_inbox i
      JOIN public.smartpay_feeds f ON f.id=i.feed JOIN public.companies t ON t.id=f.tenant
      JOIN public.devices d ON d.feed=i.feed AND d.name=i.device
      JOIN public.branches b ON b.id=d.branch AND b.company=f.tenant
      WHERE f.id LIKE 'attlog:%' AND b.id IS NOT NULL AND d.name<>'' AND i.state='waiting' AND t.active AND NOT f.revoked AND d.approved
      ORDER BY i.received,i.source_id LIMIT 100 FOR UPDATE OF i SKIP LOCKED FOR SHARE OF f,d,t`)
    const dirty = new Set()
    const configs = new Map()
    for (const item of result.rows) {
      const {feed,source_id,device,tenant,payload} = item
      await c.query('SAVEPOINT scan')
      try {
        await c.query('SET LOCAL search_path TO '+schema(tenant))
        const raw = Object.fromEntries(Object.entries(payload).map(([key,value])=>[key.toLowerCase().replaceAll('_',''),value]))
        const source = String(raw.employeeid ?? '').trim()
        if (!source || !raw.authdatetime || !Number.isFinite(Date.parse(raw.authdatetime))) throw Error('Invalid employee ID or scan time')
        const alias = await c.query('SELECT employee FROM device_aliases WHERE feed=$1 AND device=$2 AND source_employee=$3',[feed,device,source])
        const employeeid = alias.rows[0]?.employee || source
        const inserted = await c.query('INSERT INTO imported_events VALUES($1,$2) ON CONFLICT DO NOTHING',[feed,source_id])
        if (inserted.rowCount) {
          const row = {employeeid,authdatetime:raw.authdatetime,cardno:raw.cardno}
          await c.query('INSERT INTO public.attlog_routing VALUES($1,$2,$3,$4,$5)',[feed,source_id,tenant,item.branch,employeeid])
          await c.query(`INSERT INTO tenant_attlog(employeeid,authdatetime,cardno,personname,devicename,branch_id,device_serial,source_id,attstatus)
            VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[employeeid,row.authdatetime,row.cardno,raw.personname || raw.employeename,raw.devicename || device,item.branch,device,source_id,raw.attstatus])
          if (!configs.has(tenant)) configs.set(tenant,{
            shifts:await loadEmployeeShiftMap(c),defaultShift:await getDefaultShiftId(c)
          })
          const config = configs.get(tenant)
          await processRow(c,row,config.shifts,config.defaultShift)
          await c.query('INSERT INTO pending_dates VALUES($1::timestamp::date) ON CONFLICT DO NOTHING',[row.authdatetime])
          dirty.add(tenant)
        }
        await c.query("UPDATE public.smartpay_inbox SET state='done',payload='{}',error=NULL WHERE feed=$1 AND source_id=$2",[feed,source_id])
      } catch(error) {
        await c.query('ROLLBACK TO SAVEPOINT scan')
        await c.query("UPDATE public.smartpay_inbox SET state='failed',error=$3 WHERE feed=$1 AND source_id=$2",
          [feed,source_id,error.code || error.message])
      }
      await c.query('RELEASE SAVEPOINT scan')
    }
    for (const id of dirty) await c.query('UPDATE public.companies SET dirty=true WHERE id=$1',[id])
    return result.rowCount
  })
}

async function resolve(db,id) {
  await transaction(db,async c=>{
    const company = await c.query(`SELECT d.settings || t.settings AS config FROM public.companies t
      CROSS JOIN public.defaults d WHERE t.id=$1 AND t.active AND t.dirty FOR UPDATE OF t SKIP LOCKED`,[id])
    if (!company.rowCount) return
    await c.query('SET LOCAL search_path TO '+schema(id))
    const config = {sms:false,payments:true,...company.rows[0].config}
    const dates = await c.query("SELECT work_date::text AS day, work_date=CURRENT_DATE AS today FROM pending_dates ORDER BY work_date DESC LIMIT 10")
    const shifts = await loadEmployeeShiftMap(c)
    const defaultShift = await getDefaultShiftId(c)
    for (const {day,today} of dates.rows) {
      await c.query("SELECT set_config('smartpay.work_date',$1,true)",[day])
      await resolveDailyEvents(c,defaultShift,shifts,{...config,sms:today && config.sms,outbox:true})
      await c.query('DELETE FROM pending_dates WHERE work_date=$1',[day])
    }
    await c.query('UPDATE public.companies SET dirty=EXISTS(SELECT FROM pending_dates) WHERE id=$1',[id])
  })
}

// Claim and commit before contacting the provider. An interrupted send stays
// in 'sending' for reconciliation instead of automatically duplicating a text.
async function dispatch(db,id) {
  const tenant = schema(id)
  const result = await db.query(`WITH config AS (
      SELECT d.settings || t.settings AS settings FROM public.companies t
      CROSS JOIN public.defaults d WHERE t.active AND t.id=$1
    ), claim AS (
      SELECT s.id FROM ${tenant}.sms_log s JOIN ${tenant}.employeex e ON s.employee_id=e.id
      CROSS JOIN config WHERE s.status='queued' AND s.work_date=CURRENT_DATE
        AND config.settings->>'sms'='true'
      ORDER BY s.created_at LIMIT 5 FOR UPDATE OF s SKIP LOCKED
    )
    UPDATE ${tenant}.sms_log s SET status='sending',updated_at=now() FROM claim,config
    WHERE s.id=claim.id RETURNING s.id,s.phone,s.message_body,config.settings`,[id])
  for (const message of result.rows) {
    const sent = await sendSms({receiver:message.phone,content:message.message_body,settings:message.settings})
    await db.query(`UPDATE ${tenant}.sms_log SET status=$2,textify_message_id=$3,provider_error=$4,
      raw_response=$5,updated_at=now() WHERE id=$1`,
      [message.id,sent.ok?'sent':'failed',sent.messageId || null,sent.error || null,sent.raw || null])
  }
  return result.rowCount
}

function startWorker(db) {
  async function deliver() {
    let delay=10000
    try {
      const enabled = await db.query(`SELECT t.id FROM public.companies t CROSS JOIN public.defaults d
        WHERE t.active AND (d.settings || t.settings)->>'sms'='true'`)
      for (const {id} of enabled.rows) {
        if (await dispatch(db,id)) delay=500
      }
    } catch(error) { console.error('SMS delivery',error.code || error.name) }
    setTimeout(deliver,delay).unref()
  }
  deliver()
  async function run() {
    let delay=5000
    try {
      if (await importBatch(db)) delay=250
      const companies = await db.query('SELECT id FROM public.companies WHERE active AND dirty')
      for (const {id} of companies.rows) {
        try { await resolve(db,id) } catch(error) {
          console.error('Daily processing',id,error.message)
          await db.query(`INSERT INTO public.audit SELECT now(),'worker','daily failure',$1::jsonb
            WHERE NOT EXISTS(SELECT FROM public.audit WHERE action='daily failure'
              AND detail=$1::jsonb AND created>now()-interval '5 minutes')`,[{id,error:error.code || error.name}])
        }
      }
    } catch(error) {
      console.error('Central attlog worker',error.message)
      await db.query(`INSERT INTO public.audit SELECT now(),'worker','central import failure',$1::jsonb
        WHERE NOT EXISTS(SELECT FROM public.audit WHERE action='central import failure'
          AND detail=$1::jsonb AND created>now()-interval '5 minutes')`,
        [{error:error.code || error.name}]).catch(()=>{})
    }
    setTimeout(run,delay).unref()
  }
  run()
}
module.exports = {startWorker,importBatch,resolve,dispatch,collect}
