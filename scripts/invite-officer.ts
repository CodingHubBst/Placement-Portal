/**
 * Prints a one-time setup link for an officer. Needed for the first one (later ones can be
 * added in the portal), and if every officer is locked out.
 *   npm run officer:invite -- someone@example.com "Full Name"
 */
import { inviteOfficer } from '../server/auth.js';
import { connect } from '../server/db.js';

const [email, ...name] = process.argv.slice(2);
const site = process.env.PORTAL_URL ?? 'https://upes-placement-portal-weld.vercel.app';
const sql = connect();
try {
  const { token } = await inviteOfficer(email, name.join(' '), sql);
  console.log(`\nOpen this link to choose a password. It works once, for 7 days. Do not share it.\n\n${site}/#activate=${token}\n`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  console.error('Usage: npm run officer:invite -- someone@example.com "Full Name"');
  process.exitCode = 1;
} finally {
  await sql.end();
}
