// Player Agent 風格、Coach 訊號偵測、紅線檢查的單元測試
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ROLES, makeConfig, createInitialState, advanceRound, getPlayerView, chainCost,
  simulate, agentOrder, AGENT_STYLES, detectSignal, violatesRedLine, coachEnabledFor,
} from './index.js';
import { isValidQuestion } from './redline.js';
import { templateQuestion } from '../../prompts/coach.js';

test('三種 AI 隊友在穩定需求下都維持訂 4 箱（不會自己製造波動）', () => {
  for (const style of Object.keys(AGENT_STYLES)) {
    const { records } = simulate(makeConfig({ totalWeeks: 12, demand: Array(12).fill(4) }), (v) => agentOrder(v, style));
    assert.deepEqual([...new Set(records.map((r) => r.order))], [4], style);
  }
});

test('需求跳升時：理性型 < 一般型 < 恐慌型（整條供應鏈成本）', () => {
  const cost = (style) => chainCost(simulate(makeConfig({ totalWeeks: 36 }), (v) => agentOrder(v, style)).state);
  const [r, t, p] = ['rational', 'typical', 'panic'].map(cost);
  assert.ok(r < t && t < p, `成本應遞增：${r} < ${t} < ${p}`);
});

test('未知風格退回理性型', () => {
  const v = getPlayerView(createInitialState(makeConfig()), 'wholesaler');
  assert.equal(agentOrder(v, 'nope'), agentOrder(v, 'rational'));
});

test('A/B 模式：單號組啟用 Coach', () => {
  assert.deepEqual([1, 2, 3, 4].map((g) => coachEnabledFor('ab', g)), [true, false, true, false]);
  assert.equal(coachEnabledFor('on', 2), true);
  assert.equal(coachEnabledFor('off', 1), false);
});

// 跑幾期，回傳零售商的歷史與目前視角
function play(retailerOrders, { demand } = {}) {
  let s = createInitialState(makeConfig({ totalWeeks: 20, demand: demand ?? Array(20).fill(4) }));
  const history = [];
  for (const q of retailerOrders) {
    const out = advanceRound(s, Object.fromEntries(ROLES.map((r) => [r, r === 'retailer' ? q : 4])));
    history.push(out.records[0]);
    s = out.state;
  }
  return { history, view: getPlayerView(s, 'retailer') };
}

test('訊號：正常決策不觸發', () => {
  const { history, view } = play([4, 4, 4, 4]);
  assert.equal(detectSignal(history, view, 15000), null);
});

test('訊號：在途很多還加碼 → SUPPLY_LINE_IGNORED', () => {
  const { history, view } = play([4, 20, 20]);
  const s = detectSignal(history, view, 15000);
  assert.equal(s.id, 'SUPPLY_LINE_IGNORED');
  assert.equal(s.week, 3);
  assert.ok(s.facts.supplyLine >= 24);
});

test('訊號：訂貨暴增（在途還不多時）→ ORDER_SPIKE', () => {
  const { history, view } = play([4, 4, 4, 14]);
  assert.equal(detectSignal(history, view, 15000).id, 'ORDER_SPIKE');
});

test('訊號：連續欠貨卻不補單 → SHORTAGE_NO_REORDER', () => {
  // 需求一開始就是 10，但零售商只訂 4
  const { history, view } = play([4, 4, 4, 4, 4], { demand: Array(20).fill(10) });
  const s = detectSignal(history, view, 15000);
  assert.equal(s.id, 'SHORTAGE_NO_REORDER');
  assert.ok(s.facts.backlogWeeks >= 2);
});

test('訊號：3 秒內送出 → TOO_FAST；沒有耗時紀錄就不判斷', () => {
  const { history, view } = play([4]);
  assert.equal(detectSignal(history, view, 1200).id, 'TOO_FAST');
  assert.equal(detectSignal(history, view, null), null);
});

test('紅線：描述事實的提問不違規', () => {
  for (const q of [
    '你的在途貨物還有 32 箱，這期又訂了 20 箱，你預期第 8 期手上會有幾箱？',
    '是什麼讓你決定一次訂這麼多？',
    '請問你這期訂了 20 箱的理由是什麼？',
    '下單前，你有看在途貨物那一欄嗎？它告訴你什麼？',
  ]) assert.equal(violatesRedLine(q), false, q);
});

test('紅線：給建議或答案就違規', () => {
  for (const q of [
    '建議你這期訂 4 箱就好。',
    '你應該減少訂貨量，因為在途很多。',
    '要不要少訂一點？',
    '這期訂 8 箱比較好吧？',
    '答案是把在途貨物算進去。',
    '最佳訂貨量是 6 箱。',
    '',
  ]) assert.equal(violatesRedLine(q), true, q);
});

test('四種範本提問都通過紅線、都是問句', () => {
  const facts = { supplyLine: 32, order: 20, previousAverage: 4, ratio: 5, backlogWeeks: 3, seconds: 2, incomingOrder: 4 };
  for (const id of ['SUPPLY_LINE_IGNORED', 'ORDER_SPIKE', 'SHORTAGE_NO_REORDER', 'TOO_FAST']) {
    const q = templateQuestion({ id, week: 3, facts });
    assert.ok(isValidQuestion(q), `${id}: ${q}`);
  }
});

test('英文紅線：描述事實的提問不違規、給建議就違規', () => {
  for (const q of [
    'You already have 32 units on the way and ordered 20 more. How many do you expect to have in period 8?',
    'What led you to order 20 units this period?',
  ]) assert.equal(violatesRedLine(q), false, q);
  for (const q of [
    'You should order fewer units next time.',
    'Have you considered ordering less?',
    'Order 4 units instead.',
    'The right amount is 6 units.',
  ]) assert.equal(violatesRedLine(q), true, q);
});

test('英文範本提問都通過紅線', () => {
  const facts = { supplyLine: 32, order: 20, previousAverage: 4, ratio: 5, backlogWeeks: 3, seconds: 2, incomingOrder: 4 };
  for (const id of ['SUPPLY_LINE_IGNORED', 'ORDER_SPIKE', 'SHORTAGE_NO_REORDER', 'TOO_FAST', 'OTHER']) {
    const q = templateQuestion({ id, week: 3, facts }, 'en');
    assert.ok(isValidQuestion(q, 'en'), `${id}: ${q}`);
  }
});
