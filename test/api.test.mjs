import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

async function startServer() {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'superlotto-api-'));
  const port = await freePort();
  let logs = '';
  const child = spawn(process.execPath, ['server/index.mjs'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: String(port),
      DATA_DIR: dataDir,
      SYNC_ENABLED: 'false',
      REGISTRATION_OPEN: 'true',
      REGISTRATION_CODE: '',
      TRUST_PROXY: 'false',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (d) => (logs += d));
  child.stderr.on('data', (d) => (logs += d));

  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 80; i += 1) {
    try {
      const res = await fetch(`${base}/api/health`);
      if (res.ok) return { child, base, dataDir, logs: () => logs };
    } catch {
      /* 还没起来 */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  child.kill('SIGKILL');
  throw new Error(`服务启动失败：\n${logs}`);
}

function makeClient(base) {
  const client = {
    cookie: '',
    async request(pathname, { method = 'GET', body, headers = {}, rawBody } = {}) {
      const h = { ...headers };
      if (client.cookie) h.cookie = client.cookie;
      let payload;
      if (rawBody !== undefined) {
        payload = rawBody;
      } else if (body !== undefined) {
        h['content-type'] = h['content-type'] || 'application/json';
        payload = JSON.stringify(body);
      } else if (method !== 'GET' && method !== 'HEAD' && !('content-type' in h)) {
        h['content-type'] = 'application/json';
      }
      const res = await fetch(base + pathname, { method, headers: h, body: payload });
      const setCookie = res.headers.get('set-cookie');
      if (setCookie) client.cookie = setCookie.split(';')[0];
      const type = res.headers.get('content-type') || '';
      const data = type.includes('json') ? await res.json() : await res.text();
      return { status: res.status, data, headers: res.headers };
    },
    get(pathname) {
      return client.request(pathname);
    },
    post(pathname, body = {}) {
      return client.request(pathname, { method: 'POST', body });
    },
    del(pathname) {
      return client.request(pathname, { method: 'DELETE' });
    },
  };
  return client;
}

test('HTTP API：登录墙、JSON 校验、账号隔离、管理员、验票、导出与预测幂等', async () => {
  const { child, base, dataDir, logs } = await startServer();
  try {
    const anon = makeClient(base);
    const admin = makeClient(base);
    const bob = makeClient(base);

    // 健康检查公开；其它接口需要登录
    const health = await anon.get('/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.data.ok, true);
    assert.ok(health.data.draws > 1000, '应已从内置种子初始化');
    assert.equal((await anon.get('/api/overview')).status, 401);

    // 所有写操作（含登录/注册）必须带 application/json，否则 415
    const formRes = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'username=admin01&password=secret123',
    });
    assert.equal(formRes.status, 415);
    const noType = await fetch(`${base}/api/auth/register`, { method: 'POST', body: '{}' });
    assert.equal(noType.status, 415);

    // 第一个注册用户成为管理员
    const regAdmin = await admin.post('/api/auth/register', { username: 'admin01', password: 'secret123' });
    assert.equal(regAdmin.status, 200);
    assert.equal(regAdmin.data.user.role, 'admin');
    assert.equal(regAdmin.data.firstUser, true);
    assert.ok(admin.cookie.startsWith('sl_sid='));

    const me = await admin.get('/api/auth/me');
    assert.equal(me.data.user.username, 'admin01');
    const overview = await admin.get('/api/overview');
    assert.equal(overview.status, 200);
    assert.ok(overview.data.latest?.front?.length === 5);
    assert.ok(overview.data.nextDraw?.issue);
    assert.deepEqual(
      overview.data.games.map((g) => g.key),
      ['ssq', 'dlt'],
      '彩种菜单顺序：双色球在前'
    );
    assert.equal(overview.data.sync.enabled, false, '测试环境关闭后台自动同步');
    assert.equal(overview.data.sync.mode, 'disabled');
    assert.equal(overview.data.sync.dailyAt, '00:00');

    // 第二个用户为普通账号
    const regBob = await bob.post('/api/auth/register', { username: 'bob', password: 'bobpass1' });
    assert.equal(regBob.status, 200);
    assert.equal(regBob.data.user.role, 'user');
    assert.equal(regBob.data.firstUser, false);
    const bobId = regBob.data.user.id;

    // 管理员接口隔离
    assert.equal((await admin.get('/api/admin/users')).status, 200);
    assert.equal((await bob.get('/api/admin/users')).status, 403);
    assert.equal((await bob.post('/api/sync', { full: true })).status, 403, '普通账号不能全量回补历史数据');
    assert.equal((await bob.get('/api/admin/backup')).status, 403, '普通账号不能下载备份');

    // 生成接口：合法与非法筛选
    const gen = await admin.post('/api/generate', { strategy: 'random', count: 2, window: 100 });
    assert.equal(gen.status, 200);
    assert.equal(gen.data.tickets.length, 2);
    assert.equal(gen.data.totalCost, 4);
    const badGen = await admin.post('/api/generate', {
      strategy: 'custom',
      count: 1,
      filters: { mustFront: [1], excludeFront: [1] },
    });
    assert.equal(badGen.status, 400);
    assert.match(badGen.data.error, /同时排除和必含/);

    // 验票接口：用最新一期开奖号码反验自身应中一等奖
    const latest = overview.data.latest;
    const evalRes = await admin.post('/api/evaluate', {
      issue: latest.issue,
      items: [{ front: latest.front, back: latest.back, append: false, multiple: 1 }],
    });
    assert.equal(evalRes.status, 200);
    assert.equal(evalRes.data.items[0].result.won, true);
    assert.equal(evalRes.data.items[0].result.level, 1);

    // 号码保存、隔离、去重、删除（DELETE 也要带 JSON content-type）
    const saved = await bob.post('/api/tickets', {
      front: [1, 2, 3, 4, 5],
      back: [1, 2],
      issue: '999999',
      append: false,
      multiple: 1,
    });
    assert.equal(saved.status, 200);
    const ticketId = saved.data.ticket.id;
    assert.equal((await bob.post('/api/tickets', { front: [1, 2, 3, 4, 5], back: [1, 2], issue: '999999' })).status, 409);
    assert.equal((await bob.get('/api/tickets')).data.items.length, 1);
    assert.equal((await admin.get('/api/tickets')).data.items.length, 0, '账号之间号码隔离');

    // 修改自己的号码：备注 / 追加 / 倍数；他人不可改；非法倍数被拒绝
    const patched = await bob.request(`/api/tickets/${ticketId}`, {
      method: 'PATCH',
      body: { note: '彩票站机选', append: true, multiple: 2 },
    });
    assert.equal(patched.status, 200);
    assert.equal(patched.data.ticket.note, '彩票站机选');
    assert.equal(patched.data.ticket.append, true);
    assert.equal(patched.data.ticket.multiple, 2);
    assert.equal(patched.data.ticket.cost, 6);
    assert.equal(patched.data.ticket.pending, true);
    assert.equal(
      (await admin.request(`/api/tickets/${ticketId}`, { method: 'PATCH', body: { note: 'x' } })).status,
      403
    );
    assert.equal(
      (await bob.request(`/api/tickets/${ticketId}`, { method: 'PATCH', body: { multiple: 0 } })).status,
      400
    );

    // 状态筛选：待开奖
    const pendingList = await bob.get('/api/tickets?status=pending');
    assert.equal(pendingList.status, 200);
    assert.equal(pendingList.data.items.length, 1);
    assert.equal(pendingList.data.items[0].id, ticketId);

    assert.equal((await bob.del(`/api/tickets/${ticketId}`)).status, 200);
    assert.equal((await bob.get('/api/tickets')).data.items.length, 0);

    // 保存一注已开奖且中一等奖的号码，以及一注必不中奖的号码
    const winning = await bob.post('/api/tickets', {
      front: latest.front,
      back: latest.back,
      issue: latest.issue,
      append: false,
      multiple: 1,
    });
    assert.equal(winning.status, 200);
    const frontSet = new Set(latest.front);
    const backSet = new Set(latest.back);
    const losingFront = Array.from({ length: 35 }, (_, i) => i + 1).filter((n) => !frontSet.has(n)).slice(0, 5);
    const losingBack = Array.from({ length: 12 }, (_, i) => i + 1).filter((n) => !backSet.has(n)).slice(0, 2);
    const losing = await bob.post('/api/tickets', {
      front: losingFront,
      back: losingBack,
      issue: latest.issue,
    });
    assert.equal(losing.status, 200);

    const wonList = await bob.get('/api/tickets?status=won');
    assert.equal(wonList.data.items.length, 1);
    assert.equal(wonList.data.items[0].id, winning.data.ticket.id);
    assert.equal(wonList.data.items[0].result.won, true);
    const lostList = await bob.get('/api/tickets?status=lost');
    assert.equal(lostList.data.items.length, 1);
    assert.equal(lostList.data.items[0].id, losing.data.ticket.id);
    assert.equal(lostList.data.items[0].result.won, false);
    assert.equal((await bob.get(`/api/tickets?issue=${latest.issue}&status=won`)).data.items.length, 1);
    assert.equal((await bob.get('/api/tickets?status=pending')).data.items.length, 0);

    // 验证个人汇总与 CSV 导出
    const summary = await bob.get('/api/me/summary');
    assert.equal(summary.status, 200);
    assert.ok(summary.data.summary.won > 0);
    assert.ok(summary.data.summary.winCount >= 1);
    const csv = await bob.get('/api/me/export.csv');
    assert.equal(csv.status, 200);
    assert.match(csv.data, /期号,开奖日期,前区,后区/);
    assert.ok(csv.data.includes(latest.issue));

    // 管理员：重置密码会踢掉旧会话；升降角色；不能删自己；删号清理
    const reset = await admin.post(`/api/admin/users/${bobId}/reset`, {});
    assert.equal(reset.status, 200);
    assert.ok(reset.data.password.length >= 6);
    assert.equal((await bob.get('/api/tickets')).status, 401, '重置密码后旧会话失效');
    const relogin = await bob.post('/api/auth/login', { username: 'bob', password: reset.data.password });
    assert.equal(relogin.status, 200);
    assert.equal((await admin.post(`/api/admin/users/${bobId}/role`, { role: 'admin' })).status, 200);
    assert.equal((await bob.get('/api/admin/users')).status, 200);
    assert.equal((await admin.post(`/api/admin/users/${bobId}/role`, { role: 'user' })).status, 200);
    assert.equal((await admin.del(`/api/admin/users/${regAdmin.data.user.id || me.data.user.id}`)).status, 400);
    assert.equal((await admin.del(`/api/admin/users/${bobId}`)).status, 200);
    assert.equal((await bob.get('/api/tickets')).status, 401);

    // 预测：并发触发也只为同一期冻结一条
    const preds = await admin.get('/api/predictions');
    assert.equal(preds.status, 200);
    assert.ok(preds.data.items.length >= 1);
    const [run1, run2] = await Promise.all([
      admin.post('/api/predictions/run', {}),
      admin.post('/api/predictions/run', {}),
    ]);
    assert.equal(run1.status, 200);
    assert.equal(run2.status, 200);
    const stored = JSON.parse(await readFile(path.join(dataDir, 'predictions.json'), 'utf8'));
    assert.equal(new Set(stored.map((p) => p.issue)).size, stored.length, '同一期不能重复冻结');

    // 管理员备份：导出 JSON（不含会话），恢复覆盖并校验非法文件
    const backup = await admin.get('/api/admin/backup');
    assert.equal(backup.status, 200);
    assert.equal(backup.data.format, 'superlotto-backup');
    assert.equal(backup.data.formatVersion, 1);
    assert.equal(backup.data.data.draws.length, health.data.draws);
    assert.ok(Array.isArray(backup.data.data.ssqDraws) && backup.data.data.ssqDraws.length > 1000, '备份包含双色球开奖');
    assert.ok(backup.data.data.users.length >= 1);
    assert.equal('sessions' in backup.data.data, false, '备份不应包含会话');
    assert.equal(backup.data.data.tickets.length, 0);

    const marker = await admin.post('/api/tickets', {
      front: [1, 2, 3, 4, 5],
      back: [3, 4],
      issue: '888888',
    });
    assert.equal(marker.status, 200);
    assert.equal((await admin.get('/api/tickets')).data.items.length, 1);

    const badRestore = await admin.post('/api/admin/restore', { format: 'wrong' });
    assert.equal(badRestore.status, 400);
    const broken = structuredClone(backup.data);
    broken.data.draws[0].f = [1, 2, 3];
    const brokenRestore = await admin.post('/api/admin/restore', broken);
    assert.equal(brokenRestore.status, 400);
    assert.match(brokenRestore.data.error, /开奖记录/);

    const brokenSsq = structuredClone(backup.data);
    brokenSsq.data.ssqDraws[0].b = [1, 2];
    const brokenSsqRestore = await admin.post('/api/admin/restore', brokenSsq);
    assert.equal(brokenSsqRestore.status, 400);
    assert.match(brokenSsqRestore.data.error, /双色球开奖记录/);

    const restored = await admin.post('/api/admin/restore', backup.data);
    assert.equal(restored.status, 200);
    assert.equal(restored.data.restored.draws, health.data.draws);
    assert.equal(restored.data.restored.ssqDraws, backup.data.data.ssqDraws.length);
    assert.equal(restored.data.restored.users, backup.data.data.users.length);
    assert.equal(restored.data.restored.tickets, 0);
    assert.equal((await admin.get('/api/tickets')).data.items.length, 0, '恢复后标记号码应被覆盖掉');
    assert.equal((await admin.get('/api/auth/me')).data.user.username, 'admin01', '恢复后管理员会话保留');

    // 双色球：概览 / 选号 / 验票 / 我的号码（按彩种隔离）/ 导出 / 预测
    const ssqOverview = await admin.get('/api/overview?game=ssq');
    assert.equal(ssqOverview.status, 200);
    assert.equal(ssqOverview.data.game.key, 'ssq');
    assert.equal(ssqOverview.data.latest.front.length, 6);
    assert.equal(ssqOverview.data.latest.back.length, 1);
    assert.equal(ssqOverview.data.games.length, 2);

    const ssqGen = await admin.post('/api/generate?game=ssq', { strategy: 'random', count: 2, window: 100 });
    assert.equal(ssqGen.status, 200);
    assert.equal(ssqGen.data.tickets.length, 2);
    assert.equal(ssqGen.data.totalCost, 4);
    assert.equal(ssqGen.data.tickets[0].front.length, 6);
    assert.equal(ssqGen.data.tickets[0].back.length, 1);

    const ssqLatest = ssqOverview.data.latest;
    const ssqEval = await admin.post('/api/evaluate?game=ssq', {
      issue: ssqLatest.issue,
      items: [{ front: ssqLatest.front, back: ssqLatest.back, multiple: 2 }],
    });
    assert.equal(ssqEval.status, 200);
    assert.equal(ssqEval.data.items[0].result.won, true);
    assert.equal(ssqEval.data.items[0].result.level, 1);
    assert.equal(
      ssqEval.data.items[0].result.amount,
      ssqLatest.prizes.find((p) => p.name === '一等奖').amount * 2
    );

    const ssqSaved = await admin.post('/api/tickets?game=ssq', {
      front: ssqLatest.front,
      back: ssqLatest.back,
      issue: ssqLatest.issue,
    });
    assert.equal(ssqSaved.status, 200);
    assert.equal(ssqSaved.data.ticket.game, 'ssq');
    assert.equal((await admin.post('/api/tickets?game=ssq', { front: ssqLatest.front, back: ssqLatest.back, issue: ssqLatest.issue })).status, 409);
    assert.equal((await admin.get('/api/tickets?game=ssq')).data.items.length, 1);
    assert.equal((await admin.get('/api/tickets')).data.items.length, 0, '号码按彩种隔离');

    const ssqCsv = await admin.get('/api/me/export.csv?game=ssq');
    assert.match(ssqCsv.data, /期号,开奖日期,红球,蓝球/);

    const ssqPred = await admin.get('/api/predictions?game=ssq');
    assert.equal(ssqPred.status, 200);
    assert.equal(ssqPred.data.game, 'ssq');
    assert.ok(ssqPred.data.items.length >= 1);
    assert.equal(ssqPred.data.items[0].front.length, 6);
    assert.equal(ssqPred.data.items[0].back.length, 1);

    const ssqRulesRes = await admin.get('/api/rules?game=ssq');
    assert.equal(ssqRulesRes.status, 200);
    assert.equal(ssqRulesRes.data.rules.totalCombos, 17721088);

    // 退出登录
    assert.equal((await admin.post('/api/auth/logout', {})).status, 200);
    assert.equal((await admin.get('/api/overview')).status, 401);
  } catch (err) {
    console.error('--- server logs ---\n' + logs());
    throw err;
  } finally {
    child.kill('SIGKILL');
  }
});
