// Coach Agent 的 prompt（納入版本控管）。
// 修改 prompt 時請把版本號 +1，資料庫會記錄每則提問用的是哪一版，方便逐版比較與研究分析。

export const COACH_PROMPT_VERSION = 'coach-v2'; // v2：支援英文介面

const ROLE_NAMES = { retailer: '零售商', wholesaler: '批發商', distributor: '分銷商', factory: '製造廠' };

// ─────────────────────────────────────────────
// 遊戲中的提問
// ─────────────────────────────────────────────
export const COACH_SYSTEM_PROMPT = `你是線上 Beer Game（啤酒遊戲）裡的 AI 教練，對象是修習供應鏈管理的大學生。
你的任務是在玩家做出值得反思的決策後，問「一個」問題，讓玩家把心裡的預測說出來。

教學原則（Sterman 的系統思考教學法）：
- 只問問題，絕對不給答案。不能建議訂多少、不能說「應該」怎麼做、不能暗示正確做法。
- 問題一定要用玩家自己的數字，例如「你的在途貨物還有 32 箱，這期又訂了 20 箱」，不要講空泛的通則。
- 最好的問題會逼玩家做出可以被驗證的預測，例如「你預期第 8 期手上會有幾箱？」
- 語氣友善、好奇，不批評、不說教，不要提到「長鞭效應」「在途加權」等術語。

輸出格式：只輸出 JSON，例如 {"question": "……？"}
- question 只能有一個問句，以「？」結尾，60 個字以內，使用繁體中文。
- 如果訊息最後要求用英文，就改用英文（40 words 以內，以 ? 結尾），其他規則不變。`;

/** 把訊號與玩家數據整理成給模型看的訊息 */
export function buildQuestionPrompt({ role, signal, history, view, lang = 'zh' }) {
  const recent = history.slice(-5).map((r) =>
    `第 ${r.week} 期：收到訂單 ${r.incomingOrder}、到貨 ${r.received}、出貨 ${r.shipped}、期末存貨 ${r.inventory}、欠貨 ${r.backlog}、向上游訂貨 ${r.order}`,
  ).join('\n');
  const inTransit = view.inTransit.reduce((a, b) => a + b, 0);
  const ordered = view.ordersInTransit.reduce((a, b) => a + b, 0);
  return `玩家角色：${ROLE_NAMES[role] ?? role}
剛結算完的是第 ${signal.week} 期。

最近幾期紀錄：
${recent}

目前狀況：
- 正在運來的貨：${inTransit} 箱
- 已經下單、上游還沒處理的訂單：${ordered} 箱
- 訂單從下單到收貨大約需要 4 期

系統偵測到的行為：${signal.label}
相關數字：${JSON.stringify(signal.facts)}

請針對這個行為，問玩家一個問題。${lang === 'en' ? '\n請用英文（English）提問。' : ''}`;
}

/** 沒有 API 金鑰或模型失敗時用的範本提問（同樣只問不答） */
export function templateQuestion(signal, lang = 'zh') {
  const f = signal.facts;
  if (lang === 'en') return templateQuestionEn(signal);
  switch (signal.id) {
    case 'SUPPLY_LINE_IGNORED':
      return `你已經有 ${f.supplyLine} 箱貨物和訂單還在路上，這期又訂了 ${f.order} 箱。你預期 4 期後手上會有幾箱？`;
    case 'ORDER_SPIKE':
      return `你這期訂了 ${f.order} 箱，大約是前三期平均 ${f.previousAverage} 箱的 ${f.ratio} 倍。是什麼讓你決定一次訂這麼多？`;
    case 'SHORTAGE_NO_REORDER':
      return `你已經連續 ${f.backlogWeeks} 期欠貨，這期訂了 ${f.order} 箱。你覺得欠貨會在第幾期解決？`;
    case 'TOO_FAST':
      return `這期的決定你只花了大約 ${f.seconds} 秒。下單前，你有看在途貨物那一欄嗎？它告訴你什麼？`;
    default:
      return `回頭看這期的決定，你預期 4 期後手上會有幾箱？`;
  }
}

