"use client";

/** Loads the published fund list (refreshed every weekday, see scripts/fund-data.mjs) and live NAV history. */
import { useEffect, useMemo, useState } from "react";
import { create } from "zustand";
import { codeFromIdentifier, type PriceCodes } from "../prices";
import type { Investment } from "../types";
import { FundBook, type FundList } from "./analysis";
import { parseNavRows, type NavPoint } from "./metrics";

const BASE = `${(process.env.NEXT_PUBLIC_BASE_PATH || "").replace(/\/$/, "")}/funds`;

interface State {
  book: FundBook | null;
  busy: boolean;
  failed: boolean;
}
export const useFundStore = create<State>(() => ({ book: null, busy: false, failed: false }));

export async function loadFunds(): Promise<void> {
  const s = useFundStore.getState();
  if (s.book || s.busy) return;
  useFundStore.setState({ busy: true, failed: false });
  try {
    const r = await fetch(`${BASE}/list.json`, { cache: "no-cache" });
    if (!r.ok) throw new Error(String(r.status));
    useFundStore.setState({ book: new FundBook((await r.json()) as FundList), busy: false });
  } catch {
    useFundStore.setState({ busy: false, failed: true });
  }
}

export function useFunds(): State {
  const s = useFundStore();
  useEffect(() => {
    void loadFunds();
  }, []);
  return s;
}

/** Your holdings by the scheme they belong to (whichever plan you hold). Fund code = typed in, or learned by the price lookup. */
export function useOwnedFunds(book: FundBook | null, investments: Investment[], codes: PriceCodes | undefined): Map<number, Investment[]> {
  return useMemo(() => {
    const m = new Map<number, Investment[]>();
    if (!book) return m;
    for (const i of investments) {
      if (i.archived || (i.type !== "mutual_fund" && i.type !== "etf")) continue;
      const f = book.find(codeFromIdentifier("fund", i.identifier) ?? codes?.[i.id]?.code) ?? book.findByName(i.name);
      if (f) m.set(f.c, [...(m.get(f.c) ?? []), i]);
    }
    return m;
  }, [book, investments, codes]);
}

export interface FundDetails {
  /** [scheme code, full plan name, NAV, date] */
  plans: [number, string, number, string][];
  /** One NAV a week for five years, matching FundList.weeks. */
  weekly?: (number | null)[];
  info: { on: string; objective: string | null; load: string | null; min: string | null; launch: string | null; site: string | null } | null;
}

function useLoad<T>(key: string | null, load: () => Promise<T>): { data: T | null; failed: boolean; retry: () => void } {
  const [got, setGot] = useState<{ key: string; data: T | null; failed: boolean } | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!key) return;
    let on = true;
    load().then(
      (data) => on && setGot({ key, data, failed: false }),
      () => on && setGot({ key, data: null, failed: true }),
    );
    return () => {
      on = false;
    };
    // `load` is remade each render; `key` says when it really changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, n]);
  const now = got && got.key === key ? got : null;
  return { data: now?.data ?? null, failed: now?.failed ?? false, retry: () => (setGot(null), setN(n + 1)) };
}

export function useFundDetails(code: number | null, shards: number) {
  return useLoad<FundDetails | null>(code ? `${code}` : null, () => loadDetails(code!, shards));
}

const navs = new Map<number, Promise<NavPoint[]>>();

/** Every daily NAV of one plan, straight from mfapi.in. Kept for this visit. */
export function fetchNavs(code: number): Promise<NavPoint[]> {
  const had = navs.get(code);
  if (had) return had;
  // Without a date the answer can come from a shared cache that leaves out the header browsers need.
  const p = fetch(`https://api.mfapi.in/mf/${code}?startDate=2000-01-01`, { signal: AbortSignal.timeout(90_000) })
    .then((r) => {
      if (!r.ok) throw new Error(String(r.status));
      return r.json();
    })
    .then((j) => {
      const pts = parseNavRows(j?.data ?? []);
      if (pts.length < 2) throw new Error("No NAVs");
      return pts;
    });
  p.catch(() => navs.delete(code));
  navs.set(code, p);
  return p;
}

export function weeklyPoints(details: FundDetails | null, weeks: string[] | undefined): NavPoint[] | null {
  if (!details?.weekly || !weeks) return null;
  const pts = weeks.map((d, i) => [d, details.weekly![i]] as [string, number | null]).filter((p): p is NavPoint => p[1] != null);
  return pts.length > 1 ? pts : null;
}

const loadDetails = async (code: number, shards: number): Promise<FundDetails | null> => {
  const r = await fetch(`${BASE}/d/${code % shards}.json`, { cache: "no-cache" });
  if (!r.ok) throw new Error(String(r.status));
  return ((await r.json()) as Record<string, FundDetails>)[code] ?? null;
};

/** The same funds' weekly NAVs from our own copy: quick, and there when mfapi.in is slow. */
export function useManyWeekly(codes: number[], list: FundList) {
  return useLoad<Record<number, NavPoint[] | null>>(codes.length ? `w${codes.join(",")}` : null, async () => {
    const all = await Promise.all(codes.map((c) => loadDetails(c, list.shards).catch(() => null)));
    return Object.fromEntries(codes.map((c, i) => [c, weeklyPoints(all[i], list.weeks)]));
  });
}

export const useNavs = (code: number | null) => useLoad(code ? `n${code}` : null, () => fetchNavs(code!));

export function useManyNavs(codes: number[]) {
  return useLoad<Record<number, NavPoint[] | null>>(codes.length ? codes.join(",") : null, async () => {
    const all = await Promise.all(codes.map((c) => fetchNavs(c).catch(() => null)));
    return Object.fromEntries(codes.map((c, i) => [c, all[i]]));
  });
}

// ------------------------------------------------------------------ funds picked to compare (kept on this device)
const KEY = "nudge:funds:compare";
export const MAX_COMPARE = 5;
export const useCompare = create<{ codes: number[]; ready: boolean }>(() => ({ codes: [], ready: false }));

export function readCompare() {
  if (useCompare.getState().ready) return;
  let codes: number[] = [];
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    if (Array.isArray(v)) codes = v.filter((x) => Number.isInteger(x)).slice(0, MAX_COMPARE);
  } catch {
    /* none */
  }
  useCompare.setState({ codes, ready: true });
}

/** Adds or removes a fund. False when five are already picked. */
export function toggleCompare(code: number): boolean {
  readCompare();
  const { codes } = useCompare.getState();
  const has = codes.includes(code);
  if (!has && codes.length >= MAX_COMPARE) return false;
  const next = has ? codes.filter((c) => c !== code) : [...codes, code];
  useCompare.setState({ codes: next });
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* private mode */
  }
  return true;
}
