import { describe, expect, it } from "vitest";
import { needDetails, readIpo, type StoredIpo } from "../../supabase/functions/ipo-feed/core";
import { findIpos, guessProfit, isFresh, minInvestment, minLots, myApplication, pointers, stageOf, type LiveIpo } from "./ipo";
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
