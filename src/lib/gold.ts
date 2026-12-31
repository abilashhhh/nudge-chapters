/**
 * Digital gold, silver and other metals bought through an app such as CRED: SIPs, one-time payments, streak
 * bonuses and price. Pure: no network, no React.
 *
 * One holding (an Investment with `gold` set, whatever the metal) carries every SIP into it in `gold.sips`. An instalment becomes a
 * purchase only once it's added, tagged with the SIP it belongs to; until then it's money still to go out.
 */
import { addDays, monthKey } from "./dates";
import { perMonth, occurrences } from "./engine/schedule";
import { round2 } from "./money";
import type { GoldHolding, GoldSip, Investment, ISODate, Transaction } from "./types";

/** GST on every purchase of gold, silver or platinum. It isn't returned when you sell. */
export const GOLD_GST = 0.03;

/** The metals with a known tax and symbol, and the exchange-traded fund whose price each follows in India (platinum has none). */
export const METALS: Record<string, { label: string; badge: string; gst: number; etf: string | null }> = {
  gold: { label: "Gold", badge: "Au", gst: GOLD_GST, etf: "GOLDBEES" },
  silver: { label: "Silver", badge: "Ag", gst: GOLD_GST, etf: "SILVERBEES" },
  platinum: { label: "Platinum", badge: "Pt", gst: GOLD_GST, etf: null },
};

/** What a holding is made of. Anything outside the list keeps the name it was given, with no tax worked out. */
export function metalOf(inv: Pick<Investment, "gold">) {
  const id = inv.gold?.metal ?? "gold";
  return { id, ...(METALS[id] ?? { label: id, badge: id.slice(0, 2), gst: 0, etf: null }) };
}

/**
 * CRED's daily SIP streak offer: extra gold on these instalments only, worked out on that one instalment (GST
 * included). From the offer's terms as posted on DesiDime in Dec 2026; the 1st day's 2% matches what CRED actually credits.
 */
export const STREAK_BONUS: { n: number; pct: number }[] = [
  { n: 1, pct: 2 }, { n: 7, pct: 3 }, { n: 14, pct: 3 }, { n: 30, pct: 5 }, { n: 45, pct: 5 },
  { n: 60, pct: 5 }, { n: 90, pct: 10 }, { n: 180, pct: 20 }, { n: 365, pct: 30 },
];
export const BONUS_MIN_SIP = 150;
export const BONUS_MAX = 2000;

const round4 = (n: number) => Math.round(n * 1e4) / 1e4;
const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

/** Extra gold, in rupees, on the nth instalment of a daily gold SIP. */
export function streakBonus(sip: Pick<GoldSip, "amount" | "every">, n: number, amount = sip.amount): number {
  if (sip.every !== "daily" || sip.amount < BONUS_MIN_SIP) return 0;
  const pct = STREAK_BONUS.find((b) => b.n === n)?.pct ?? 0;
  return round2(Math.min(BONUS_MAX, (amount * pct) / 100));
}

/** Grams that `paid` rupees (GST included) buys at a price before GST. */
export const gramsFor = (paid: number, price: number, gst = GOLD_GST) => (price > 0 ? round6(paid / (1 + gst) / price) : 0);

// ---------------------------------------------------------------- the schedule

export interface Due {
  date: ISODate;
  amount: number;
}

/** Every instalment date up to `to`, days marked missed left out. */
export function instalments(sip: GoldSip, to: ISODate): Due[] {
  const out: Due[] = [];
  for (const t of sip.terms) {
    const spec = t.every === "daily"
      ? { frequency: "custom" as const, interval_days: 1, start_date: t.from, end_date: t.to }
      : { frequency: t.every, start_date: t.from, end_date: t.to };
    for (const date of occurrences(spec, t.from, to)) if (!sip.missed?.includes(date)) out.push({ date, amount: t.amount });
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : 1));
}

export const sipTag = (id: string) => `gold-sip:${id}`;
const BONUS_TAG = "gold-bonus:";
/** On a purchase whose grams were worked out here rather than typed in from the app. */
export const EST_TAG = "gold-est";
export const bonusOf = (t: Pick<Transaction, "tags">) => Number(t.tags?.find((x) => x.startsWith(BONUS_TAG))?.slice(BONUS_TAG.length) ?? 0) || 0;

