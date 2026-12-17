// API 整合測試：真的執行每支 API handler + 真的 SQL（PGlite），不需要 Supabase 帳號。
// 執行：npm run test:api
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { fakeSupabase } from './fake-supabase.js';
import { setDbForTesting } from '../api/_lib/supabase.js';

import createClass from '../api/class/create.js';
import lobby from '../api/class/lobby.js';
import join from '../api/game/join.js';
import leave from '../api/game/leave.js';
import getState from '../api/game/state.js';
import order from '../api/game/order.js';
import dashboard from '../api/teacher/dashboard.js';
import action from '../api/teacher/action.js';
import coach from '../api/coach.js';

let pg;

before(async () => {
  pg = new PGlite();
  // Supabase 內建的角色和 publication，本機要自己建
  await pg.exec('create role anon; create role authenticated; create role service_role; create publication supabase_realtime;');
  for (const file of ['0001_init.sql', '0002_ai_agents.sql', '0003_analyst.sql']) {
    const sql = readFileSync(new URL(`../supabase/migrations/${file}`, import.meta.url), 'utf8')
      .replace('create extension if not exists pgcrypto;', '');
    await pg.exec(sql);
  }
  setDbForTesting(fakeSupabase(pg));
});

/** 模擬 Vercel 的 req/res 呼叫一支 handler */
async function call(handler, { method = 'GET', token, body, query = {} } = {}) {
  const req = { method, body, query, headers: token ? { authorization: `Bearer ${token}` } : {} };
  const res = {
    statusCode: 200,
    headers: {},
    headersSent: false,
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; this.headersSent = true; return this; },
    send(b) { this.body = b; this.headersSent = true; return this; },
  };
  await handler(req, res);
  return { status: res.statusCode, body: res.body, headers: res.headers };
}
const ok = (r) => {
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body;
};
const fails = (r, status, code) => {
  assert.equal(r.status, status, JSON.stringify(r.body));
  assert.equal(r.body.error.code, code);
};

