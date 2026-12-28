require('dotenv').config();
const { randomUUID } = require('crypto');
const { evaluateShiftCompliance } = require('./lib/shiftCompliance');
const { normalizePhoneE164, sendSms } = require('./lib/textify');
const { renderEligibilitySms } = require('./lib/smsTemplate');
const SETTING_KEY_DEFAULT_SHIFT = 'default_shift_id';
const SETTING_SMS_TEMPLATE = 'sms_eligibility_template';

async function ensureSettings(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS smartpay_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL DEFAULT '',
      updated_at TIMESTAMPTZ DEFAULT now()
    )
  `);
  await client.query(
    `INSERT INTO smartpay_settings (key, value) VALUES ($1, '1')
     ON CONFLICT (key) DO NOTHING`,
    [SETTING_KEY_DEFAULT_SHIFT]
  );
  await client.query(
    `INSERT INTO smartpay_settings (key, value) VALUES ($1, '')
     ON CONFLICT (key) DO NOTHING`,
    [SETTING_SMS_TEMPLATE]
  );
}

async function getDefaultShiftId(client) {
  await ensureSettings(client);
  const r = await client.query(
    `SELECT COALESCE(NULLIF(TRIM(value), '')::int, 1) AS id
     FROM smartpay_settings WHERE key = $1 LIMIT 1`,
    [SETTING_KEY_DEFAULT_SHIFT]
  );
  const id = r.rows[0] && r.rows[0].id;
  return typeof id === 'number' && !Number.isNaN(id) ? id : 1;
}

async function getSmsTemplate(client) {
  const r = await client.query('SELECT value FROM smartpay_settings WHERE key = $1 LIMIT 1', [
    SETTING_SMS_TEMPLATE,
  ]);
  const v = r.rows[0] && r.rows[0].value;
  return v && String(v).trim() ? String(v).trim() : null;
}

async function loadEmployeeShiftMap(client) {
  const r = await client.query('SELECT id, shift_id FROM employeex');
  const map = new Map();
  for (const row of r.rows) {
    map.set(String(row.id).trim(), row.shift_id);
  }
  return map;
}

async function loadShiftMap(client, shiftIds) {
  const ids = [...shiftIds]
    .map((x) => Number(x))
    .filter((n) => Number.isInteger(n) && n > 0);
  if (!ids.length) return new Map();
  const r = await client.query(
    'SELECT * FROM shift_config WHERE active = TRUE AND id = ANY($1::int[])',
    [ids]
  );
  return new Map(r.rows.map((row) => [row.id, row]));
}

async function processRow(client, row, employeeShiftMap, defaultShiftId) {
  const eventTime = new Date(row.authdatetime);
  if (isNaN(eventTime.getTime())) {
    console.warn(`  ⚠ Invalid datetime for employeeid=${row.employeeid}: "${row.authdatetime}" — skipping`);
    return;
  }

  const empKey = row.employeeid != null ? String(row.employeeid).trim() : '';
  const override = employeeShiftMap.get(empKey);
  const resolvedShiftId = override != null && override !== '' ? override : defaultShiftId;

  await client.query(
    `
    INSERT INTO attendance_log
      (employee_id, card_no, raw_event_time, direction, event_type, shift_id)
    VALUES ($1, $2, $3, $4, 'SCAN', $5)
    ON CONFLICT DO NOTHING
  `,
    [row.employeeid, row.cardno || null, eventTime, 0, resolvedShiftId]
  );

  console.log(`  → ${row.employeeid} | SCAN | shift ${resolvedShiftId} | ${eventTime.toISOString()}`);
}

async function upsertSmsLog(client, params) {
  const {
    id,
    employee_id,
    phone,
    message_body,
    daily_rate_snapshot,
    textify_message_id,
    status,
    provider_error,
    raw_response,
  } = params;
  await client.query(
    `
    INSERT INTO sms_log (
      id, employee_id, work_date, phone, message_body, daily_rate_snapshot,
      textify_message_id, status, provider_error, raw_response, updated_at
    )
    VALUES ($1, $2, COALESCE(NULLIF(current_setting('smartpay.work_date',true),'')::date,CURRENT_DATE), $3, $4, $5, $6, $7, $8, $9::jsonb, now())
    ON CONFLICT (employee_id, work_date) DO UPDATE SET
      phone = EXCLUDED.phone,
      message_body = EXCLUDED.message_body,
      daily_rate_snapshot = EXCLUDED.daily_rate_snapshot,
      textify_message_id = EXCLUDED.textify_message_id,
      status = EXCLUDED.status,
      provider_error = EXCLUDED.provider_error,
      raw_response = EXCLUDED.raw_response,
      updated_at = now()
  `,
    [
      id,
      employee_id,
      phone,
      message_body,
      daily_rate_snapshot,
      textify_message_id,
      status,
      provider_error,
      raw_response == null ? null : JSON.stringify(raw_response),
    ]
  );
}

const SMS_SUCCESS_STATUSES = new Set(['delivered', 'sent', 'sending', 'pending', 'queued']);

async function resolveDailyEvents(client, defaultShiftId, employeeShiftMap, settings = {}) {
  await ensureSettings(client);
  const smsTemplate = await getSmsTemplate(client);
  const dateRow = await client.query("SELECT COALESCE(NULLIF(current_setting('smartpay.work_date',true),'')::date,CURRENT_DATE)::text AS d");
  const todayStr = dateRow.rows[0] && dateRow.rows[0].d ? dateRow.rows[0].d : '';

  const employees = await client.query(`
    SELECT DISTINCT employee_id FROM attendance_log
    WHERE DATE(raw_event_time) = COALESCE(NULLIF(current_setting('smartpay.work_date',true),'')::date,CURRENT_DATE)
  `);

  const shiftIdSet = new Set([Number(defaultShiftId)]);
  for (const { employee_id } of employees.rows) {
    const key = String(employee_id).trim();
    const sid = employeeShiftMap.get(key);
    shiftIdSet.add(sid != null && sid !== '' ? Number(sid) : Number(defaultShiftId));
  }
  const shiftMap = await loadShiftMap(client, shiftIdSet);

  for (const { employee_id } of employees.rows) {
    const scans = await client.query(
      `
      SELECT id, raw_event_time, TO_CHAR(raw_event_time, 'HH24:MI:SS') AS tclock
      FROM attendance_log
      WHERE employee_id = $1
        AND DATE(raw_event_time) = COALESCE(NULLIF(current_setting('smartpay.work_date',true),'')::date,CURRENT_DATE)
      ORDER BY raw_event_time ASC
    `,
      [employee_id]
    );

    if (!scans.rows.length) continue;

    const firstScan = scans.rows[0];
    const lastScan = scans.rows[scans.rows.length - 1];
    const isOneScan = scans.rows.length === 1;

    await client.query(
      `
      UPDATE attendance_log
      SET event_type = 'SCAN', payment_triggered = FALSE
      WHERE employee_id = $1
        AND DATE(raw_event_time) = COALESCE(NULLIF(current_setting('smartpay.work_date',true),'')::date,CURRENT_DATE)
    `,
      [employee_id]
    );

    await client.query(
      `
      UPDATE attendance_log
      SET event_type = 'CHECK_IN'
      WHERE id = $1
    `,
      [firstScan.id]
    );

    if (!isOneScan) {
      await client.query(
        `
        UPDATE attendance_log
        SET event_type = 'CHECK_OUT'
        WHERE id = $1
      `,
        [lastScan.id]
      );
    }

    const empHr = await client.query(
      `SELECT id, firstname, lastname, phonenumber, daily_rate, shift_id, provider
       FROM employeex WHERE TRIM(id::text) = TRIM($1::text) LIMIT 1`,
      [employee_id]
    );
    const emp = empHr.rows[0];
    const effShiftId =
      emp && emp.shift_id != null && emp.shift_id !== ''
        ? Number(emp.shift_id)
        : Number(defaultShiftId);
    const shift = shiftMap.get(effShiftId) || shiftMap.get(Number(defaultShiftId));

    const firstClock = scans.rows[0].tclock;
    const lastClock = scans.rows[scans.rows.length - 1].tclock;
    const { eligibleForPayment } = evaluateShiftCompliance({
      firstScanClock: firstClock,
      lastScanClock: lastClock,
      totalScans: scans.rows.length,
      shift: shift || null,
    });

    if (isOneScan || !eligibleForPayment || !shift) {
      await client.query(
        `DELETE FROM payment_queue WHERE status='PENDING' AND employee_id = $1 AND event_date = COALESCE(NULLIF(current_setting('smartpay.work_date',true),'')::date,CURRENT_DATE)`,
        [employee_id]
      );
      continue;
    }

    if (!emp) {
      await client.query(
        `DELETE FROM payment_queue WHERE status='PENDING' AND employee_id = $1 AND event_date = COALESCE(NULLIF(current_setting('smartpay.work_date',true),'')::date,CURRENT_DATE)`,
        [employee_id]
      );
      continue;
    }

    const rateSnap = emp.daily_rate != null ? Number(emp.daily_rate) : 0;
    const displayName =
      `${emp.firstname || ''} ${emp.lastname || ''}`.trim() || String(employee_id);
    const phoneRaw = emp.phonenumber != null ? String(emp.phonenumber).trim() : '';
    const phoneE164 = phoneRaw ? normalizePhoneE164(phoneRaw,settings.country) : null;

    if (settings.payments === false && !settings.sms) continue;
    if (settings.payments !== false) {
      const checkoutTime = lastScan.raw_event_time;

      await client.query(
        `
        INSERT INTO payment_queue
          (employee_id, event_date, checkout_time, status, compliant, amount, provider, currency)
        VALUES ($1, COALESCE(NULLIF(current_setting('smartpay.work_date',true),'')::date,CURRENT_DATE), $2, 'PENDING', TRUE, $3, $4, $5)
        ON CONFLICT (employee_id, event_date) DO UPDATE SET
          checkout_time = EXCLUDED.checkout_time,
          compliant = TRUE,
          amount = EXCLUDED.amount,
          provider = EXCLUDED.provider, currency = EXCLUDED.currency
        WHERE payment_queue.status = 'PENDING'
      `,
        [employee_id, checkoutTime, rateSnap, settings.paymentProvider || emp.provider, settings.currency || 'TZS']
      );

      await client.query(
        `
        UPDATE attendance_log
        SET payment_triggered = TRUE
        WHERE employee_id = $1
          AND event_type = 'CHECK_IN'
          AND DATE(raw_event_time) = COALESCE(NULLIF(current_setting('smartpay.work_date',true),'')::date,CURRENT_DATE)
      `,
        [employee_id]
      );

    }
    const logR = await client.query(
      `SELECT id, status FROM sms_log WHERE employee_id = $1 AND work_date = COALESCE(NULLIF(current_setting('smartpay.work_date',true),'')::date,CURRENT_DATE)`,
      [employee_id]
    );
    const existingLog = logR.rows[0];
    if (existingLog && SMS_SUCCESS_STATUSES.has(String(existingLog.status || '').toLowerCase())) {
      console.log(`  📱 SMS already sent/sending for ${employee_id} — skip`);
      continue;
    }

    if (settings.sms === false) continue;
    const messageBody = renderEligibilitySms(smsTemplate, {
      name: displayName,
      amount: rateSnap,
      date: todayStr,
      currency: settings.currency || 'TZS',
    });

    if (!phoneE164) {
      await upsertSmsLog(client, {
        id: existingLog ? existingLog.id : randomUUID(),
        employee_id: String(employee_id).trim(),
        phone: phoneRaw || null,
        message_body: messageBody,
        daily_rate_snapshot: rateSnap,
        textify_message_id: null,
        status: 'failed',
        provider_error: 'Missing or invalid phone number',
        raw_response: null,
      });
      console.warn(`  ⚠ Eligible ${employee_id} — no valid phone, SMS not sent`);
      continue;
    }

    if (settings.outbox) {
      await upsertSmsLog(client, {
        id: existingLog?.id || randomUUID(),
        employee_id: String(employee_id).trim(),
        phone: phoneE164,
        message_body: messageBody,
        daily_rate_snapshot: rateSnap,
        textify_message_id: null,
        status: 'queued',
        provider_error: null,
        raw_response: null,
      });
      continue;
    }

    const sendResult = await sendSms({ receiver: phoneE164, content: messageBody, settings });
    if (sendResult.ok) {
      await upsertSmsLog(client, {
        id: existingLog ? existingLog.id : randomUUID(),
        employee_id: String(employee_id).trim(),
        phone: phoneE164,
        message_body: messageBody,
        daily_rate_snapshot: rateSnap,
        textify_message_id: sendResult.messageId || null,
        status: 'sent',
        provider_error: null,
        raw_response: sendResult.raw || null,
      });
      console.log(`  📱 SMS sent to ${employee_id} (${phoneE164})`);
    } else {
      await upsertSmsLog(client, {
        id: existingLog ? existingLog.id : randomUUID(),
        employee_id: String(employee_id).trim(),
        phone: phoneE164,
        message_body: messageBody,
        daily_rate_snapshot: rateSnap,
        textify_message_id: null,
        status: 'failed',
        provider_error: sendResult.error || 'send failed',
        raw_response: sendResult.raw || null,
      });
      console.warn(`  ⚠ SMS failed for ${employee_id}: ${sendResult.error}`);
    }
  }
}

module.exports = { processRow, loadEmployeeShiftMap, getDefaultShiftId, resolveDailyEvents };
if (require.main === module) console.log('Start the central worker with npm start.')
