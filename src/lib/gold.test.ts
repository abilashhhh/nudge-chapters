import { describe, expect, it } from "vitest";
import { buildDemoDataset } from "./data/demo";
import { buildEvents } from "./engine/events";
import { computePositions } from "./engine/ledger";
import { monthlyNorms } from "./engine/metrics";
import { cancelSip, changeSip, goldMonthly, gramsFor, gstIn, instalmentDraft, instalments, matchApp, movedPrice, onceDraft, onceHistory, pauseSip, priceIsEstimate, sipHistory, sipState, streakAt, streakBonus } from "./gold";
import type { Dataset, GoldSip, Investment, Transaction } from "./types";

const sip = (amount = 200, extra: Partial<GoldSip> = {}): GoldSip => ({
  id: `s${amount}`, amount, every: "daily", status: "active", terms: [{ from: "2027-01-01", to: null, amount, every: "daily" }],
  before: { date: "2026-12-31", count: 1, paid: amount, grams: 0.016, bonus: amount * 0.02 }, ...extra,
});
const holding = (sips: GoldSip[]): Investment => ({
  id: "g", type: "gold", name: "CRED Gold", institution: "CRED", asset_class: "gold", units: 0.2, current_price: 12500, invested_amount: 2600, value_as_of: "2026-12-31",
  sip_amount: 0, sip_active: false, track_from: "2027-01-01", start_date: "2026-12-31", employee_contribution: 0, employer_contribution: 0, pension_contribution: 0, is_international: false,
  currency: "INR", archived: false, gold: { sips, ref: { date: "2026-12-31", price: 12500 } },
});
const ds = (inv: Investment, transactions: Transaction[] = []): Dataset => {
  const d = buildDemoDataset("2027-01-03");
  return { ...d, investments: [inv], transactions };
};
const add = (inv: Investment, s: GoldSip, today: string) =>
  sipState(s, [], today).waiting.map((w, i) => ({ id: `t${s.id}${i}`, ...instalmentDraft(inv, s, w, 12500) }) as Transaction);

