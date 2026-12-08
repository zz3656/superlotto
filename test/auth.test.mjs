import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

// 用临时数据目录，避免污染真实数据
process.env.DATA_DIR = await mkdtemp(path.join(os.tmpdir(), 'superlotto-auth-'));

const { initStore, store } = await import('../server/store.mjs');
const auth = await import('../server/auth.mjs');

await initStore();

test('口令散列：正确密码通过，错误密码和篡改散列都不通过', () => {
  const { salt, hash } = auth.hashPassword('hunter22');
  assert.ok(hash.length === 128);
  assert.equal(auth.verifyPassword('hunter22', salt, hash), true);
  assert.equal(auth.verifyPassword('hunter23', salt, hash), false);
  assert.equal(auth.verifyPassword('hunter22', salt, hash.replace(/^./, (c) => (c === 'a' ? 'b' : 'a'))), false);
  assert.equal(auth.verifyPassword('hunter22', salt, 'zzzz'), false);
});

test('同一密码两次散列结果不同（盐随机）', () => {
  const a = auth.hashPassword('same-password');
  const b = auth.hashPassword('same-password');
  assert.notEqual(a.salt, b.salt);
  assert.notEqual(a.hash, b.hash);
  assert.equal(auth.verifyPassword('same-password', a.salt, a.hash), true);
  assert.equal(auth.verifyPassword('same-password', b.salt, b.hash), true);
});

test('用户名与密码规则', () => {
  assert.equal(auth.validateCredentials('我', '123456'), '用户名需 2–16 位，可用中文、字母、数字、下划线、点或短横');
  assert.equal(auth.validateCredentials('老爸', '123456'), null);
  assert.equal(auth.validateCredentials('ceasar', '123456'), null);
  assert.equal(auth.validateCredentials('a b', '123456'), '用户名需 2–16 位，可用中文、字母、数字、下划线、点或短横');
  assert.equal(auth.validateCredentials('ceasar', '12345'), '密码至少 6 位');
  assert.equal(auth.validateCredentials('ceasar', 'CEASAR'), '密码不能和用户名相同');
  assert.equal(auth.validateCredentials('a'.repeat(17), '123456'), '用户名需 2–16 位，可用中文、字母、数字、下划线、点或短横');
});

test('建号、查号、大小写不敏感', async () => {
  const user = await auth.createUser({ username: 'Ceasar', password: 'secret123', role: 'admin' });
  assert.equal(user.role, 'admin');
  assert.equal(auth.findByUsername('ceasar').id, user.id);
  assert.equal(auth.findByUsername('CEASAR').id, user.id);
  assert.equal(auth.findById(user.id).username, 'Ceasar');
  assert.equal(auth.publicUser(user).hash, undefined, 'publicUser 不能泄露散列');
  assert.equal(auth.publicUser(user).salt, undefined);
});

test('会话：签发、读取、销毁、过期', async () => {
  const user = auth.findByUsername('ceasar');
  const { token } = await auth.createSession(user.id, { ua: 'test', ip: '127.0.0.1' });
  const hit = auth.readSession(token);
  assert.equal(hit.user.id, user.id);
  assert.equal(auth.readSession('not-a-token'), null);

  // 过期
  const session = store.sessions.find((s) => s.tokenHash === auth.hashToken(token));
  const original = session.expiresAt;
  session.expiresAt = new Date(Date.now() - 1000).toISOString();
  assert.equal(auth.readSession(token), null);
  session.expiresAt = original;

  await auth.destroySession(token);
  assert.equal(auth.readSession(token), null);
});

test('会话里不存明文令牌', async () => {
  const user = auth.findByUsername('ceasar');
  const { token } = await auth.createSession(user.id, {});
  assert.ok(!store.sessions.some((s) => s.tokenHash === token), '不应存明文 token');
  assert.ok(store.sessions.some((s) => s.tokenHash === auth.hashToken(token)));
  await auth.destroySession(token);
});

test('改密码会踢掉该账号其它会话', async () => {
  const user = auth.findByUsername('ceasar');
  const s1 = await auth.createSession(user.id, {});
  const s2 = await auth.createSession(user.id, {});
  assert.ok(auth.readSession(s1.token));
  assert.ok(auth.readSession(s2.token));
  await auth.setPassword(user, 'another-pass-9');
  assert.equal(auth.readSession(s1.token), null);
  assert.equal(auth.readSession(s2.token), null);
  assert.equal(auth.verifyPassword('another-pass-9', user.salt, user.hash), true);
});

test('登录限流：5 次失败后锁定', () => {
  const key = '10.0.0.1|someone';
  assert.equal(auth.checkLoginAllowed(key).allowed, true);
  for (let i = 0; i < 4; i += 1) auth.recordLoginFailure(key);
  assert.equal(auth.checkLoginAllowed(key).allowed, true, '4 次还不锁');
  auth.recordLoginFailure(key);
  const gate = auth.checkLoginAllowed(key);
  assert.equal(gate.allowed, false);
  assert.ok(gate.retryAfterMs > 0);
  auth.recordLoginSuccess(key);
  assert.equal(auth.checkLoginAllowed(key).allowed, true, '成功一次应清零');
});

test('删除账号会连带删掉号码与会话', async () => {
  const user = await auth.createUser({ username: '临时', password: 'temp1234', role: 'user' });
  store.tickets.push({ id: 't1', userId: user.id, front: [1, 2, 3, 4, 5], back: [1, 2], createdAt: new Date().toISOString() });
  const { token } = await auth.createSession(user.id, {});
  await auth.deleteUser(user.id);
  assert.equal(auth.findById(user.id), null);
  assert.equal(store.tickets.some((t) => t.userId === user.id), false);
  assert.equal(auth.readSession(token), null);
});

test('注册策略：邀请码与开关', () => {
  const base = auth.meetsRequirements({});
  assert.equal(base.registrationOpen, true);
  assert.equal(base.registrationCode, '');
  assert.equal(base.sessionTtlDays, 30);
  const gated = auth.meetsRequirements({ REGISTRATION_CODE: 'abc' });
  assert.equal(gated.registrationCode, 'abc');
  const closed = auth.meetsRequirements({ REGISTRATION_OPEN: 'false' });
  assert.equal(closed.registrationOpen, false);
});
