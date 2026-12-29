import { describe, expect, it } from "vitest";
import { needDetails, readIpo, type StoredIpo } from "../../supabase/functions/ipo-feed/core";
import { findIpos, guessProfit, isFresh, minInvestment, minLots, myApplication, pointers, stageOf, type LiveIpo, freshGmp, oneLot } from "./ipo";
import { readCompany } from "../../supabase/functions/ipo-feed/company";
import { gmpFor, ipoAlerts } from "../../supabase/functions/ipo-feed/alerts";
import { needCompany } from "../../supabase/functions/ipo-feed/core";
import { readGmp } from "../../supabase/functions/ipo-feed/gmp";
import { assess, quickView } from "./ipo-company";
import type { IpoApplication } from "./types";

// The sample answers in Upstox's own documentation (get-ipos and get-ipo-details, read 29 Dec 2026).
const row = {
  id: "autofurnish-limited-ipo", symbol: "AFLTD", name: "Autofurnish IPO", status: "open", isin: "INE18HI01019", issue_type: "sme", issue_size: 15,
  industry: "Automobile Two & Three Wheelers", minimum_price: 41, maximum_price: 41, bidding_start_date: "2026-05-21", bidding_end_date: "2026-05-25", total_subscription: "0.68",
};
const details = {
  ...row, lot_size: 3000, minimum_quantity: 6000, face_value: 10, listing_price: null, listing_exchange: "BSE", rhp_url: null, drhp_url: "https://www.bsesme.com/x.pdf",
  timeline: { allotment_date: "2026-05-27", refund_initiation_date: "2026-05-27", listing_date: "2026-05-29" },
  registrar_info: { name: "SKYLINE", website: "javascript:alert(1)", email: "a@b.c", contact_number: "1" },
};
const live = (p: Partial<LiveIpo> = {}): LiveIpo => ({ ...readIpo(details)!, checkedAt: "2026-05-22T05:00:00Z", ...p });
const app = (p: Partial<IpoApplication>): IpoApplication => ({ id: "1", name: "X", category: "retail", apply_date: "2026-05-22", price: 41, lot_size: 3000, lots: 2, status: "applied", allotted_shares: 0, ...p }) as IpoApplication;

describe("reading the source", () => {
  it("reads the documented answers", () => {
    const i = readIpo(details)!;
    expect(i).toMatchObject({ name: "Autofurnish", type: "sme", lotSize: 3000, minQty: 6000, subscription: 0.68, allotmentDate: "2026-05-27", listingDate: "2026-05-29", exchange: "BSE" });
    expect(i.registrar?.website).toBeNull();
  });
  it("keeps earlier details when only the summary comes back", () => {
    expect(readIpo({ ...row, total_subscription: "2.5" }, readIpo(details))).toMatchObject({ subscription: 2.5, lotSize: 3000, registrar: { name: "SKYLINE" } });
  });
  it("shows unknown as unknown, not zero", () => {
    expect(readIpo({ ...row, status: "upcoming", minimum_price: 0, maximum_price: 0, total_subscription: "0.0" })).toMatchObject({ priceMax: null, subscription: null, lotSize: null });
    expect(readIpo({ ...row, total_subscription: "0.0" })?.subscription).toBe(0);
    expect(readIpo({ ...row, status: "??" })).toBeNull();
  });
  it("asks for details of new and vanished issues first", () => {
    const now = Date.parse("2026-05-25T06:00:00Z");
    const at = (h: number) => new Date(now - h * 3600_000).toISOString();
    const s = (id: string, details_at: string | null): StoredIpo => ({ id, data: live({ id }), status: "open", checked_at: at(0), details_at });
    expect(needDetails([s("fresh", at(2)), s("old", at(7)), s("gone", at(2)), s("new", null)], new Set(["fresh", "old", "new"]), now)).toEqual(["new", "old", "gone"]);
  });
});