test('老師控節奏（預設）：開班 → 大廳佔位 → 決策 → 結算 → 結果頁 → 下一期 → 結束', async () => {
  const cls = ok(await call(createClass, { method: 'POST', body: { name: '作業管理', groups: 2, totalWeeks: 3 } }));
  assert.equal(cls.groups.length, 2);
  assert.equal(cls.config.pacing, 'teacher');
  const T = cls.teacherToken;

  // 大廳
  let lb = ok(await call(lobby, { query: { code: cls.joinCode.toLowerCase() } }));
  assert.equal(lb.groups.length, 2);
  assert.deepEqual(lb.groups[0].seats, {});
  fails(await call(lobby, { query: { code: 'NOPE00' } }), 404, 'CLASS_NOT_FOUND');

  const g1 = lb.groups[0].gameId;
  const A = ok(await call(join, { method: 'POST', body: { gameId: g1, role: 'retailer', nickname: '小明' } }));
  let B = ok(await call(join, { method: 'POST', body: { gameId: g1, role: 'wholesaler', nickname: '小華' } }));
  fails(await call(join, { method: 'POST', body: { gameId: g1, role: 'retailer', nickname: 'X' } }), 409, 'ROLE_TAKEN');
  fails(await call(join, { method: 'POST', body: { gameId: 'not-a-uuid', nickname: 'X' } }), 404, 'GAME_NOT_FOUND');

  // 放棄位置再換一個角色
  ok(await call(leave, { method: 'POST', token: B.token }));
  fails(await call(getState, { token: B.token }), 401, 'UNAUTHORIZED');
  B = ok(await call(join, { method: 'POST', body: { gameId: g1, role: 'distributor', nickname: '小華' } }));
  lb = ok(await call(lobby, { query: { code: cls.joinCode } }));
  assert.deepEqual(lb.groups[0].seats, { retailer: '小明', distributor: '小華' });

  // 還沒開始不能下單
  fails(await call(order, { method: 'POST', token: A.token, body: { week: 1, order: 4, ship: 4 } }), 409, 'NOT_PLAYING');
  ok(await call(action, { method: 'POST', token: T, body: { action: 'start' } }));
  fails(await call(leave, { method: 'POST', token: A.token }), 409, 'GAME_STARTED');

  // 第 1 期決策畫面
  let s = ok(await call(getState, { token: A.token }));
  assert.equal(s.game.phase, 'decision');
  assert.equal(s.view.inventory, 16);
  assert.equal(s.view.maxShip, 4);
  assert.equal(s.mySubmission, null);

  // 出貨超過上限會被擋
  fails(await call(order, { method: 'POST', token: A.token, body: { week: 1, order: 5, ship: 9 } }), 400, 'INVALID_SHIPMENT');
  fails(await call(order, { method: 'POST', token: A.token, body: { week: 1, order: 5 } }), 400, 'INVALID_SHIPMENT');

  let o = ok(await call(order, { method: 'POST', token: A.token, body: { week: 1, order: 5, ship: 4 } }));
  assert.deepEqual(o.submittedRoles, ['retailer']);
  assert.equal(o.advanced, false); // 老師控節奏：送出不會自動結算
  ok(await call(order, { method: 'POST', token: B.token, body: { week: 1, order: 6, ship: 1 } }));

  s = ok(await call(getState, { token: A.token }));
  assert.deepEqual(s.mySubmission, { order: 5, ship: 4 });

  // 老師後台看得到本期決策
  let dash = ok(await call(dashboard, { token: T }));
  assert.equal(dash.groups[0].allSubmitted, true);
  assert.deepEqual(dash.groups[0].roles[2].pendingOrder, { order: 6, ship: 1 });
  assert.equal(dash.groups[1].allSubmitted, true); // 第二組沒人 = 全部自動

  // 結算
  let r = ok(await call(action, { method: 'POST', token: T, body: { action: 'resolve' } }));
  assert.deepEqual(r.resolved.sort(), [1, 2]);

  // 結果頁
  s = ok(await call(getState, { token: B.token }));
  assert.equal(s.game.phase, 'result');
  assert.equal(s.game.week, 2);
  assert.equal(s.lastResult.week, 1);
  assert.equal(s.lastResult.shipped, 1);
  assert.equal(s.lastResult.backlog, 3);
  assert.equal(s.lastResult.weekCost, 15 * 1 + 3 * 2);
  assert.equal(s.history.length, 1);
  assert.ok(s.history[0].groupWeekCost > s.lastResult.weekCost);
  fails(await call(order, { method: 'POST', token: A.token, body: { week: 2, order: 4, ship: 4 } }), 409, 'NOT_DECISION_PHASE');

  // 下一期；B 沒送出 → 一般結算會略過，強制結算會代下
  ok(await call(action, { method: 'POST', token: T, body: { action: 'nextWeek' } }));
  s = ok(await call(getState, { token: B.token }));
  assert.equal(s.game.phase, 'decision');
  assert.equal(s.view.totalDemand, 3 + s.view.incomingOrder); // 上期欠 3
  fails(await call(order, { method: 'POST', token: A.token, body: { week: 1, order: 4, ship: 4 } }), 409, 'WEEK_MISMATCH');
  ok(await call(order, { method: 'POST', token: A.token, body: { week: 2, order: 4, ship: 4 } }));
  r = ok(await call(action, { method: 'POST', token: T, body: { action: 'resolve' } }));
  assert.deepEqual(r.resolved, [2]);
  assert.deepEqual(r.notReady, [{ groupNo: 1, waitingFor: ['distributor'] }]);
  r = ok(await call(action, { method: 'POST', token: T, body: { action: 'resolve', gameId: g1, force: true } }));
  assert.deepEqual(r.resolved, [1]);
  const src = (await pg.query(`select order_source from round_records where game_id=$1 and week=2 and role='distributor'`, [g1])).rows[0];
  assert.equal(src.order_source, 'timeout');

  // 第 3 期（最後一期）
  ok(await call(action, { method: 'POST', token: T, body: { action: 'nextWeek' } }));
  ok(await call(action, { method: 'POST', token: T, body: { action: 'resolve', force: true } }));
  s = ok(await call(getState, { token: A.token }));
  assert.equal(s.game.status, 'finished');
  assert.equal(s.view.finished, true);
  assert.equal(s.history.length, 3);

  // CSV
  const csv = await call(dashboard, { token: T, query: { format: 'csv' } });
  assert.equal(csv.status, 200);
  assert.match(csv.headers['content-type'], /text\/csv/);
  assert.equal(csv.body.trim().split('\n').length, 1 + 2 * 3 * 4); // 標題 + 2 組 × 3 期 × 4 角色

  // 別班的老師不能操作這班
  const other = ok(await call(createClass, { method: 'POST', body: { name: '別班', groups: 1 } }));
  fails(await call(action, { method: 'POST', token: other.teacherToken, body: { action: 'resolve', gameId: g1 } }), 404, 'GAME_NOT_FOUND');
  fails(await call(dashboard, { token: '00000000-0000-0000-0000-000000000000' }), 401, 'UNAUTHORIZED');
});

