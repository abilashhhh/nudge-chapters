/**
 * Pros, cons and an overall view of a fund, worked out from its own figures against its benchmark and the other
 * funds of its kind. Fixed rules, no guessing: every line quotes the numbers behind it, and a missing figure is
 * left out of the view (and named), never assumed.
 */
import { median, type FundMetrics } from "./metrics";
import { FUND_CATEGORIES, fundCategory, schemeKey } from "./names";

type Four = (number | null)[];

/** One scheme, as written by scripts/fund-data.mjs. Pairs are [direct, regular]. */
export interface FundRow {
  /** Scheme code of the plan the NAV figures come from (direct growth where there is one). */
  c: number;
  n: string;
  a: string;
  /** Category id (names.ts) and AMFI's own wording. */
  k: string;
  ks: string | null;
  b: string | null;
  r: string | null;
  d: string | null;
  dc: number | null;
  rc: number | null;
  nv: (number | null)[];
  /** Fund size, ₹ crore, and its growth over a year (%). */
  au: number | null;
  ag: number | null;
  /** Expense ratio, % a year. */
  ter: (number | null)[];
  /** Returns a year over 1, 3, 5 and 10 years: direct, regular, benchmark. */
  rd: Four;
  rr: Four;
  rb: Four;
  m: FundMetrics | null;
  /** Share of months its one-year return beat the middle fund of its category. */
  bt: number | null;
  /** Tracking error, and the one- and three-year gap from the index. */
  te: (number | null)[] | null;
  td: (number | null)[] | null;
  ms: { large: number | null; mid: number | null; small: number | null; cash: number | null; sell50: number | null; pe: number | null; bpe: number | null; turn: number | null; beta: number | null } | null;
  /** Every plan's scheme code. */
  p: number[];
}

export interface FundList {
  v: number;
  at: string;
  day: string;
  terDay: string | null;
  trackMonth: string | null;
  riskMonth: string | null;
  sizePeriod: string | null;
  riskFree: number | null;
  shards: number;
  /** The days of the weekly NAVs in each fund's details. */
  weeks: string[];
  funds: FundRow[];
}

export type Plan = "direct" | "regular";
export const planIndex = (p: Plan) => (p === "direct" ? 0 : 1);
/** ETFs and a few others have a single plan: fall back to whichever figure exists. */
export const terOf = (f: FundRow, plan: Plan) => f.ter[planIndex(plan)] ?? (f.dc == null ? f.ter[1] : f.rc == null ? f.ter[0] : null);
export function returnsOf(f: FundRow, plan: Plan): Four {
  const mine = plan === "direct" ? f.rd : f.rr;
  return mine.some((x) => x != null) ? mine : f.dc == null || f.rc == null ? (plan === "direct" ? f.rr : f.rd) : mine;
}

export type Verdict = "strong" | "worth" | "average" | "risky" | "research";
export const VERDICT_WORD: Record<Verdict, string> = { strong: "Strong candidate", worth: "Worth considering", average: "Average", risky: "High risk", research: "Research more" };

export interface Check {
  id: string;
  label: string;
  /** 0 (weak) to 1 (good); null when the figure isn't available. */
  score: number | null;
  weight: number;
  says: string;
}

export interface FundView {
  verdict: Verdict;
  why: string;
  /** 0 to 100, or null when there isn't enough to go on. */
  points: number | null;
  checks: Check[];
  pros: string[];
  cons: string[];
  missing: string[];
  horizon: string;
}

export interface CategoryStats {
  n: number;
  y1: number | null;
  y3: number | null;
  y5: number | null;
  ter: number | null;
  vol: number | null;
  sharpe: number | null;
  fall: number | null;
}

const p1 = (n: number) => `${n.toFixed(1)}%`;
const p2 = (n: number) => `${n.toFixed(2)}%`;
const clamp = (n: number) => Math.max(0, Math.min(1, n));
const known = (xs: (number | null | undefined)[]) => xs.filter((x): x is number => x != null);
const benchKey = (b: string | null) => (b ?? "").toLowerCase().replace(/total returns? index|\btri\b|\bindex\b|\(.*?\)|[^a-z0-9]/g, "");

