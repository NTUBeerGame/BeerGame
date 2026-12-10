// Coach Agent 的「什麼時候該開口」：用程式判斷行為訊號，不需要呼叫語言模型。
// 只有偵測到訊號時才呼叫 LLM 生成提問 → 省錢，也避免一直打擾玩家。
//
// 訊號定義來自計畫書：
//   1. 在途貨物充足卻仍持續加碼（supply line underweighting 的行為指紋）
//   2. 下單量突然超過前三期平均的兩倍
//   3. 連續缺貨卻不敢補單
//   4. 決策耗時短到像隨機作答

import { supplyLine } from './policies.js';

export const SIGNALS = {
  SUPPLY_LINE_IGNORED: '在途貨物很多，卻還在加碼訂貨',
  ORDER_SPIKE: '訂貨量突然暴增',
  SHORTAGE_NO_REORDER: '連續缺貨卻沒有補單',
  TOO_FAST: '決策時間過短',
};

const avg = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;

/**
 * 判斷這位玩家「剛結算完的那一期」有沒有值得 Coach 開口的行為。
 * @param {object[]} history 這位玩家的每期紀錄，由舊到新（最後一筆就是剛結算的那一期）
 * @param {object} view 現在的玩家視角（getPlayerView），用來看在途量
 * @param {number|null} decisionMs 剛結算那一期的決策耗時（毫秒），沒有紀錄就給 null
 * @returns {{ id: string, label: string, week: number, facts: object } | null}
 */
export function detectSignal(history, view, decisionMs = null) {
  if (!history?.length) return null;
  const last = history.at(-1);
  const prev = history.slice(0, -1);

  // 1. 在途貨物已經是正常量的兩倍以上，而且連續兩期都訂得比收到的訂單多（「持續」加碼）。
  //    只暴增一期的情況交給第 2 個訊號，避免同一件事被判成兩種。
  const slots = view.inTransit.length + view.ordersInTransit.length;
  const normalSupplyLine = Math.max(last.incomingOrder, 1) * slots;
  const sl = supplyLine(view);
  const keepsAdding = prev.length >= 1 && last.order > last.incomingOrder && prev.at(-1).order > prev.at(-1).incomingOrder;
  if (sl >= 2 * normalSupplyLine && keepsAdding) {
    return pack('SUPPLY_LINE_IGNORED', last, { supplyLine: sl, normalSupplyLine, order: last.order, incomingOrder: last.incomingOrder });
  }

  // 2. 訂貨量超過前三期平均的兩倍（而且差距夠大，避免 2 → 5 這種小波動也觸發）
  if (prev.length >= 3) {
    const base = avg(prev.slice(-3).map((r) => r.order));
    if (last.order > 2 * base && last.order - base >= 6) {
      return pack('ORDER_SPIKE', last, { order: last.order, previousAverage: Math.round(base * 10) / 10, ratio: Math.round((last.order / Math.max(base, 1)) * 10) / 10 });
    }
  }

  // 3. 至少連續兩期欠貨，這期訂的還不比收到的訂單多
  let streak = 0;
  for (let i = history.length - 1; i >= 0 && history[i].backlog > 0; i--) streak++;
  if (streak >= 2 && last.order <= last.incomingOrder) {
    return pack('SHORTAGE_NO_REORDER', last, { backlogWeeks: streak, backlog: last.backlog, order: last.order, incomingOrder: last.incomingOrder });
  }

  // 4. 三秒內就送出
  if (decisionMs != null && decisionMs < 3000) {
    return pack('TOO_FAST', last, { seconds: Math.max(1, Math.round(decisionMs / 1000)), order: last.order, supplyLine: sl });
  }

  return null;
}

function pack(id, last, facts) {
  return { id, label: SIGNALS[id], week: last.week, facts };
}