describe("yours or not", () => {
  it("matches on symbol, or the exact name", () => {
    expect(myApplication(live(), [app({ symbol: "afltd" })])?.id).toBe("1");
    expect(myApplication(live(), [app({ name: "Autofurnish Ltd. IPO" })])?.id).toBe("1");
  });
  it("never matches part of a name, or a different symbol", () => {
    expect(myApplication(live({ name: "Tata Capital", symbol: "TATACAP" }), [app({ name: "Tata" })])).toBeNull();
    expect(myApplication(live(), [app({ name: "Autofurnish", symbol: "OTHER" })])).toBeNull();
  });
});

describe("stage, money and search", () => {
  it("a saved copy never calls a shut issue open", () => {
    expect(stageOf(live(), "2026-05-25")).toBe("open");
    expect(stageOf(live(), "2026-05-26")).toBe("closed");
    expect(isFresh("2026-05-25T06:00:00Z", Date.parse("2026-05-25T08:00:00Z"))).toBe(false);
  });
  it("SME minimum is what you must apply for, not one lot", () => {
    expect(minLots(live())).toBe(2);
    expect(minInvestment(live())).toBe(246_000);
    expect(minInvestment(live({ lotSize: null }))).toBeNull();
  });
  it("works out a what-if profit after charges", () => {
    const g = guessProfit(100, 20, 150, 20);
    expect(g).toMatchObject({ listingPrice: 120, gross: 3000, pct: 20 });
    expect(g.charges).toBeCloseTo(18 + 0.67 + 20, 1);
    expect(g.net).toBeCloseTo(3000 - g.charges, 2);
    expect(guessProfit(100, -10, 150, 20).net).toBeLessThan(-1500);
  });
  it("filters by yours, and searches every stage", () => {
    const list = [live(), live({ id: "b", name: "Beta Foods", symbol: "BETA", type: "mainboard", closeDate: "2026-05-01" })];
    const q = { stage: "open" as const, text: "", type: "all" as const, mine: "all" as const, sort: "date" as const };
    const mine = [app({ symbol: "AFLTD" })];
    expect(findIpos(list, q, mine, "2026-05-22").map((x) => x.ipo.id)).toEqual(["autofurnish-limited-ipo"]);
    expect(findIpos(list, { ...q, mine: "no" }, mine, "2026-05-22")).toEqual([]);
    expect(findIpos(list, { ...q, text: "beta" }, mine, "2026-05-22").map((x) => x.ipo.id)).toEqual(["b"]);
  });
  it("pointers only speak of figures we have", () => {
    const p = pointers(live({ subscription: null, issueSize: null, type: "mainboard" }), "2026-05-22");
    expect(p.good.join()).not.toMatch(/Subscribed/);
    expect(pointers(live({ subscription: 0.4 }), "2026-05-25").watch.join()).toMatch(/Last day/);
  });
});

// Shapes from Upstox's Fundamentals documentation, read 29 Dec 2026.
const h = (...v: number[]) => v.map((value, k) => ({ value, period: `Mar ${2026 - k}` }));
const answers = (net = h(20, 15, 10, 8)) => ({
  basis: "consolidated" as const,
  profile: { company_profile: "Makes things." },
  income: { income_statement: [{ category: "revenue", history: h(200, 150, 120, 100) }, { category: "operating_profit", history: h(30, 20, 15, 12) }, { category: "net_profit", history: net }] },
  balance: { history: [{ total_asset: 100, total_liability: 40, period: "Mar 2026" }] },
  cash: { cash_flow: [{ category: "operating", history: h(18) }] },
  holdings: [{ category: "promoters", history: [{ period: "Dec 2026", value: 62.5 }] }],
  ratios: [{ name: "P/E", company_value: "18", sector_value: "25" }, { name: "ROE", company_value: "18.94%", sector_value: "16.46%" }, { name: "ROCE", company_value: "", sector_value: "10%" }],
});

describe("one lot in the list", () => {
  const i = live({ priceMax: 100, lotSize: 150, minQty: 300, listingPrice: null });
  it("uses the typed premium, for one lot, after charges", () => {
    expect(oneLot(i, null)).toBeNull();
    expect(oneLot(i, 12)).toMatchObject({ gross: 1800, real: false });
    expect(oneLot(i, -10)!.net).toBeLessThan(-1500);
    expect(oneLot({ ...i, lotSize: null }, 12)).toBeNull();
  });
  it("uses the real listing price once there is one", () => {
    expect(oneLot({ ...i, listingPrice: 90 }, 12)).toMatchObject({ gross: -1500, real: true });
  });
});

