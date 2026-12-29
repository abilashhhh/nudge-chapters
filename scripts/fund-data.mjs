// Collects mutual fund facts from public sources and writes them as static files for the fund explorer.
//
//   AMFI (www.amfiindia.com)  every fund's NAV on a given day, returns, benchmark returns, risk label, fund size,
//                             expense ratio, tracking error, mid/small-cap risk disclosure, objective, exit load
//   mfapi.in                  the latest list of scheme codes and names (itself from AMFI)
//
// Runs on weekdays in .github/workflows/fund-data.yml, which keeps the result on the `fund-data` branch; each deploy
// copies it into the site. Nothing personal is involved, and nothing is ever filled in: a missing figure stays null.
// If a source is down the run fails and the last copy stays, with its own date, which the app shows.
//
// Risk and consistency need five years of NAVs. AMFI gives all funds' NAVs for one day per request, so this keeps one
// day a week in weekly.json and only asks for the weeks it doesn't have (about 260 the first time, one after that).
//
// Usage: node scripts/fund-data.mjs <out-dir> [--weeks N] [--details N]
//   <out-dir> may already hold an earlier result, which is built on.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import readXlsx from "read-excel-file/node";
import { beatShare, evenSplits, fundMetrics, median, rolling, yearlyOver } from "../src/lib/funds/metrics.ts";
import { FUND_CATEGORIES, categoryOf, nameOverlap, planOf, schemeKey, tidyName } from "../src/lib/funds/names.ts";

const VERSION = 1; // raise when the shape of the files changes
const SHARDS = 32;
const args = process.argv.slice(2);
const out = args[0];
const opt = (k, d) => (args.includes(k) ? Number(args[args.indexOf(k) + 1]) : d);
const WEEKS = opt("--weeks", 262);
const NEW_DETAILS = opt("--details", 3000);
if (!out || out.startsWith("--")) {
  console.error("usage: fund-data.mjs <out-dir> [--weeks N] [--details N]");
  process.exit(1);
}

const AMFI = "https://www.amfiindia.com";
const PERF = `${AMFI}/gateway/pollingsebi/api/amfi`;
const MF = "https://api.mfapi.in/mf";
const HEAD = { "User-Agent": "Mozilla/5.0 (compatible; fund-explorer)", Accept: "application/json, */*", Referer: `${AMFI}/` };
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const sleep = (t) => new Promise((r) => setTimeout(r, t));

// AMFI answers 429 when asked too quickly. All its requests share one queue: they start a little apart, and a 429
// pauses the whole queue for as long as AMFI asks (or 15 seconds) and widens the spacing from then on.
let gap = 200;
let nextStart = 0;
async function turn() {
  for (;;) {
    const wait = nextStart - Date.now();
    if (wait <= 0) break;
    await sleep(wait);
  }
  nextStart = Date.now() + gap;
}
function slowDown(r) {
  const secs = Number(r.headers.get("retry-after"));
  const until = Date.now() + (secs > 0 ? Math.min(secs, 300) : 15) * 1000;
  if (nextStart < until) {
    if (nextStart < until - 5000) gap = Math.min(gap * 1.5, 2000);
    nextStart = until;
  }
  slowed++;
}
let slowed = 0;

async function get(url, { body, as = "json", tries = 3 } = {}) {
  for (let i = 1, held = 0; ; i++) {
    try {
      if (url.startsWith(AMFI)) await turn();
      const r = await fetch(url, {
        method: body ? "POST" : "GET",
        headers: body ? { ...HEAD, "Content-Type": "application/json" } : HEAD,
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(60_000),
      });
      if (r.status === 429 && url.startsWith(AMFI) && held++ < 12) {
        slowDown(r);
        i--;
        continue;
      }
      if (!r.ok) throw new Error(`HTTP ${r.status} from ${url}`);
      return as === "json" ? await r.json() : Buffer.from(await r.arrayBuffer());
    } catch (e) {
      if (i >= tries) throw e;
      await sleep(1500 * i);
    }
  }
}
/** The same, but a source being down only costs its own figures. */
const maybe = (what, p) => p.catch((e) => (console.warn(`! ${what}: ${e.message}`), null));
const rows = (j) => (Array.isArray(j) ? j : Array.isArray(j?.data) ? j.data : []);

