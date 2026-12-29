-- Live IPO list (Markets → IPOs). Market data only: what you applied for stays in ipo_applications.
-- Filled by the `ipo-feed` Edge Function from Upstox's official IPO API. The app never reads these tables
-- directly (row level security on, no policies): the function checks who is asking and returns the rows.

create table if not exists public.ipo_market (
  id text primary key check (length(id) <= 200),
  data jsonb not null,
  status text not null check (status in ('upcoming', 'open', 'closed', 'listed')),
  -- When the summary (dates, price band, subscription) and the details (lot size, registrar…) were last read.
  checked_at timestamptz not null default now(),
  details_at timestamptz,
  first_seen_at timestamptz not null default now()
);
create index if not exists ipo_market_status_idx on public.ipo_market (status);

-- One reading a day of how many times each issue was subscribed, kept for looking back.
create table if not exists public.ipo_subscription_days (
  ipo_id text not null references public.ipo_market (id) on delete cascade,
  day date not null,
  times numeric not null check (times >= 0),
  read_at timestamptz not null default now(),
  primary key (ipo_id, day)
);

-- One row: how the last sync went.
create table if not exists public.ipo_feed_state (
  only_row boolean primary key default true check (only_row),
  started_at timestamptz,
  ok_at timestamptz,
  error text
);
insert into public.ipo_feed_state (only_row) values (true) on conflict do nothing;

alter table public.ipo_market enable row level security;
alter table public.ipo_subscription_days enable row level security;
alter table public.ipo_feed_state enable row level security;

-- Every 30 minutes from 8:30 am to 8:00 pm in India (03:00–14:30 UTC), using the same shared secret as send-alarms.
select cron.schedule('ipo-feed', '*/30 3-14 * * *', $cron$
  select net.http_post(
    url := 'https://mzmcvnqmdyvlzzppzfyo.supabase.co/functions/v1/ipo-feed',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select value from public.app_secrets where name = 'cron_secret')),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  );
$cron$);
