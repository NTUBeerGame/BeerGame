// GET /api/teacher/dashboard            （Authorization: Bearer <教師代碼>）
// GET /api/teacher/dashboard?format=csv    下載全班所有期的紀錄（含決策耗時）
// GET /api/teacher/dashboard?format=coach  下載 AI 教練的提問、學生回答、回顧（研究分析、rubric 評分用）
// GET /api/teacher/dashboard?format=analysis  AI 分析助理：全班即時指標＋最近一次的報告
// GET /api/teacher/dashboard?format=metrics   下載每位玩家的指標（長鞭倍數、Sterman α/β…）
// 老師看得到每一組、每個角色的完整數據，包含本期還沒結算的決策。
import { route, bearerToken, check } from '../_lib/http.js';
import { db } from '../_lib/supabase.js';
import { getClassByTeacherToken, toRecord } from '../_lib/game.js';
import { ROLES, chainCost, getPlayerView } from '../../src/engine/index.js';
import { analyzeClass, latestReport, metricRows } from '../_lib/analyst.js';

export default route(['GET'], async (req, res) => {
  const cls = await getClassByTeacherToken(bearerToken(req));
  const sb = db();

  // 分析助理用的兩種格式另外算，不必載入整個後台
  if (req.query?.format === 'analysis') {
    const [metrics, report] = await Promise.all([analyzeClass(cls), latestReport(cls)]);
    return { metrics, report };
  }
  if (req.query?.format === 'metrics') {
    const rows = metricRows(await analyzeClass(cls));
    const cols = rows.length ? Object.keys(rows[0]) : ['group'];
    const lines = [cols, ...rows.map((r) => cols.map((c) => r[c]))].map((row) => row.map(csvCell).join(','));
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="beer-game-metrics-${cls.join_code}.csv"`);
    return res.status(200).send('\uFEFF' + lines.join('\n'));
  }

  const games = check(
    await sb.from('games')
      .select('id, code, group_no, status, phase, current_week, submitted_roles, coach_enabled')
      .eq('class_id', cls.id)
      .order('group_no'),
  );

  // 每組分開查，避免 Supabase 單次查詢 1000 筆的上限
  const groups = await Promise.all(
    games.map(async (g) => {
      const [gs, seats, records, pending, decisions, coach] = await Promise.all([
        sb.from('game_states').select('state').eq('game_id', g.id).single().then(check),
        sb.from('seats').select('role, nickname, controller, last_seen_at').eq('game_id', g.id).then(check),
        sb.from('round_records').select('*').eq('game_id', g.id).order('week').then(check),
        sb.from('orders').select('role, quantity, ship_qty').eq('game_id', g.id)
          .eq('week', g.current_week).then(check),
        sb.from('orders').select('week, role, decision_ms').eq('game_id', g.id).then(check),
        sb.from('coach_messages').select('week, role, kind, signal, content, prompt_version, model, created_at')
          .eq('game_id', g.id).order('created_at').then(check),
      ]);
      const msOf = (week, role) => decisions.find((d) => d.week === week && d.role === role)?.decision_ms ?? null;
      const humanRoles = seats.filter((s) => s.controller === 'human').map((s) => s.role);
      return {
        gameId: g.id,
        groupNo: g.group_no,
        code: g.code,
        status: g.status,
        phase: g.phase,
        week: g.current_week,
        coachEnabled: g.coach_enabled,
        // 這組所有真人都送出了沒（老師判斷能不能按結算）
        allSubmitted: humanRoles.every((r) => g.submitted_roles.includes(r)),
        roles: ROLES.map((role) => {
          const seat = seats.find((s) => s.role === role);
          const p = pending.find((o) => o.role === role);
          return {
            role,
            nickname: seat?.nickname ?? null, // null = 沒人坐，會自動代下
            controller: seat?.controller ?? 'auto',
            lastSeenAt: seat?.last_seen_at ?? null,
            submitted: Boolean(p),
            pendingOrder: p ? { order: p.quantity, ship: p.ship_qty } : null,
            view: getPlayerView(gs.state, role), // 本期即時狀態
          };
        }),
        groupTotalCost: chainCost(gs.state),
        records: records.map((r) => ({ ...toRecord(r), decisionMs: msOf(r.week, r.role) })),
        coachMessages: coach.map((m) => ({
          week: m.week, role: m.role, kind: m.kind, signal: m.signal, content: m.content,
          promptVersion: m.prompt_version, model: m.model, createdAt: m.created_at,
        })),
      };
    }),
  );

  const sendCsv = (name, header, rows) => {
    const lines = [header, ...rows].map((row) => row.map(csvCell).join(','));
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${name}-${cls.join_code}.csv"`);
    return res.status(200).send('\uFEFF' + lines.join('\n')); // BOM 讓 Excel 正確顯示中文
  };

  if (req.query?.format === 'csv') {
    const cols = ['week', 'role', 'beginInventory', 'received', 'incomingOrder', 'totalDemand',
      'shipped', 'inventory', 'backlog', 'order', 'orderSource', 'weekCost', 'totalCost', 'decisionMs'];
    return sendCsv('beer-game', ['group', 'coachEnabled', ...cols],
      groups.flatMap((g) => g.records.map((r) => [g.groupNo, g.coachEnabled, ...cols.map((k) => r[k])])));
  }

  if (req.query?.format === 'coach') {
    const cols = ['week', 'role', 'kind', 'signal', 'content', 'promptVersion', 'model', 'createdAt'];
    return sendCsv('beer-game-coach', ['group', ...cols],
      groups.flatMap((g) => g.coachMessages.map((m) => [g.groupNo, ...cols.map((k) => m[k])])));
  }

  return {
    class: {
      id: cls.id,
      name: cls.name,
      joinCode: cls.join_code,
      totalWeeks: cls.config.totalWeeks,
      pacing: cls.config.pacing,
      manualShipping: cls.config.manualShipping,
      demand: cls.config.demand,
      costs: { holding: cls.config.holdingCost, backlog: cls.config.backlogCost },
      agentStyle: cls.config.agentStyle ?? 'typical',
      coachMode: cls.config.coachMode ?? 'on',
      // 還沒有任何一組開始時，才能改 AI 設定
      canConfigure: groups.every((g) => g.status === 'waiting'),
    },
    groups,
  };
});

/** CSV 欄位：學生回答可能有逗號、引號、換行，要包起來 */
function csvCell(v) {
  if (v == null) return '';
  const str = String(v);
  return /[",\n\r]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
}
