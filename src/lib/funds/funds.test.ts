import { describe, expect, it } from "vitest";
import { FundBook, NEW_QUERY, extremes, findFunds, type FundList, type FundRow } from "./analysis";
import { beatShare, evenSplits, fundMetrics, fundPast, lumpValue, median, monthsBefore, navOn, parseNavRows, pastValue, rolling, sipValue, swings, worstFall, yearlyOver, type NavPoint } from "./metrics";
import { categoryOf, nameOverlap, planOf, schemeKey, tidyName } from "./names";

/** A NAV a day for `days` days, growing at a steady `yearly` %. */
function steady(days: number, yearly: number, start = "2020-01-01", from = 100): NavPoint[] {
  const t0 = Date.parse(`${start}T00:00:00Z`);
  return Array.from({ length: days }, (_, i) => [new Date(t0 + i * 864e5).toISOString().slice(0, 10), from * Math.pow(1 + yearly / 100, i / 365.25)]);
}

describe("reading NAVs", () => {
  it("sorts rows and drops bad ones", () => {
    expect(parseNavRows([{ date: "02-01-2026", nav: "11" }, { date: "01-01-2026", nav: "10" }, { date: "03-01-2026", nav: "N.A." }])).toEqual([["2026-01-01", 10], ["2026-01-02", 11]]);
  });
  it("steps back whole months, to the last day of short ones", () => {
    expect(monthsBefore("2026-03-31", 1)).toBe("2026-02-28");
    expect(monthsBefore("2026-01-15", 12)).toBe("2025-01-15");
  });
  it("uses the last NAV before a holiday, but not one from weeks ago", () => {
    const p: NavPoint[] = [["2026-01-02", 10], ["2026-02-20", 12]];
    expect(navOn(p, "2026-01-04")).toBe(10);
    expect(navOn(p, "2026-02-10")).toBeNull();
    expect(navOn(p, "2026-01-01")).toBeNull();
  });
  it("evens out a 1-to-10 unit split, and cuts history at a jump it can't explain", () => {
    expect(evenSplits([["2026-01-01", 1000], ["2026-01-02", 101]])[0][1]).toBeCloseTo(100);
    expect(evenSplits([["2026-01-01", 100], ["2026-01-02", 45], ["2026-01-03", 46]])).toEqual([["2026-01-02", 45], ["2026-01-03", 46]]);
  });
});

describe("returns and risk", () => {
  it("gives back the yearly return it was built with", () => {
    const p = steady(1500, 12);
    expect(yearlyOver(p, 1)).toBeCloseTo(12, 0);
    expect(yearlyOver(p, 3)).toBeCloseTo(12, 1);
    expect(yearlyOver(p, 5)).toBeNull();
    expect(rolling(p, 1, 3).every((x) => Math.abs(x! - 12) < 0.2)).toBe(true);
  });
  it("finds the biggest fall and its dates", () => {
    expect(worstFall([["a", 100], ["b", 120], ["c", 90], ["d", 130], ["e", 110]] as NavPoint[])).toEqual({ pct: -25, from: "b", to: "c" });
    expect(worstFall([["a", 1], ["b", 2]] as NavPoint[])).toBeNull();
  });
  it("measures swings the same from weekly and daily NAVs of the same length of time", () => {
    const wk: NavPoint[] = steady(1096, 0).filter((_, i) => i % 7 === 0).map(([d], i) => [d, i % 2 ? 102 : 100]);
    // Every step is about 2%, so a year of 52 swings about 2 x sqrt(52) = 14%.
    expect(swings(wk)!.all).toBeCloseTo(14.3, 0);
  });
  it("gives no risk figures under a year, and no ratio for a fund that hardly moves", () => {
    expect(fundMetrics(steady(200, 10), 6)!.riskYears).toBeNull();
    const calm = fundMetrics(steady(1200, 6.5), 6)!;
    expect(calm.riskYears).toBe(3);
    expect(calm.sharpe).toBeNull();
  });
  it("sums up a whole history", () => {
    const p = fundPast(steady(1900, 10))!;
    expect(p.all).toBeCloseTo(10, 0);
    expect(p.roll1!.lossShare).toBe(0);
  });
  it("counts how often a fund beats the middle one, with two years at least", () => {
    expect(beatShare(Array(24).fill(5), [...Array(12).fill(4), ...Array(12).fill(6)])).toBe(0.5);
    expect(beatShare(Array(23).fill(5), Array(23).fill(4))).toBeNull();
    expect(median([3, null, 1, 2])).toBe(2);
  });
});

