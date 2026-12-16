import {
  inviteMissingStudents, inviteOfficer, listAccounts, removeAccount, requireRole, resetInvite,
} from '../server/auth.js';
import { BadRequest } from '../server/db.js';
import { handler, json, readBody } from '../server/http.js';

/** Account management, for officers only. */
export const GET = handler(async (request) => {
  await requireRole(request, 'PLACEMENT_OFFICER');
  return json({ accounts: await listAccounts() });
});

export const POST = handler(async (request) => {
  const user = await requireRole(request, 'PLACEMENT_OFFICER');
  const body = await readBody(request);
  switch (body.action) {
    case 'inviteOfficer':
      return json({ invites: [await inviteOfficer(body.login, body.name)] });
    case 'inviteMissingStudents':
      return json({ invites: await inviteMissingStudents() });
    case 'reset':
      return json({ invites: [await resetInvite(body.login)] });
    case 'remove':
      await removeAccount(body.login, user);
      return json({ invites: [] });
    default:
      throw new BadRequest('Unknown action');
  }
});
