/** The server rejected a request; sending it again cannot succeed. */
export class RejectedError extends Error {}

export const SIGNED_OUT_EVENT = 'portal-signed-out';

export async function request(url: string, init?: RequestInit) {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(20000) });
  if (response.ok) return response;
  if (response.status === 401) window.dispatchEvent(new Event(SIGNED_OUT_EVENT));
  const body = await response.json().catch(() => null);
  const message = body?.error ?? `Request failed (${response.status})`;
  throw response.status >= 400 && response.status < 500 ? new RejectedError(message) : new Error(message);
}

export async function post<T>(url: string, body: object): Promise<T> {
  const response = await request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return response.json();
}

/** A message that is safe to show for any failed request. */
export const errorText = (error: unknown) =>
  error instanceof RejectedError ? error.message : 'Cannot reach the portal. Check your connection and try again';

export type SignInRole = 'PLACEMENT_OFFICER' | 'SPR' | 'STUDENT';

export interface SignedInUser {
  login: string;
  name: string;
  sapId: string | null;
  roles: SignInRole[];
}

export const fetchUser = async (): Promise<SignedInUser | null> => (await (await request('/api/auth')).json()).user;

const toBase64 = (bytes: Uint8Array) => {
  let text = '';
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
};

export interface SavedSheet {
  fileName: string;
  file: Uint8Array;
}

export const saveSheet = (roundId: string, { fileName, file }: SavedSheet) =>
  post('/api/sheet', { roundId, fileName, data: toBase64(file) });

/** The company's original file, or null for a round uploaded before these were kept. */
export async function fetchSheet(roundId: string): Promise<SavedSheet | null> {
  const { sheet } = await (await request(`/api/sheet?${new URLSearchParams({ roundId })}`)).json();
  return sheet && { fileName: sheet.fileName, file: Uint8Array.from(atob(sheet.data), (c) => c.charCodeAt(0)) };
}