describe("gold", () => {
  it("works out GST, the first day's bonus and the worth", () => {
    expect(gstIn(1030)).toBe(30);
    expect(streakBonus(sip(200), 1)).toBe(4);
    expect(streakBonus(sip(150), 1)).toBe(3);
    expect(gramsFor(1287.5, 12500)).toBeCloseTo(0.1, 6);
    const inv = holding([sip(200), sip(150)]);
    const p = computePositions(ds(inv), "2026-12-31").investments.get("g")!;
    expect(p.value).toBe(2500);
    expect(p.invested).toBe(2600);
  });

  it("adds each day's gold, with the 7th day's bonus", () => {
    const inv = holding([sip(200)]);
    const st = sipState(sip(200), [], "2027-01-06");
    expect(st.waiting).toHaveLength(6);
    expect(st.streak).toBe(7);
    const txs = add(inv, sip(200), "2027-01-06");
    expect(txs[5].tags).toContain("gold-bonus:6");
    expect(txs[5].units).toBeCloseTo(206 / 1.03 / 12500, 5);
    const after = sipState(sip(200), txs, "2027-01-06");
    expect(after).toMatchObject({ waiting: [], paid: 1400, bonus: 10, streak: 7, nextBonus: { n: 14, amount: 6, date: "2027-01-13" } });
    expect(after.next?.date).toBe("2027-01-07");
  });

  it("starts the streak again after a missed day or a pause", () => {
    expect(streakAt(sip(200, { missed: ["2027-01-03"] }), "2027-01-03")).toBe(0);
    expect(streakAt(sip(200, { missed: ["2027-01-03"] }), "2027-01-05")).toBe(2);
    const paused = pauseSip(sip(200), "2027-01-03", "2027-01-10");
    expect(streakAt(paused, "2027-01-02")).toBe(3);
    expect(sipState(paused, [], "2027-01-05")).toMatchObject({ status: "paused", next: { date: "2027-01-10" }, nextBonus: { n: 1 } });
    expect(sipState(paused, [], "2027-01-10")).toMatchObject({ status: "active", streak: 1 });
    // A count typed in from CRED wins.
    expect(streakAt(sip(200, { missed: ["2027-01-03"], streak: { date: "2027-01-05", n: 6 } }), "2027-01-06")).toBe(7);
  });

  it("keeps earlier days as they were when a SIP is changed or cancelled", () => {
    const c = changeSip(sip(200), "2027-01-03", 300, "daily");
    expect(instalments(c, "2027-01-04").map((d) => d.amount)).toEqual([200, 200, 300, 300]);
    expect(streakAt(c, "2027-01-04")).toBe(5);
    const x = cancelSip(c, "2027-01-04");
    expect(instalments(x, "2027-03-01")).toHaveLength(3);
    expect(sipState(x, [], "2027-01-10")).toMatchObject({ status: "cancelled", next: null });
    expect(goldMonthly(holding([x]), "2027-01-10")).toBe(0);
  });

  it("is one payment a month in To Pay, and counts in the monthly total", () => {
    const inv = holding([sip(200), sip(150)]);
    const window = { from: "2027-01-01", to: "2027-01-31", today: "2027-01-03" };
    const none = buildEvents(ds(inv), window).filter((e) => e.goldSipId);
    expect(none.map((e) => [e.remaining, e.date, e.status])).toEqual([[4650, "2027-01-31", "planned"], [6200, "2027-01-31", "planned"]]);
    const some = buildEvents(ds(inv, add(inv, sip(200), "2027-01-03")), window).filter((e) => e.goldSipId === "s200")[0];
    expect(some).toMatchObject({ paid: 600, remaining: 5600, status: "partial" });
    // Days never added stay due once the month is over.
    const feb = buildEvents(ds(inv), { from: "2027-02-01", to: "2027-02-28", today: "2027-02-02" }).filter((e) => e.goldSipId === "s200");
    expect(feb.map((e) => [e.remaining, e.status])).toEqual([[6200, "overdue"], [5600, "planned"]]);
    const d = ds(inv);
    expect(monthlyNorms(d, computePositions(d, "2027-01-03")).sips).toBeCloseTo(350 * 30.4375, 1);
  });

  it("marks a worked-out price as an estimate until it's matched again", () => {
    const inv = holding([sip(200)]);
    expect(priceIsEstimate(inv)).toBe(false);
    const price = movedPrice(inv.gold!.ref!, 100, 101);
    expect(price).toBe(12625);
    expect(priceIsEstimate({ ...inv, current_price: price })).toBe(true);
    const m = { ...inv, ...matchApp(inv, 0.17, 0.171, 12800, "2027-01-02") };
    expect(m.units).toBeCloseTo(0.201, 6);
    expect(priceIsEstimate(m)).toBe(false);
    expect(m.gold!.sips).toHaveLength(1);
  });

  it("lists a SIP's payments, failed days included, adding up to its totals", () => {
    const one = sip(200, { missed: ["2027-01-03"] });
    const txs = add(holding([one]), one, "2027-01-04");
    const h = sipHistory(one, txs);
    expect(h.map((r) => [r.date, r.n, !!r.failed])).toEqual([["2027-01-04", 1, false], ["2027-01-03", undefined, true], ["2027-01-02", 3, false], ["2027-01-01", 2, false], ["2026-12-31", 1, false]]);
    const st = sipState(one, txs, "2027-01-04");
    expect(h.reduce((s, r) => s + r.paid, 0)).toBe(st.paid);
    expect(h.reduce((s, r) => s + r.grams, 0)).toBeCloseTo(st.grams, 6);
  });

  it("keeps one-time payments apart from the SIPs", () => {
    const inv = holding([sip(200)]);
    const worked = { id: "a", ...onceDraft(inv, { date: "2027-01-02", amount: 1287.5, price: 12500 }) } as Transaction;
    const typed = { id: "b", ...onceDraft(inv, { date: "2027-01-03", amount: 1030, grams: 0.08, price: 0 }) } as Transaction;
    expect(worked.units).toBeCloseTo(0.1, 6);
    expect(typed).toMatchObject({ units: 0.08, price: 12500, tags: [] });
    const txs = [...add(inv, sip(200), "2027-01-02"), worked, typed];
    const h = onceHistory(inv, txs);
    // What it began with that the SIP doesn't account for, then the two payments.
    expect(h.map((r) => [r.id, r.paid, r.est])).toEqual([["b", 1030, false], ["a", 1287.5, true], ["before", 2400, false]]);
    expect(sipState(sip(200), txs, "2027-01-02").paid).toBe(600);
    expect(computePositions(ds(inv, txs), "2027-01-03").investments.get("g")!.invested).toBe(2600 + 400 + 1287.5 + 1030);
  });

  it("has no streak bonus on silver", () => {
    const inv = { ...holding([sip(200)]), gold: { ...holding([sip(200)]).gold!, metal: "silver" } };
    const txs = add(inv, sip(200), "2027-01-06");
    expect(txs[5].tags?.some((t) => t.startsWith("gold-bonus"))).toBe(false);
    expect(txs[5].description).toBe("Silver SIP · day 7");
    expect(sipState(sip(200), txs, "2027-01-06", "silver").nextBonus).toBeNull();
  });
});
