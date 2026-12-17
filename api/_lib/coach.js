// Coach Agent 的後端流程：
//   訊號偵測（程式）→ 有訊號才呼叫 Claude 生成提問 → 紅線檢查 → 不合格就重試一次 → 仍不合格改用範本
// 每則提問、回答、回顧都存進 coach_messages，研究分析與指導教師 rubric 評分都從這裡拿。
import { db } from './supabase.js';
import { HttpError, check } from './http.js';
import { getGameState, toRecord } from './game.js';
import { complete, pickField, looksLikeJson, LlmUnavailable } from './llm.js';
import { detectSignal, getPlayerView, chainCost } from '../../src/engine/index.js';
import { isValidQuestion, violatesRedLine } from '../../src/engine/redline.js';
import {
  COACH_PROMPT_VERSION, COACH_SYSTEM_PROMPT, buildQuestionPrompt, templateQuestion,
  DEBRIEF_SYSTEM_PROMPT, buildDebriefPrompt, templateDebrief,
} from '../../prompts/coach.js';

const MAX_ATTEMPTS = 2;
const langOf = (v) => (v === 'en' ? 'en' : 'zh');

/** 呼叫模型、檢查紅線，不合格重試；模型不能用或一直不合格就用範本 */
async function generate({ system, user, field, isValid, fallback, maxTokens, timeoutMs }) {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    try {
      const { text, model, truncated } = await complete({ system, user, maxTokens, timeoutMs });
      if (truncated) {
        console.warn(`[coach] 第 ${attempt + 1} 次生成被字數上限截斷：${text.slice(0, 80)}`);
        continue;
      }
      const content = pickField(text, field);
      if (content && !looksLikeJson(content) && isValid(content)) return { content, model };
      console.warn(`[coach] 第 ${attempt + 1} 次生成未通過紅線／格式檢查：${content.slice(0, 80)}`);
    } catch (err) {
      if (!(err instanceof LlmUnavailable)) throw err;
      console.warn(`[coach] 改用範本：${err.message}`);
      break;
    }
  }
  return { content: fallback(), model: 'template' };
}

async function loadContext(seat) {
  const sb = db();
  const [game, gs, records, orders] = await Promise.all([
    sb.from('games').select('id, status, phase, coach_enabled').eq('id', seat.game_id).single().then(check),
    getGameState(seat.game_id),
    sb.from('round_records').select('*').eq('game_id', seat.game_id).eq('role', seat.role).order('week').then(check),
    sb.from('orders').select('week, decision_ms').eq('game_id', seat.game_id).eq('role', seat.role).then(check),
  ]);
  return {
    game,
    state: gs.state,
    history: records.map(toRecord),
    decisionMs: Object.fromEntries(orders.map((o) => [o.week, o.decision_ms])),
  };
}

async function getMessages(seat) {
  return check(
    await db().from('coach_messages').select('week, kind, signal, content, model, created_at')
      .eq('game_id', seat.game_id).eq('role', seat.role).order('week'),
  );
}

/** 插入一則訊息；同一期同一種已經存在（例如兩個分頁同時呼叫）就回傳既有的那則 */
async function insertOnce(row) {
  const { data, error } = await db().from('coach_messages').insert(row).select('week, kind, signal, content, model').single();
  if (!error) return data;
  if (error.code !== '23505') throw error;
  return check(
    await db().from('coach_messages').select('week, kind, signal, content, model')
      .eq('game_id', row.game_id).eq('role', row.role).eq('week', row.week).eq('kind', row.kind).single(),
  );
}

/**
 * 取得「剛結算那一期」的提問：已經問過就直接回傳；沒問過就判斷要不要問。
 * 前端在結果頁呼叫這支，30 個學生的呼叫會自然分散，不會在老師按結算時全部擠在一起。
 */
