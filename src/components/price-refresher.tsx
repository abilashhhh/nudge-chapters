"use client";

/**
 * Fetches the latest stock prices and fund NAVs when the app opens (and when you come back to it
 * after a while), then saves them on each holding. Signed-in accounts only — the lookup runs in the
 * Supabase Edge Function `market-prices`, because stock-price sites can't be called from a browser.
 */
import { useEffect } from "react";
import { create } from "zustand";
import { getSupabase } from "@/lib/data/supabase";
import { todayISO } from "@/lib/dates";
import { metalOf, movedPrice } from "@/lib/gold";
import { refreshIpos } from "@/lib/ipo-feed";
import { missingUnits, newCodes, priceItems, priceKind, priceUpdates, unitsAt, type PriceResult } from "@/lib/prices";
import { useStore } from "@/lib/store";
import type { Investment } from "@/lib/types";

/** Don't look prices up again within this long (they only change once a trading day for funds). */
const MIN_GAP_MS = 15 * 60_000;
const LAST_KEY = "nudge:prices:last";

interface PriceState {
  busy: boolean;
  /** When prices were last checked on this device (ms). */
  at: number | null;
  updated: number;
  failed: { id: string; error: string }[];
}

export const usePrices = create<PriceState>(() => ({ busy: false, at: readLast(), updated: 0, failed: [] }));

function readLast(): number | null {
  try {
    const v = Number(localStorage.getItem(LAST_KEY));
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch {
    return null;
  }
}

/** Is live pricing possible here (a signed-in account with at least one stock or fund)? */
export function livePricesAvailable(): boolean {
  const { repo, ds } = useStore.getState();
  return repo?.kind === "supabase" && !!ds && priceItems(ds.investments).length > 0;
}

/** Look up and save prices now. `force` skips the 15-minute wait. Returns how many holdings changed. */
export async function refreshPrices(force = false): Promise<number> {
  const store = useStore.getState();
  const { ds, repo } = store;
  if (!ds || repo?.kind !== "supabase" || ds.profile.preferences.livePrices?.off) return 0;
  const st = usePrices.getState();
  if (st.busy) return 0;
  if (!force && st.at && Date.now() - st.at < MIN_GAP_MS) return 0;
  const codes = ds.profile.preferences.livePrices?.codes ?? {};
  const items = priceItems(ds.investments, codes);
  if (!items.length) return 0;

  usePrices.setState({ busy: true });
  try {
    const { data, error } = await getSupabase().functions.invoke<{ results: PriceResult[] }>("market-prices", { body: { items } });
    if (error) throw error;
    const results = data?.results ?? [];
    const cur = useStore.getState().ds ?? ds;
    const updates = priceUpdates(cur.investments, results);
    for (const u of updates) await useStore.getState().patch("investments", u.id, u.patch);
    const learned = newCodes(items, results, codes);
    if (learned) await useStore.getState().updatePrefs({ livePrices: { ...cur.profile.preferences.livePrices, codes: learned } });
    const at = Date.now();
    try {
      localStorage.setItem(LAST_KEY, String(at));
    } catch {
      /* private mode */
    }
    usePrices.setState({ at, updated: updates.length, failed: results.filter((r) => !r.ok).map((r) => ({ id: r.id, error: r.error ?? "Not found" })) });
    return updates.length;
  } finally {
    usePrices.setState({ busy: false });
  }
}

/**
 * Purchases and SIPs saved without units (e.g. a SIP marked paid): look up the NAV / price on the day of each one
 * and save the units it bought, so invested, units and average cost all agree.
 */
let filling = false;
export async function fillMissingUnits(): Promise<number> {
  const { ds, repo } = useStore.getState();
  if (filling || !ds || repo?.kind !== "supabase" || ds.profile.preferences.livePrices?.off) return 0;
  const todo = missingUnits(ds.investments, ds.transactions, ds.profile.preferences.livePrices?.codes ?? {}).slice(0, 30);
  if (!todo.length) return 0;
  filling = true;
  try {
    const { data, error } = await getSupabase().functions.invoke<{ results: PriceResult[] }>("market-prices", { body: { items: todo.map(({ txId: _t, ...i }) => i) } });
    if (error) return 0;
    let n = 0;
    for (const r of data?.results ?? []) {
      const t = useStore.getState().ds?.transactions.find((x) => x.id === r.id);
      const inv = t && useStore.getState().ds?.investments.find((i) => i.id === t.investment_id);
      const kind = inv && priceKind(inv.type);
      if (!t || !kind || !r.at || t.units != null || (t.type !== "invest_buy" && t.type !== "invest_sell")) continue;
      await useStore.getState().patch("transactions", t.id, { price: r.at.price, units: unitsAt(kind, t.type, t.amount, r.at.price) });
      n++;
    }
    return n;
  } catch {
    return 0; // offline: next time
  } finally {
    filling = false;
  }
}

const etfItem = (etf: string, id: string, on?: string) => ({ id, kind: "stock" as const, code: etf, name: etf, ...(on ? { on } : {}) });

/** A metal ETF's price on each of these days, by day. Empty when it can't be looked up. */
async function etfOn(etf: string | null, days: string[]): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  if (!etf || !days.length || useStore.getState().repo?.kind !== "supabase") return out;
  try {
    const { data } = await getSupabase().functions.invoke<{ results: PriceResult[] }>("market-prices", { body: { items: [etfItem(etf, "now"), ...days.slice(0, 40).map((d) => etfItem(etf, d, d))] } });
    for (const r of data?.results ?? []) {
      if (r.id === "now") { if (r.ok && r.price) out.now = r.price; }
      else if (r.at?.price) out[r.id] = r.at.price;
    }
  } catch {
    /* offline: the saved price is used */
  }
  return out;
}