/** The purchases already added for a SIP. */
export function sipPurchases(sip: Pick<GoldSip, "id">, txs: Transaction[]): Transaction[] {
  const tag = sipTag(sip.id);
  return txs.filter((t) => t.type === "invest_buy" && t.tags?.includes(tag));
}

/** A paused SIP is running again once its restart date comes. */
export function statusOf(sip: GoldSip, today: ISODate): GoldSip["status"] {
  return sip.status === "paused" && sip.terms.some((t) => !t.to && t.from <= today) ? "active" : sip.status;
}

export interface SipState {
  sip: GoldSip;
  /** Running now, paused (perhaps with a restart date) or cancelled. */
  status: "active" | "paused" | "cancelled";
  /** Instalments up to today not added yet. */
  waiting: Due[];
  next: Due | null;
  /** Instalments in a row so far, waiting ones included. */
  streak: number;
  paid: number;
  grams: number;
  bonus: number;
  /** The next instalment that earns extra gold (an estimate: it needs every day until then to go through). */
  nextBonus: { n: number; pct: number; amount: number; date: ISODate } | null;
}

/** Instalments in a row up to and including `upTo`: a missed day or a pause starts the count again. */
export function streakAt(sip: GoldSip, upTo: ISODate): number {
  // A count typed in from the gold app wins over what was worked out before it.
  const fix = sip.streak && sip.streak.date <= upTo ? sip.streak : null;
  let n = fix ? fix.n : sip.before?.count ?? 0;
  let last: ISODate | null = fix ? fix.date : sip.before?.date ?? null;
  const gapDays = sip.every === "daily" ? 1 : sip.every === "weekly" ? 7 : 31;
  for (const d of instalments(sip, upTo)) {
    if (fix && d.date <= fix.date) continue;
    if (last && d.date > addDays(last, gapDays)) n = 0;
    n++;
    last = d.date;
  }
  // The latest day was missed, or the SIP has been stopped for a while.
  if (last && upTo > addDays(last, gapDays)) n = 0;
  else if (last && sip.missed?.some((m) => m > last! && m <= upTo)) n = 0;
  return n;
}

/** `metal` decides whether the streak offer applies: it's on gold only. */
export function sipState(sip: GoldSip, txs: Transaction[], today: ISODate, metal = "gold"): SipState {
  const own = sipPurchases(sip, txs);
  const done = new Set(own.map((t) => t.occurrence_date ?? t.date));
  const waiting = instalments(sip, today).filter((d) => !done.has(d.date));
  const next = instalments(sip, addDays(today, 400)).find((d) => d.date > today && !done.has(d.date)) ?? null;
  const status = statusOf(sip, today);
  const streak = streakAt(sip, today);
  let nextBonus: SipState["nextBonus"] = null;
  if (next && sip.every === "daily" && metal === "gold") {
    const base = streakAt(sip, addDays(next.date, -1));
    const m = STREAK_BONUS.find((b) => b.n > base);
    if (m) {
      const amount = streakBonus({ every: sip.every, amount: next.amount }, m.n);
      if (amount > 0) nextBonus = { ...m, amount, date: addDays(next.date, m.n - base - 1) };
    }
  }
  return {
    sip, status, waiting, next, streak, nextBonus,
    paid: round2((sip.before?.paid ?? 0) + own.reduce((s, t) => s + t.amount, 0)),
    grams: round6((sip.before?.grams ?? 0) + own.reduce((s, t) => s + (t.units ?? 0), 0)),
    bonus: round2((sip.before?.bonus ?? 0) + own.reduce((s, t) => s + bonusOf(t), 0)),
  };
}

/** What the running SIPs take out in an average month. */
export function goldMonthly(inv: Pick<Investment, "gold" | "archived">, today: ISODate): number {
  if (inv.archived) return 0;
  return round2((inv.gold?.sips ?? []).reduce((s, sip) => {
    if (statusOf(sip, today) !== "active") return s;
    return s + sip.amount * (sip.every === "daily" ? perMonth("custom", 1) : perMonth(sip.every));
  }, 0));
}

export interface GoldMonth {
  sip: GoldSip;
  month: string;
  /** The month's last instalment: when all of it will have gone out. */
  date: ISODate;
  paid: number;
  left: number;
  txIds: string[];
}