async function pool(items, size, fn) {
  let next = 0;
  await Promise.all(Array.from({ length: size }, async () => {
    while (next < items.length) await fn(items[next], next++);
  }));
}

const num = (v) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Math.round(Number(v) * 100) / 100);
const pos = (v) => (num(v) > 0 ? num(v) : null);
const isoOf = (s) => {
  // "24-Dec-2026" or "24-12-2026"
  const [d, m, y] = String(s ?? "").split("-");
  const mm = MONTHS.indexOf(m) >= 0 ? String(MONTHS.indexOf(m) + 1).padStart(2, "0") : m;
  return y ? `${y}-${mm}-${d.padStart(2, "0")}` : null;
};
const todayIST = () => new Date(Date.now() + 5.5 * 3600_000);
const dayBack = (n) => new Date(todayIST().getTime() - n * 864e5);
const dMonY = (d) => `${String(d.getUTCDate()).padStart(2, "0")}-${MONTHS[d.getUTCMonth()]}-${d.getUTCFullYear()}`;
const monthBack = (n) => {
  const t = todayIST();
  return new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - n, 1));
};

const read = (file) => {
  const p = join(out, file);
  return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : null;
};

// ------------------------------------------------------------------ AMFI
const SUBCATS = [
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 44, 45].map((s) => [1, s]),
  ...[13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 28, 29, 46].map((s) => [2, s]),
  ...[30, 31, 32, 33, 34, 35, 40].map((s) => [3, s]),
  [4, 36], [4, 37], [5, 38], [5, 39],
];

async function performance() {
  const ask = (c, s, day) => get(`${PERF}/fundperformance`, { body: { maturityType: 1, category: c, subCategory: s, mfid: 0, reportDate: day } });
  // The newest day AMFI has returns for (large-cap funds, checked first).
  let day = null;
  for (let n = 1; n <= 10 && !day; n++) {
    const d = dMonY(dayBack(n));
    const got = rows(await ask(1, 1, d).catch(() => null));
    if (got.filter((r) => r.return1YearDirect != null).length > 10) day = d;
  }
  if (!day) throw new Error("AMFI has no recent performance figures");
  const all = [];
  await pool(SUBCATS, 5, async ([c, s]) => {
    for (const r of rows(await ask(c, s, day))) all.push({ ...r, sub: s });
  });
  return { day: isoOf(day), all };
}

async function expenseRatios() {
  for (let n = 0; n < 3; n++) {
    const m = monthBack(n);
    const month = `${String(m.getUTCMonth() + 1).padStart(2, "0")}-${m.getUTCFullYear()}`;
    const url = `${AMFI}/api/populate-te-rdata-revised?MF_ID=All&Month=${month}&strCat=-1&strType=-1&excel=true`;
    const file = await maybe(`expense ratios ${month}`, get(url, { as: "buffer", tries: 2 }));
    if (!file) continue;
    const sheet = await readXlsx(file).catch(() => null);
    const table = Array.isArray(sheet?.[0]) ? sheet : sheet?.[0]?.data;
    if (!table || table.length < 1000) continue;
    const head = table[0].map(String);
    const col = (re) => head.findIndex((h) => re.test(h));
    const [name, date, reg, dir] = [col(/scheme name/i), col(/date/i), col(/regular.*total ter/i), col(/direct.*total ter/i)];
    if ([name, date, reg, dir].some((i) => i < 0)) throw new Error("The expense ratio sheet has changed its columns");
    const by = new Map();
    for (const r of table.slice(1)) {
      if (!r[name] || !r[date]) continue;
      const day = r[date] instanceof Date ? r[date].toISOString().slice(0, 10) : String(r[date]).slice(0, 10);
      const k = schemeKey(String(r[name]));
      if (!by.has(k) || by.get(k).day <= day) by.set(k, { day, regular: pos(r[reg]), direct: pos(r[dir]) });
    }
    return by;
  }
  return new Map();
}

const byKey = (list, name) => new Map(list.map((r) => [schemeKey(String(r[name] ?? "")), r]));

