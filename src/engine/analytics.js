// Analyst Agent 的計算部分（純函式，不呼叫 LLM）：
//   1. 用遊戲紀錄「重播」整局，還原每一期決策當下玩家看到的畫面（含在途貨物）
//   2. 長鞭倍數：各角色訂單變異數 ÷ 顧客需求變異數
//   3. Sterman（1989）錨定與調整模型的參數估計：
//        訂貨 − 預期需求 = c − αS × 淨存貨 − αS·β × 在途缺口
//      用最小平方法估 αS（補庫存的速度）與 β（有多重視在途貨物，1 = 完全考慮，0 = 完全忽略）
//      訂 0 的期數不納入（被下限擋住的觀測值），R² 太低時報告會提醒「這位玩家不太照規則下單」
// 數字交給 Claude 寫成老師看得懂的報告；Claude 只負責解讀，不負責計算。
import { ROLES } from './config.js';
import { createInitialState, advanceRound, getPlayerView } from './engine.js';
import { netInventory, supplyLine } from './policies.js';

const MIN_WEEKS_FOR_FIT = 8;
// 估計結果可信的條件：模型解釋得了大部分的下單變化、β 落在有意義的範圍
const MIN_R2 = 0.3;
const BETA_RANGE = [-0.2, 1.5];
const MIN_WEEKS_FOR_BULLWHIP = 6;

const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const variance = (xs) => {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1);
};
const round = (x, d = 2) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10 ** d) / 10 ** d);

/**
 * 依紀錄重播整局，回傳每個角色每一期「決策當下」的畫面。
 * @param {object} config 該局的設定（game_states.state.config）
 * @param {object[]} records 每期每角色的紀錄（toRecord 格式），可以只有前幾期
 * @returns {Record<string, object[]>} views[role][k] = 第 k+1 期決策時的畫面
 */
export function replayViews(config, records) {
  const weeks = Math.max(0, ...records.map((r) => r.week));
  const views = Object.fromEntries(ROLES.map((role) => [role, []]));
  let state = createInitialState(config);
  for (let w = 1; w <= weeks; w++) {
    const rows = records.filter((r) => r.week === w);
    if (rows.length !== ROLES.length) break; // 這期資料不完整就停
    for (const role of ROLES) views[role].push(getPlayerView(state, role));
    const by = Object.fromEntries(rows.map((r) => [r.role, r]));
    const out = advanceRound(
      state,
      Object.fromEntries(ROLES.map((role) => [role, by[role].order])),
      Object.fromEntries(ROLES.map((role) => [role, by[role].shipped])),
    );
    state = out.state;
    if (out.finished) break;
  }
  return views;
}

/** 三個變數的最小平方法：y ≈ b0 + b1·x1 + b2·x2，回傳 { b, r2 }；資料不夠或共線時回傳 null */
function ols2(y, x1, x2) {
  const n = y.length;
  if (n < MIN_WEEKS_FOR_FIT) return null;
  // 正規方程 (XᵀX) b = Xᵀy，3×3 用高斯消去
  const X = y.map((_, i) => [1, x1[i], x2[i]]);
  const A = [0, 1, 2].map((r) => [0, 1, 2].map((c) => X.reduce((s, row) => s + row[r] * row[c], 0)));
  const v = [0, 1, 2].map((r) => X.reduce((s, row, i) => s + row[r] * y[i], 0));
  for (let col = 0; col < 3; col++) {
    let p = col;
    for (let r = col + 1; r < 3; r++) if (Math.abs(A[r][col]) > Math.abs(A[p][col])) p = r;
    if (Math.abs(A[p][col]) < 1e-9) return null;
    [A[col], A[p]] = [A[p], A[col]];
    [v[col], v[p]] = [v[p], v[col]];
    for (let r = 0; r < 3; r++) {
      if (r === col) continue;
      const f = A[r][col] / A[col][col];
      for (let c = col; c < 3; c++) A[r][c] -= f * A[col][c];
      v[r] -= f * v[col];
    }
  }
  const b = v.map((val, i) => val / A[i][i]);
  const yHat = X.map((row) => row[0] * b[0] + row[1] * b[1] + row[2] * b[2]);
  const ssTot = y.reduce((s, yi) => s + (yi - mean(y)) ** 2, 0);
  const ssRes = y.reduce((s, yi, i) => s + (yi - yHat[i]) ** 2, 0);
  return { b, r2: ssTot > 0 ? 1 - ssRes / ssTot : null };
}

/**
 * 估計一位玩家的 Sterman 參數。
 * @returns {{ alphaS: number|null, beta: number|null, r2: number|null, n: number }}
 */