const BOND_INDEX = /sdl|bond|g-?sec|gilt|liquid|1d rate|treasury|debt|crisil/i;
const SECTOR_INDEX = /defence|infra|pharma|bank|financ|auto|metal|realty|\bit\b|consumption|consumer|psu|cpse|energy|\boil\b|power|fmcg|health|hospital|tourism|hotel|digital|internet|capital market|manufactur|\bev\b|electric|railway|housing|insurance|chemical|commodit|services|\bmnc\b|\bipo\b|media|telecom|transport/i;
const STYLE_INDEX = /momentum|alpha|quality|low.{0,3}vol|value|equal ?weight|dividend|microcap|smallcap|small cap|midcap|mid cap|next 50|beta|shariah|esg/i;
/** Kinds of fund that earn nearly the same as each other: rank says little. */
const ALIKE = new Set(["overnight", "liquid", "money", "arbitrage"]);

const HORIZON: Record<string, string> = {
  equity: "7 years or more",
  sector: "7 years or more, and only as a small part of your money",
  debt: "1 to 3 years",
  hybrid: "3 to 5 years or more",
  solution: "Until the goal it is meant for (these usually lock your money)",
};
const HORIZON_BY: Record<string, string> = {
  small: "7 to 10 years or more", mid: "7 years or more", large: "5 years or more", elss: "5 years or more (each payment is locked for 3)", liquid: "A few days to a year", overnight: "A few days to weeks", money: "3 months to a year",
  ultrashort: "3 months to a year", arbitrage: "6 months to 2 years", eqsavings: "2 to 3 years or more", conservative: "3 years or more", gilt: "5 years or more", medium: "3 to 5 years or more", dynamic: "3 to 5 years",
  gold: "5 years or more, as a small part of your money", silver: "5 years or more, as a small part of your money",
};

/** All funds plus what's needed to compare one with the others of its kind. */
export class FundBook {
  readonly funds: FundRow[];
  private readonly byCode = new Map<number, FundRow>();
  private readonly byCat = new Map<string, FundRow[]>();
  private readonly byBench = new Map<string, FundRow[]>();
  private byName: Map<string, FundRow> | null = null;
  private readonly views = new Map<string, FundView>();
  private readonly stats = new Map<string, CategoryStats>();

  constructor(readonly list: FundList) {
    this.funds = list.funds;
    for (const f of list.funds) {
      for (const code of f.p) this.byCode.set(code, f);
      this.byCode.set(f.c, f);
      this.byCat.set(f.k, [...(this.byCat.get(f.k) ?? []), f]);
      if (this.tracksIndex(f)) this.byBench.set(benchKey(f.b), [...(this.byBench.get(benchKey(f.b)) ?? []), f]);
    }
  }

  /** The scheme a code belongs to, whichever of its plans the code is for. */
  find(code: number | string | null | undefined): FundRow | null {
    return this.byCode.get(Number(code)) ?? null;
  }

  /** For a holding with no scheme code: only an exact scheme name will do ("Bandhan Small Cap Growth Direct Plan"). */
  findByName(name: string): FundRow | null {
    this.byName ??= new Map(this.funds.map((f) => [schemeKey(f.n), f]));
    return this.byName.get(schemeKey(name.replace(/\b(growth|idcw)\b/gi, " "))) ?? null;
  }

  tracksIndex(f: FundRow): boolean {
    return f.k === "index" || f.k === "etf" || (["gold", "silver", "intl"].includes(f.k) && /\betfs?\b|index fund/i.test(f.n));
  }

  /** Funds it is fair to compare with: its category, or for index funds the ones following the same index. */
  peers(f: FundRow): FundRow[] {
    if (this.tracksIndex(f)) return this.byBench.get(benchKey(f.b)) ?? [];
    return fundCategory(f.k).peers ? (this.byCat.get(f.k) ?? []) : [];
  }