describe("SIP and one-time sums", () => {
  it("matches the usual SIP formula", () => {
    expect(sipValue(1000, 12, 0)).toBe(12000);
    // 5,000 a month for 10 years at 12% a year, paid at the start of each month.
    expect(Math.round(sipValue(5000, 120, 12))).toBe(1120179);
    expect(lumpValue(100000, 24, 10)).toBeCloseTo(121000);
  });
  it("replays a SIP on real NAVs, and refuses a fund that is too young", () => {
    const p = steady(800, 0);
    expect(pastValue(p, "sip", 1000, 12)).toMatchObject({ invested: 12000 });
    expect(pastValue(p, "sip", 1000, 12)!.value).toBeCloseTo(12000);
    expect(pastValue(steady(800, 10), "lump", 1000, 24)!.value).toBeCloseTo(1210, -1);
    expect(pastValue(p, "sip", 1000, 36)).toBeNull();
  });
});

describe("fund names", () => {
  it("gives every plan of a scheme the same key as AMFI's own name", () => {
    const want = schemeKey("Bandhan Small Cap Fund");
    expect(schemeKey("BANDHAN Small Cap Fund - Direct Plan - Growth")).toBe(want);
    expect(schemeKey("BANDHAN SMALL CAP FUND - Regular Plan - IDCW Payout")).toBe(want);
    expect(schemeKey("UTI - Dividend Yield Fund - Direct Plan - Growth")).toBe(schemeKey("UTI Dividend Yield Fund"));
    expect(schemeKey("Kotak Gilt Fund - Direct Plan - (Growth)")).toBe(schemeKey("Kotak Gilt Fund"));
    expect(schemeKey("HDFC Nifty G-Sec Jun 2027 Index Fund")).toBe(schemeKey("HDFC Nifty G-Sec June 2027 Index Fund"));
    expect(schemeKey("HDFC Nifty G-Sec Jun 2027 Index Fund")).not.toBe(schemeKey("HDFC Nifty G-Sec Jun 2036 Index Fund"));
    expect(schemeKey("DSP Mid Cap Fund")).not.toBe(schemeKey("DSP Small Cap Fund"));
  });
  it("reads the plan and option", () => {
    expect(planOf("X Fund - Direct Plan - Growth")).toEqual({ direct: true, option: "growth" });
    expect(planOf("X Fund - Regular Plan - Reinvestment of Income Distribution cum capital withdrawal option")).toEqual({ direct: false, option: "idcw" });
    expect(planOf("SBI Dividend Yield Fund - Direct Plan - Growth").option).toBe("growth");
    expect(planOf("Nippon India ETF Nifty 50")).toEqual({ direct: null, option: null });
  });
  it("sorts index funds, ETFs, gold, silver and overseas funds apart", () => {
    expect(categoryOf(6, "Bandhan Small Cap Fund")).toBe("small");
    expect(categoryOf(38, "HDFC Nifty 50 Index Fund")).toBe("index");
    expect(categoryOf(38, "Nippon India ETF Nifty 50 BeES")).toBe("etf");
    expect(categoryOf(38, "Axis Gold ETF")).toBe("gold");
    expect(categoryOf(39, "Kotak Silver ETF Fund of Fund")).toBe("silver");
    expect(categoryOf(39, "Motilal Oswal Nasdaq 100 Fund of Fund")).toBe("intl");
    expect(categoryOf(39, "HDFC Income Plus Arbitrage Active FOF")).toBe("fof");
  });
  it("tidies shouting and compares names", () => {
    expect(tidyName("BANDHAN  LIQUID Fund")).toBe("Bandhan Liquid Fund");
    expect(tidyName("HDFC CRISIL ETF")).toBe("HDFC CRISIL ETF");
    expect(nameOverlap("Tata Digital Fund", "Tata Digital Fund (old) - Direct Plan - Growth")).toBe(1);
  });
});

