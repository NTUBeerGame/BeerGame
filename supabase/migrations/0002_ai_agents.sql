-- 0002：AI Agent 功能（Coach Agent、決策耗時、A/B 分組）
-- 用法：Supabase Dashboard → SQL Editor → 貼上整份 → Run（0001 已經執行過的前提下）
-- 可以重複執行，不會出錯。

-- ── 決策耗時：從畫面出現到送出的毫秒數（Coach 的「作答太快」訊號、研究分析用）──
alter table orders add column if not exists decision_ms int check (decision_ms is null or decision_ms >= 0);

-- ── A/B 分組：這一組有沒有啟用 Coach Agent ──
alter table games add column if not exists coach_enabled boolean not null default true;

-- ── Coach Agent 的提問、玩家回答、遊戲結束的回顧 ──
create table if not exists coach_messages (
  id             uuid primary key default gen_random_uuid(),
  game_id        uuid not null references games(id) on delete cascade,
  role           text not null,
  week           int  not null,          -- 提問針對的那一期；debrief 用 0
  kind           text not null check (kind in ('question', 'answer', 'debrief')),
  signal         text,                   -- 觸發提問的行為訊號，例如 SUPPLY_LINE_IGNORED
  content        text not null,
  prompt_version text,                   -- 例如 coach-v1，方便逐版比較
  model          text,                   -- 例如 claude-sonnet-5-5；'template' = 沒呼叫模型、用範本
  created_at     timestamptz not null default now(),
  unique (game_id, role, week, kind)
);
create index if not exists coach_messages_game_idx on coach_messages(game_id);

-- 只有後端（service role）能讀寫，瀏覽器碰不到
alter table coach_messages enable row level security;
grant all on coach_messages to service_role;

-- ── 送出決策：多一個決策耗時參數 ──
drop function if exists submit_order(uuid, int, text, int, int);

create or replace function submit_order(
  p_game_id uuid, p_week int, p_role text, p_quantity int, p_ship int, p_decision_ms int default null
)
returns text[]
language plpgsql
set search_path = public
as $$
declare
  v_week   int;
  v_status text;
  v_phase  text;
  v_roles  text[];
begin
  select current_week into v_week from game_states where game_id = p_game_id for update;
  if not found then raise exception 'GAME_NOT_FOUND'; end if;

  select status, phase into v_status, v_phase from games where id = p_game_id;
  if v_status <> 'playing' then raise exception 'NOT_PLAYING'; end if;
  if v_phase <> 'decision' then raise exception 'NOT_DECISION_PHASE'; end if;
  if v_week <> p_week then raise exception 'WEEK_MISMATCH'; end if;

  insert into orders (game_id, week, role, quantity, ship_qty, source, decision_ms)
  values (p_game_id, p_week, p_role, p_quantity, p_ship, 'human', p_decision_ms)
  on conflict (game_id, week, role)
  do update set quantity = excluded.quantity, ship_qty = excluded.ship_qty,
                decision_ms = excluded.decision_ms, source = 'human', created_at = now();

  select coalesce(array_agg(role order by role), '{}') into v_roles
  from orders where game_id = p_game_id and week = p_week;

  update games set submitted_roles = v_roles, updated_at = now() where id = p_game_id;
  return v_roles;
end;
$$;

revoke execute on function submit_order(uuid, int, text, int, int, int) from public, anon, authenticated;
grant execute on function submit_order(uuid, int, text, int, int, int) to service_role;
