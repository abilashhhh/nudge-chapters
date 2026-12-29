/**
 * What a fund's NAVs say about it: returns, ups and downs, falls and rolling returns.
 * No imports, so the daily data script (scripts/fund-data.mjs) and the app work the numbers out the same way.
 * Percentages are plain numbers: 12.5 means 12.5%.
 */

/** [YYYY-MM-DD, NAV], oldest first. */
export type NavPoint = [string, number];

const DAY = 864e5;
const ms = (d: string) => Date.parse(`${d}T00:00:00Z`);
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const r2 = (n: number) => Math.round(n * 100) / 100;

export function monthsBefore(day: string, months: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const last = new Date(Date.UTC(y, m - months, 0)).getUTCDate();
  return iso(Date.UTC(y, m - 1 - months, Math.min(d, last)));
}

/** mfapi.in rows (newest first, dd-mm-yyyy) → points, oldest first, bad and repeated rows dropped. */
export function parseNavRows(rows: { date: string; nav: string }[]): NavPoint[] {
  const by = new Map<string, number>();
  for (const r of rows ?? []) {
    const [d, m, y] = String(r.date).split("-");
    const v = Number(r.nav);
    if (y?.length === 4 && Number.isFinite(v) && v > 0) by.set(`${y}-${m}-${d}`, v);
  }
  return [...by].sort((a, b) => (a[0] < b[0] ? -1 : 1));
}

/**
 * ETFs sometimes split their units (1 becomes 10), which looks like a 90% fall. A one-day jump that is close to a
 * whole-number ratio is evened out; any other jump that big can't be trusted, so earlier NAVs are left out.
 */
export function evenSplits(points: NavPoint[]): NavPoint[] {
  let factor = 1;
  const out: NavPoint[] = [];
  for (let i = points.length - 1; i >= 0; i--) {
    out.push([points[i][0], points[i][1] * factor]);
    if (i === 0) break;
    const ratio = points[i][1] / points[i - 1][1];
    if (ratio > 0.6 && ratio < 1.7) continue;
    const up = ratio > 1 ? ratio : 1 / ratio;
    const whole = Math.round(up);
    if (whole < 2 || Math.abs(up - whole) / whole > 0.06) break;
    factor *= ratio > 1 ? whole : 1 / whole;
  }
  return out.reverse();
}

/** Index of the last point on or before `day`, or -1. */
function at(points: NavPoint[], day: string): number {
  let lo = 0;
  let hi = points.length - 1;
  let hit = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid][0] <= day) {
      hit = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return hit;
}

export function navOn(points: NavPoint[], day: string): number | null {
  const i = at(points, day);
  // A gap of over 10 days means there is no real NAV near that day.
  return i < 0 || ms(day) - ms(points[i][0]) > 10 * DAY ? null : points[i][1];
}

/** Total return over the last `months`, up to `end`. */
export function changeOver(points: NavPoint[], months: number, end = points.at(-1)?.[0]): number | null {
  if (!end) return null;
  const a = navOn(points, monthsBefore(end, months));
  const b = navOn(points, end);
  return a && b ? (b / a - 1) * 100 : null;
}

/** The same, per year (CAGR). */
export function yearlyOver(points: NavPoint[], years: number, end = points.at(-1)?.[0]): number | null {
  const c = changeOver(points, years * 12, end);
  return c == null ? null : (Math.pow(1 + c / 100, 1 / years) - 1) * 100;
}

export interface Fall {
  pct: number;
  from: string;
  to: string;
}

/** The biggest fall from a high to a later low. */
export function worstFall(points: NavPoint[]): Fall | null {
  let peak = points[0];
  let worst: Fall | null = null;
  for (const p of points) {
    if (p[1] >= peak[1]) peak = p;
    const pct = (p[1] / peak[1] - 1) * 100;
    if (pct < 0 && (!worst || pct < worst.pct)) worst = { pct, from: peak[0], to: p[0] };
  }
  return worst;
}

/** How much returns from one NAV to the next swing, scaled to a year: all swings, and downward ones only. */
export function swings(points: NavPoint[]): { all: number; down: number } | null {
  if (points.length < 45) return null;
  const rets: number[] = [];
  for (let i = 1; i < points.length; i++) rets.push(points[i][1] / points[i - 1][1] - 1);
  const years = (ms(points.at(-1)![0]) - ms(points[0][0])) / (365.25 * DAY);
  const perYear = Math.sqrt(rets.length / years);
  const mean = rets.reduce((s, x) => s + x, 0) / rets.length;
  const all = Math.sqrt(rets.reduce((s, x) => s + (x - mean) ** 2, 0) / (rets.length - 1));
  const down = Math.sqrt(rets.reduce((s, x) => s + Math.min(0, x) ** 2, 0) / rets.length);
  return { all: all * perYear * 100, down: down * perYear * 100 };
}

/** Yearly return of every `years`-long stretch, one ending each month, oldest first. `count` = how many month-ends to look back. */
export function rolling(points: NavPoint[], years: number, count: number): (number | null)[] {
  const end = points.at(-1)?.[0];
  if (!end) return [];
  return Array.from({ length: count }, (_, i) => yearlyOver(points, years, monthsBefore(end, count - 1 - i)));
}

