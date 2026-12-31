/**
 * Digital gold bought through an app such as CRED: its SIPs, streak bonuses and price. Pure: no network, no React.
 *
 * One holding (an Investment of type "gold") carries every SIP into it in `gold.sips`. An instalment becomes a
 * purchase only once it's added, tagged with the SIP it belongs to; until then it's money still to go out.
 */
import { addDays, monthKey } from "./dates";
import { perMonth, occurrences } from "./engine/schedule";
import { round2 } from "./money";
import type { GoldHolding, GoldSip, Investment, ISODate, Transaction } from "./types";

/** GST on every purchase of gold. It isn't returned when you sell. */
export const GOLD_GST = 0.03;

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

/** Extra gold, in rupees, on the nth instalment of a daily SIP. */
export function streakBonus(sip: Pick<GoldSip, "amount" | "every">, n: number, amount = sip.amount): number {
  if (sip.every !== "daily" || sip.amount < BONUS_MIN_SIP) return 0;
  const pct = STREAK_BONUS.find((b) => b.n === n)?.pct ?? 0;
  return round2(Math.min(BONUS_MAX, (amount * pct) / 100));
}

/** Grams that `paid` rupees (GST included) buys at a price before GST. */
export const gramsFor = (paid: number, price: number) => (price > 0 ? round6(paid / (1 + GOLD_GST) / price) : 0);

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

export function sipState(sip: GoldSip, txs: Transaction[], today: ISODate): SipState {
  const own = sipPurchases(sip, txs);
  const done = new Set(own.map((t) => t.occurrence_date ?? t.date));
  const waiting = instalments(sip, today).filter((d) => !done.has(d.date));
  const next = instalments(sip, addDays(today, 400)).find((d) => d.date > today && !done.has(d.date)) ?? null;
  const status = statusOf(sip, today);
  const streak = streakAt(sip, today);
  let nextBonus: SipState["nextBonus"] = null;
  if (next && sip.every === "daily") {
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
  const bonus = streakBonus({ every: sip.every, amount: due.amount }, n);
  return {
    type: "invest_buy",
    date: due.date,
    occurrence_date: due.date,
    amount: due.amount,
    account_id: inv.sip_account_id ?? null,
    investment_id: inv.id,
    units: round6(gramsFor(due.amount, price) + gramsFor(bonus, price)),
    price: round4(price),
    description: `Gold SIP · day ${n}${bonus ? " · bonus" : ""}`,
    // The same day can't be added twice, even from two devices.
    import_hash: `${sipTag(sip.id)}:${due.date}`,
    is_partial: false,
    reconciled: false,
    tags: [sipTag(sip.id), ...(bonus ? [`${BONUS_TAG}${bonus}`] : [])],
  };
}

// ---------------------------------------------------------------- price

/** The exchange-traded fund whose price follows gold in India: it moves the typed price between updates. */
export const GOLD_ETF = "GOLDBEES";

/** Gold's price now, from the price typed in and how far the gold ETF has moved since. */
export function movedPrice(ref: NonNullable<GoldHolding["ref"]>, etfThen: number, etfNow: number): number {
  return etfThen > 0 && etfNow > 0 ? round4(ref.price * (etfNow / etfThen)) : ref.price;
}

/** The saved price is worked out rather than typed in from the gold app. */
export function priceIsEstimate(inv: Pick<Investment, "gold" | "current_price">): boolean {
  const ref = inv.gold?.ref;
  return !!ref && inv.current_price != null && Math.abs(Number(inv.current_price) - ref.price) > 0.005;
}

/** GST paid so far, on everything put in. */
export const gstIn = (paid: number) => round2(paid - paid / (1 + GOLD_GST));

/** Match the gold app: its grams and price replace what was worked out here. */
export function matchApp(inv: Investment, gramsHere: number, grams: number, price: number, today: ISODate): Partial<Investment> {
  return {
    units: round6(Math.max(0, (inv.units ?? 0) + grams - gramsHere)),
    current_price: round4(price),
    value_as_of: today,
    gold: { sips: [], ...inv.gold, ref: { date: today, price: round4(price) } },
  };
}