  categoryStats(id: string, plan: Plan): CategoryStats {
    const key = `${id}:${plan}`;
    const had = this.stats.get(key);
    if (had) return had;
    const list = this.byCat.get(id) ?? [];
    const avg = (xs: (number | null)[]) => {
      const v = known(xs);
      return v.length >= 5 ? v.reduce((s, x) => s + x, 0) / v.length : null;
    };
    const s: CategoryStats = {
      n: list.length,
      y1: avg(list.map((f) => returnsOf(f, plan)[0])),
      y3: avg(list.map((f) => returnsOf(f, plan)[1])),
      y5: avg(list.map((f) => returnsOf(f, plan)[2])),
      ter: median(list.map((f) => terOf(f, plan))),
      vol: median(list.map((f) => f.m?.vol)),
      sharpe: median(list.map((f) => f.m?.sharpe)),
      fall: median(list.map((f) => f.m?.fall?.pct)),
    };
    this.stats.set(key, s);
    return s;
  }

  /** Where `mine` stands among the peers: 1 = highest, 0 = lowest. Null with fewer than 6 to compare. */
  private place(f: FundRow, get: (x: FundRow) => number | null | undefined): number | null {
    const mine = get(f);
    const all = known(this.peers(f).map(get));
    if (mine == null || all.length < 6) return null;
    const below = all.filter((x) => x < mine).length;
    const same = all.filter((x) => x === mine).length;
    return (below + (same - 1) / 2) / (all.length - 1);
  }

  /** 1-based rank by return over 1, 3 or 5 years (0, 1, 2) among its peers. */
  rank(f: FundRow, plan: Plan, i: number): { at: number; of: number } | null {
    const mine = returnsOf(f, plan)[i];
    const all = known(this.peers(f).map((x) => returnsOf(x, plan)[i]));
    return mine == null || all.length < 6 ? null : { at: all.filter((x) => x > mine).length + 1, of: all.length };
  }

  view(f: FundRow, plan: Plan): FundView {
    const key = `${f.c}:${plan}`;
    const had = this.views.get(key);
    if (had) return had;
    const v = this.tracksIndex(f) ? this.indexView(f, plan) : this.activeView(f, plan);
    this.views.set(key, v);
    return v;
  }

  private horizon(f: FundRow): string {
    if (f.k === "index" || f.k === "etf") return /debt|bond|gilt|sdl|g-?sec|liquid|1d rate|treasury/i.test(`${f.n} ${f.ks}`) ? "Until the bonds it follows mature, or 1 to 3 years" : "5 to 7 years or more";
    return HORIZON_BY[f.k] ?? (f.k === "sector" ? HORIZON.sector : HORIZON[fundCategory(f.k).group] ?? "5 years or more");
  }

  private costCheck(f: FundRow, plan: Plan, weight: number, pros: string[], cons: string[]): Check {
    const ter = terOf(f, plan);
    const all = known(this.peers(f).map((x) => terOf(x, plan)));
    const mid = median(all);
    const place = this.place(f, (x) => terOf(x, plan));
    const kind = this.tracksIndex(f) ? "funds following the same index" : `${fundCategory(f.k).label} funds`;
    if (ter == null) return { id: "cost", label: "Yearly cost", score: null, weight, says: "Expense ratio not published for this plan" };
    if (place == null || mid == null) return { id: "cost", label: "Yearly cost", score: null, weight, says: `${p2(ter)} a year; too few similar funds to compare` };
    // Costs that are close together aren't a real difference.
    const close = Math.abs(ter - mid) < 0.05;
    if (!close && place <= 0.25) pros.push(`Low cost: ${p2(ter)} a year, against ${p2(mid)} for the middle of ${all.length} ${kind}.`);
    if (!close && place >= 0.75) cons.push(`High cost: ${p2(ter)} a year, against ${p2(mid)} for the middle of ${all.length} ${kind}.`);
    return { id: "cost", label: "Yearly cost", score: close ? 0.6 : 1 - place, weight, says: `${p2(ter)} a year; the middle of ${all.length} ${kind} is ${p2(mid)}` };
  }