async function tracking() {
  const latest = async (path) => {
    for (let n = 1; n <= 4; n++) {
      const m = monthBack(n);
      const end = new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 0));
      const got = rows(await maybe("tracking", get(path(m, end), { tries: 2 })));
      if (got.length > 100) return { list: got, month: m.toISOString().slice(0, 7) };
    }
    return { list: [], month: null };
  };
  const err = await latest((_, end) => `${AMFI}/api/tracking-error-data?MF_ID=all&strdt=${dMonY(end).toLowerCase()}`);
  const dif = await latest((m) => `${AMFI}/api/tracking-difference?MF_ID=all&date=${dMonY(m)}`);
  return { month: err.month, err: byKey(err.list, "Scheme_Name"), dif: byKey(dif.list, "Scheme_Name") };
}

/** Mid- and small-cap funds publish what they hold by company size, how fast they could sell, valuation and turnover. */
async function midSmallRisk() {
  for (let n = 1; n <= 4; n++) {
    const m = monthBack(n);
    const got = [];
    for (const c of [17, 18]) got.push(...rows(await maybe("risk", get(`${AMFI}/api/risk-parameter-data-revised?date=${dMonY(m)}&strCatId=${c}`, { tries: 2 }))));
    if (got.length > 30) return { month: m.toISOString().slice(0, 7), by: byKey(got, "SchemeName") };
  }
  return { month: null, by: new Map() };
}

/** Average fund size this quarter and the same quarter a year before, by scheme code (both in the same unit, so only the ratio is used). */
async function sizes() {
  const url = (fy, p) => `${AMFI}/api/average-aum-schemewise?strType=Categorywise&fyId=${fy}${p ? `&periodId=${p}&MF_ID=0` : ""}`;
  const now = (await get(url(1)))?.data?.periods?.[0];
  const yr = Number(now?.period?.match(/\d{4}/)?.[0]);
  if (!yr) return null;
  const want = now.period.replace(String(yr), String(yr - 1));
  let before = null;
  let fyBefore = 0;
  for (const fy of [2, 3]) {
    before = (await get(url(fy)))?.data?.periods?.find((p) => p.period === want);
    if (before) {
      fyBefore = fy;
      break;
    }
  }
  if (!before) return null;
  const load = async (fy, p) => {
    const m = new Map();
    for (const g of rows(await get(url(fy, p)))) for (const s of g.schemes ?? []) m.set(Number(s.AMFI_Code), Object.values(s.AverageAumForTheMonth ?? {}).reduce((a, b) => a + Number(b || 0), 0));
    return m;
  };
  return { period: now.period, now: await load(1, now.id), before: await load(fyBefore, before.id) };
}

/** scheme name → AMFI's scheme id, for every fund house. */
async function schemeIds() {
  const by = new Map();
  await pool(Array.from({ length: 95 }, (_, i) => i + 1), 5, async (mf) => {
    for (const s of rows(await maybe(`schemes of ${mf}`, get(`${AMFI}/api/populate-scheme?MF_ID=${mf}`, { tries: 2 })))) {
      const k = schemeKey(s.scheme_name ?? "");
      // Old and new entries can share a name: the higher number is the newer one.
      if (!by.has(k) || by.get(k).id < Number(s.scheme_id)) by.set(k, { mf, id: Number(s.scheme_id) });
    }
  });
  return by;
}

// ------------------------------------------------------------------ one NAV a week for every fund
/** Every scheme's NAV on one day, or null when markets were shut (only liquid funds publish then). */
async function navsOn(day) {
  const j = await get(`${AMFI}/api/nav-history?query_type=all_for_date&from_date=${day}`);
  const m = new Map();
  for (const a of rows(j)) for (const s of a.schemes ?? []) for (const n of s.navs ?? []) if (Number(n.hNAV_Amt) > 0) m.set(Number(n.SD_ID), Number(n.hNAV_Amt));
  return m.size > 3000 ? m : null;
}

