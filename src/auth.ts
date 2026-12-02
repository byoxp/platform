import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import type { Context } from 'hono'
import type { Env, Session } from './types'

export type AppBindings = { Bindings: Env; Variables: { user?: Session; requestId: string } }
export type AppContext = Context<AppBindings>
const lifetime = 30 * 24 * 60 * 60
const cookie = 'byox_session'
const encoder = new TextEncoder()
const hex = (bytes: Uint8Array) => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
export const randomId = () => hex(crypto.getRandomValues(new Uint8Array(16)))

async function key(secret: string) {
  return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' },
    false, ['sign', 'verify'])
}

export async function sign(value: string, secret: string) {
  const signature = await crypto.subtle.sign('HMAC', await key(secret), encoder.encode(value))
  return value + '.' + hex(new Uint8Array(signature))
}

export async function verify(signed: string | undefined, secret: string): Promise<string | undefined> {
  if (!signed || signed.length > 160) return
  const parts = signed.match(/^([\da-f]+(?::\d+)?)\.([\da-f]{64})$/)
  if (!parts) return
  const bytes = Uint8Array.from(parts[2].match(/../g)!, byte => parseInt(byte, 16))
  if (await crypto.subtle.verify('HMAC', await key(secret), bytes, encoder.encode(parts[1]))) return parts[1]
}

const cookieOptions = { httpOnly: true, secure: true, sameSite: 'Lax', path: '/' } as const

export async function loadSession(c: AppContext) {
  if (!c.env.SESSION_SECRET) return
  const id = await verify(getCookie(c, cookie), c.env.SESSION_SECRET)
  if (id) return (await c.env.DB.prepare(`SELECT s.id, s.github_id, s.access_token, u.login
    FROM sessions s JOIN users u USING (github_id) WHERE s.id = ? AND s.expires_at > ?`)
    .bind(id, new Date().toISOString()).first<Session>()) ?? undefined
}

export async function createSession(c: AppContext, identity: { id: number; login: string; avatar_url: string }, token: string) {
  const id = randomId()
  const now = new Date().toISOString()
  const expires = new Date(Date.now() + lifetime * 1000).toISOString()
  await c.env.DB.batch([
    c.env.DB.prepare(`INSERT INTO users (github_id, login, avatar_url, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?) ON CONFLICT(github_id) DO UPDATE SET login=excluded.login,
      avatar_url=excluded.avatar_url, updated_at=excluded.updated_at`)
      .bind(identity.id, identity.login, identity.avatar_url ?? null, now, now),
    c.env.DB.prepare('INSERT INTO sessions (id, github_id, access_token, expires_at, created_at) VALUES (?, ?, ?, ?, ?)').bind(id, identity.id, token, expires, now),
  ])
  setCookie(c, cookie, await sign(id, c.env.SESSION_SECRET!), { ...cookieOptions, maxAge: lifetime })
}

export async function clearSession(c: AppContext) {
  const user = c.get('user')
  if (user) await c.env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(user.id).run()
  deleteCookie(c, cookie, cookieOptions)
}

export async function setState(c: AppContext, secret: string) {
  const state = randomId()
  const signed = await sign(state + ':' + (Date.now() + 600000), secret)
  setCookie(c, 'byox_oauth', signed, { ...cookieOptions, maxAge: 600 })
  return state
}

export async function consumeState(c: AppContext, secret: string) {
  const value = await verify(getCookie(c, 'byox_oauth'), secret)
  deleteCookie(c, 'byox_oauth', cookieOptions)
  const [state, expiry] = value?.split(':') ?? []
  return Number(expiry) > Date.now() && state === c.req.query('state')
}
