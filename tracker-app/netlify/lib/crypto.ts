// Small, dependency-free security helpers (Node's built-in crypto only).
import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')
export const newToken = () => randomBytes(32).toString('base64url')
export const newId = (prefix: string) => `${prefix}_${randomBytes(6).toString('hex')}`

export function safeEqual(a: string, b: string): boolean {
  const x = createHash('sha256').update(a).digest()
  const y = createHash('sha256').update(b).digest()
  return timingSafeEqual(x, y)
}

export function hashPassword(pw: string): string {
  const salt = randomBytes(16)
  return `${salt.toString('hex')}:${scryptSync(pw, salt, 64).toString('hex')}`
}

const DUMMY = hashPassword('not-a-real-password')
/** Always does the same amount of work, so response time does not reveal whether an email exists. */
export function verifyPassword(pw: string, stored: string | undefined): boolean {
  const [saltHex, hashHex] = (stored || DUMMY).split(':')
  const calc = scryptSync(pw, Buffer.from(saltHex, 'hex'), 64)
  const ok = timingSafeEqual(calc, Buffer.from(hashHex, 'hex'))
  return Boolean(stored) && ok
}

// ---- signed session token:  base64url(json).hmac
export interface SessionPayload { uid: string; sv: number; exp: number }
const b64 = (s: string) => Buffer.from(s).toString('base64url')

export function signSession(p: SessionPayload, secret: string): string {
  const body = b64(JSON.stringify(p))
  return `${body}.${createHmac('sha256', secret).update(body).digest('base64url')}`
}
export function readSession(token: string | undefined, secret: string, nowMs: number): SessionPayload | null {
  if (!token) return null
  const [body, sig] = token.split('.')
  if (!body || !sig) return null
  const expect = createHmac('sha256', secret).update(body).digest('base64url')
  if (!safeEqual(sig, expect)) return null
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as SessionPayload
    return p.exp > nowMs ? p : null
  } catch {
    return null
  }
}