test('自動節奏：全組送出就直接結算、直接進下一期決策', async () => {
  const cls = ok(await call(createClass, {
    method: 'POST',
    body: { name: '自學', groups: 1, totalWeeks: 2, pacing: 'auto', manualShipping: false },
  }));
  const A = ok(await call(join, { method: 'POST', body: { code: cls.groups[0].code, nickname: '我' } }));
  assert.equal(A.role, 'retailer'); // 沒指定角色 → 第一個空位
  ok(await call(action, { method: 'POST', token: cls.teacherToken, body: { action: 'start' } }));

  const o = ok(await call(order, { method: 'POST', token: A.token, body: { week: 1, order: 4 } })); // 不用給出貨
  assert.equal(o.advanced, true);
  const s = ok(await call(getState, { token: A.token }));
  assert.equal(s.game.week, 2);
  assert.equal(s.game.phase, 'decision');
  assert.equal(s.lastResult.shipped, 4);
});

test('開班參數檢查', async () => {
  fails(await call(createClass, { method: 'POST', body: { name: '', groups: 1 } }), 400, 'BAD_REQUEST');
  fails(await call(createClass, { method: 'POST', body: { name: 'x', groups: 0 } }), 400, 'BAD_REQUEST');
  fails(await call(createClass, { method: 'POST', body: { name: 'x', groups: 1, pacing: 'fast' } }), 400, 'BAD_CONFIG');
  const r = await call(createClass, { method: 'GET' });
  assert.equal(r.status, 405);
});

test('adapter：API 回傳轉成皓婷元件的欄位', async () => {
  const { toGameViewModel, toLobbyModel, toProfessorModel } = await import('../src/lib/adapters.js');
  const cls = ok(await call(createClass, { method: 'POST', body: { name: 'adapter', groups: 1, totalWeeks: 5 } }));
  const T = cls.teacherToken;
  const lb = ok(await call(lobby, { query: { code: cls.joinCode } }));
  const A = ok(await call(join, { method: 'POST', body: { gameId: lb.groups[0].gameId, role: 'retailer', nickname: '小明' } }));

  const lm = toLobbyModel(ok(await call(lobby, { query: { code: cls.joinCode } })), A);
  assert.deepEqual(lm.groups[0].slots, { retailer: '小明', wholesaler: null, distributor: null, factory: null });
  assert.equal(lm.myRole, 'retailer');

  ok(await call(action, { method: 'POST', token: T, body: { action: 'start' } }));
  let m = toGameViewModel(ok(await call(getState, { token: A.token })));
  assert.equal(m.currentWeek, 1);
  assert.equal(m.phase, 'decision');
  assert.equal(m.inventory, 12);
  assert.equal(m.availableStock, 16);
  assert.deepEqual(m.pipeline, { arrivedNow: 4, arrivingNext: 4, arrivingInTwo: null });
  assert.equal(m.leadTime, 4);
  assert.equal(m.myTotalPenalty, 0);
  assert.equal(m.lastSummary, null);

  ok(await call(order, { method: 'POST', token: A.token, body: { week: 1, order: 6, ship: 2 } }));
  let pm = toProfessorModel(ok(await call(dashboard, { token: T })));
  assert.equal(pm.globalPhase, 'decision');
  assert.equal(pm.allGroupsSubmitted, true);
  assert.equal(pm.groups[0].roleStatuses[0].orderPlaced, 6);
  assert.equal(pm.groups[0].roleStatuses[1].student, '（電腦）');

  ok(await call(action, { method: 'POST', token: T, body: { action: 'resolve' } }));
  m = toGameViewModel(ok(await call(getState, { token: A.token })));
  assert.equal(m.phase, 'result');
  assert.equal(m.currentWeek, 1); // 結果頁顯示剛結算的第 1 期
  assert.equal(m.lastSummary.shippedQty, 2);
  assert.equal(m.lastSummary.newBacklog, 2);
  assert.equal(m.lastSummary.invPenalty, -14);
  assert.equal(m.lastSummary.delayPenalty, -4);
  assert.equal(m.lastSummary.roundMyPenalty, -18);
  assert.equal(m.lastSummary.nextGroupTotal, -(18 + 12 * 3));
  assert.equal(m.history[0].placedOrder, 6);

  pm = toProfessorModel(ok(await call(dashboard, { token: T })));
  assert.equal(pm.globalPhase, 'result');
  assert.equal(pm.currentWeek, 1);
  assert.equal(pm.groups[0].roleStatuses[0].myPenalty, -18);
  assert.equal(pm.groups[0].roleStatuses[0].backlog, 2);
  assert.equal(pm.groups[0].groupPenalty, -54);
});