  private activeView(f: FundRow, plan: Plan): FundView {
    const c = fundCategory(f.k);
    const st = this.categoryStats(f.k, plan);
    const [y1, y3, y5] = returnsOf(f, plan);
    const [b1, b3, b5] = f.rb;
    const pros: string[] = [];
    const cons: string[] = [];
    const checks: Check[] = [];
    const m = f.m;

    // 1. Against its benchmark, over 3 and 5 years (one year is too short to judge a fund on).
    const gaps = [y3 != null && b3 != null ? { y: 3, g: y3 - b3 } : null, y5 != null && b5 != null ? { y: 5, g: y5 - b5 } : null].filter((x) => x != null);
    const flat = c.group === "debt" ? 0.2 : 0.5;
    if (gaps.length) {
      const says = gaps.map((x) => `${x.g >= 0 ? "ahead" : "behind"} by ${p1(Math.abs(x.g))} a year over ${x.y} years`).join(", ");
      const span = c.group === "debt" ? 0.8 : 4;
      checks.push({ id: "bench", label: "Against its benchmark", score: clamp(0.5 + gaps.reduce((s, x) => s + x.g, 0) / gaps.length / span), weight: 20, says: `${says[0].toUpperCase()}${says.slice(1)}` });
      if (gaps.every((x) => x.g > flat)) pros.push(`Beat its benchmark (${f.b}): ${says}.`);
      else if (gaps.every((x) => x.g < -flat)) cons.push(`Fell short of its benchmark (${f.b}): ${says}.`);
    } else checks.push({ id: "bench", label: "Against its benchmark", score: null, weight: 20, says: "Needs three years of history" });

    // 2. Against similar funds.
    if (c.peers) {
      const pl = known([this.place(f, (x) => returnsOf(x, plan)[1]), this.place(f, (x) => returnsOf(x, plan)[2])]);
      const r3 = this.rank(f, plan, 1);
      const r5 = this.rank(f, plan, 2);
      const says = [r3 && `${r3.at} of ${r3.of} over 3 years`, r5 && `${r5.at} of ${r5.of} over 5 years`].filter(Boolean).join(", ");
      checks.push({ id: "peers", label: "Against similar funds", score: pl.length ? pl.reduce((s, x) => s + x, 0) / pl.length : null, weight: 15, says: says ? `Ranks ${says}` : "Needs three years of history" });

      // 3. How often, not only how much.
      checks.push({ id: "steady", label: "Consistency", score: f.bt == null ? null : clamp((f.bt - 0.2) / 0.6), weight: 20, says: f.bt == null ? "Needs two years of one-year returns" : `Beat the middle ${c.label} fund in ${Math.round(f.bt * 100)}% of the last four years' one-year periods` });
      if (f.bt != null && f.bt >= 0.65) pros.push(`Consistent: beat the middle ${c.label} fund in ${Math.round(f.bt * 100)}% of one-year periods, checked every month.`);
      if (f.bt != null && f.bt <= 0.35) cons.push(`Not consistent: beat the middle ${c.label} fund in only ${Math.round(f.bt * 100)}% of one-year periods, checked every month.`);
    }

    // 4. Return for the risk taken.
    const sh = this.place(f, (x) => x.m?.sharpe);
    if (m?.sharpe != null && sh != null && st.sharpe != null) {
      checks.push({ id: "sharpe", label: "Return for the risk", score: sh, weight: 20, says: `Sharpe ratio ${m.sharpe.toFixed(2)}; the middle ${c.label} fund has ${st.sharpe.toFixed(2)}` });
      if (sh >= 0.75) pros.push(`Good return for the ups and downs: Sharpe ratio ${m.sharpe.toFixed(2)}, against ${st.sharpe.toFixed(2)} for the middle ${c.label} fund.`);
      if (sh <= 0.25) cons.push(`Weak return for the ups and downs: Sharpe ratio ${m.sharpe.toFixed(2)}, against ${st.sharpe.toFixed(2)} for the middle ${c.label} fund.`);
    } else checks.push({ id: "sharpe", label: "Return for the risk", score: null, weight: 20, says: m?.sharpe != null ? `Sharpe ratio ${m.sharpe.toFixed(2)}; no fair group to compare with` : "Not enough history, or too steady a fund for this measure" });

    // 5. Cost.
    checks.push(this.costCheck(f, plan, 10, pros, cons));

    // 6. Falls and swings (bigger is worse; falls are negative numbers, so a higher place is a smaller fall).
    const fp = this.place(f, (x) => (x.m && x.m.riskYears === 3 ? x.m.fall?.pct : null));
    if (m?.fall) {
      checks.push({ id: "fall", label: "Biggest fall", score: fp, weight: 10, says: `Down ${p1(-m.fall.pct)} at worst in the last five years${st.fall != null && c.peers ? `; the middle ${c.label} fund fell ${p1(-st.fall)}` : ""}` });
      if (fp != null && fp >= 0.8 && m.fall.pct < -1) pros.push(`Fell less than most: ${p1(-m.fall.pct)} at worst, against ${p1(-(st.fall ?? 0))} for the middle ${c.label} fund.`);
      if (fp != null && fp <= 0.2 && m.fall.pct < -1) cons.push(`Fell harder than most: ${p1(-m.fall.pct)} at worst, against ${p1(-(st.fall ?? 0))} for the middle ${c.label} fund.`);
    }
    const vp = this.place(f, (x) => x.m?.vol);
    if (m?.vol != null) {
      checks.push({ id: "vol", label: "Ups and downs", score: vp == null ? null : 1 - vp, weight: 5, says: `Moves about ${p1(m.vol)} a year${st.vol != null && c.peers ? `; the middle ${c.label} fund ${p1(st.vol)}` : ""}` });
      if (vp != null && vp >= 0.8 && st.vol != null && m.vol - st.vol > 1) cons.push(`Bigger swings than most ${c.label} funds: about ${p1(m.vol)} a year, against ${p1(st.vol)}.`);
    }

    // Facts worth knowing that aren't scored.
    const p1y = this.place(f, (x) => returnsOf(x, plan)[0]);
    const p3y = this.place(f, (x) => returnsOf(x, plan)[1]);
    if (p1y != null && p3y != null && p1y <= 0.25 && p3y >= 0.5) cons.push(`Slipping lately: in the bottom quarter of ${c.label} funds over one year (${p1(y1!)}), though above the middle over three. One year alone is no reason to leave a fund.`);
    if (f.ms) {
      const { sell50, turn, pe, bpe, small } = f.ms;
      if (sell50 != null && sell50 > 20) cons.push(`Could be slow to sell: it says selling half of what it holds would take ${sell50} days.`);
      if (turn != null && turn >= 1) cons.push(`Trades a lot: portfolio turnover ${Math.round(turn * 100)}% in a year, which adds cost.`);
      if (pe != null && bpe != null && pe > bpe * 1.25) cons.push(`Holds pricier shares than its benchmark: P/E ${pe.toFixed(1)}, against ${bpe.toFixed(1)}.`);
      if (pe != null && bpe != null && pe < bpe * 0.85) pros.push(`Holds cheaper shares than its benchmark: P/E ${pe.toFixed(1)}, against ${bpe.toFixed(1)}.`);
      if (f.k === "mid" && small != null && small > 25) cons.push(`${p1(small)} is in small companies, which is a lot for a Mid Cap fund.`);
    }
    if (f.au != null && f.au < 100 && c.group !== "debt") cons.push(`Small fund: ₹${Math.round(f.au)} crore. Small funds can be merged or closed.`);
    if ((f.k === "small" || f.k === "mid") && f.ag != null && f.ag >= 75) cons.push(`Growing very fast: ${Math.round(f.ag)}% bigger in a year. More money is harder to place in smaller companies without moving their prices.`);
    if (f.k === "sector") cons.push("Bets on one sector or theme, so a bad patch there hits the whole fund.");
    if (f.k === "credit") cons.push("Lends to companies with lower credit ratings, so a default can cut its value overnight.");

    return this.settle(f, checks, pros, cons, y3 == null);
  }

