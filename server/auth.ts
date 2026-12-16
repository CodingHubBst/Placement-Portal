import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { BadRequest, db, type Sql } from './db.js';

export type Role = 'PLACEMENT_OFFICER' | 'SPR' | 'STUDENT';

export interface User {
  login: string;
  name: string;
  sapId: string | null;
  roles: Role[];
}

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const SESSION_HOURS = 12;
const COOKIE = 'portal_session';
const MAX_ATTEMPTS = 10; // per account, per 5 minutes
const MIN_PASSWORD = 10;

export const newToken = () => randomBytes(32).toString('base64url');
// Only hashes are stored, so a leaked database does not contain usable sessions or links.
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
const normalise = (login: unknown) => (typeof login === 'string' ? login.trim().toLowerCase() : '');

const derive = (password: string, salt: Buffer) =>
  new Promise<Buffer>((resolve, reject) =>
    scrypt(password.normalize('NFKC'), salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (error, key) =>
      error ? reject(error) : resolve(key)
    )
  );

async function hashPassword(password: string) {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${(await derive(password, salt)).toString('hex')}`;
}

async function passwordMatches(password: string, stored: string | null) {
  // Unknown accounts do the same work, so timing does not reveal which logins exist.
  const [salt, hash] = (stored ?? `${'00'.repeat(16)}:${'00'.repeat(32)}`).split(':');
  const matches = timingSafeEqual(await derive(password, Buffer.from(salt, 'hex')), Buffer.from(hash, 'hex'));
  return matches && stored !== null;
}

/** Student and SPR access follows the placement records: removing an SPR ends their SPR access at once. */
async function toUser(sql: Sql, account: Record<string, unknown>): Promise<User> {
  const sapId = account.sap_id as string | null;
  let roles: Role[] = ['PLACEMENT_OFFICER'];
  if (!account.is_officer) {
    const [is] = await sql`
      select exists (select 1 from sprs where sap_id = ${sapId}) as spr,
             exists (select 1 from students where sap_id = ${sapId}) as student`;
    roles = [...(is.spr ? ['SPR' as const] : []), ...(is.student ? ['STUDENT' as const] : [])];
  }
  return { login: account.login as string, name: account.name as string, sapId, roles };
}

function sessionToken(request: Request) {
  const cookie = request.headers.get('cookie') ?? '';
  return cookie.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]+)`))?.[1];
}

export function sessionCookie(token: string, maxAgeSeconds = SESSION_HOURS * 3600) {
  return `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSeconds}`;
}

export async function currentUser(request: Request, sql: Sql = db()): Promise<User | null> {
  const token = sessionToken(request);
  if (!token) return null;
  const [account] = await sql`
    select a.* from sessions s join accounts a on a.login = s.login
    where s.token_hash = ${hashToken(token)} and s.expires_at > now()`;
  return account ? toUser(sql, account) : null;
}

export async function requireRole(request: Request, role: unknown, sql: Sql = db()): Promise<User> {
  const user = await currentUser(request, sql);
  if (!user) throw new HttpError(401, 'Please sign in again');
  if (!user.roles.includes(role as Role)) throw new HttpError(403, 'You do not have access to this');
  return user;
}

async function startSession(sql: Sql, login: string) {
  const token = newToken();
  await sql`delete from sessions where expires_at < now()`;
  await sql`
    insert into sessions (token_hash, login, expires_at)
    values (${hashToken(token)}, ${login}, now() + ${SESSION_HOURS} * interval '1 hour')`;
  return token;
}

export async function signIn(loginInput: unknown, password: unknown) {
  const sql = db();
  const login = normalise(loginInput);
  if (!login || typeof password !== 'string' || password.length > 200) {
    throw new HttpError(400, 'Enter your sign-in ID and password');
  }
  // Count first, so many guesses sent at once cannot slip past the limit.
  const [account] = await sql`
    update accounts set
      failed_attempts = case when attempts_since < now() - interval '5 minutes' then 1 else failed_attempts + 1 end,
      attempts_since = case when attempts_since < now() - interval '5 minutes' then now() else attempts_since end
    where login = ${login} returning *`;
  if (account && account.failed_attempts > MAX_ATTEMPTS) {
    throw new HttpError(429, 'Too many attempts. Please wait 5 minutes and try again');
  }
  if (!(await passwordMatches(password, account?.password_hash ?? null))) {
    throw new HttpError(400, 'That sign-in ID or password is not correct');
  }
  await sql`update accounts set failed_attempts = 0 where login = ${login}`;
  return { token: await startSession(sql, login), user: await toUser(sql, account) };
}