test('老師結束遊戲、刪除班級資料', async () => {
  const cls = ok(await call(createClass, { method: 'POST', body: { name: '要刪的班', groups: 2, totalWeeks: 5 } }));
  const T = cls.teacherToken;
  const A = ok(await call(join, { method: 'POST', body: { code: cls.groups[0].code, nickname: '甲' } }));
  ok(await call(action, { method: 'POST', token: T, body: { action: 'start' } }));
  ok(await call(order, { method: 'POST', token: A.token, body: { week: 1, order: 4, ship: 4 } }));
  ok(await call(action, { method: 'POST', token: T, body: { action: 'resolve' } }));

  // 結束遊戲：學生不能再送出，但資料還在
  ok(await call(action, { method: 'POST', token: T, body: { action: 'end' } }));
  const s = ok(await call(getState, { token: A.token }));
  assert.equal(s.game.status, 'finished');
  assert.equal(s.history.length, 1);
  fails(await call(order, { method: 'POST', token: A.token, body: { week: 2, order: 4, ship: 4 } }), 409, 'NOT_PLAYING');
  const csv = await call(dashboard, { token: T, query: { format: 'csv' } });
  assert.equal(csv.status, 200);

  // 刪除：代碼錯誤不會刪
  fails(await call(action, { method: 'POST', token: T, body: { action: 'deleteClass', confirm: 'WRONG1' } }), 400, 'CONFIRM_MISMATCH');
  ok(await call(dashboard, { token: T }));

  // 代碼正確 → 全部刪光
  const gameIds = cls.groups.map((g) => g.gameId);
  ok(await call(action, { method: 'POST', token: T, body: { action: 'deleteClass', confirm: cls.joinCode.toLowerCase() } }));
  fails(await call(dashboard, { token: T }), 401, 'UNAUTHORIZED');
  fails(await call(getState, { token: A.token }), 401, 'UNAUTHORIZED');
  fails(await call(lobby, { query: { code: cls.joinCode } }), 404, 'CLASS_NOT_FOUND');
  for (const t of ['games', 'game_states', 'seats', 'orders', 'round_records']) {
    const col = t === 'games' ? 'id' : 'game_id';
    const { rows } = await pg.query(`select count(*)::int as n from ${t} where ${col} = any($1)`, [gameIds]);
    assert.equal(rows[0].n, 0, `${t} 應該清空`);
  }
});

// ───────────────────────── AI Agent ─────────────────────────

test('AI 設定：開班選 AI 隊友風格與 A/B 分組，開始前可改、開始後鎖住', async () => {
  fails(await call(createClass, { method: 'POST', body: { name: 'x', groups: 1, agentStyle: 'genius' } }), 400, 'BAD_CONFIG');
  const cls = ok(await call(createClass, {
    method: 'POST', body: { name: 'A/B 實驗', groups: 4, totalWeeks: 3, agentStyle: 'panic', coachMode: 'ab' },
  }));
  assert.equal(cls.config.agentStyle, 'panic');
  assert.deepEqual(cls.groups.map((g) => g.coachEnabled), [true, false, true, false]);
  const T = cls.teacherToken;

  let dash = ok(await call(dashboard, { token: T }));
  assert.equal(dash.class.agentStyle, 'panic');
  assert.equal(dash.class.canConfigure, true);

  const r = ok(await call(action, { method: 'POST', token: T, body: { action: 'configure', agentStyle: 'rational', coachMode: 'off' } }));
  assert.deepEqual(r, { ok: true, agentStyle: 'rational', coachMode: 'off' });
  dash = ok(await call(dashboard, { token: T }));
  assert.deepEqual(dash.groups.map((g) => g.coachEnabled), [false, false, false, false]);
  fails(await call(action, { method: 'POST', token: T, body: { action: 'configure', coachMode: 'maybe' } }), 400, 'BAD_CONFIG');

  ok(await call(action, { method: 'POST', token: T, body: { action: 'start' } }));
  fails(await call(action, { method: 'POST', token: T, body: { action: 'configure', coachMode: 'on' } }), 409, 'ALREADY_STARTED');
  assert.equal(ok(await call(dashboard, { token: T })).class.canConfigure, false);
});