/** Risk figures that every fund gets, from weekly NAVs, so funds can be compared fairly with each other. */
export interface FundMetrics {
  asOf: string;
  /** Years of NAVs behind the figures (3, or fewer for a young fund). Null under a year: no figures. */
  riskYears: number | null;
  vol: number | null;
  sharpe: number | null;
  sortino: number | null;
  /** Biggest fall in the last five years. */
  fall: Fall | null;
}

const n2 = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? null : r2(n));
const yearsBetween = (a: string, b: string) => (ms(b) - ms(a)) / (365.25 * DAY);

/** `riskFree` = what overnight funds earned a year over the same three years (%). */
export function fundMetrics(raw: NavPoint[], riskFree: number | null): FundMetrics | null {
  const pts = evenSplits(raw);
  if (pts.length < 5) return null;
  const asOf = pts.at(-1)![0];
  const age = yearsBetween(pts[0][0], asOf);
  const from = (years: number) => pts.slice(Math.max(0, at(pts, monthsBefore(asOf, years * 12))));
  const riskYears = age >= 2.95 ? 3 : age >= 1 ? age : null;
  const sw = riskYears ? swings(from(3)) : null;
  const yearly = riskYears === 3 ? yearlyOver(pts, 3) : riskYears ? (Math.pow(pts.at(-1)![1] / pts[0][1], 1 / age) - 1) * 100 : null;
  const extra = yearly != null && riskFree != null ? yearly - riskFree : null;
  // Under 0.5% a year of movement (liquid and overnight funds) the ratios are meaningless noise.
  const moves = sw && extra != null && sw.all >= 0.5 ? sw : null;
  const f = riskYears ? worstFall(from(5)) : null;
  return {
    asOf,
    riskYears: n2(riskYears),
    vol: n2(sw?.all),
    sharpe: moves ? n2(extra! / moves.all) : null,
    sortino: moves && moves.down > 0 ? n2(extra! / moves.down) : null,
    fall: f ? { ...f, pct: r2(f.pct) } : null,
  };
}

export interface FundPast {
  since: string;
  /** Per year since the first NAV (total return when younger than a year). */
  all: number;
  young: boolean;
  /** One-year stretches ending each month of the last four years, three-year ones each month of the last three. */
  roll1: Stretch | null;
  roll3: Stretch | null;
}
export interface Stretch {
  avg: number;
  min: number;
  max: number;
  lossShare: number;
}

/** What one fund's whole daily history shows. */
export function fundPast(points: NavPoint[]): FundPast | null {
  if (points.length < 2) return null;
  const [first, last] = [points[0], points.at(-1)!];
  const age = yearsBetween(first[0], last[0]);
  const total = last[1] / first[1];
  const sum = (xs: (number | null)[]): Stretch | null => {
    const v = xs.filter((x): x is number => x != null);
    return v.length < 12 ? null : { avg: v.reduce((s, x) => s + x, 0) / v.length, min: Math.min(...v), max: Math.max(...v), lossShare: v.filter((x) => x < 0).length / v.length };
  };
  return { since: first[0], young: age < 1, all: (age < 1 ? total - 1 : Math.pow(total, 1 / age) - 1) * 100, roll1: sum(rolling(points, 1, 48)), roll3: sum(rolling(points, 3, 36)) };
}

export function median(xs: (number | null | undefined)[]): number | null {
  const v = xs.filter((x): x is number => x != null && Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

/** Share (0 to 1) of months in which the fund's one-year return beat the middle fund of its category. */
export function beatShare(mine: (number | null)[], middle: (number | null)[]): number | null {
  let n = 0;
  let won = 0;
  mine.forEach((x, i) => {
    const m = middle[i];
    if (x == null || m == null) return;
    n++;
    if (x > m) won++;
  });
  return n < 24 ? null : r2(won / n);
}

// ------------------------------------------------------------------ SIP and lump sum

/** Value of a monthly SIP after `months`, paid at the start of each month, at a steady yearly return. */
export function sipValue(monthly: number, months: number, yearly: number): number {
  const r = Math.pow(1 + yearly / 100, 1 / 12) - 1;
  return Math.abs(r) < 1e-9 ? monthly * months : monthly * ((Math.pow(1 + r, months) - 1) / r) * (1 + r);
}

export function lumpValue(amount: number, months: number, yearly: number): number {
  return amount * Math.pow(1 + yearly / 100, months / 12);
}

/** What a monthly SIP or one lump sum over the last `months` would be worth now, from real NAVs. Null if the fund is younger. */
export function pastValue(raw: NavPoint[], kind: "sip" | "lump", amount: number, months: number): { invested: number; value: number; flows: { date: string; amount: number }[] } | null {
  const pts = evenSplits(raw);
  const last = pts.at(-1);
  if (!last || navOn(pts, monthsBefore(last[0], months)) == null) return null;
  const flows: { date: string; amount: number }[] = [];
  let units = 0;
  for (let i = months; i > 0; i--) {
    const day = monthsBefore(last[0], i);
    const nav = navOn(pts, day);
    if (!nav) return null;
    units += amount / nav;
    flows.push({ date: day, amount: -amount });
    if (kind === "lump") break;
  }
  const value = units * last[1];
  return { invested: amount * flows.length, value, flows: [...flows, { date: last[0], amount: value }] };
}
