// POST /api/coach   （Authorization: Bearer <座位 token>）
// body: { action, week?, text?, lang? }   lang = 'zh' | 'en'，決定教練用哪種語言出題（第一次生成時決定）
//   'question'  取得剛結算那一期的 AI 教練提問（沒有訊號時 question 為 null）
//   'answer'    回答提問：{ week, text }
//   'debrief'   遊戲結束後的個人化回顧
// 合併成一支 API，是為了不超過 Vercel 免費方案的函式數量上限。
import { route, readBody, bearerToken, HttpError } from './_lib/http.js';
import { getSeatByToken } from './_lib/game.js';
import { questionFor, saveAnswer, debriefFor } from './_lib/coach.js';

export default route(['POST'], async (req) => {
  const seat = await getSeatByToken(bearerToken(req));
  const { action, week, text, lang } = readBody(req);
  switch (action) {
    case 'question':
      return questionFor(seat, lang);
    case 'answer': {
      const w = Number(week);
      if (!Number.isInteger(w) || w < 1) throw new HttpError(400, 'BAD_REQUEST', '缺少期數');
      return saveAnswer(seat, w, text);
    }
    case 'debrief':
      return debriefFor(seat, lang);
    default:
      throw new HttpError(400, 'BAD_REQUEST', `未知的 action：${action}`);
  }
});