/** 開一班、一位零售商入座、開始；回傳老師與學生 token */
async function setupCoachGame(extra = {}) {
  const cls = ok(await call(createClass, { method: 'POST', body: { name: 'Coach', groups: 2, totalWeeks: 6, coachMode: 'ab', ...extra } }));
  const lb = ok(await call(lobby, { query: { code: cls.joinCode } }));
  const A = ok(await call(join, { method: 'POST', body: { gameId: lb.groups[0].gameId, role: 'retailer', nickname: '小明' } }));
  const B = ok(await call(join, { method: 'POST', body: { gameId: lb.groups[1].gameId, role: 'retailer', nickname: '小華' } }));
  ok(await call(action, { method: 'POST', token: cls.teacherToken, body: { action: 'start' } }));
  return { T: cls.teacherToken, A: A.token, B: B.token };
}
const playWeek = async (T, token, week, decisionMs) => {
  ok(await call(order, { method: 'POST', token, body: { week, order: 4, ship: 4, decisionMs } }));
  ok(await call(action, { method: 'POST', token: T, body: { action: 'resolve', force: true } }));
};
const askCoach = (token, body) => call(coach, { method: 'POST', token, body });

test('Coach：沒有 API key 時用範本提問；有訊號才問、隔一期才再問、回答可修改、結束後回顧', async () => {
  const saved = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  try {
    const { T, A, B } = await setupCoachGame();

    // 結算前問：還沒有任何一期結果
    assert.equal(ok(await askCoach(A, { action: 'question' })).question, null);

    // 第 1 期 1 秒就送出 → 「作答太快」訊號
    ok(await call(order, { method: 'POST', token: B, body: { week: 1, order: 4, ship: 4, decisionMs: 900 } }));
    await playWeek(T, A, 1, 1000);
    const q1 = ok(await askCoach(A, { action: 'question' }));
    assert.equal(q1.enabled, true);
    assert.equal(q1.week, 1);
    assert.equal(q1.question.signal, 'TOO_FAST');
    assert.match(q1.question.content, /[？?]$/);
    assert.equal(q1.answer, null);
    // 重複呼叫拿到同一題，不會重新生成
    assert.deepEqual(ok(await askCoach(A, { action: 'question' })).question, q1.question);

    // 對照組（雙號組）沒有教練
    assert.deepEqual(ok(await askCoach(B, { action: 'question' })), { enabled: false, question: null });

    // 回答、修改回答
    fails(await askCoach(A, { action: 'answer', week: 1, text: '  ' }), 400, 'BAD_REQUEST');
    fails(await askCoach(A, { action: 'answer', week: 3, text: '嗯' }), 404, 'NO_QUESTION');
    ok(await askCoach(A, { action: 'answer', week: 1, text: '我覺得一直訂 4 箱就夠了' }));
    ok(await askCoach(A, { action: 'answer', week: 1, text: '我想維持跟需求一樣的量' }));
    assert.equal(ok(await askCoach(A, { action: 'question' })).answer, '我想維持跟需求一樣的量');

    // 第 2 期又很快，但上一期剛問過 → 休息一期
    ok(await call(action, { method: 'POST', token: T, body: { action: 'nextWeek' } }));
    await playWeek(T, A, 2, 800);
    const q2 = ok(await askCoach(A, { action: 'question' }));
    assert.equal(q2.week, 2);
    assert.equal(q2.question, null);

    // 結束前不能拿回顧
    fails(await askCoach(A, { action: 'debrief' }), 409, 'NOT_FINISHED');
    ok(await call(action, { method: 'POST', token: T, body: { action: 'end' } }));
    const d = ok(await askCoach(A, { action: 'debrief' }));
    assert.match(d.debrief, /我想維持跟需求一樣的量/); // 回顧引用學生自己說過的話
    assert.equal(ok(await askCoach(A, { action: 'debrief' })).debrief, d.debrief);

    // 老師後台：決策耗時、教練對話、CSV
    const dash = ok(await call(dashboard, { token: T }));
    const g1 = dash.groups[0];
    assert.equal(g1.records.find((r) => r.week === 1 && r.role === 'retailer').decisionMs, 1000);
    assert.equal(g1.records.find((r) => r.week === 1 && r.role === 'wholesaler').decisionMs, null); // AI 隊友
    assert.deepEqual(g1.coachMessages.map((m) => m.kind), ['question', 'answer', 'debrief']);
    assert.equal(g1.coachMessages[0].model, 'template');
    assert.equal(g1.coachMessages[0].promptVersion, 'coach-v2');

    const csv = await call(dashboard, { token: T, query: { format: 'coach' } });
    assert.match(csv.headers['content-disposition'], /beer-game-coach-/);
    assert.match(csv.body, /TOO_FAST/);
    const records = await call(dashboard, { token: T, query: { format: 'csv' } });
    assert.match(records.body.split('\n')[0], /coachEnabled.*decisionMs$/);
  } finally {
    if (saved !== undefined) process.env.ANTHROPIC_API_KEY = saved;
  }
});

