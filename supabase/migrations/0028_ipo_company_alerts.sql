-- IPO company figures (sales, profit, cash flow, ratios) and phone alerts for IPO dates. Server-only, like 0027.
alter table public.ipo_market add column if not exists company jsonb;
alter table public.ipo_market add column if not exists company_at timestamptz;

-- One row per alert already pushed, so nobody is told twice.
create table if not exists public.ipo_pushes (
  user_id uuid not null references auth.users (id) on delete cascade,
  key text not null check (length(key) <= 300),
  sent_at timestamptz not null default now(),
  primary key (user_id, key)
);
alter table public.ipo_pushes enable row level security;
