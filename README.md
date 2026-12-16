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

## SPR rotation

`src/utils/sprAllocationEngine.ts` picks SPRs at random. Nobody gets a second duty until everyone on the list
has had one; then a new cycle starts. If the only people still due are busy at that time, the place is left open
for an officer to fill by hand. Cancelling a duty gives the SPR their turn back.

## Location check

Off until an officer or the SPR on duty sets the location of every venue of the round, from a phone at that venue.
After that, a scan only counts within the chosen distance of one of them (150 m by default, plus up to 100 m for GPS error). The phone reports its
own position, so this deters sharing the QR code but cannot stop someone who fakes their GPS.

## Shortlists

The company's file is kept as uploaded (`round_sheets`). Attendance links, and later attendance, are written into that
same sheet (`src/utils/attendanceSheet.ts`), so its columns and formatting stay. Old `.xls` files lose their formatting,
because they are converted first. People are matched by SAP ID or email, never by serial number.

## Wi-Fi check

Off until an officer or the SPR on duty turns it on from a device connected to the venue's Wi-Fi. Browsers cannot
read a Wi-Fi name, so the server compares public internet addresses (`server/network.ts`),
in blocks of 4,096, because providers keep moving a connection between nearby ones. Everyone on the campus
network usually shares one, so this shows a phone is on campus, not in which room. If the campus uses several
addresses, add each one. A refused scan is listed on the round with the candidate's name, where the officer or SPR can
allow that connection; this also covers hotspots, where the phone sharing the connection often has its own address. It can be combined with the location check; then both have to pass.

## Accounts

| Who | Signs in with | Can see and do |
| --- | --- | --- |
| Officer | Email | Everything, including accounts |
| SPR | SAP ID | Every round and duty, live; where they are on duty, set the venue location and mark shortlisted candidates present |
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