test('Coach：Claude 回答違反紅線就重試，兩次都違反改用範本', async () => {
  const saved = { key: process.env.ANTHROPIC_API_KEY, fetch: globalThis.fetch };
  process.env.ANTHROPIC_API_KEY = 'test-key';
  const calls = [];
  let replies = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body), headers: init.headers });
    const text = replies.shift();
    return { ok: true, json: async () => ({ content: [{ type: 'text', text }] }) };
  };
  try {
    // 第一組：第一次給建議（違規），第二次是合格的問句
    let g = await setupCoachGame({ coachMode: 'on' });
    replies = ['{"question":"建議你下期訂 4 箱就好。"}', '{"question":"你只花了 1 秒就決定訂 4 箱，當時你看了哪些數字？"}'];
    await playWeek(g.T, g.A, 1, 1000);
    let q = ok(await askCoach(g.A, { action: 'question' }));
    assert.equal(q.question.content, '你只花了 1 秒就決定訂 4 箱，當時你看了哪些數字？');
    assert.equal(calls.length, 2);
    assert.equal(calls[0].url, 'https://api.anthropic.com/v1/messages');
    assert.equal(calls[0].headers['x-api-key'], 'test-key');
    assert.equal(calls[0].body.model, 'claude-sonnet-5-5');
    assert.match(calls[0].body.messages[0].content, /決策時間過短/);
    let dash = ok(await call(dashboard, { token: g.T }));
    assert.equal(dash.groups[0].coachMessages[0].model, 'claude-sonnet-5-5');

    // 第二組：兩次都違規 → 範本
    calls.length = 0;
    g = await setupCoachGame({ coachMode: 'on' });
    replies = ['你應該少訂一點。', '答案是 4 箱。'];
    await playWeek(g.T, g.A, 1, 1000);
    q = ok(await askCoach(g.A, { action: 'question' }));
    assert.equal(calls.length, 2);
    assert.equal(q.question.signal, 'TOO_FAST');
    dash = ok(await call(dashboard, { token: g.T }));
    assert.equal(dash.groups[0].coachMessages[0].model, 'template');
  } finally {
    globalThis.fetch = saved.fetch;
    if (saved.key === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = saved.key;
  }
});

test('AI 隊友：沒人坐的角色依班級設定的風格下單', async () => {
  const cls = ok(await call(createClass, { method: 'POST', body: { name: '恐慌', groups: 1, totalWeeks: 10, agentStyle: 'panic' } }));
  const T = cls.teacherToken;
  ok(await call(action, { method: 'POST', token: T, body: { action: 'start' } }));
  for (let w = 1; w <= 10; w++) {
    ok(await call(action, { method: 'POST', token: T, body: { action: 'resolve' } }));
    if (w < 10) ok(await call(action, { method: 'POST', token: T, body: { action: 'nextWeek' } }));
  }
  const dash = ok(await call(dashboard, { token: T }));
  const orders = dash.groups[0].records.filter((r) => r.role === 'retailer').map((r) => r.order);
  assert.equal(orders.length, 10);
  assert.equal(orders.slice(0, 4).every((q) => q === 4), true); // 需求穩定時不亂訂
  assert.ok(Math.max(...orders) > 8, `需求跳升後恐慌型會超量訂貨：${orders}`);
  assert.equal(dash.groups[0].records[0].orderSource, 'auto');
});

