import { activate, currentUser, readInvite, sessionCookie, signIn, signOut } from '../server/auth.js';
import { BadRequest } from '../server/db.js';
import { handler, json, readBody } from '../server/http.js';

export const GET = handler(async (request) => json({ user: await currentUser(request) }));

export const POST = handler(async (request) => {
  const body = await readBody(request);
  switch (body.action) {
    case 'signIn': {
      const { token, user } = await signIn(body.login, body.password);
      return json({ user }, 200, { 'Set-Cookie': sessionCookie(token) });
    }
    case 'signOut':
      await signOut(request);
      return json({ user: null }, 200, { 'Set-Cookie': sessionCookie('', 0) });
    case 'readInvite':
      return json(await readInvite(body.token));
    case 'activate': {
      const { token, user } = await activate(body.token, body.password);
      return json({ user }, 200, { 'Set-Cookie': sessionCookie(token) });
    }
    default:
      throw new BadRequest('Unknown action');
  }
});
