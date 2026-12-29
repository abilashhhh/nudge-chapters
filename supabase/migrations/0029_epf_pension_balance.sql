-- The part of an EPF balance that sits in the pension scheme (EPS), so it can be shown apart from the PF money.
alter table public.investments add column if not exists pension_balance numeric;