// ------------------------------------------------------------------ analysis
function fund(c: number, p: Partial<FundRow> = {}): FundRow {
  return {
    c, n: `Fund ${c} Small Cap Fund`, a: "Test", k: "small", ks: "Small Cap Fund", b: "Small 250 TRI", r: "Very High", d: "2026-12-24", dc: c, rc: c + 1000, nv: [10, 9], au: 5000, ag: null, ter: [0.7, 1.8],
    rd: [5, 15, 18, null], rr: [4, 14, 17, null], rb: [5, 14, 17, null], m: { asOf: "2026-12-24", riskYears: 3, vol: 18, sharpe: 0.5, sortino: 0.7, fall: { pct: -20, from: "2024-09-01", to: "2025-03-01" } }, bt: 0.5, te: null, td: null, ms: null, p: [c, c + 1000], ...p,
  };
}
const good = fund(1, { n: "Good Small Cap Fund", rd: [8, 22, 25, null], ter: [0.4, 1.5], bt: 0.9, m: { asOf: "", riskYears: 3, vol: 16, sharpe: 1.1, sortino: 1.4, fall: { pct: -15, from: "2024-09-01", to: "2025-03-01" } } });
const bad = fund(2, { n: "Bad Small Cap Fund", rd: [1, 8, 9, null], ter: [1.2, 2.4], bt: 0.1, m: { asOf: "", riskYears: 3, vol: 24, sharpe: 0.1, sortino: 0.1, fall: { pct: -35, from: "2024-09-01", to: "2025-03-01" } } });
const young = fund(3, { n: "Young Small Cap Fund", rd: [40, null, null, null], rr: [39, null, null, null], bt: null, m: null });
const rest = [4, 5, 6, 7, 8, 9].map((c, i) => fund(c, { rd: [5 + i / 10, 14 + i / 10, 17 + i / 10, null], ter: [0.7 + i / 50, 1.8] }));
const idx = [20, 21].map((c) => fund(c, { n: `House ${c} Nifty 50 Index Fund`, k: "index", b: "Nifty 50 TRI", te: [c === 20 ? 0.02 : 0.9, 0.1], td: [0.2, c === 20 ? 0.2 : 1.2], ter: [c === 20 ? 0.1 : 0.9, 1] }));
const sector = fund(30, { n: "Pharma Fund", k: "sector", rd: [30, 40, 35, null] });
const book = new FundBook({ v: 1, at: "2026-12-25T00:00:00Z", day: "2026-12-24", terDay: null, trackMonth: null, riskMonth: null, sizePeriod: null, riskFree: 6, shards: 32, weeks: [], funds: [good, bad, young, ...rest, ...idx, sector] } satisfies FundList);