test('Coach：英文介面用英文出題與回顧', async () => {
  const saved = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  try {
    const { T, A } = await setupCoachGame({ coachMode: 'on' });
    await playWeek(T, A, 1, 1000);
    const q = ok(await askCoach(A, { action: 'question', lang: 'en' }));
    assert.match(q.question.content, /seconds.*\?$/);
    ok(await askCoach(A, { action: 'answer', week: 1, text: 'I just matched demand' }));
    ok(await call(action, { method: 'POST', token: T, body: { action: 'end' } }));
    const d = ok(await askCoach(A, { action: 'debrief', lang: 'en' }));
    assert.match(d.debrief, /you told me: "I just matched demand"/);
  } finally {
    if (saved !== undefined) process.env.ANTHROPIC_API_KEY = saved;
  }
});

test('教授主控台：累計存貨失分＋累計欠貨失分 = 累計總失分', async () => {
  const { toProfessorModel } = await import('../src/lib/adapters.js');
  const cls = ok(await call(createClass, { method: 'POST', body: { name: '累計', groups: 2, totalWeeks: 8 } }));
  const T = cls.teacherToken;
  ok(await call(action, { method: 'POST', token: T, body: { action: 'start' } }));
  for (let w = 1; w <= 7; w++) {
    ok(await call(action, { method: 'POST', token: T, body: { action: 'resolve' } }));
    ok(await call(action, { method: 'POST', token: T, body: { action: 'nextWeek' } }));
  }
  const model = toProfessorModel(ok(await call(dashboard, { token: T })));
  for (const g of model.groups) {
    const inv = g.roleStatuses.reduce((a, r) => a + r.cumulativeInvPenalty, 0);
    const delay = g.roleStatuses.reduce((a, r) => a + r.cumulativeDelayPenalty, 0);
    assert.equal(inv + delay, g.groupPenalty);
    for (const r of g.roleStatuses) assert.equal(r.cumulativeInvPenalty + r.cumulativeDelayPenalty, r.myPenalty);
  }
});

// ───────────────────────── Analyst Agent ─────────────────────────

/** 開兩組、第 1 組零售商是真人（中途暴增訂單），跑 weeks 期 */
async function setupPlayedClass(weeks = 10) {
  const cls = ok(await call(createClass, { method: 'POST', body: { name: '分析', groups: 2, totalWeeks: 12, coachMode: 'ab' } }));
  const T = cls.teacherToken;
  const lb = ok(await call(lobby, { query: { code: cls.joinCode } }));
  const S = ok(await call(join, { method: 'POST', body: { gameId: lb.groups[0].gameId, role: 'retailer', nickname: 'B12345678' } }));
  ok(await call(action, { method: 'POST', token: T, body: { action: 'start' } }));
  for (let w = 1; w <= weeks; w++) {
    const st = ok(await call(getState, { token: S.token }));
    const q = w >= 5 ? 20 : 4; // 需求一變就狂訂
    ok(await call(order, { method: 'POST', token: S.token, body: { week: w, order: q, ship: st.view.maxShip, decisionMs: 2000 } }));
    ok(await call(action, { method: 'POST', token: T, body: { action: 'resolve', force: true } }));
    if (w < weeks) ok(await call(action, { method: 'POST', token: T, body: { action: 'nextWeek' } }));
  }
  return { T };
}

