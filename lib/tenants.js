const { AsyncLocalStorage } = require('node:async_hooks')
const { ensureSmartpayExtendedTables } = require('./schemaSmartpay')
const context = new AsyncLocalStorage()

function schema(id) {
  if (!/^[1-9]\d*$/.test(String(id))) throw Error('Invalid company')
  return Number(id) === 1 ? 'public' : 'company_' + id
}

function scopedPool(db) {
  async function connect() {
    const id = context.getStore()
    if (!id) throw Error('Company required')
    const client = await db.connect()
    try {
      await client.query('SET search_path TO ' + schema(id))
      return client
    } catch (error) {
      client.release(error)
      throw error
    }
  }
  return {
    connect,
    async query(...args) {
      const client = await connect()
      try {
        return await client.query(...args)
      } catch(error) {
        const operation = String(args[0]).trim().split(/\s+/)[0].slice(0,16)
        await client.query('INSERT INTO public.database_events VALUES(now(),$1,$2,$3)',
          [context.getStore(),operation,error.code || error.name]).catch(()=>{})
        throw error
      } finally { client.release() }
    }
  }
}

async function transaction(db, work) {
  const client = await db.connect()
  try {
    await client.query('BEGIN')
    const result = await work(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally { client.release() }
}

async function provision(client,id) {
  const name = schema(id)
  if (name !== 'public') {
    await client.query('CREATE SCHEMA IF NOT EXISTS ' + name)
    // The older per-company import table is application-owned. Never rename the central vendor table.
    const old = await client.query("SELECT to_regclass($1) AS old,to_regclass($2) AS current",[name+'.attlog',name+'.tenant_attlog'])
    if (old.rows[0].old && !old.rows[0].current) await client.query('ALTER TABLE '+name+'.attlog RENAME TO tenant_attlog')
  }
  await client.query('SET LOCAL search_path TO ' + name)
  await client.query(`
    CREATE TABLE IF NOT EXISTS shift_config(
      id serial PRIMARY KEY, shift_name text, checkin_start time, checkin_end time,
      checkout_start time, checkout_end time, active boolean DEFAULT true,updated_at timestamptz DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS employeex(
      id text PRIMARY KEY, firstname text, lastname text, phonenumber text,
      provider text, daily_rate numeric(12,2), shift_id integer REFERENCES shift_config
    );
    ALTER TABLE employeex ADD COLUMN IF NOT EXISTS shift_id integer REFERENCES shift_config;
    CREATE TABLE IF NOT EXISTS attendance_log(
      id bigserial PRIMARY KEY, employee_id text, card_no text, raw_event_time timestamp,
      direction integer, event_type text, shift_id integer, payment_triggered boolean DEFAULT false,
      UNIQUE(employee_id,raw_event_time)
    );
    CREATE TABLE IF NOT EXISTS tenant_attlog(
      employeeid text, authdatetime timestamp, cardno text, personname text, devicename text
    );
    CREATE TABLE IF NOT EXISTS smartpay_settings(
      key text PRIMARY KEY,value text DEFAULT '', updated_at timestamptz DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS device_aliases(
      feed text, device text, source_employee text, employee text NOT NULL,
      PRIMARY KEY(feed,device,source_employee)
    );
    INSERT INTO smartpay_settings(key,value) VALUES('default_shift_id','1'),('sms_eligibility_template','') ON CONFLICT DO NOTHING;
    CREATE TABLE IF NOT EXISTS pending_dates(work_date date PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS imported_events(
      feed text, source_id text, PRIMARY KEY(feed,source_id)
    );
  `)
  await client.query(`ALTER TABLE tenant_attlog ADD COLUMN IF NOT EXISTS branch_id integer REFERENCES public.branches,
    ADD COLUMN IF NOT EXISTS device_serial text, ADD COLUMN IF NOT EXISTS source_id text, ADD COLUMN IF NOT EXISTS attstatus text;
    CREATE INDEX IF NOT EXISTS branch_scan_time ON tenant_attlog(branch_id,authdatetime DESC)`)
  await ensureSmartpayExtendedTables(client)
  await client.query("ALTER TABLE payment_queue ADD COLUMN IF NOT EXISTS provider text, ADD COLUMN IF NOT EXISTS currency text")
}

async function initialize(db) {
  await transaction(db,async client => {
    await client.query('SELECT pg_advisory_xact_lock(7652301)')
    await client.query(`
      CREATE TABLE IF NOT EXISTS public.companies(
        id serial PRIMARY KEY, name text UNIQUE NOT NULL, active boolean DEFAULT true,
        settings jsonb NOT NULL DEFAULT '{}'
      );
      INSERT INTO public.companies(name) SELECT 'Original company'
        WHERE NOT EXISTS(SELECT FROM public.companies);
      ALTER TABLE public.companies ADD COLUMN IF NOT EXISTS dirty boolean DEFAULT false;
      CREATE TABLE IF NOT EXISTS public.branches(
        id serial PRIMARY KEY,company integer NOT NULL REFERENCES public.companies,
        name text NOT NULL CHECK(length(trim(name))>0),UNIQUE(company,name),UNIQUE(company,id)
      );
      CREATE TABLE IF NOT EXISTS public.accounts(
        login text PRIMARY KEY, password text NOT NULL, platform boolean DEFAULT false,
        active boolean DEFAULT true
      );
      CREATE TABLE IF NOT EXISTS public.memberships(
        login text REFERENCES public.accounts, company integer REFERENCES public.companies,
        PRIMARY KEY(login,company)
      );
      CREATE TABLE IF NOT EXISTS public.branch_access(
        login text REFERENCES public.accounts,branch integer REFERENCES public.branches,
        PRIMARY KEY(login,branch)
      );
      CREATE TABLE IF NOT EXISTS public.database_events(
        created timestamptz DEFAULT now(), company integer, operation text, sqlstate text
      );
      CREATE TABLE IF NOT EXISTS public.audit(
        created timestamptz DEFAULT now(), actor text, action text, detail jsonb
      );
      CREATE TABLE IF NOT EXISTS public.defaults(settings jsonb DEFAULT '{}',id int PRIMARY KEY);
      INSERT INTO public.defaults(id) VALUES(1) ON CONFLICT DO NOTHING;
      CREATE TABLE IF NOT EXISTS public.smartpay_feeds(
        id text PRIMARY KEY,label text NOT NULL,company text,seen timestamptz DEFAULT now(),
        pending bigint,last_batch timestamptz
      );
      ALTER TABLE public.smartpay_feeds ADD COLUMN IF NOT EXISTS tenant integer REFERENCES public.companies;
      ALTER TABLE public.smartpay_feeds ADD COLUMN IF NOT EXISTS revoked boolean DEFAULT false;
      ALTER TABLE public.smartpay_feeds ADD COLUMN IF NOT EXISTS oldest text;
      ALTER TABLE public.smartpay_feeds ADD COLUMN IF NOT EXISTS fault text;
      CREATE TABLE IF NOT EXISTS public.smartpay_inbox(
        feed text REFERENCES public.smartpay_feeds,source_id text,payload jsonb NOT NULL,
        received timestamptz DEFAULT now(),PRIMARY KEY(feed,source_id)
      );
      ALTER TABLE public.smartpay_inbox ADD COLUMN IF NOT EXISTS state text DEFAULT 'waiting';
      ALTER TABLE public.smartpay_inbox ADD COLUMN IF NOT EXISTS error text;
      ALTER TABLE public.smartpay_inbox ADD COLUMN IF NOT EXISTS device text;
      CREATE INDEX IF NOT EXISTS inbox_work ON public.smartpay_inbox(state,received) WHERE state <> 'done';
      CREATE TABLE IF NOT EXISTS public.devices(
        feed text REFERENCES public.smartpay_feeds, name text, approved boolean DEFAULT false,
        manager text REFERENCES public.accounts, seen timestamptz DEFAULT now(),PRIMARY KEY(feed,name)
      );
    `)
    await client.query(`
      CREATE TABLE IF NOT EXISTS public.attlog(
        employeeid text, authdatetime text, authdate text, authtime text, devicename text, devicesn text,
        firstname text, lastname text, attstatus text, phonenumber text
      );
      ALTER TABLE public.devices ADD COLUMN IF NOT EXISTS branch integer REFERENCES public.branches;
      CREATE TABLE IF NOT EXISTS public.attlog_routing(
        feed text,source_id text,tenant integer NOT NULL,branch integer NOT NULL,employee text NOT NULL,
        PRIMARY KEY(feed,source_id),FOREIGN KEY(tenant,branch) REFERENCES public.branches(company,id)
      );
    `)
    await provision(client,1)
    const existing = await client.query('SELECT id FROM public.companies WHERE id>1')
    for (const {id} of existing.rows) {
      await provision(client,id)
    }
    await client.query(`
      UPDATE public.smartpay_inbox SET device=coalesce(nullif(payload->>'devicename',''),'Unnamed') WHERE device IS NULL;
      INSERT INTO public.devices(feed,name) SELECT DISTINCT feed,device FROM public.smartpay_inbox ON CONFLICT DO NOTHING;
    `)
  })
}

module.exports = {context,schema,scopedPool,transaction,provision,initialize}