describe("grey market premium", () => {
  const now = Date.parse("2026-12-29T09:00:00Z");
  // The page's own markup, read 29 Dec 2026.
  const page = (when = "29 Dec, 13:37", rows = "") => `<table><tr><th>Other</th></tr></table><p class="lead">GMP updated ${when} IST. 4 IPOs</p><div><table><thead><tr><th>IPO</th><th>Type</th><th>Status</th><th class="num">Price</th><th class="num">GMP</th><th class="num">Expected listing</th></tr></thead><tbody><tr><td class="name"><a href="/ipo/x">Conceptia Technologies</a></td><td>SME</td><td class="st"><i></i>Open</td><td class="num">₹81</td><td class="num">₹45 <span class="up">(+55.56%)</span></td><td class="num">₹126</td></tr><tr><td class="name">NDR InvIT Trust InvIT</td><td>Mainboard</td><td>Closed</td><td>₹145</td><td><span class="sub">–</span></td><td>–</td></tr>${rows}</tbody></table></div>`;
  const cell = (name: string, price: string, gmp: string) => `<tr><td>${name}</td><td></td><td></td><td>${price}</td><td>${gmp}</td><td></td></tr>`;
  it("reads the table and its time, with losses and blanks", () => {
    const s = readGmp(page(undefined, cell("Fall &amp; Co", "₹1,130", "-₹3.50 (-0.3%)") + cell("Fall Two", "₹10", "₹-2")), now);
    expect(s.at).toBe("2026-12-29T08:07:00.000Z");
    expect(s.rows).toEqual([{ name: "Conceptia Technologies", price: 81, gmp: 45 }, { name: "NDR InvIT Trust InvIT", price: 145, gmp: null }, { name: "Fall & Co", price: 1130, gmp: -3.5 }, { name: "Fall Two", price: 10, gmp: -2 }]);
    expect(readGmp(page("31 Dec, 13:37"), Date.parse("2027-01-01T03:00:00Z")).at).toBe("2026-12-31T08:07:00.000Z");
  });
  it("refuses a page it doesn't recognise", () => {
    expect(() => readGmp("<html>Blocked</html>", now)).toThrow();
    expect(() => readGmp(page().replace("<th class=\"num\">GMP</th>", "<th>Premium</th>"), now)).toThrow();
  });
  it("matches on name and price together", () => {
    const s = readGmp(page(), now);
    expect(gmpFor(live({ name: "Conceptia Technologies Limited", priceMax: 81 }), s)?.gmp).toBe(45);
    expect(gmpFor(live({ name: "Conceptia Technologies", priceMax: 90 }), s)).toBeNull();
    expect(gmpFor(live({ name: "NDR InvIT Trust", priceMax: 145 }), s)?.gmp).toBeNull();
    expect(gmpFor(live({ name: "Conceptia Tech", priceMax: 81 }), s)).toBeNull();
  });
  it("never shows a day-old premium, and keeps it when Upstox is re-read", () => {
    const i = live({ gmp: 45, gmpAt: "2026-12-29T08:07:00.000Z" });
    expect(freshGmp(i, now)).toBe(45);
    expect(freshGmp(i, now + 24 * 3600_000)).toBeNull();
    expect(readIpo({ id: "a", name: "A IPO", status: "open" }, i)).toMatchObject({ gmp: 45 });
  });
});