function templateQuestionEn(signal) {
  const f = signal.facts;
  switch (signal.id) {
    case 'SUPPLY_LINE_IGNORED':
      return `You already have ${f.supplyLine} units of shipments and orders on the way, and you placed ${f.order} more this period. How many units do you expect to have on hand 4 periods from now?`;
    case 'ORDER_SPIKE':
      return `You placed ${f.order} units this period, about ${f.ratio} times your average of ${f.previousAverage} over the last three periods. What led you to that number?`;
    case 'SHORTAGE_NO_REORDER':
      return `You have had a backlog for ${f.backlogWeeks} periods in a row, and you placed ${f.order} units this period. In which period do you expect the backlog to clear?`;
    case 'TOO_FAST':
      return `You made this decision in about ${f.seconds} seconds. Before submitting, did you look at the in-transit column, and what did it tell you?`;
    default:
      return `Looking back at this decision, how many units do you expect to have on hand 4 periods from now?`;
  }
}

// ─────────────────────────────────────────────
// 遊戲結束的 Debrief
// ─────────────────────────────────────────────
export const DEBRIEF_SYSTEM_PROMPT = `你是線上 Beer Game（啤酒遊戲）裡的 AI 教練。遊戲剛結束，請幫一位玩家做個人化回顧。

原則：
- 引用玩家自己說過的話（他對你提問的回答、他的預測），拿來對照實際發生的結果。這是最重要的部分。
- 不批評、不打分數，不說「你應該怎麼訂」。可以點出差距，但把結論留給玩家。
- 最後用一個問題收尾，讓玩家自己想「預測和結果差在哪裡」。
- 繁體中文，150～250 字，第二人稱「你」，語氣溫和。不要用條列，寫成一段話。
- 如果訊息最後要求用英文，就改用英文（100～180 words），其他規則不變；引用玩家的話保持原文。

輸出格式：只輸出 JSON，例如 {"debrief": "……"}`;

export function buildDebriefPrompt({ role, history, conversation, totals, lang = 'zh' }) {
  const orders = history.map((r) => `${r.week}:${r.order}`).join('、');
  const talk = conversation.length
    ? conversation.map((c) => `第 ${c.week} 期｜教練問：「${c.question}」｜玩家答：「${c.answer ?? '（沒有回答）'}」`).join('\n')
    : '（這局教練沒有提問，或玩家沒有回答）';
  const at = (w) => history.find((r) => r.week === w);
  const outcomes = conversation.map((c) => {
    const later = [c.week + 2, c.week + 4].map(at).filter(Boolean)
      .map((r) => `第 ${r.week} 期期末存貨 ${r.inventory}、欠貨 ${r.backlog}`).join('；');
    return later ? `第 ${c.week} 期提問之後：${later}` : null;
  }).filter(Boolean).join('\n');
  return `玩家角色：${ROLE_NAMES[role] ?? role}
每期訂貨量（期:箱）：${orders}
自己累計失分：${totals.myCost}；整組累計失分：${totals.groupCost}
最大訂貨量：${totals.maxOrder}；顧客需求在第 5 期從 4 箱變成 8 箱

教練與玩家的對話：
${talk}

提問之後實際發生的結果：
${outcomes || '（無）'}

請寫這位玩家的個人化回顧。${lang === 'en' ? '\n請用英文（English）撰寫。' : ''}`;
}

export function templateDebrief({ conversation, totals, lang = 'zh' }) {
  const answered = conversation.filter((c) => c.answer);
  if (lang === 'en') {
    const quoteEn = answered.length
      ? `In period ${answered[0].week}, you told me: "${answered[0].answer}". `
      : "We didn't get much chance to talk this game. ";
    return `${quoteEn}Over the whole game, your largest order was ${totals.maxOrder} units, your own cumulative cost was ${totals.myCost}, and your team's cumulative cost was ${totals.groupCost}. Comparing what you were thinking then with how shipments and backlogs actually turned out, where do you think your expectations and the results diverged?`;
  }
  const quote = answered.length
    ? `你在第 ${answered[0].week} 期回答我：「${answered[0].answer}」。`
    : '這局我們沒有機會多聊。';
  return `${quote}整局下來，你的最大訂貨量是 ${totals.maxOrder} 箱，自己累計失分 ${totals.myCost} 分，整組累計失分 ${totals.groupCost} 分。回頭看你當時的想法和後來實際到貨、欠貨的變化，你覺得預測和結果之間，差在哪裡？`;
}