/** Adds the missing weeks to `weekly` ({ days: [...], navs: { code: [...] } }), saving as it goes. */
async function fillWeeks(weekly, codes) {
  const have = new Set(weekly.days.map((d) => d.week));
  const want = [];
  const t = todayIST();
  const wed = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate() - ((t.getUTCDay() + 4) % 7)));
  if (t.getUTCDay() === 3) wed.setUTCDate(wed.getUTCDate() - 7); // today's NAVs aren't out yet
  for (let i = 0; i < WEEKS; i++) {
    const w = new Date(wed.getTime() - i * 7 * 864e5).toISOString().slice(0, 10);
    if (!have.has(w)) want.push(w);
  }
  const got = [];
  let done = 0;
  await pool(want, 5, async (week) => {
    for (let back = 0; back < 5; back++) {
      const day = new Date(Date.parse(week) - back * 864e5).toISOString().slice(0, 10);
      const navs = await navsOn(day).catch((e) => (console.warn(`! NAVs of ${day}: ${e.message}`), undefined));
      if (navs === undefined) break; // left out for now; the next run asks for this week again
      if (!navs) continue;
      got.push({ week, day, navs });
      break;
    }
    if (++done % 20 === 0) console.log(`  ${done} of ${want.length} weeks`);
  });
  const all = [...weekly.days.map((d, i) => ({ ...d, i })), ...got].sort((a, b) => (a.week < b.week ? -1 : 1)).slice(-WEEKS);
  if (all.length < WEEKS * 0.9) throw new Error(`Only ${all.length} of ${WEEKS} weeks of NAVs`);
  const navs = {};
  for (const c of codes) navs[c] = all.map((d) => (d.navs ? (d.navs.get(c) ?? null) : (weekly.navs[c]?.[d.i] ?? null)));
  return { days: all.map(({ week, day }) => ({ week, day })), navs };
}