  private indexView(f: FundRow, plan: Plan): FundView {
    const pros: string[] = [];
    const cons: string[] = [];
    const checks: Check[] = [];
    const te = f.te ? (f.te[planIndex(plan)] ?? f.te[0] ?? f.te[1]) : null;
    if (te != null) {
      checks.push({ id: "track", label: "Follows its index closely", score: clamp(1 - te / 0.6), weight: 40, says: `Tracking error ${p2(te)} (lower is better)` });
      if (te <= 0.1) pros.push(`Follows its index very closely: tracking error ${p2(te)}.`);
      if (te >= 0.5) cons.push(`Drifts from its index: tracking error ${p2(te)}.`);
    } else checks.push({ id: "track", label: "Follows its index closely", score: null, weight: 40, says: "Tracking error not published yet" });
    const gap = f.td?.[1] ?? f.td?.[0];
    if (gap != null) {
      const g = Math.abs(gap);
      const yrs = f.td?.[1] != null ? "3 years" : "1 year";
      checks.push({ id: "gap", label: "Gap from the index", score: clamp(1 - g / 1.5), weight: 25, says: `${p2(g)} a year away from its index over ${yrs}` });
      if (g >= 0.8) cons.push(`Returned ${p2(g)} a year away from its index over ${yrs}, which is wide for a fund meant to copy it.`);
      else if (g <= 0.25) pros.push(`Stayed within ${p2(g)} a year of its index over ${yrs}.`);
    } else checks.push({ id: "gap", label: "Gap from the index", score: null, weight: 25, says: "Not published yet" });
    const cost = this.costCheck(f, plan, 35, pros, cons);
    // With no twin to compare against, judge an index fund's cost on its own: it should be close to nothing.
    const ter = terOf(f, plan);
    checks.push(cost.score == null && ter != null ? { ...cost, score: clamp(1 - ter / 1.2) } : cost);
    if (f.au != null && f.au < 25) cons.push(`Small fund: ₹${Math.round(f.au)} crore. Small funds can be merged, closed or harder to trade.`);
    if (!BOND_INDEX.test(f.n) && SECTOR_INDEX.test(f.n)) cons.push("Follows one sector or theme, so a bad patch there hits the whole fund.");
    else if (!BOND_INDEX.test(f.n) && STYLE_INDEX.test(f.n)) cons.push("Follows a narrower slice of the market, so it can swing more than the Nifty 50, or lag it for years.");
    if (f.k === "gold" || f.k === "silver") cons.push(`Earns nothing but the change in the ${f.k} price.`);
    return this.settle(f, checks, pros, cons, gap == null);
  }

