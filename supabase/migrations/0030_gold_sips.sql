-- Digital gold (e.g. bought in CRED): its SIPs, and the last price typed in from the gold app.
-- Null for every other holding. See src/lib/gold.ts for the shape.
alter table public.investments add column if not exists gold jsonb;
