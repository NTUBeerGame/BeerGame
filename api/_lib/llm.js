// 呼叫 Claude API（Anthropic Messages API）。不額外裝 SDK，直接用 fetch。
// 環境變數：
//   ANTHROPIC_API_KEY  必填；沒設定時 Coach 會自動改用範本提問（本機開發、測試都能跑）
//   COACH_MODEL        選填，預設 claude-sonnet-5-5
import { readLocalEnv } from './supabase.js';

const API_URL = 'https://api.anthropic.com/v1/messages';
export const DEFAULT_MODEL = 'claude-sonnet-5-5';

export class LlmUnavailable extends Error {}

export function llmConfig() {
  readLocalEnv();
  return {
    apiKey: process.env.ANTHROPIC_API_KEY || null,
    model: process.env.COACH_MODEL || DEFAULT_MODEL,
  };
}

/**
 * 送出一次對話，回傳模型輸出的文字。
 * @param {{ system: string, user: string, maxTokens?: number, timeoutMs?: number }} p
 */
export async function complete({ system, user, maxTokens = 400, timeoutMs = 15000 }) {
  const { apiKey, model } = llmConfig();
  if (!apiKey) throw new LlmUnavailable('沒有設定 ANTHROPIC_API_KEY');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(API_URL, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'content-type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model,
        max_tokens: maxTokens,
        system,
        messages: [{ role: 'user', content: user }],
      }),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new LlmUnavailable(`Claude API 回應 ${res.status}：${detail.slice(0, 200)}`);
    }
    const data = await res.json();
    const text = (data.content ?? []).filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
    // stop_reason = 'max_tokens' 代表寫到一半被字數上限切斷，內容不完整，呼叫端要當作失敗
    return { text, model, truncated: data.stop_reason === 'max_tokens' };
  } catch (err) {
    if (err instanceof LlmUnavailable) throw err;
    throw new LlmUnavailable(err.name === 'AbortError' ? 'Claude API 逾時' : err.message);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 從模型輸出取出 JSON 的某個欄位。
 * 模型完全沒用 JSON 時，退而求其次用整段文字；
 * 但如果看得出是 JSON 卻解析失敗（例如被截斷），回傳空字串，讓呼叫端當作不合格重試。
 */
export function pickField(text, field) {
  const body = text.replace(/^```(?:json)?\s*|\s*```$/g, '').trim();
  const match = body.match(/\{[\s\S]*\}/);
  if (match) {
    try {
      const v = JSON.parse(match[0])[field];
      if (typeof v === 'string') return v.trim();
    } catch {
      /* 不是合法 JSON，往下判斷 */
    }
  }
  if (looksLikeJson(body)) return '';
  return body.replace(/^["「]|["」]$/g, '').trim();
}

/** 看起來是 JSON（或 JSON 的殘骸），不能直接拿給學生看 */
export function looksLikeJson(text) {
  return /^\s*[{[]/.test(text) || /"\w+"\s*:/.test(text);
}