  private settle(f: FundRow, checks: Check[], pros: string[], cons: string[], young: boolean): FundView {
    const have = checks.filter((c) => c.score != null);
    const total = checks.reduce((s, c) => s + c.weight, 0);
    const got = have.reduce((s, c) => s + c.weight, 0);
    const points = got ? Math.round((have.reduce((s, c) => s + c.score! * c.weight, 0) / got) * 100) : null;
    const missing = checks.filter((c) => c.score == null).map((c) => c.label.toLowerCase());
    if (f.r === null) missing.push("risk label");
    const base = { checks, pros, cons, missing, horizon: this.horizon(f) };
    const best = have.filter((c) => c.score! >= 0.6).sort((a, b) => b.score! * b.weight - a.score! * a.weight)[0];
    const worst = have.filter((c) => c.score! < 0.4).sort((a, b) => (1 - b.score!) * b.weight - (1 - a.score!) * a.weight)[0];
    const reasons = `${best ? ` Helped most by: ${best.label.toLowerCase()}.` : ""}${worst ? ` Held back most by: ${worst.label.toLowerCase()}.` : ""}`;
    if (young || points == null || got < total * 0.5) {
      if (["sector", "silver", "gold", "intl"].includes(f.k) && !young) return { ...base, points: null, verdict: "risky", why: "It rides on one theme, metal or country, and there is no fair group of similar funds to score it against." };
      return { ...base, points: null, verdict: "research", why: young ? (this.tracksIndex(f) ? "Its tracking figures aren't published yet, so there is little to judge it on." : "It has less than three years of history, which is too little to judge it on.") : "Too few of its figures can be compared fairly to give it a score." };
    }
    if (f.k === "sector" || f.k === "silver" || f.k === "credit") return { ...base, points, verdict: "risky", why: `It concentrates your money in one kind of bet, so it stays high risk whatever its past returns.${reasons}` };
    if (this.tracksIndex(f) && SECTOR_INDEX.test(f.n) && !BOND_INDEX.test(f.n)) return { ...base, points, verdict: "risky", why: `It may copy its index well, but that index is one sector or theme, so it stays high risk.${reasons}` };
    let verdict: Verdict = points >= 68 ? "strong" : points >= 54 ? "worth" : points >= 36 ? "average" : "research";
    if (points < 36 && ALIKE.has(f.k)) return { ...base, points, verdict: "average", why: `${fundCategory(f.k).label} funds earn almost the same as each other, so a low rank here is a small difference.${reasons}` };
    if (this.tracksIndex(f)) {
      // Copying an index well says nothing about whether that index is a good idea.
      if (verdict === "strong" && (STYLE_INDEX.test(f.n) || ["gold", "intl"].includes(f.k)) && !BOND_INDEX.test(f.n)) verdict = "worth";
      const word = { strong: "Copies its index closely and cheaply.", worth: "Copies its index reasonably well for its cost.", average: "An ordinary copy of its index.", research: "A poor or costly copy of its index: look for a closer or cheaper one.", risky: "" }[verdict];
      return { ...base, points, verdict, why: `${word} Whether that index suits you is a separate question.${reasons}` };
    }
    const word = { strong: "Scores well on most checks.", worth: "More for it than against it.", average: "About as good as the rest of its kind.", research: "Weak on most checks against similar funds, so find out why before putting money in.", risky: "" }[verdict];
    return { ...base, points, verdict, why: `${word}${reasons}` };
  }
}

