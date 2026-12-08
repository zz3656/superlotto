// 账号与会话：scrypt 口令散列 + 服务端会话（可吊销）+ 登录限流。零第三方依赖。
import crypto from 'node:crypto';
import { store, saveUsers, saveSessions } from './store.mjs';

const KEYLEN = 64;
const SESSION_TTL_MS = 30 * 24 * 3600 * 1000; // 30 天
const MAX_FAILS = 5;
const LOCK_MS = 15 * 60 * 1000;

export const USERNAME_RE = /^[\w\u4e00-\u9fa5.-]{2,16}$/u;
export const MIN_PASSWORD = 6;

/* ------------------------------ 口令 ------------------------------ */

export function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(String(password), salt, KEYLEN).toString('hex');
  return { salt, hash };
}

export function verifyPassword(password, salt, hash) {
  try {
    const candidate = crypto.scryptSync(String(password), salt, KEYLEN);
    const expected = Buffer.from(String(hash), 'hex');
    if (candidate.length !== expected.length) return false;
    return crypto.timingSafeEqual(candidate, expected);
  } catch {
    return false;
  }
}

/* ------------------------------ 用户 ------------------------------ */

export function findByUsername(username) {
  const key = String(username || '').trim().toLowerCase();
  return store.users.find((u) => u.username.toLowerCase() === key) || null;
}

export function findById(id) {
  return store.users.find((u) => u.id === id) || null;
}

export function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    username: user.username,
    role: user.role,
    createdAt: user.createdAt,
    lastLoginAt: user.lastLoginAt || null,
  };
}

export function validateCredentials(username, password) {
  const name = String(username || '').trim();
  if (!USERNAME_RE.test(name)) return '用户名需 2–16 位，可用中文、字母、数字、下划线、点或短横';
  if (String(password || '').length < MIN_PASSWORD) return `密码至少 ${MIN_PASSWORD} 位`;
  if (String(password).length > 64) return '密码最长 64 位';
  if (String(password).toLowerCase() === name.toLowerCase()) return '密码不能和用户名相同';
  return null;
}

export async function createUser({ username, password, role = 'user' }) {
  const name = String(username).trim();
  const { salt, hash } = hashPassword(password);
  const user = {
    id: crypto.randomUUID(),
    username: name,
    salt,
    hash,
    role,
    createdAt: new Date().toISOString(),
    lastLoginAt: null,
    passwordChangedAt: new Date().toISOString(),
  };
  store.users.push(user);
  await saveUsers();
  return user;
}

export async function setPassword(user, password) {
  const { salt, hash } = hashPassword(password);
  user.salt = salt;
  user.hash = hash;
  user.passwordChangedAt = new Date().toISOString();
  await saveUsers();
  // 改密后踢掉该用户其它会话
  const removed = store.sessions.filter((s) => s.userId === user.id);
  store.sessions = store.sessions.filter((s) => s.userId !== user.id);
  if (removed.length) await saveSessions();
}

export async function deleteUser(userId) {
  store.users = store.users.filter((u) => u.id !== userId);
  store.sessions = store.sessions.filter((s) => s.userId !== userId);
  store.tickets = store.tickets.filter((t) => t.userId !== userId);
  await Promise.all([saveUsers(), saveSessions()]);
  const { saveTickets } = await import('./store.mjs');
  await saveTickets();
}

/* ------------------------------ 会话 ------------------------------ */

export const hashToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

export async function createSession(userId, meta = {}) {
  const token = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  store.sessions.push({
    tokenHash: hashToken(token),
    userId,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + SESSION_TTL_MS).toISOString(),
    ua: String(meta.ua || '').slice(0, 120),
    ip: String(meta.ip || '').slice(0, 64),
  });
  pruneSessions();
  await saveSessions();
  return { token, expiresAt: now + SESSION_TTL_MS };
}

export function readSession(token) {
  if (!token) return null;
  const h = hashToken(token);
  const session = store.sessions.find((s) => s.tokenHash === h);
  if (!session) return null;
  if (Date.parse(session.expiresAt) < Date.now()) return null;
  const user = findById(session.userId);
  if (!user) return null;
  return { session, user };
}

export async function destroySession(token) {
  if (!token) return;
  const h = hashToken(token);
  const before = store.sessions.length;
  store.sessions = store.sessions.filter((s) => s.tokenHash !== h);
  if (store.sessions.length !== before) await saveSessions();
}

export function pruneSessions() {
  const now = Date.now();
  const before = store.sessions.length;
  store.sessions = store.sessions.filter((s) => Date.parse(s.expiresAt) > now);
  return before - store.sessions.length;
}

/* ------------------------------ 限流 ------------------------------ */

const attempts = new Map(); // key -> { fails, lockedUntil }

export function checkLoginAllowed(key) {
  const rec = attempts.get(key);
  if (!rec) return { allowed: true };
  if (rec.lockedUntil && rec.lockedUntil > Date.now()) {
    return { allowed: false, retryAfterMs: rec.lockedUntil - Date.now() };
  }
  return { allowed: true };
}

export function recordLoginFailure(key) {
  const rec = attempts.get(key) || { fails: 0, lockedUntil: 0 };
  rec.fails += 1;
  if (rec.fails >= MAX_FAILS) {
    rec.lockedUntil = Date.now() + LOCK_MS;
    rec.fails = 0;
  }
  attempts.set(key, rec);
  return rec;
}

export function recordLoginSuccess(key) {
  attempts.delete(key);
}

export function isAdmin(user) {
  return Boolean(user && user.role === 'admin');
}

export function meetsRequirements(env = process.env) {
  return {
    registrationOpen: String(env.REGISTRATION_OPEN ?? 'true') !== 'false',
    registrationCode: env.REGISTRATION_CODE || '',
    sessionTtlDays: SESSION_TTL_MS / 86400000,
  };
}