describe("company figures and assessment", () => {
  it("reads the documented answers, and nothing from empty ones", () => {
    const c = readCompany(answers())!;
    expect(c.ratios).toEqual([{ name: "P/E", company: 18, sector: 25 }, { name: "ROE", company: 18.94, sector: 16.46 }]);
    expect(c.revenue[0]).toEqual(["Mar 2026", 200]);
    expect(readCompany({ basis: "standalone", profile: null, income: null, balance: null, cash: null, holdings: null, ratios: null })).toBeNull();
  });
  it("judges the business on its figures, never on demand", () => {
    const good = assess(live({ subscription: 0.2 }), readCompany(answers()), true);
    expect(good.business.label).toBe("Strong figures");
    expect(good.valuation.label).toBe("Cheaper than its sector");
    expect(good.listing.label).toBe("Weak demand");
    expect(good.checks[0].text).toBe("Sales grew 26% a year, Mar 2023 to Mar 2026.");
    const hot = assess(live({ subscription: 200 }), null, true);
    expect(hot.business.label).toBe("Needs more research");
    expect(hot.listing.label).toMatch(/gamble/);
  });
  it("gives one quick view while you can apply, never from the premium", () => {
    const c = readCompany(answers());
    const view = (p: Partial<LiveIpo>, f = c, closed = false) => { const i = live({ type: "mainboard", ...p }); return quickView(i, assess(i, f, closed), closed)?.label ?? null; };
    expect(view({})).toBe("Worth a closer look");
    expect(view({ type: "sme" })).toBe("Mixed");
    expect(view({}, readCompany(answers(h(-5, 3))))).toBe("High risk");
    expect(view({ gmp: 500, subscription: 200 }, null)).toBe("Not enough data");
    expect(view({}, c, true)).toBeNull();
  });
  it("a bad last year or a single year keeps it from looking strong", () => {
    const fell = assess(live(), readCompany(answers(h(15, 20, 8, 6)))!, false);
    expect(fell.checks.some((x) => x.text === "Profit fell 25% from Mar 2025 to Mar 2026.")).toBe(true);
    const one = readCompany(answers())!;
    expect(assess(live(), { ...one, revenue: one.revenue.slice(0, 1) }, false).business.label).toBe("Mixed figures");
  });
  it("a loss-making company is high risk, and lenders skip debt checks", () => {
    expect(assess(live(), readCompany(answers(h(-5, 3)))!, false).business.label).toBe("High risk");
    expect(assess(live({ industry: "Private Bank" }), readCompany(answers())!, false).checks.some((c) => /Owed|cash/.test(c.text))).toBe(false);
  });
  it("looks up never-tried companies first, and only those with an ISIN", () => {
    const now = Date.parse("2026-05-25T06:00:00Z");
    const s = (id: string, company_at: string | null, isin: string | null = "IN1"): StoredIpo => ({ id, data: live({ id, isin }), status: "open", checked_at: "", details_at: null, company_at });
    expect(needCompany([s("old", "2026-05-23T06:00:00Z"), s("fresh", "2026-05-25T05:00:00Z"), s("new", null), s("noisin", null, null)], now).map((r) => r.id)).toEqual(["new", "old"]);
  });
});

describe("alerts", () => {
  const main = live({ id: "m", name: "Main Co", symbol: "MAIN", type: "mainboard", openDate: "2026-05-22", closeDate: "2026-05-26" });
  const keys = (l: { key: string }[]) => l.map((a) => a.key);
  it("tells of closing dates for ones you haven't applied for, SME only if asked", () => {
    expect(keys(ipoAlerts([live(), main], [], "2026-05-25"))).toEqual(["ipo:m:closing:2026-05-26"]);
    expect(ipoAlerts([live(), main], [], "2026-05-25", true)).toHaveLength(2);
    expect(ipoAlerts([main], [], "2026-05-24")).toHaveLength(0);
    expect(ipoAlerts([main], [], "2026-05-21")[0].title).toBe("Main Co IPO opens tomorrow");
  });
  it("tells of allotment and listing for yours, and stops once decided", () => {
    const mine = (status: IpoApplication["status"]) => [app({ symbol: "AFLTD", status })];
    expect(keys(ipoAlerts([live()], mine("applied"), "2026-05-28"))).toEqual(["ipo:autofurnish-limited-ipo:allotment:2026-05-27", "ipo:autofurnish-limited-ipo:listing:2026-05-29"]);
    expect(ipoAlerts([live()], mine("not_allotted"), "2026-05-28")).toEqual([]);
    expect(ipoAlerts([live()], mine("applied"), "2026-05-25")).toEqual([]);
  });
});