/** One line per SIP per month, so a daily SIP isn't thirty separate payments. */
export function goldMonths(inv: Investment, txs: Transaction[], to: ISODate): GoldMonth[] {
  const out: GoldMonth[] = [];
  for (const sip of inv.gold?.sips ?? []) {
    const own = new Map(sipPurchases(sip, txs).map((t) => [t.occurrence_date ?? t.date, t]));
    const by = new Map<string, GoldMonth>();
    const at = (d: ISODate) => {
      const k = monthKey(d);
      let m = by.get(k);
      if (!m) by.set(k, (m = { sip, month: k, date: d, paid: 0, left: 0, txIds: [] }));
      if (d > m.date) m.date = d;
      return m;
    };
    for (const d of instalments(sip, to)) if (!own.has(d.date)) at(d.date).left += d.amount;
    for (const [d, t] of own) {
      const m = at(d);
      m.paid += t.amount;
      m.txIds.push(t.id);
    }
    for (const m of by.values()) out.push({ ...m, paid: round2(m.paid), left: round2(m.left) });
  }
  return out;
}

// ---------------------------------------------------------------- changing a SIP

const close = (terms: GoldSip["terms"], from: ISODate) =>
  terms.filter((t) => t.from < from).map((t) => (!t.to || t.to >= from ? { ...t, to: addDays(from, -1) } : t));

/** New amount or frequency from a date on. What was due before it stays as it was. */
export function changeSip(sip: GoldSip, from: ISODate, amount: number, every: GoldSip["every"]): GoldSip {
  return { ...sip, amount, every, status: "active", terms: [...close(sip.terms, from), { from, to: null, amount, every }] };
}

/** No instalments from `from`, until `resume` if one is given. */
export function pauseSip(sip: GoldSip, from: ISODate, resume?: ISODate | null): GoldSip {
  const terms = close(sip.terms, from);
  if (resume) terms.push({ from: resume, to: null, amount: sip.amount, every: sip.every });
  return { ...sip, status: "paused", terms };
}

export function cancelSip(sip: GoldSip, from: ISODate): GoldSip {
  return { ...sip, status: "cancelled", terms: close(sip.terms, from) };
}

export function newSip(id: string, from: ISODate, amount: number, every: GoldSip["every"]): GoldSip {
  return { id, amount, every, status: "active", terms: [{ from, to: null, amount, every }] };
}

/** The purchase an instalment becomes: gold after GST, plus any streak bonus. */
export function instalmentDraft(inv: Investment, sip: GoldSip, due: Due, price: number): Partial<Transaction> & { type: "invest_buy" } {
  const n = streakAt(sip, due.date);
  const metal = metalOf(inv);
  const bonus = metal.id === "gold" ? streakBonus({ every: sip.every, amount: due.amount }, n) : 0;
  return {
    type: "invest_buy",
    date: due.date,
    occurrence_date: due.date,
    amount: due.amount,
    account_id: inv.sip_account_id ?? null,
    investment_id: inv.id,
    units: round6(gramsFor(due.amount, price, metal.gst) + gramsFor(bonus, price, metal.gst)),
    price: round4(price),
    description: `${metal.label} SIP · ${sip.every === "daily" ? "day" : "payment"} ${n}${bonus ? " · bonus" : ""}`,
    // The same day can't be added twice, even from two devices.
    import_hash: `${sipTag(sip.id)}:${due.date}`,
    is_partial: false,
    reconciled: false,
    tags: [sipTag(sip.id), EST_TAG, ...(bonus ? [`${BONUS_TAG}${bonus}`] : [])],
  };
}

// ---------------------------------------------------------------- one-time payments and history

/** A payment made once, outside any SIP. Grams come from the app when typed in; otherwise they're worked out. */
export function onceDraft(inv: Investment, o: { date: ISODate; amount: number; grams?: number | null; price: number }): Partial<Transaction> & { type: "invest_buy" } {
  const metal = metalOf(inv);
  const typed = o.grams != null && o.grams > 0;
  const units = typed ? round6(o.grams!) : gramsFor(o.amount, o.price, metal.gst);
  return {
    type: "invest_buy",
    date: o.date,
    amount: o.amount,
    account_id: inv.sip_account_id ?? null,
    investment_id: inv.id,
    units,
    price: round4(typed ? o.amount / (1 + metal.gst) / units : o.price),
    description: `${metal.label} · one-time`,
    is_partial: false,
    reconciled: false,
    tags: typed ? [] : [EST_TAG],
  };
}