describe("our view of a fund", () => {
  it("rates a steady, cheap fund well and says why with its numbers", () => {
    const v = book.view(good, "direct");
    expect(v.verdict).toBe("strong");
    expect(v.pros.join(" ")).toContain("0.40% a year");
    expect(v.pros.join(" ")).toContain("Beat its benchmark");
    expect(v.cons).toEqual([]);
  });
  it("lists what is wrong with a weak one", () => {
    const v = book.view(bad, "direct");
    expect(v.verdict).toBe("research");
    expect(v.cons.length).toBeGreaterThanOrEqual(4);
    expect(v.pros).toEqual([]);
  });
  it("won't score a young fund, however high its first year", () => {
    const v = book.view(young, "direct");
    expect(v).toMatchObject({ verdict: "research", points: null });
    expect(v.why).toContain("less than three years");
  });
  it("keeps a sector fund high risk whatever it returned", () => {
    expect(book.view(sector, "direct").verdict).toBe("risky");
  });
  it("judges index funds on tracking and cost, not returns", () => {
    expect(book.view(idx[0], "direct").verdict).toBe("strong");
    expect(book.view(idx[1], "direct").verdict).toBe("research");
    expect(book.view(idx[0], "direct").checks.map((c) => c.id)).toEqual(["track", "gap", "cost"]);
  });
  it("says a missing cost is missing, and doesn't count it", () => {
    const f = fund(50, { ter: [null, null] });
    const b = new FundBook({ ...book.list, funds: [...book.funds, f] });
    const v = b.view(f, "direct");
    expect(v.checks.find((c) => c.id === "cost")!.score).toBeNull();
    expect(v.missing).toContain("yearly cost");
  });
});

describe("finding funds", () => {
  const own = new Set([5]);
  it("searches names, companies and kinds, spelled either way", () => {
    expect(findFunds(book, { ...NEW_QUERY, text: "good smallcap" }, new Set()).map((f) => f.c)).toEqual([1]);
    expect(findFunds(book, { ...NEW_QUERY, text: "nifty 50 index" }, new Set()).length).toBe(2);
  });
  it("puts yours on top, and can show only yours or only others", () => {
    expect(findFunds(book, NEW_QUERY, own)[0].c).toBe(5);
    expect(findFunds(book, { ...NEW_QUERY, own: "yes" }, own).map((f) => f.c)).toEqual([5]);
    expect(findFunds(book, { ...NEW_QUERY, own: "no" }, own).some((f) => f.c === 5)).toBe(false);
  });
  it("finds a fund by any of its plans' codes", () => {
    expect(book.find("1005")?.c).toBe(5);
    expect(book.find("99999")).toBeNull();
  });
  it("knows a holding without a code only by its exact scheme name", () => {
    expect(book.findByName("Good Small Cap Growth Direct Plan")?.c).toBe(1);
    expect(book.findByName("Good Small Cap — Direct")?.c).toBe(1);
    expect(book.findByName("Good Mid Cap")).toBeNull();
  });
  it("puts funds without a figure last when sorting by it", () => {
    expect(findFunds(book, { ...NEW_QUERY, cat: "small", sort: "y3" }, new Set()).at(-1)!.c).toBe(3);
  });
  it("lists better views first, whatever the points", () => {
    const order = ["strong", "worth", "average", "risky", "research"];
    const got = findFunds(book, NEW_QUERY, new Set()).map((f) => order.indexOf(book.view(f, "direct").verdict));
    expect(got).toEqual([...got].sort((a, b) => a - b));
  });
  it("filters by benchmark, cost and return, leaving out funds without the figure", () => {
    expect(findFunds(book, { ...NEW_QUERY, bench: -1 }, new Set()).map((f) => f.c)).toEqual([2]);
    expect(findFunds(book, { ...NEW_QUERY, min3: 20, cat: "g:equity" }, new Set()).map((f) => f.c).sort()).toEqual([1, 30]);
    expect(findFunds(book, { ...NEW_QUERY, maxTer: 0.5 }, new Set()).map((f) => f.c).sort()).toEqual([1, 20]);
  });
});

describe("comparing", () => {
  it("marks best and weakest, and nothing when they tie or stand alone", () => {
    expect(extremes([3, null, 1, 2], "high")).toEqual(["best", null, "weak", null]);
    expect(extremes([3, 1], "low")).toEqual(["weak", "best"]);
    expect(extremes([2, 2], "high")).toEqual([null, null]);
    expect(extremes([2, null], "high")).toEqual([null, null]);
  });
});