// ------------------------------------------------------------------ search, filters, sorting

export type FundSort = "score" | "y3" | "y5" | "cost" | "sharpe" | "steady" | "vol" | "size";
export const SORT_LABEL: Record<FundSort, string> = {
  score: "Best overall score", y3: "Highest 3-year return", y5: "Highest 5-year return", cost: "Lowest cost", sharpe: "Best return for risk", steady: "Most consistent", vol: "Smallest ups and downs", size: "Biggest fund",
};

export interface FundQuery {
  text: string;
  /** Category id, "g:equity" for a whole group, or "all". */
  cat: string;
  plan: Plan;
  own: "all" | "yes" | "no";
  sort: FundSort;
  risk: string;
  /** Upper limit on yearly cost, %, and lower limits on size (₹ crore) and yearly returns. 0 = any. */
  maxTer: number;
  minSize: number;
  min3: number;
  min5: number;
  /** 1: ahead of its benchmark over 3 and 5 years. -1: behind over both. */
  bench: -1 | 0 | 1;
}
export const NEW_QUERY: FundQuery = { text: "", cat: "all", plan: "direct", own: "all", sort: "score", risk: "all", maxTer: 0, minSize: 0, min3: 0, min5: 0, bench: 0 };

const TIER: Record<Verdict, number> = { strong: 4, worth: 3, average: 2, risky: 1, research: 0 };
const norm = (s: string) => s.toLowerCase().replace(/&/g, " and ").replace(/(mid|small|large|multi|flexi) cap/g, "$1cap").replace(/[^a-z0-9]+/g, " ");

