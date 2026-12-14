// One tiny client for the Netlify Function (the app's whole backend).
export const API_URL = '/.netlify/functions/api'

export class ApiError extends Error {
  constructor(message: string, public status: number) { super(message) }
}

export async function api<T = Record<string, unknown>>(action: string, body: Record<string, unknown> = {}): Promise<T> {
  let res: Response
  try {
    res = await fetch(API_URL, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action, ...body }),
    })
  } catch {
    throw new ApiError('Could not reach the server. Check your internet connection and try again.', 0)
  }
  const j = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok) throw new ApiError(typeof j.error === 'string' ? j.error : `Request failed (${res.status})`, res.status)
  return j as T
}

/** The ?invite=TOKEN in the link an admin sent. Read once, before anything rewrites the URL. */
export const inviteTokenFromUrl: string | null = new URLSearchParams(window.location.search).get('invite')
