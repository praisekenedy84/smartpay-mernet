# SmartPay Dashboard

Attendance monitoring dashboard for HIKCentral → PostgreSQL pipeline.

## Stack
- Node.js + Express (API)
- PostgreSQL 15 (Docker)
- Vanilla HTML/CSS/JS (Dashboard)

## Setup on VPS

```bash
# 1. Upload this folder to your VPS
scp -r smartpay-dashboard root@<your-vps-host>:/opt/

# 2. SSH into VPS
ssh root@<your-vps-host>

# 3. Install Node.js if not present
curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
apt install -y nodejs

# 4. Go to project folder
cd /opt/smartpay-dashboard

# 5. Install dependencies
npm install

# 6. Configure HTTPS reverse proxy to 127.0.0.1:3000 and populate .env

# 7. Start (foreground, for testing)
node server.js

# 8. Run as background service (production)
npm install -g pm2
pm2 start server.js --name smartpay
pm2 save
pm2 startup
```


## API Endpoints
- GET  /api/attendance/live         — Today's events (auto-refreshes every 10s)
- GET  /api/attendance/summary?date=YYYY-MM-DD  — Daily per-employee summary
- GET  /api/stats                   — Today's counts
- GET  /api/admin/shifts            — Shift config (admin)
- PUT  /api/admin/shifts/:id        — Update shift windows (admin)
- GET  /api/admin/employees         — Employee list (admin)
- POST /api/admin/employees         — Add/update employee (admin)

## Multi-company installation

Use Node.js 20+ and PostgreSQL. Run one central server behind HTTPS with NODE_ENV=production.
The server starts its sync and SMS workers automatically. Sessions live in process memory for
eight hours. Run one server process and sign in again after a restart. Set the server and database
to the companies' attendance time zone. The source timestamps are local clock times.

### Central server

1. Back up the existing SmartPay database and test a restored copy first. Use a PostgreSQL role
   that owns the application tables and can create schemas. On startup, SmartPay creates the
   platform registry in public. Company 1 keeps the existing public tables. Additional companies
   receive separate company_ID schemas. Only onboard the original company if its existing data
   belongs exclusively to that company.
2. Set DB_HOST, DB_PORT, DB_NAME, DB_USER, DB_PASSWORD and a unique ADMIN_PASSWORD
   (at least 12 characters) for the first boot. Run npm start, visit /platform and sign in as
   admin. The server uses ADMIN_PASSWORD once when creating the first account. Remove the
   bootstrap value after verifying the login. Create named platform admins and company admins.
3. Grant full-company memberships only to administrators who manage the entire company.
   Use branch grants for limited attendance access as described below.
4. Set up shifts, the default shift, employee IDs and rates before approving scans. Configure
   SMS and payment defaults and expand each company to override them. SMS defaults to off
   and payments default to enabled. Platform settings include the Textify sender, key and
   dialing code, queue provider and three-letter currency. Store the database and backups
   securely because the worker reads the SMS credentials from PostgreSQL. SMS templates
   remain editable in each company's attendance dashboard.
5. Configure Textify callbacks at /api/webhooks/textify?company=ID using the numeric company
   ID and the x-textify-secret header matching TEXTIFY_WEBHOOK_SECRET. Use the company ID
   shown beside the company name. Callbacks require a secret. Check the SMS logs for
   provider errors. Reconcile interrupted sends marked sending with Textify before retrying.
   Historical imports skip SMS. The payment queue records eligible amounts, provider and
   currency for downstream processing. Currency changes change the denomination label only.

### Central attendance and branches

[Attendance and polling diagram](docs/SmartPay-System-and-Polling.pdf)

Configure DB_* for the central PostgreSQL database where the devices already write
public.attlog. The SmartPay server polls that table directly. Each site only needs its attendance
devices. Stop the former standalone poller when switching over. Retire any staging push agent.
The old /sync endpoint returns HTTP 410.

1. Check that employeeid, authdatetime, devicesn and devicename are present. The importer
   accepts quoted names or lowercase identifiers. It joins firstname and lastname for display
   and carries attstatus into the branch log. A device with no serial stays pending.
   ATTLOG_SERIAL_COLUMN overrides the detected serial column.
2. Start the central server. The poller discovers serial numbers from existing and incoming
   events. It reads up to 500 unseen events, then attempts up to 100 approved imports.
   It waits 250 ms after claiming scans and 5 seconds after an idle pass or error.
   No event ID is required. Where available, set SOURCE_ID to a stable unique event column.
   Otherwise identical employee, time and card values on the same serial count as one event.
   The importer checks receipts across the source history to catch late arrivals.
   Large logs require a performance check with your actual event volume before rollout.
3. At /platform create a company, then create its branches. Open Devices and check the serial
   number against the physical device. Names may repeat or change. Select the company and
   branch, choose Approve and save. Approval releases all waiting history for that serial.
   Confirm ownership of the entire backlog first. Pausing an assigned device holds new scans.
   Moving a device within the company changes the destination of waiting and future scans.
   Imported history stays in its original branch. Approved serials stay tied to their company.
4. Create a regular admin account. Grant branch access once for each permitted branch.
   A branch-only login opens /branches and can filter by company, branch and date. Full company
   grants include every branch, reports, employees, payroll queues and administrative settings.
   Remove full company access before restricting an existing login, then grant the desired
   branches. Assign a device manager from accounts with access to its branch. A device manager
   designation records responsibility for that device. Branch grants control attendance access.
5. Replace a device by pausing the old serial, assigning the new one to the same branch and
   mapping any changed employee IDs before approval. Membership transfer moves account access.
   Employee profile transfer leaves attendance history with the original company.

The vendor table is a central source. Company dashboards read routed tenant_attlog records.
A dashboard purge leaves the source table untouched. Unassigned records remain in the
central inbox. Keep routing receipts and company schemas together in backups. Review any
legacy HR and processed attendance in public before granting access to Original company.
The importer routes all existing scans when a device is approved. Review historical payment
queue entries before downstream processing. Historical scans skip SMS.
Platform monitoring shows unassigned devices, queues, failed imports, SQL errors and audit history.

### Integration test

Set TEST_PG_PORT, TEST_PG_USER and optionally TEST_PG_PASSWORD for a dedicated PostgreSQL
server on 127.0.0.1 with permission to create test databases. Run npm test. The test uses a
fresh temporary database, mocks the SMS provider and removes its database after completion.