export function findFunds(book: FundBook, q: FundQuery, owned: Set<number>): FundRow[] {
  const words = norm(q.text).split(" ").filter((w) => w && !/^(fund|funds|mutual|direct|regular|growth|plan)$/.test(w));
  const gap = (f: FundRow, i: number) => {
    const r = returnsOf(f, q.plan)[i];
    return r == null || f.rb[i] == null ? null : r - f.rb[i]!;
  };
  const rows = book.funds.filter((f) => {
    if (q.plan === "direct" ? f.dc == null && f.rc != null && !book.tracksIndex(f) : f.rc == null) return false;
    if (q.own !== "all" && owned.has(f.c) !== (q.own === "yes")) return false;
    if (q.cat.startsWith("g:") ? fundCategory(f.k).group !== q.cat.slice(2) : q.cat !== "all" && f.k !== q.cat) return false;
    if (q.risk !== "all" && (f.r ?? "").toLowerCase() !== q.risk.toLowerCase()) return false;
    const ter = terOf(f, q.plan);
    if (q.maxTer && (ter == null || ter > q.maxTer)) return false;
    if (q.minSize && (f.au ?? 0) < q.minSize) return false;
    const r = returnsOf(f, q.plan);
    if (q.min3 && (r[1] ?? -999) < q.min3) return false;
    if (q.min5 && (r[2] ?? -999) < q.min5) return false;
    if (q.bench) {
      const [a, b] = [gap(f, 1), gap(f, 2)];
      if (a == null || b == null || a * q.bench <= 0 || b * q.bench <= 0) return false;
    }
    if (!words.length) return true;
    const hay = ` ${norm(`${f.n} ${f.a} ${fundCategory(f.k).label} ${f.ks ?? ""} ${f.b ?? ""}`)}`;
    return words.every((w) => hay.includes(` ${w}`) || (w.length > 3 && hay.includes(w)));
  });
  const val = (f: FundRow): number | null => {
    const r = returnsOf(f, q.plan);
    const ter = terOf(f, q.plan);
    switch (q.sort) {
      case "score": {
        // Better verdicts first, then the score. ETFs come after funds you can start a SIP in directly.
        const v = book.view(f, q.plan);
        return v.verdict === "research" ? null : TIER[v.verdict] * 1000 + (f.k === "etf" ? 0 : 500) + (v.points ?? 0);
      }
      case "y3": return r[1];
      case "y5": return r[2];
      case "cost": return ter == null ? null : -ter;
      case "sharpe": return f.m?.sharpe ?? null;
      case "steady": return f.bt;
      case "vol": return f.m?.vol == null ? null : -f.m.vol;
      case "size": return f.au;
    }
  };
  const phrase = norm(q.text).trim();
  const keyed = rows.map((f) => ({ f, v: val(f), t: phrase && norm(f.n).includes(phrase) ? 1 : 0, o: owned.has(f.c) ? 1 : 0 }));
  // Yours first, then names that contain the whole phrase, then the chosen order; funds without that figure last.
  keyed.sort((a, b) => b.o - a.o || b.t - a.t || (a.v == null ? 1 : 0) - (b.v == null ? 1 : 0) || (b.v ?? 0) - (a.v ?? 0) || (b.f.au ?? 0) - (a.f.au ?? 0));
  return keyed.map((k) => k.f);
}

export const categoriesIn = (book: FundBook) => FUND_CATEGORIES.filter((c) => book.funds.some((f) => f.k === c.id));

/** Best and weakest of a row in the comparison. Null entries don't take part; ties and single values mark nothing. */
export function extremes(values: (number | null)[], better: "high" | "low"): ("best" | "weak" | null)[] {
  const v = known(values);
  const hi = Math.max(...v);
  const lo = Math.min(...v);
  if (v.length < 2 || hi === lo) return values.map(() => null);
  return values.map((x) => (x == null ? null : x === (better === "high" ? hi : lo) ? "best" : x === (better === "high" ? lo : hi) ? "weak" : null));
}
