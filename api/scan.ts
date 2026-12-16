import { handler, json, readBody } from '../server/http.js';
import { networkOf } from '../server/network.js';
import { readScan, submitScan } from '../server/store.js';

/** Attendance from a student's private link. POST for both steps, so the link's secret stays out of logs. */
export const POST = handler(async (request) => {
  const body = await readBody(request);
  const network = networkOf(request);
  return json(
    body.qr === undefined
      ? await readScan(body.token, network)
      : await submitScan(body.token, body.qr, network, body.location)
  );
});
