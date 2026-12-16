-- 0003：Analyst Agent（教師端 AI 分析報告）
-- 用法：Supabase Dashboard → SQL Editor → 貼上整份 → Run（0001、0002 已執行過的前提下）
-- 可以重複執行，不會出錯。

create table if not exists analyst_reports (
  id             uuid primary key default gen_random_uuid(),
  class_id       uuid not null references classes(id) on delete cascade,
  lang           text not null default 'zh',
  content        text not null,          -- 給老師看的報告（簡易 Markdown）
  metrics        jsonb not null,         -- 產生報告當下的數據快照：之後重看報告時，數字和文字對得起來
  week           int,                    -- 產生報告時進行到第幾期
  prompt_version text,
  model          text,                   -- 'template' = 沒呼叫模型、用範本
  created_at     timestamptz not null default now()
);
create index if not exists analyst_reports_class_idx on analyst_reports(class_id, created_at desc);

-- 只有後端（service role）能讀寫
alter table analyst_reports enable row level security;
grant all on analyst_reports to service_role;