export function fitSterman(views, orders) {
  const n = Math.min(views.length, orders.length);
  const y = [];
  const ni = [];
  const gap = [];
  for (let k = 0; k < n; k++) {
    // 訂 0 的那幾期是「被 0 擋住」（想訂負數），不代表玩家的調整規則，不納入估計
    if (orders[k] === 0) continue;
    const v = views[k];
    const slots = v.inTransit.length + v.ordersInTransit.length;
    y.push(orders[k] - v.incomingOrder);
    ni.push(netInventory(v));
    gap.push(supplyLine(v) - v.incomingOrder * slots);
  }
  const fit = ols2(y, ni, gap);
  if (!fit) return { alphaS: null, beta: null, r2: null, n: y.length, reliable: false };
  const alphaS = -fit.b[1];
  // αS 太小（幾乎不調整庫存）時 β 沒有意義
  const beta = alphaS > 0.03 ? fit.b[2] / fit.b[1] : null;
  // 不可信的情況：R² 太低（學生不照固定規則下單）或 β 超出合理範圍（例如負值）。
  // 原始數字仍保留在 CSV 給研究用，但畫面和 AI 報告不拿來下結論。
  const reliable = beta != null && fit.r2 != null && fit.r2 >= MIN_R2 && beta >= BETA_RANGE[0] && beta <= BETA_RANGE[1];
  return { alphaS: round(alphaS), beta: round(beta), r2: round(fit.r2), n: y.length, reliable };
}

/** β 的白話解讀，給報告和老師介面用 */
export function betaLevel(beta, reliable = true) {
  if (beta == null) return null;
  if (!reliable) return 'unreliable'; // 估不準，不解讀
  if (beta < 0.5) return 'ignores'; // 大幅忽略在途貨物（Sterman 實驗中最常見）
  if (beta < 0.85) return 'partial';
  return 'considers';
}

/**
 * 分析一組（一局）。
 * @param {{ config: object, records: object[], humans?: string[], decisionMs?: object[] }} g
 *   humans：真人玩家的角色；decisionMs：[{ week, role, decision_ms }]
 */
export function analyzeGroup({ config, records, humans = [], decisionMs = [] }) {
  const views = replayViews(config, records);
  const weeks = views.retailer.length;
  const rowsOf = (role) => records.filter((r) => r.role === role && r.week <= weeks).sort((a, b) => a.week - b.week);
  const demand = rowsOf('retailer').map((r) => r.incomingOrder);
  const demandVar = variance(demand);

  const roles = ROLES.map((role) => {
    const rows = rowsOf(role);
    const orders = rows.map((r) => r.order);
    const ms = decisionMs.filter((d) => d.role === role && d.decision_ms != null).map((d) => d.decision_ms);
    const fit = fitSterman(views[role], orders);
    return {
      role,
      human: humans.includes(role),
      totalCost: rows.at(-1)?.totalCost ?? 0,
      peakOrder: orders.length ? Math.max(...orders) : 0,
      bullwhip: weeks >= MIN_WEEKS_FOR_BULLWHIP && demandVar > 0 ? round(variance(orders) / demandVar) : null,
      avgBacklog: rows.length ? round(mean(rows.map((r) => r.backlog)), 1) : 0,
      avgInventory: rows.length ? round(mean(rows.map((r) => r.inventory)), 1) : 0,
      avgDecisionSec: ms.length ? round(mean(ms) / 1000, 1) : null,
      ...fit,
      betaLevel: betaLevel(fit.beta, fit.reliable),
    };
  });

  return {
    weeks,
    demandChanged: demandVar > 0,
    chainCost: roles.reduce((a, r) => a + r.totalCost, 0),
    // 工廠的長鞭倍數 = 整條鏈放大了多少倍
    chainBullwhip: roles.at(-1).bullwhip,
    roles,
  };
}

/**
 * 全班彙總。
 * @param {{ groupNo: number, coachEnabled: boolean, analysis: object, coach?: { questions: number, answers: number, signals: Record<string, number> } }[]} groups
 */
export function summarizeClass(groups) {
  const played = groups.filter((g) => g.analysis.weeks > 0);
  const humans = played.flatMap((g) => g.analysis.roles.filter((r) => r.human).map((r) => ({ ...r, groupNo: g.groupNo })));
  const fitted = humans.filter((r) => r.beta != null && r.reliable);
  const avg = (xs) => (xs.length ? round(mean(xs), 1) : null);
  const byCoach = (on) => {
    const gs = played.filter((g) => g.coachEnabled === on);
    return {
      groups: gs.length,
      avgChainCost: avg(gs.map((g) => g.analysis.chainCost)),
      avgChainBullwhip: avg(gs.map((g) => g.analysis.chainBullwhip).filter((x) => x != null)),
    };
  };
  const coach = played.reduce(
    (acc, g) => {
      acc.questions += g.coach?.questions ?? 0;
      acc.answers += g.coach?.answers ?? 0;
      for (const [k, v] of Object.entries(g.coach?.signals ?? {})) acc.signals[k] = (acc.signals[k] ?? 0) + v;
      return acc;
    },
    { questions: 0, answers: 0, signals: {} },
  );
  const ranked = [...played].sort((a, b) => a.analysis.chainCost - b.analysis.chainCost);
  return {
    groups: played.length,
    humanPlayers: humans.length,
    fittedPlayers: fitted.length,
    ignoresSupplyLine: fitted.filter((r) => r.betaLevel === 'ignores').length,
    medianBeta: fitted.length ? round([...fitted].sort((a, b) => a.beta - b.beta)[Math.floor(fitted.length / 2)].beta) : null,
    bestGroup: ranked[0]?.groupNo ?? null,
    worstGroup: ranked.at(-1)?.groupNo ?? null,
    coachOn: byCoach(true),
    coachOff: byCoach(false),
    coach,
  };
}