/** What a gram cost on each of these days, worked out from the last price typed in. */
export async function goldPricesOn(inv: Investment, days: string[]): Promise<Record<string, number>> {
  const ref = inv.gold?.ref;
  const saved = Number(inv.current_price ?? ref?.price ?? 0);
  const out = Object.fromEntries(days.map((d) => [d, saved]));
  if (!ref) return out;
  const etf = await etfOn(metalOf(inv).etf, [...new Set([ref.date, ...days])]);
  const then = ref.etf ?? etf[ref.date];
  if (then) for (const d of days) if (d === ref.date) out[d] = ref.price; else if (etf[d]) out[d] = movedPrice(ref, then, etf[d]);
  return out;
}

let goldAt = 0;
/** Moves each metal's price with the market since it was last typed in from its app. */
export async function refreshGold(force = false): Promise<void> {
  const { ds, repo } = useStore.getState();
  if (!ds || repo?.kind !== "supabase" || ds.profile.preferences.livePrices?.off) return;
  if (!force && Date.now() - goldAt < MIN_GAP_MS) return;
  const today = todayISO(ds.profile.timezone);
  // On the day it was typed in, the typed price is the newest there is.
  const list = ds.investments.filter((i) => !i.archived && i.gold?.ref && i.gold.ref.date < today && metalOf(i).etf);
  if (!list.length) return;
  goldAt = Date.now();
  const codes = [...new Set(list.map((i) => metalOf(i).etf!))];
  const prices = Object.fromEntries(await Promise.all(codes.map(async (c) => [c, await etfOn(c, [...new Set(list.filter((i) => metalOf(i).etf === c).map((i) => i.gold!.ref!.date))])] as const)));
  for (const i of list) {
    const ref = i.gold!.ref!;
    const etf = prices[metalOf(i).etf!];
    const then = ref.etf ?? etf[ref.date];
    if (!then || !etf.now) continue;
    const price = movedPrice(ref, then, etf.now);
    if (Math.abs(price - Number(i.current_price ?? 0)) < 0.005 && i.value_as_of === today) continue;
    // Changed meanwhile (a new price typed in, a SIP edited): leave it for next time.
    const cur = useStore.getState().ds?.investments.find((x) => x.id === i.id);
    if (cur?.gold !== i.gold) continue;
    await useStore.getState().patch("investments", i.id, { current_price: price, value_as_of: today });
  }
}

/** Mounted once in the app shell. */
export function PriceRefresher() {
  const status = useStore((s) => s.status);
  const repoKind = useStore((s) => s.repo?.kind);
  useEffect(() => {
    if (status !== "ready" || repoKind !== "supabase") return;
    const run = () => {
      void refreshPrices().catch(() => undefined).then(() => fillMissingUnits());
      void refreshGold().catch(() => undefined);
      void refreshIpos();
    };
    run();
    const onVis = () => {
      if (document.visibilityState === "visible") run();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [status, repoKind]);
  return null;
}

// ---------------------------------------------------------------------------
// A year of daily prices / NAVs per holding, for the charts on holding tiles and pages.
// Fetched at most once a day per device and kept in this browser; nothing is saved to your data.

const HISTORY_KEY = "nudge:prices:history:v1";
type History = Record<string, [string, number][]>;

export const usePriceHistory = create<{ day: string | null; points: History }>(() => readHistory());

function readHistory(): { day: string | null; points: History } {
  try {
    const v = JSON.parse(localStorage.getItem(HISTORY_KEY) ?? "null");
    if (v && typeof v.day === "string" && v.points && typeof v.points === "object") return v;
  } catch {
    /* none yet */
  }
  return { day: null, points: {} };
}

let historyLoad: Promise<void> | null = null;

/** Loads the year of prices once a day (signed-in accounts only). */
export function loadPriceHistory(): Promise<void> {
  const { ds, repo } = useStore.getState();
  const today = new Date().toISOString().slice(0, 10);
  if (!ds || repo?.kind !== "supabase" || ds.profile.preferences.livePrices?.off) return Promise.resolve();
  const items = priceItems(ds.investments, ds.profile.preferences.livePrices?.codes ?? {});
  const have = usePriceHistory.getState();
  if (!items.length || (have.day === today && items.every((i) => have.points[i.id]))) return Promise.resolve();
  historyLoad ??= (async () => {
    try {
      const { data, error } = await getSupabase().functions.invoke<{ results: (PriceResult & { points?: [string, number][] })[] }>("market-prices", { body: { items, history: "1y" } });
      if (error) return;
      const points: History = { ...have.points };
      for (const r of data?.results ?? []) if (r.ok && r.points?.length) points[r.id] = r.points;
      const next = { day: today, points };
      usePriceHistory.setState(next);
      try {
        localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
      } catch {
        /* storage full: keep it for this visit */
      }
    } catch {
      /* offline: try again next time */
    } finally {
      historyLoad = null;
    }
  })();
  return historyLoad;
}

/** Price history for one holding ([date, price] oldest first), or [] while loading / unavailable. */
export function useHoldingHistory(id: string | null | undefined): [string, number][] {
  const pts = usePriceHistory((s) => (id ? s.points[id] : undefined));
  const ready = useStore((s) => s.status === "ready");
  useEffect(() => {
    if (ready) void loadPriceHistory();
  }, [ready]);
  return pts ?? [];
}
