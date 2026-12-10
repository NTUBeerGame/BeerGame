// Coach Agent 的設計紅線：只提問，不給答案。
// 語言模型偶爾會「好心」直接建議訂貨量；學生一照做，學習就結束了。
// 這裡用規則檢查生成結果，違規就重新生成或略過，不送到學生畫面。

// 建議／命令語氣
const SUGGEST = /(建議|應該|應當|最好|不妨|可以考慮|試著|試試|要不要|何不|務必|一定要|別再|不要再)/;
// 和訂貨決策有關的動作
const ACTION = /(訂|下單|進貨|補貨|出貨|減少|增加|降低|提高|加碼|砍單)/;
// 直接給數字：「訂 8 箱就好」「下單 12 箱比較好」
const NUMBER_ADVICE = /(訂|下單|進貨|補貨|出貨)(個|大約|約)?\d+箱?(就好|即可|比較好|比較安全|吧)/;
// 直接宣告答案
const ANSWER_PHRASES = /(答案是|正確的做法|正確答案|你應該要|最佳訂貨量|最適訂貨量)/;

// 英文介面用的同一套規則
const SUGGEST_EN = /\b(should|recommend|suggest|try|consider(ed)?|better|make sure|must|why not|how about|ought)\b/i;
const ACTION_EN = /\b(order(s|ed|ing)?|ship(s|ped|ping)?|cut|reduce|increase|lower|raise|stock up)\b/i;
const NUMBER_ADVICE_EN = /\b(order|ship)\s+(about\s+|around\s+|only\s+)?\d+\s*(units?|cases?|boxes)?\s*(instead|is enough|would be (better|safer)|next)\b/i;
const ANSWER_PHRASES_EN = /\b(the answer is|the (right|correct|best|optimal) (move|answer|amount|order|quantity))\b/i;

/**
 * @param {string} text 生成的提問或回顧
 * @returns {boolean} true = 違反紅線，不能送給學生
 */
export function violatesRedLine(text) {
  if (typeof text !== 'string' || !text.trim()) return true;
  const t = text.replace(/\s+/g, '');
  if (NUMBER_ADVICE.test(t) || ANSWER_PHRASES.test(t)) return true;
  if (NUMBER_ADVICE_EN.test(text) || ANSWER_PHRASES_EN.test(text)) return true;
  // 同一句話裡同時出現「建議語氣」和「訂貨動作」才算違規，
  // 避免「你這期訂了 20 箱，你預期…？」這種描述事實的句子被誤判
  if (t.split(/[。！!？?\n；;]/).some((s) => SUGGEST.test(s) && ACTION.test(s))) return true;
  return text.split(/[.!?\n;]/).some((s) => SUGGEST_EN.test(s) && ACTION_EN.test(s));
}

/** 提問必須是問句、長度合理（英文字數比中文多，上限放寬） */
export function isValidQuestion(text, lang = 'zh') {
  if (typeof text !== 'string') return false;
  const t = text.trim();
  const max = lang === 'en' ? 260 : 120;
  return t.length >= 8 && t.length <= max && /[？?]$/.test(t) && !violatesRedLine(t);
}