// ------------------------------------------------------------------ putting it together
async function build() {
  const [perf, latest, ter, track, risk, size, ids] = await Promise.all([
    performance(),
    get(`${MF}/latest`),
    maybe("expense ratios", expenseRatios()),
    maybe("tracking error", tracking()),
    maybe("mid/small cap risk", midSmallRisk()),
    maybe("fund sizes", sizes()),
    maybe("scheme ids", schemeIds()),
  ]);
  const cut = dayBack(15).toISOString().slice(0, 10);
  const live = latest.filter((x) => (isoOf(x.date) ?? "") >= cut).map((x) => ({ ...x, key: schemeKey(x.schemeName), plan: planOf(x.schemeName), day: isoOf(x.date) }));
  const byNav = new Map();
  const byName = new Map();
  for (const x of live) {
    const k = Number(x.nav).toFixed(4);
    byNav.set(k, [...(byNav.get(k) ?? []), x]);
    byName.set(x.key, [...(byName.get(x.key) ?? []), x]);
  }

  // AMFI's performance page has no scheme codes. Its NAV has to match a code's NAV as well as the name.
  const funds = [];
  const seen = new Set();
  let unmatched = 0;
  for (const r of perf.all) {
    const key = schemeKey(r.schemeName);
    const nav = r.navDirect ?? r.navRegular;
    const best = (byNav.get(Number(nav).toFixed(4)) ?? [])
      .map((x) => ({ x, s: nameOverlap(x.schemeName, r.schemeName) + (x.key === key ? 1 : 0) - (x.plan.option === "idcw" ? 0.3 : 0) }))
      .sort((a, b) => b.s - a.s)[0];
    const hit = best && best.s > 0.45 ? best.x : byName.get(key)?.[0];
    if (!hit) {
      unmatched++;
      continue;
    }
    if (seen.has(hit.key)) continue;
    seen.add(hit.key);
    const plans = byName.get(hit.key);
    const pick = (direct) => plans.find((p) => p.plan.direct === direct && p.plan.option === "growth") ?? null;
    const direct = pick(true);
    const regular = pick(false) ?? plans.find((p) => p.plan.direct !== true && p.plan.option !== "idcw") ?? null;
    const main = direct ?? regular ?? hit;
    const look = (m) => m?.get(key) ?? m?.get(hit.key) ?? null;
    const t = look(ter);
    const te = look(track?.err);
    const td = look(track?.dif);
    const mr = look(risk?.by);
    const total = (m) => plans.reduce((s, p) => s + (m?.get(p.schemeCode) ?? 0), 0);
    const [sNow, sBefore] = [total(size?.now), total(size?.before)];
    const ret = (p) => [1, 3, 5, 10].map((y) => num(r[`return${y}Year${p}`]));
    funds.push({
      c: main.schemeCode,
      n: tidyName(r.schemeName),
      a: hit.fundHouse.replace(/ Mutual Fund$/, ""),
      k: categoryOf(r.sub, r.schemeName, hit.schemeCategory),
      ks: hit.schemeCategory.split(" - ").slice(1).join(" - ").trim() || null,
      b: r.benchmark || null,
      r: r.riskometerScheme || null,
      d: isoOf(r.navDate),
      dc: direct?.schemeCode ?? null,
      rc: regular?.schemeCode ?? null,
      nv: [num(r.navDirect), num(r.navRegular)],
      au: pos(r.dailyAUM),
      ag: sNow > 0 && sBefore > 0 ? num((sNow / sBefore - 1) * 100) : null,
      ter: [t?.direct ?? null, t?.regular ?? null],
      rd: ret("Direct"),
      rr: ret("Regular"),
      rb: ret("Benchmark"),
      m: null,
      bt: null,
      te: te ? [num(te.DirectPercent), num(te.RegularPercent)] : null,
      td: td ? [num(td.Y1_D ?? td.Y1_R), num(td.Y3_D ?? td.Y3_R)] : null,
      ms: mr
        ? {
            large: num(mr.concentration?.AssetSide?.AssetSide_LargeCap),
            mid: num(mr.concentration?.AssetSide?.AssetSide_MidCap),
            small: num(mr.concentration?.AssetSide?.AssetSide_SmallCap),
            cash: num(mr.concentration?.AssetSide?.AssetSide_Cash),
            sell50: num(mr.stressTest?.StressTest_portfolio_50),
            pe: pos(mr.valuation?.Valuation_PortfolioTrailing12mPE),
            bpe: pos(mr.valuation?.BenchMark?.Valuation_BenchmarkTrailing12mPE),
            turn: num(mr.valuation?.Valuation_PortfolioTurnoverRatio),
            beta: num(mr.volatility?.Volatility_PortfolioBeta),
          }
        : null,
      p: plans.map((p) => p.schemeCode),
      _now: [r.navDirect, r.navRegular],
      _key: key,
      _hit: hit.key,
      _plans: plans.map((p) => [p.schemeCode, p.schemeName.replace(/\s+/g, " "), Number(p.nav), p.day]),
    });
  }
  console.log(`${funds.length} funds from ${perf.all.length} AMFI rows (${unmatched} without a scheme code), NAVs of ${perf.day}`);
  if (funds.length < 1500) throw new Error("Too few funds matched");

  // Weekly NAVs, plus the newest one, for risk and consistency.
  const weekly = await fillWeeks(read("weekly.json") ?? { days: [], navs: {} }, funds.map((f) => f.c));
  // A fund AMFI has three-year returns for but whose weeks have holes (its code changed, say): fill them from mfapi.in.
  const holes = funds.filter((f) => (f.rd[1] ?? f.rr[1]) != null && weekly.navs[f.c].slice(-156).filter((x) => x == null).length > 8).slice(0, 60);
  await pool(WEEKS >= 156 ? holes : [], 3, async (f) => {
    const all = await maybe(`NAVs of ${f.n}`, get(`${MF}/${f.c}?startDate=${weekly.days[0].day}`, { tries: 2 }));
    const by = new Map(rows(all).map((r) => [isoOf(r.date), Number(r.nav)]));
    weekly.navs[f.c] = weekly.days.map((d, i) => weekly.navs[f.c][i] ?? by.get(d.day) ?? null);
  });
  if (holes.length) console.log(`Filled gaps for ${holes.length} funds`);
  mkdirSync(join(out, "d"), { recursive: true });
  writeFileSync(join(out, "weekly.json"), JSON.stringify(weekly));
  console.log(`${weekly.days.length} weeks of NAVs, ${weekly.days[0]?.day} to ${weekly.days.at(-1)?.day}`);
  const navs = new Map();
  for (const f of funds) {
    const pts = weekly.days.map((d, i) => [d.day, weekly.navs[f.c][i]]).filter((p) => p[1] != null);
    const now = f.c === f.dc ? f._now[0] : (f._now[1] ?? f._now[0]);
    if (now && f.d && (!pts.length || f.d > pts.at(-1)[0])) pts.push([f.d, now]);
    if (pts.length > 1) navs.set(f.c, pts);
  }
  const riskFree = median(funds.filter((f) => f.k === "overnight" && navs.has(f.c)).map((f) => yearlyOver(navs.get(f.c), 3)));
  const roll = new Map();
  for (const [c, pts] of navs) roll.set(c, rolling(evenSplits(pts), 1, 48));
  const middle = new Map();
  for (const { id } of FUND_CATEGORIES) {
    const list = funds.filter((f) => f.k === id && roll.has(f.c)).map((f) => roll.get(f.c));
    middle.set(id, Array.from({ length: 48 }, (_, i) => (list.filter((r) => r[i] != null).length >= 8 ? median(list.map((r) => r[i])) : null)));
  }
  for (const f of funds) {
    if (!navs.has(f.c)) continue;
    f.m = fundMetrics(navs.get(f.c), riskFree);
    f.bt = beatShare(roll.get(f.c), middle.get(f.k));
  }

  // Objective, exit load and minimum purchase change rarely: keep what we have, look up new funds, and
  // go over the oldest ones a few at a time.
  const old = Object.assign({}, ...Array.from({ length: SHARDS }, (_, i) => read(`d/${i}.json`) ?? {}));
  const today = dayBack(0).toISOString().slice(0, 10);
  const details = {};
  const queue = [];
  for (const f of funds) {
    const had = old[f.c]?.info ?? null;
    details[f.c] = { plans: f._plans, info: had, weekly: weekly.navs[f.c] };
    const id = ids?.get(f._key) ?? ids?.get(f._hit);
    if (id && (!had || had.on < dayBack(30).toISOString().slice(0, 10))) queue.push({ f, id, on: had?.on ?? "" });
  }
  queue.sort((a, b) => (a.on < b.on ? -1 : 1));
  const todo = [...queue.filter((q) => !q.on), ...queue.filter((q) => q.on).slice(0, 150)].slice(0, NEW_DETAILS);
  const stop = Date.now() + 40 * 60_000; // the rest can wait for the next run
  await pool(todo, 6, async ({ f, id }) => {
    if (Date.now() > stop) return;
    const s = rows(await maybe(`details of ${f.n}`, get(`${AMFI}/api/scheme-details?MF_ID=${id.mf}&scheme_id=${id.id}`, { tries: 2 })))[0];
    if (!s) return;
    const text = (v) => (v == null ? null : String(v).replace(/\s*\n\s*/g, "\n").trim().slice(0, 900) || null);
    details[f.c].info = { on: today, objective: text(s.Scheme_Objective), load: text(s.Scheme_load), min: text(s.Scheme_min_amt), launch: s.Launch_Date?.slice(0, 10) ?? null, site: /^https:\/\//.test(s.AMC_Website ?? "") ? s.AMC_Website : null };
  });
  console.log(`Details for ${Object.values(details).filter((d) => d.info).length} funds`);

  const shards = Array.from({ length: SHARDS }, () => ({}));
  for (const f of funds) {
    shards[f.c % SHARDS][f.c] = details[f.c];
    delete f._now;
    delete f._key;
    delete f._hit;
    delete f._plans;
  }
  const terDay = [...(ter?.values() ?? [])].reduce((m, x) => (x.day > m ? x.day : m), "");
  return {
    list: {
      v: VERSION,
      at: new Date().toISOString(),
      day: perf.day,
      terDay: terDay || null,
      trackMonth: track?.month ?? null,
      riskMonth: risk?.month ?? null,
      sizePeriod: size?.period ?? null,
      riskFree: num(riskFree),
      shards: SHARDS,
      weeks: weekly.days.map((d) => d.day),
      funds,
    },
    details: shards,
  };
}

const { list, details } = await build();
writeFileSync(join(out, "list.json"), JSON.stringify(list));
details.forEach((d, i) => writeFileSync(join(out, "d", `${i}.json`), JSON.stringify(d)));
console.log(`Wrote ${list.funds.length} funds to ${out}. AMFI asked us to slow down ${slowed} times; spacing ended at ${Math.round(gap)} ms`);
