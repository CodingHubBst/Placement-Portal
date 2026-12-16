import { handler, json, readBody } from '../server/http.js';
import { readScan, submitScan } from '../server/store.js';

/** Attendance from a student's private link. POST for both steps, so the link's secret stays out of logs. */
export const POST = handler(async (request) => {
  const body = await readBody(request);
  return json(body.qr === undefined ? await readScan(body.token) : await submitScan(body.token, body.qr, body.location));
});
