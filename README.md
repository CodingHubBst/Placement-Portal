# UPES Placement Portal

Placement cell portal for companies, drives, interview rounds, QR attendance and SPR duty rotation.
React + Vite front end, one Vercel Function (`/api/state`), and a Supabase Postgres database.

## Run locally

```sh
npm install
cp .env.example .env.local   # then fill in the Supabase connection strings
npm run db:setup             # creates tables; loads sample data if the database is empty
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

## Access

**There is no login.** Anyone with the URL can view and change all data, whichever role is shown.
Add authentication before storing real student records.

## Tests

`npm test` runs the API against a local Postgres. It refuses to run on a remote database.

```sh
POSTGRES_URL=postgres://postgres:password@localhost:5432/postgres npm run db:setup
POSTGRES_URL=postgres://postgres:password@localhost:5432/postgres npm test
```
