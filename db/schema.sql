-- Safe to run repeatedly. `seq` keeps newest-first ordering.
create table if not exists students (
  id text primary key,
  sap_id text not null,
  name text not null,
  email text,
  phone text,
  branch text,
  batch_year integer,
  cgpa double precision,
  active_backlogs integer,
  historical_backlogs integer,
  tenth_percent double precision,
  twelfth_percent double precision,
  status text not null,
  placed_tier text,
  placed_company_id text,
  placed_company_name text,
  placed_ctc double precision,
  debarred_reason text,
  avatar text,
  seq bigint generated always as identity
);
create index if not exists students_sap_id_idx on students (sap_id);

create table if not exists companies (
  id text primary key,
  name text not null,
  logo text,
  category text not null,
  industry text,
  description text,
  ctc_total double precision not null,
  ctc_breakup jsonb not null,
  bond_details text,
  status text not null,
  eligible_students_count integer not null default 0,
  active_drives_count integer not null default 0,
  hr_contact jsonb not null,
  past_year_hired integer,
  recruiter_feedback text,
  total_students_sat integer,
  offers_given_count integer,
  seq bigint generated always as identity
);

create table if not exists drives (
  id text primary key,
  company_id text not null,
  company_name text not null,
  academic_year text,
  job_role text,
  ctc double precision,
  tier text not null,
  eligibility_criteria jsonb not null,
  status text not null,
  seq bigint generated always as identity
);

create table if not exists rounds (
  id text primary key,
  drive_id text not null,
  company_id text not null,
  company_name text not null,
  round_number integer not null,
  name text not null,
  type text not null,
  mode text not null,
  date text not null,
  start_time text not null,
  end_time text not null,
  venue text not null,
  capacity integer not null,
  qr_token text not null,
  qr_expires_at text not null,
  geo_fence_enabled boolean not null default false,
  status text not null,
  assigned_spr_ids jsonb not null default '[]',
  sprs_needed integer,
  total_shortlisted integer not null default 0,
  attended_count integer not null default 0,
  absent_count integer not null default 0,
  seq bigint generated always as identity
);

-- One row per candidate per round: a repeat scan can never create a second record.
create table if not exists round_students (
  round_id text not null references rounds (id) on delete cascade,
  student_id text not null,
  sap_id text not null,
  student_name text not null,
  email text,
  phone text,
  branch text,
  shortlist_status text not null,
  attendance_status text not null,
  attendance_time text,
  marked_by text,
  panel_number text,
  seq bigint generated always as identity,
  primary key (round_id, sap_id)
);

create table if not exists sprs (
  id text primary key,
  student_id text not null,
  sap_id text not null,
  name text not null,
  email text,
  phone text,
  branch text,
  total_duties integer not null default 0,
  used_in_current_cycle boolean not null default false,
  unavailabilities jsonb not null default '[]',
  avatar text,
  seq bigint generated always as identity
);

-- Always exactly one row, with key = 'current'.
create table if not exists spr_cycle (
  key text primary key check (key = 'current'),
  id integer not null,
  started_at text not null,
  total_sprs_in_pool integer not null,
  used_spr_count integer not null,
  status text not null,
  seq bigint generated always as identity
);

create table if not exists duty_assignments (
  id text primary key,
  round_id text not null,
  spr_id text not null,
  spr_name text not null,
  company_name text not null,
  round_name text not null,
  date text not null,
  time_window text not null,
  venue text not null,
  role text not null,
  status text not null,
  assigned_at text not null,
  seq bigint generated always as identity
);

create table if not exists offers (
  id text primary key,
  student_id text not null,
  sap_id text not null,
  student_name text not null,
  company_id text not null,
  company_name text not null,
  drive_id text not null,
  ctc double precision not null,
  tier text not null,
  offer_type text not null,
  offer_date text not null,
  status text not null,
  seq bigint generated always as identity
);

create table if not exists audit_logs (
  id text primary key,
  timestamp text not null,
  actor_name text not null,
  actor_role text not null,
  action text not null,
  details text not null,
  ip_address text,
  seq bigint generated always as identity
);

-- Bumped on every write, so open screens only download data after a change.
create table if not exists portal_meta (
  id integer primary key check (id = 1),
  version bigint not null default 1
);
insert into portal_meta (id) values (1) on conflict do nothing;

-- Supabase exposes the public schema over its own REST API. With row level
-- security on and no policies, that route is closed; only this app's server
-- (which connects as the table owner) can reach the data.
alter table students enable row level security;
alter table companies enable row level security;
alter table drives enable row level security;
alter table rounds enable row level security;
alter table round_students enable row level security;
alter table sprs enable row level security;
alter table spr_cycle enable row level security;
alter table duty_assignments enable row level security;
alter table offers enable row level security;
alter table audit_logs enable row level security;
alter table portal_meta enable row level security;

-- Secret in each candidate's attendance link. It identifies them without signing in.
alter table round_students add column if not exists scan_token text default gen_random_uuid()::text;
create unique index if not exists round_students_scan_token_idx on round_students (scan_token);

-- Officers sign in with an email address; students and SPRs with their SAP ID.
create table if not exists accounts (
  login text primary key,
  name text not null,
  is_officer boolean not null default false,
  sap_id text,
  password_hash text,
  invite_hash text unique,
  invite_expires_at timestamptz,
  failed_attempts integer not null default 0,
  attempts_since timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create table if not exists sessions (
  token_hash text primary key,
  login text not null references accounts (login) on delete cascade,
  expires_at timestamptz not null
);
create index if not exists sessions_login_idx on sessions (login);
create index if not exists round_students_sap_id_idx on round_students (sap_id);
create index if not exists duty_assignments_spr_id_idx on duty_assignments (spr_id);
alter table accounts enable row level security;
alter table sessions enable row level security;

-- Venue location for the attendance distance check.
alter table rounds add column if not exists latitude double precision;
alter table rounds add column if not exists longitude double precision;
alter table rounds add column if not exists geo_radius integer;
-- Which rotation cycle a duty counts towards.
alter table duty_assignments add column if not exists cycle_id integer;
-- A round can have several venues, each with its own location: {"venue name": {"latitude", "longitude"}}.
-- Replaces rounds.latitude and rounds.longitude, which are no longer used.
alter table rounds add column if not exists venue_locations jsonb;
update rounds set venue_locations = jsonb_build_object(venue, jsonb_build_object('latitude', latitude, 'longitude', longitude)),
  latitude = null, longitude = null
  where latitude is not null and longitude is not null and venue_locations is null;
-- Public addresses of the venue's Wi-Fi. When not empty, scans from any other connection are refused.
alter table rounds add column if not exists allowed_networks jsonb;
-- Where a scan was refused from, so the officer or SPR at the venue can allow that connection.
alter table round_students add column if not exists blocked_network text;
-- The company's original shortlist file, so attendance can be written into that same sheet.
create table if not exists round_sheets (
  round_id text primary key references rounds (id) on delete cascade,
  file_name text not null,
  data bytea not null,
  saved_at timestamptz not null default now()
);
alter table round_sheets enable row level security;