export async function questionFor(seat, language) {
  const lang = langOf(language);
  const { game, state, history, decisionMs } = await loadContext(seat);
  if (!game.coach_enabled) return { enabled: false, question: null };
  if (!history.length) return { enabled: true, question: null };

  const week = history.at(-1).week;
  const messages = await getMessages(seat);
  const find = (w, kind) => messages.find((m) => m.week === w && m.kind === kind) ?? null;

  let question = find(week, 'question');
  if (!question) {
    // 上一期問過就先休息一期，避免每期都打擾
    if (find(week - 1, 'question')) return { enabled: true, week, question: null };

    const view = getPlayerView(state, seat.role);
    const signal = detectSignal(history, view, decisionMs[week] ?? null);
    if (!signal) return { enabled: true, week, question: null };

    const { content, model } = await generate({
      system: COACH_SYSTEM_PROMPT,
      user: buildQuestionPrompt({ role: seat.role, signal, history, view, lang }),
      field: 'question',
      isValid: (t) => isValidQuestion(t, lang),
      fallback: () => templateQuestion(signal, lang),
      maxTokens: 600,
    });
    question = await insertOnce({
      game_id: seat.game_id, role: seat.role, week, kind: 'question',
      signal: signal.id, content, prompt_version: COACH_PROMPT_VERSION, model,
    });
  }

  const answer = find(week, 'answer');
  return {
    enabled: true,
    week,
    question: { week, content: question.content, signal: question.signal },
    answer: answer?.content ?? null,
  };
}

/** 存學生的回答（結算前可以修改） */
export async function saveAnswer(seat, week, text) {
  const content = String(text ?? '').trim().slice(0, 500);
  if (!content) throw new HttpError(400, 'BAD_REQUEST', '請輸入你的想法');
  const messages = await getMessages(seat);
  if (!messages.some((m) => m.week === week && m.kind === 'question')) {
    throw new HttpError(404, 'NO_QUESTION', '這一期教練沒有提問');
  }
  const sb = db();
  if (messages.some((m) => m.week === week && m.kind === 'answer')) {
    check(await sb.from('coach_messages').update({ content })
      .eq('game_id', seat.game_id).eq('role', seat.role).eq('week', week).eq('kind', 'answer'));
  } else {
    await insertOnce({ game_id: seat.game_id, role: seat.role, week, kind: 'answer', content });
  }
  return { ok: true };
}

/** 遊戲結束後的個人化回顧：引用玩家自己的回答，對照實際結果 */
export async function debriefFor(seat, language) {
  const lang = langOf(language);
  const { game, state, history } = await loadContext(seat);
  if (!game.coach_enabled) return { enabled: false, debrief: null };
  if (game.status !== 'finished') throw new HttpError(409, 'NOT_FINISHED', '遊戲結束後才有回顧');

  const messages = await getMessages(seat);
  const existing = messages.find((m) => m.kind === 'debrief');
  if (existing && !looksLikeJson(existing.content)) return { enabled: true, debrief: existing.content };
  // 舊版程式可能存過被截斷的回顧（例如 {"debrief": "…寫到一半），刪掉重新產生
  if (existing) {
    check(await db().from('coach_messages').delete()
      .eq('game_id', seat.game_id).eq('role', seat.role).eq('week', 0).eq('kind', 'debrief'));
  }

  const conversation = messages.filter((m) => m.kind === 'question').map((q) => ({
    week: q.week,
    question: q.content,
    answer: messages.find((m) => m.week === q.week && m.kind === 'answer')?.content ?? null,
  }));
  const totals = {
    myCost: history.at(-1)?.totalCost ?? 0,
    groupCost: chainCost(state),
    maxOrder: Math.max(0, ...history.map((r) => r.order)),
  };
  const { content, model } = await generate({
    system: DEBRIEF_SYSTEM_PROMPT,
    user: buildDebriefPrompt({ role: seat.role, history, conversation, totals, lang }),
    field: 'debrief',
    isValid: (t) => t.length >= 40 && t.length <= (lang === 'en' ? 1600 : 600) && !violatesRedLine(t),
    fallback: () => templateDebrief({ conversation, totals, lang }),
    maxTokens: 1500,
    timeoutMs: 25000, // 回顧比較長，多給一點時間（兩次嘗試仍在 Vercel 的 60 秒內）
  });
  const saved = await insertOnce({
    game_id: seat.game_id, role: seat.role, week: 0, kind: 'debrief',
    content, prompt_version: COACH_PROMPT_VERSION, model,
  });
  return { enabled: true, debrief: saved.content };
}