test('Analyst：沒資料不能分析；有資料時用範本報告、指標與 CSV 正確', async () => {
  const saved = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  try {
    const empty = ok(await call(createClass, { method: 'POST', body: { name: '空', groups: 1 } }));
    fails(await call(action, { method: 'POST', token: empty.teacherToken, body: { action: 'analyze' } }), 409, 'NO_DATA');
    assert.equal(ok(await call(dashboard, { token: empty.teacherToken, query: { format: 'analysis' } })).report, null);

    const { T } = await setupPlayedClass(10);
    const out = ok(await call(action, { method: 'POST', token: T, body: { action: 'analyze' } }));
    assert.equal(out.report.model, 'template');
    assert.match(out.report.content, /^## 全班重點/);
    assert.match(out.report.content, /## 建議的課後討論問題/);

    const { metrics, report } = ok(await call(dashboard, { token: T, query: { format: 'analysis' } }));
    assert.equal(report.content, out.report.content);
    assert.equal(report.week, 10);
    assert.equal(metrics.summary.groups, 2);
    assert.equal(metrics.summary.humanPlayers, 1);
    const me = metrics.groups[0].analysis.roles[0];
    assert.equal(me.human, true);
    assert.equal(me.peakOrder, 20);
    assert.ok(me.bullwhip > 1);
    assert.equal(me.avgDecisionSec, 2);
    assert.equal(metrics.groups[1].analysis.roles.some((r) => r.human), false);

    const csv = await call(dashboard, { token: T, query: { format: 'metrics' } });
    const [header, first] = csv.body.replace(/^﻿/, '').split('\n');
    assert.match(header, /^group,coachEnabled,role,human,nickname,.*beta/);
    assert.match(first, /^1,true,retailer,true,B12345678,/);
  } finally {
    if (saved !== undefined) process.env.ANTHROPIC_API_KEY = saved;
  }
});

test('Analyst：Claude 寫報告時拿不到學生暱稱；格式不對就重試', async () => {
  const saved = { key: process.env.ANTHROPIC_API_KEY, fetch: globalThis.fetch };
  process.env.ANTHROPIC_API_KEY = 'test-key';
  const bodies = [];
  const replies = ['好的，這是報告：沒有段落標題。', '## 全班重點\n- 第 1 組零售商在第 5 期後大量訂貨。\n## 值得在課堂上討論的組別\n- 第 1 組。\n## 需要個別關心的學生\n- 第 1 組的零售商。\n## AI 教練的使用情況\n- 本場教練提問不多。\n## 建議的課後討論問題\n- 為什麼？'];
  globalThis.fetch = async (_url, init) => {
    bodies.push(init.body);
    return { ok: true, json: async () => ({ content: [{ type: 'text', text: replies.shift() }] }) };
  };
  try {
    const { T } = await setupPlayedClass(8);
    const out = ok(await call(action, { method: 'POST', token: T, body: { action: 'analyze', lang: 'en' } }));
    assert.equal(bodies.length, 2);
    assert.equal(out.report.model, 'claude-sonnet-5-5');
    assert.equal(out.report.lang, 'en');
    assert.ok(!bodies.some((b) => b.includes('B12345678')), '暱稱不可送給模型');
    assert.match(JSON.parse(bodies[0]).messages[0].content, /請用英文/);
  } finally {
    globalThis.fetch = saved.fetch;
    if (saved.key === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = saved.key;
  }
});

test('Coach：回顧被字數上限截斷就重試；舊的截斷回顧會自動重新產生', async () => {
  const saved = { key: process.env.ANTHROPIC_API_KEY, fetch: globalThis.fetch };
  process.env.ANTHROPIC_API_KEY = 'test-key';
  let replies = [];
  globalThis.fetch = async () => {
    const [text, stop_reason = 'end_turn'] = replies.shift();
    return { ok: true, json: async () => ({ content: [{ type: 'text', text }], stop_reason }) };
  };
  const good = '第 3 期你預測第 7 期手上會有 9 箱，實際期末是 2 箱、沒有欠貨。你覺得中間是哪一個變化讓結果和預期不一樣？';
  try {
    const { T, A } = await setupCoachGame({ coachMode: 'on' });
    replies = [['{"question":"你只花了 1 秒就決定訂 4 箱，當時你看了哪些數字？"}']];
    await playWeek(T, A, 1, 1000);
    ok(await askCoach(A, { action: 'question' }));
    ok(await call(action, { method: 'POST', token: T, body: { action: 'end' } }));

    // 第一次被截斷（JSON 沒收尾），第二次正常
    replies = [['{"debrief": "第 3 期你預測第 7 期手上會有「9」箱，實際期末是 2 箱、沒有欠貨，差了 7 箱。中間的變化是', 'max_tokens'], [JSON.stringify({ debrief: good })]];
    assert.equal(ok(await askCoach(A, { action: 'debrief' })).debrief, good);

    // 就算沒標 max_tokens，殘缺的 JSON 也不會被當成回顧
    const mine = (await pg.query(`select game_id from coach_messages where kind = 'debrief' and content = $1`, [good])).rows[0].game_id;
    await pg.query(`update coach_messages set content = '{"debrief": "寫到一半' where kind = 'debrief' and game_id = $1`, [mine]);
    replies = [['{"debrief": "又沒收尾'], [JSON.stringify({ debrief: good })]];
    assert.equal(ok(await askCoach(A, { action: 'debrief' })).debrief, good);
    const { rows } = await pg.query(`select count(*)::int as n from coach_messages where kind = 'debrief' and game_id = $1`, [mine]);
    assert.equal(rows[0].n, 1);
  } finally {
    globalThis.fetch = saved.fetch;
    if (saved.key === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = saved.key;
  }
});
