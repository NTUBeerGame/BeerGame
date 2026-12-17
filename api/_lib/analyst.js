// Analyst Agent 的後端流程：
//   讀全班紀錄 → 引擎重播、算指標（程式，不花錢）→ Claude 寫成報告 → 存進 analyst_reports
// 學生暱稱不會送給 Claude，報告裡只用「第 N 組的零售商」稱呼。
import { db } from './supabase.js';
import { check, HttpError } from './http.js';
import { toRecord } from './game.js';
import { complete, LlmUnavailable } from './llm.js';
import { analyzeGroup, summarizeClass } from '../../src/engine/index.js';
import {
  ANALYST_PROMPT_VERSION, ANALYST_SYSTEM_PROMPT, buildAnalystPrompt, templateReport, isValidReport,
} from '../../prompts/analyst.js';

/** 讀全班資料並算好指標 */
export async function analyzeClass(cls) {
  const sb = db();
  const games = check(
    await sb.from('games').select('id, group_no, coach_enabled').eq('class_id', cls.id).order('group_no'),
  );
  const groups = await Promise.all(
    games.map(async (g) => {
      const [gs, rows, decisions, coach, seats] = await Promise.all([
        sb.from('game_states').select('state').eq('game_id', g.id).single().then(check),
        sb.from('round_records').select('*').eq('game_id', g.id).order('week').then(check),
        sb.from('orders').select('week, role, decision_ms').eq('game_id', g.id).then(check),
        sb.from('coach_messages').select('role, kind, signal').eq('game_id', g.id).then(check),
        sb.from('seats').select('role, nickname, controller').eq('game_id', g.id).then(check),
      ]);
      const records = rows.map(toRecord);
      // 真人玩家：有任何一期是自己送出決策的角色
      const humans = [...new Set(records.filter((r) => r.orderSource === 'human').map((r) => r.role))];
      const questions = coach.filter((m) => m.kind === 'question');
      return {
        groupNo: g.group_no,
        coachEnabled: g.coach_enabled,
        nicknames: Object.fromEntries(seats.filter((s) => s.controller === 'human').map((s) => [s.role, s.nickname])),
        analysis: analyzeGroup({ config: gs.state.config, records, humans, decisionMs: decisions }),
        coach: {
          questions: questions.length,
          answers: coach.filter((m) => m.kind === 'answer').length,
          signals: questions.reduce((acc, m) => ({ ...acc, [m.signal]: (acc[m.signal] ?? 0) + 1 }), {}),
        },
        coachByRole: Object.fromEntries(['retailer', 'wholesaler', 'distributor', 'factory'].map((role) => [role, {
          questions: coach.filter((m) => m.role === role && m.kind === 'question').length,
          answers: coach.filter((m) => m.role === role && m.kind === 'answer').length,
        }])),
      };
    }),
  );
  return { groups, summary: summarizeClass(groups) };
}

/** 產生一份新報告並存起來 */
export async function createReport(cls, language) {
  const lang = language === 'en' ? 'en' : 'zh';
  const { groups, summary } = await analyzeClass(cls);
  if (!summary.groups) throw new HttpError(409, 'NO_DATA', '還沒有任何一組完成一期，無法分析');

  // 給模型的資料不含暱稱
  const forModel = groups.map(({ nicknames: _n, coachByRole: _c, ...g }) => g);
  let content = null;
  let model = 'template';
  for (let attempt = 0; attempt < 2 && !content; attempt++) {
    try {
      const out = await complete({
        system: ANALYST_SYSTEM_PROMPT,
        user: buildAnalystPrompt({ className: cls.name, totalWeeks: cls.config.totalWeeks, groups: forModel, summary, lang }),
        maxTokens: 3000,
        timeoutMs: 40000,
      });
      const text = out.text.replace(/^```(?:markdown)?\s*|\s*```$/g, '').trim();
      if (out.truncated) {
        console.warn(`[analyst] 第 ${attempt + 1} 次報告被字數上限截斷`);
      } else if (isValidReport(text)) {
        content = text;
        model = out.model;
      } else {
        console.warn(`[analyst] 第 ${attempt + 1} 次報告格式不符：${text.slice(0, 80)}`);
      }
    } catch (err) {
      if (!(err instanceof LlmUnavailable)) throw err;
      console.warn(`[analyst] 改用範本：${err.message}`);
      break;
    }
  }
  if (!content) content = templateReport({ groups: forModel, summary, lang });

  const metrics = { groups, summary };
  const week = Math.max(0, ...groups.map((g) => g.analysis.weeks));
  const saved = check(
    await db().from('analyst_reports')
      .insert({ class_id: cls.id, lang, content, metrics, week, prompt_version: ANALYST_PROMPT_VERSION, model })
      .select('content, model, lang, week, created_at')
      .single(),
  );
  return { report: toReport(saved), metrics };
}

export async function latestReport(cls) {
  const rows = check(
    await db().from('analyst_reports').select('content, model, lang, week, created_at')
      .eq('class_id', cls.id).order('created_at', { ascending: false }),
  );
  return rows[0] ? toReport(rows[0]) : null;
}

const toReport = (r) => ({ content: r.content, model: r.model, lang: r.lang, week: r.week, createdAt: r.created_at });

/** 每位玩家一列的指標表（研究用 CSV） */
export function metricRows({ groups }) {
  return groups.flatMap((g) => g.analysis.roles.map((r) => ({
    group: g.groupNo,
    coachEnabled: g.coachEnabled,
    role: r.role,
    human: r.human,
    nickname: g.nicknames?.[r.role] ?? '',
    weeks: g.analysis.weeks,
    totalCost: r.totalCost,
    peakOrder: r.peakOrder,
    bullwhip: r.bullwhip,
    avgInventory: r.avgInventory,
    avgBacklog: r.avgBacklog,
    alphaS: r.alphaS,
    beta: r.beta,
    r2: r.r2,
    betaReliable: r.reliable,
    fitWeeks: r.n,
    avgDecisionSec: r.avgDecisionSec,
    coachQuestions: g.coachByRole?.[r.role]?.questions ?? 0,
    coachAnswers: g.coachByRole?.[r.role]?.answers ?? 0,
  })));
}
