// 自動下單策略與 Player Agent 的決策風格。用途：
//   1. 沒有人坐的座位（單人模式時其他三個角色）
//   2. 玩家超時，老師按「強制結算」時代下
//   3. 測試與模擬長鞭效應
//
// Player Agent 依 Sterman (1989) 的「錨定與調整」決策模型參數化：
//
//   訂貨量 = 預期需求 + αS ×（目標存貨 − 淨存貨 − β ×（在途量 − 目標在途量））
//
//   αS：存貨缺口的調整速度（0～1，越大越急著補）
//   β ：在途貨物的加權係數（0 = 完全忽略在途貨物 → 長鞭效應的主因；1 = 完全算進去）
//
// 不需要呼叫語言模型：同一個模型換參數就能產生不同的「隊友性格」，
// 研究上也能把隊友行為當成可控變因。

import { advanceRound, createInitialState, getPlayerView } from './engine.js';
import { ROLES, MAX_ORDER } from './config.js';

const clampOrder = (x) => Math.min(MAX_ORDER, Math.max(0, Math.round(x)));
const sum = (arr) => arr.reduce((a, b) => a + b, 0);

/** 出完貨後的淨存貨（正 = 存貨、負 = 欠貨） */
export const netInventory = (view) => view.inventory - view.totalDemand;
/** 在途量 = 正在運來的貨 + 已下但上游還沒處理的訂單 */
export const supplyLine = (view) => sum(view.inTransit) + sum(view.ordersInTransit);

/**
 * Sterman 錨定與調整模型
 * @param {object} view getPlayerView 的結果
 * @param {{ alphaS?: number, beta?: number, target?: number }} p
 */
export function sterman(view, { alphaS = 0.5, beta = 1, target = 12 } = {}) {
  const expected = view.incomingOrder; // 以本期收到的訂單作為需求預期（錨點）
  // 目標在途量：每一格管線都裝著一期的預期需求
  const desiredSupplyLine = expected * (view.inTransit.length + view.ordersInTransit.length);
  const stockGap = target - netInventory(view);
  const supplyGap = supplyLine(view) - desiredSupplyLine;
  return clampOrder(expected + alphaS * (stockGap - beta * supplyGap));
}

/** Player Agent 的三種性格（加上最單純的「收多少訂多少」） */
// 參數依據：Sterman (1989) 以實驗資料估計真人玩家平均 αS ≈ 0.26、β ≈ 0.34
export const AGENT_STYLES = {
  rational: { label: '理性型', description: '慢慢補貨，把在途貨物完全算進去', params: { alphaS: 0.1, beta: 1 } },
  typical: { label: '一般型', description: 'Sterman 實驗中真人玩家的平均行為', params: { alphaS: 0.26, beta: 0.34 } },
  panic: { label: '恐慌型', description: '缺貨就大量補單、忽略在途貨物，長鞭效應最嚴重', params: { alphaS: 0.6, beta: 0 } },
  passThrough: { label: '照單全收', description: '收到多少就訂多少，不放大也不修正' },
};

export const policies = {
  passThrough: (view) => clampOrder(view.incomingOrder),
  rational: (view) => sterman(view, AGENT_STYLES.rational.params),
  typical: (view) => sterman(view, AGENT_STYLES.typical.params),
  panic: (view) => sterman(view, AGENT_STYLES.panic.params),

  /** 舊版測試用：錨定調整但完全忽略在途貨物 */
  anchorAdjust: (view, { target = 12, alpha = 0.5 } = {}) => sterman(view, { alphaS: alpha, beta: 0, target }),
};

/** 依風格名稱決定 AI 隊友的訂貨量；未知的風格退回理性型 */
export function agentOrder(view, style = 'typical') {
  return (policies[style] ?? policies.rational)(view);
}

/** 舊名稱，保留相容 */
export const autoOrder = policies.passThrough;

/**
 * 用指定策略跑完整局（測試、Analyst、老師預覽不同需求時用）。
 * @param {import('./config.js').GameConfig} config
 * @param {(view: object, role: string) => number} policy
 */
export function simulate(config, policy) {
  let state = createInitialState(config);
  const records = [];
  while (!state.finished) {
    const orders = Object.fromEntries(ROLES.map((role) => [role, policy(getPlayerView(state, role), role)]));
    const out = advanceRound(state, orders);
    state = out.state;
    records.push(...out.records);
  }
  return { state, records };
}
