// Analyst Agent 計算部分的測試：用參數已知的 AI 隊友當「受試者」，檢查能不能估回來
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeConfig, simulate, agentOrder, ROLES, AGENT_STYLES } from './index.js';
import { replayViews, analyzeGroup, summarizeClass, betaLevel } from './analytics.js';

const play = (style, totalWeeks = 24) => {
  const config = makeConfig({ totalWeeks });
  return { config, ...simulate(config, (v) => agentOrder(v, style)) };
};

test('重播：還原的畫面和實際對局一致', () => {
  const { config, records } = play('typical', 10);
  const views = replayViews(config, records);
  for (const role of ROLES) {
    assert.equal(views[role].length, 10);
    // 決策當下的「下游需求」要等於紀錄裡的 incomingOrder
    assert.deepEqual(views[role].map((v) => v.incomingOrder), records.filter((r) => r.role === role).map((r) => r.incomingOrder));
  }
});

test('Sterman 迴歸：估回 AI 隊友的真實參數', () => {
  for (const style of ['rational', 'typical', 'panic']) {
    const { config, records } = play(style, 24);
    const { alphaS, beta } = AGENT_STYLES[style].params;
    for (const r of analyzeGroup({ config, records, humans: ROLES }).roles) {
      assert.ok(Math.abs(r.alphaS - alphaS) < 0.03, `${style} ${r.role} αS ${r.alphaS} ≈ ${alphaS}`);
      assert.ok(Math.abs(r.beta - beta) < 0.12, `${style} ${r.role} β ${r.beta} ≈ ${beta}`);
    }
  }
});

test('長鞭倍數：越上游放大越多；需求沒變化時不計算', () => {
  const { config, records } = play('typical', 24);
  const bw = analyzeGroup({ config, records }).roles.map((r) => r.bullwhip);
  assert.ok(bw[0] > 1 && bw[3] > bw[0], `${bw}`);

  const flat = makeConfig({ totalWeeks: 10, demand: Array(10).fill(4) });
  const a = analyzeGroup({ config: flat, records: simulate(flat, (v) => agentOrder(v, 'typical')).records });
  assert.equal(a.demandChanged, false);
  assert.equal(a.roles[0].bullwhip, null);
});

test('期數不夠時不估參數，只回傳基本數字', () => {
  const { config, records } = play('typical', 4);
  const r = analyzeGroup({ config, records, humans: ['retailer'] }).roles[0];
  assert.equal(r.beta, null);
  assert.equal(r.bullwhip, null);
  assert.ok(r.totalCost > 0);
});

test('β 解讀與全班彙總', () => {
  assert.deepEqual([0.1, 0.6, 1].map(betaLevel), ['ignores', 'partial', 'considers']);
  const g = (groupNo, style, coachEnabled) => {
    const { config, records } = play(style);
    return { groupNo, coachEnabled, analysis: analyzeGroup({ config, records, humans: ['retailer'] }), coach: { questions: 3, answers: 2, signals: { TOO_FAST: 3 } } };
  };
  const s = summarizeClass([g(1, 'panic', true), g(2, 'rational', false), g(3, 'typical', true)]);
  assert.equal(s.groups, 3);
  assert.equal(s.humanPlayers, 3);
  assert.equal(s.bestGroup, 2);
  assert.equal(s.worstGroup, 1);
  assert.equal(s.ignoresSupplyLine, 2); // 恐慌型、一般型
  assert.equal(s.coachOn.groups, 2);
  assert.deepEqual(s.coach, { questions: 9, answers: 6, signals: { TOO_FAST: 9 } });
});
