// Authentification : mots de passe (scrypt), sessions par cookie, limites de tentatives.
import crypto from 'node:crypto';

const scryptAsync = (pw, salt, keylen, opts) => new Promise((res, rej) => {
  crypto.scrypt(pw, salt, keylen, opts, (e, k) => (e ? rej(e) : res(k)));
});

const N = 16384, R = 8, P = 1, KEYLEN = 32;

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scryptAsync(password, salt, KEYLEN, { N, r: R, p: P });
  return `scrypt$${N}$${R}$${P}$${salt.toString('base64')}$${key.toString('base64')}`;
}

const DUMMY = await hashPassword('dummy-password-for-timing');

export async function verifyPassword(password, stored) {
  try {
    const [alg, n, r, p, salt, key] = String(stored || DUMMY).split('$');
    if (alg !== 'scrypt') return false;
    const expect = Buffer.from(key, 'base64');
    const got = await scryptAsync(password, Buffer.from(salt, 'base64'), expect.length, { N: Number(n), r: Number(r), p: Number(p) });
    return crypto.timingSafeEqual(got, expect);
  } catch { return false; }
}
// Même durée de calcul quand l'utilisateur n'existe pas (évite de deviner les pseudos par le temps de réponse).
export const fakeVerify = (password) => verifyPassword(password, DUMMY);

export const USERNAME_RE = /^[A-Za-z0-9_-]{3,16}$/;
export function validPassword(pw) {
  return typeof pw === 'string' && pw.length >= 8 && pw.length <= 128;
}

export function randomPassword(len = 14) {
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < len; i++) s += chars[crypto.randomInt(chars.length)];
  return s;
}

// ---------- sessions ----------
export const COOKIE = 'sp_session';
export const SESSION_TTL = 30 * 24 * 3600 * 1000;
export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
export const newToken = () => crypto.randomBytes(32).toString('base64url');

export function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function sessionCookie(token, { secure = false, maxAge = SESSION_TTL / 1000 } = {}) {
  return `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${Math.floor(maxAge)}${secure ? '; Secure' : ''}`;
}

// ---------- limiteur de débit en mémoire ----------
export class RateLimiter {
  constructor() { this.m = new Map(); }
  // true = autorisé
  hit(key, max, windowMs) {
    const now = Date.now();
    let e = this.m.get(key);
    if (!e || e.reset <= now) { e = { n: 0, reset: now + windowMs }; this.m.set(key, e); }
    e.n++;
    if (this.m.size > 5000) this.sweep(now);
    return e.n <= max;
  }
  remaining(key) { const e = this.m.get(key); return e ? Math.max(0, Math.ceil((e.reset - Date.now()) / 1000)) : 0; }
  reset(key) { this.m.delete(key); }
  sweep(now = Date.now()) { for (const [k, e] of this.m) if (e.reset <= now) this.m.delete(k); }
}