export async function signOut(request: Request) {
  const token = sessionToken(request);
  if (token) await db()`delete from sessions where token_hash = ${hashToken(token)}`;
}

async function findInvite(sql: Sql, token: unknown) {
  const [account] = typeof token === 'string'
    ? await sql`select * from accounts where invite_hash = ${hashToken(token)} and invite_expires_at > now()`
    : [];
  if (!account) throw new HttpError(400, 'This setup link has expired or was already used. Ask the placement cell for a new one');
  return account;
}

export async function readInvite(token: unknown) {
  const { login, name } = await findInvite(db(), token);
  return { login, name };
}

/** Sets the password chosen by the account's owner and uses up the link. */
export async function activate(token: unknown, password: unknown) {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD || password.length > 200) {
    throw new HttpError(400, `Use a password of at least ${MIN_PASSWORD} characters`);
  }
  const passwordHash = await hashPassword(password);
  return db().begin(async (tx) => {
    const { login } = await findInvite(tx, token);
    const [account] = await tx`
      update accounts set password_hash = ${passwordHash}, invite_hash = null, invite_expires_at = null, failed_attempts = 0
      where login = ${login} and invite_hash = ${hashToken(token as string)} returning *`;
    if (!account) throw new HttpError(400, 'This setup link was already used');
    await tx`delete from sessions where login = ${login}`;
    return { token: await startSession(tx, login), user: await toUser(tx, account) };
  });
}

export interface Invite {
  login: string;
  name: string;
  token: string;
}

/** Creates an officer account, or a new link for one that exists. */
export async function inviteOfficer(emailInput: unknown, nameInput: unknown, sql: Sql = db()): Promise<Invite> {
  const login = normalise(emailInput);
  const name = typeof nameInput === 'string' ? nameInput.trim() : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(login) || !name) throw new BadRequest('Enter a name and a valid email address');
  const token = newToken();
  await sql`
    insert into accounts (login, name, is_officer, invite_hash, invite_expires_at)
    values (${login}, ${name}, true, ${hashToken(token)}, now() + interval '7 days')
    on conflict (login) do update set
      invite_hash = excluded.invite_hash, invite_expires_at = excluded.invite_expires_at`;
  return { login, name, token };
}

/** Creates accounts for every student and SPR who has none yet. */
export async function inviteMissingStudents(): Promise<Invite[]> {
  const people = await db()`
    select distinct on (lower(trim(p.sap_id))) lower(trim(p.sap_id)) as login, p.sap_id, p.name
    from (select sap_id, name from students union all select sap_id, name from sprs) p
    where trim(p.sap_id) <> ''
      and not exists (select 1 from accounts a where a.login = lower(trim(p.sap_id)))
    order by lower(trim(p.sap_id))`;
  const invites = people.map((p) => ({ login: p.login as string, name: p.name as string, token: newToken() }));
  for (let i = 0; i < people.length; i += 500) {
    const rows = people.slice(i, i + 500).map((p, j) => ({
      login: p.login,
      name: p.name,
      sap_id: p.sap_id,
      is_officer: false,
      invite_hash: hashToken(invites[i + j].token),
      invite_expires_at: new Date(Date.now() + 30 * 86400_000).toISOString(),
    }));
    await db()`insert into accounts ${db()(rows)} on conflict (login) do nothing`;
  }
  return invites;
}

export async function resetInvite(loginInput: unknown): Promise<Invite> {
  const login = normalise(loginInput);
  const token = newToken();
  const [account] = await db()`
    update accounts set invite_hash = ${hashToken(token)}, invite_expires_at = now() + interval '7 days'
    where login = ${login} returning name`;
  if (!account) throw new BadRequest('This account no longer exists');
  return { login, name: account.name, token };
}

export async function removeAccount(loginInput: unknown, by: User) {
  const login = normalise(loginInput);
  if (login === by.login) throw new BadRequest('You cannot remove your own account');
  await db()`delete from accounts where login = ${login}`;
}

export async function listAccounts() {
  const rows = await db()`
    select login, name, is_officer, password_hash is not null as active,
           exists (select 1 from sprs where sap_id = a.sap_id) as spr
    from accounts a order by is_officer desc, name`;
  return rows.map((r) => ({
    login: r.login,
    name: r.name,
    role: r.is_officer ? 'Officer' : r.spr ? 'SPR' : 'Student',
    active: r.active,
  }));
}