/** Purchases outside every SIP. */
export function oncePurchases(inv: Pick<Investment, "id">, txs: Transaction[]): Transaction[] {
  return txs.filter((t) => t.type === "invest_buy" && t.investment_id === inv.id && !t.tags?.some((x) => x.startsWith("gold-sip:") || x === "opening"));
}

export interface Payment {
  id: string;
  date: ISODate;
  /** Which payment in a row it was (SIPs only). */
  n?: number;
  paid: number;
  grams: number;
  bonus: number;
  /** Before GST, per gram. */
  price?: number | null;
  /** Grams worked out here. */
  est: boolean;
  /** A day that failed: nothing was bought. */
  failed?: boolean;
  /** Bought before tracking began, perhaps several payments in one line. */
  before?: number;
  tx?: Transaction;
}

const toPayment = (t: Transaction, n?: number): Payment => ({ id: t.id, date: t.date, n, paid: t.amount, grams: t.units ?? 0, bonus: bonusOf(t), price: t.price, est: !!t.tags?.includes(EST_TAG), tx: t });
const newest = (a: Payment, b: Payment) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0);

/** Every payment of a SIP, newest first: what came before tracking, each purchase added, and the days that failed. */
export function sipHistory(sip: GoldSip, txs: Transaction[]): Payment[] {
  const b = sip.before;
  return [
    ...sipPurchases(sip, txs).map((t) => toPayment(t, streakAt(sip, t.occurrence_date ?? t.date))),
    ...(sip.missed ?? []).map((d): Payment => ({ id: `missed:${d}`, date: d, paid: 0, grams: 0, bonus: 0, est: false, failed: true })),
    ...(b ? [{ id: "before", date: b.date, n: b.count, paid: b.paid, grams: b.grams, bonus: b.bonus, est: false, before: b.count }] : []),
  ].sort(newest);
}

/** Every one-time payment, newest first, with whatever the holding began with that no SIP accounts for. */
export function onceHistory(inv: Investment, txs: Transaction[]): Payment[] {
  const sips = inv.gold?.sips ?? [];
  const paid = round2(inv.invested_amount - sips.reduce((s, x) => s + (x.before?.paid ?? 0), 0));
  const grams = round6((inv.units ?? 0) - sips.reduce((s, x) => s + (x.before?.grams ?? 0), 0));
  return [
    ...oncePurchases(inv, txs).map((t) => toPayment(t)),
    ...(paid > 1 ? [{ id: "before", date: inv.start_date ?? inv.track_from, paid, grams: Math.max(0, grams), bonus: 0, est: false, before: 0 }] : []),
  ].sort(newest);
}

// ---------------------------------------------------------------- price

/** The price now, from the price typed in and how far the metal's ETF has moved since. */
export function movedPrice(ref: NonNullable<GoldHolding["ref"]>, etfThen: number, etfNow: number): number {
  return etfThen > 0 && etfNow > 0 ? round4(ref.price * (etfNow / etfThen)) : ref.price;
}

/** The saved price is worked out rather than typed in from the gold app. */
export function priceIsEstimate(inv: Pick<Investment, "gold" | "current_price">): boolean {
  const ref = inv.gold?.ref;
  return !!ref && inv.current_price != null && Math.abs(Number(inv.current_price) - ref.price) > 0.005;
}

/** GST paid so far, on everything put in. */
export const gstIn = (paid: number, gst = GOLD_GST) => round2(paid - paid / (1 + gst));

/** Match the gold app: its grams and price replace what was worked out here. */
export function matchApp(inv: Investment, gramsHere: number, grams: number, price: number, today: ISODate): Partial<Investment> {
  return {
    units: round6(Math.max(0, (inv.units ?? 0) + grams - gramsHere)),
    current_price: round4(price),
    value_as_of: today,
    gold: { sips: [], ...inv.gold, ref: { date: today, price: round4(price) } },
  };
}
