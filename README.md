# UPES Placement Portal

Takes QR attendance for placement rounds and rotates SPR duties. Everything else about placements
(packages, eligibility, offers) is managed in Superset; only company names are kept here.
React + Vite front end, Vercel Functions in `api/`, and a Supabase Postgres database.

## Run locally

```sh
npm install
cp .env.example .env.local   # then fill in the Supabase connection strings
npm run db:setup             # creates or updates tables; loads sample data if empty
npm run dev
```

## Deploy

On Vercel, connect a Supabase database to the project (Storage tab). That sets `POSTGRES_URL` and
`POSTGRES_URL_NON_POOLING`. Run `npm run db:setup` once against it, then deploy with `vercel --prod`.

## How data is saved

- `db/schema.sql` defines the tables. `server/tables.ts` maps them to the types in `src/types`.
  To add a field, change all three.
- Screens update instantly, then `src/lib/sync.ts` sends only the changed fields. Failed saves are retried.
- Open portal screens check for other people's changes every 4 seconds.
- Attendance is counted in the database, so simultaneous or repeated scans count each candidate once.
- Row level security blocks Supabase's public API. Only the server function can reach the tables.

## Accounts

| Who | Signs in with | Can see and do |
| --- | --- | --- |
| Officer | Email | Everything, including accounts |
| SPR | SAP ID | Their own duties; mark shortlisted candidates present in those rounds |
| Student | SAP ID | Their own rounds, and a button to scan the venue QR |

Someone who is both a student and an SPR switches between the two from the menu at the top right.
Permissions are enforced in `server/store.ts`, not just hidden on screen.

Create the first officer from a computer that has `.env.local`. It prints a one-time link for choosing a password:

```sh
npm run officer:invite -- someone@example.com "Full Name"
```

Add everyone else under **Accounts**, in the menu at the top right. Forgotten password? Create a new setup link there.

Attendance links work without signing in. Each one belongs to one candidate in one round, and only counts
together with the QR code shown at the venue.

## Tests

`npm test` runs the API against a local Postgres and resets its student accounts. It refuses to run on a remote database.

```sh
# Set both, or db:setup falls back to the live database in .env.local
export POSTGRES_URL=postgres://postgres:password@localhost:5432/postgres
export POSTGRES_URL_NON_POOLING=$POSTGRES_URL
npm run db:setup && npm test
```
