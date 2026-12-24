import { describe, expect, it } from "vitest";
import { buildEvents } from "../engine/events";
import { computePositions } from "../engine/ledger";
import type { CardStatement, CreditCard, Dataset, EventOverride, Loan, Transaction } from "../types";
import { coveredBill, openingForBill, planBillEdit } from "./bill-edit";

const TODAY = "2026-12-24";

const card = (over: Partial<CreditCard> = {}): CreditCard => ({
  id: "c1", name: "Card", credit_limit: 60_000, statement_day: 18, due_day: 20, opening_outstanding: 0, opening_date: "2026-10-01",
  expected_monthly_spend: 0, annual_fee: 0, interest_rate_apr: 42, reward_points: 0, archived: false, ...over,
});
const emi: Loan = {
  id: "l1", name: "Phone", type: "card_emi", principal: 9_000, interest_rate: 0, interest_type: "reducing", tenure_months: 5, emi_amount: 1_800,
  first_emi_date: "2027-01-10", emis_paid_offset: 0, card_id: "c1", payment_account_id: null, processing_fee: 0, status: "active",
};
const spend = (date: string, amount: number): Transaction => ({ id: `t${date}`, date, type: "card_spend", amount, card_id: "c1", is_partial: false, reconciled: false, tags: [] });

function dsWith(over: Partial<Dataset>): Dataset {
  return {
    profile: {
      id: "u", country: "IN", currency: "INR", locale: "en-IN", timezone: "Asia/Kolkata", retirement_age: 60,
      life_expectancy: 85, mode: "simple", onboarding_done: true, assumptions: {}, preferences: {}, fx_rates: {},
    },
    accounts: [], categories: [], credit_cards: [card()], card_statements: [], loans: [], chits: [], goals: [],
    investments: [], investment_valuations: [], lendings: [], reserves: [], recurring_rules: [], event_overrides: [],
    transactions: [], net_worth_snapshots: [], life_items: [], habits: [], habit_logs: [], insurance_policies: [], contacts: [], training_sessions: [], training_attempts: [], training_lessons: [], trades: [], ipo_applications: [],
    ...over,
  };
}
const bills = (ds: Dataset) =>
  buildEvents(ds, { from: "2026-12-01", to: "2027-06-30", today: TODAY, positions: computePositions(ds, TODAY) }).filter((e) => e.kind === "card_bill");
const amounts = (ds: Dataset) => Object.fromEntries(bills(ds).map((b) => [b.date, b.remaining]));

/** Save the change as the sheet does, and return the new data. */
function edit(ds: Dataset, due: string, amount: number, asSpend = true): Dataset {
  const p = planBillEdit(ds, ds.credit_cards[0], bills(ds).find((b) => b.date === due)!, amount, asSpend, TODAY);
  return {
    ...ds,
    card_statements: [...ds.card_statements.map((s) => (s.id === p.patchStatement?.id ? { ...s, ...p.patchStatement } : s)), ...(p.addStatement ? [{ id: "new", ...p.addStatement } as CardStatement] : [])],
    event_overrides: [...ds.event_overrides.filter((o) => o.id !== p.removeOverrideId), ...(p.setOverride ? [{ id: "ov", ...p.setOverride } as EventOverride] : [])],
    transactions: [...ds.transactions, ...(p.addSpend ? [{ id: "extra", ...p.addSpend } as Transaction] : [])],
  };
}

describe("Edit bill", () => {
  const recorded = () =>
    dsWith({ loans: [emi], card_statements: [{ id: "s1", card_id: "c1", statement_date: "2027-01-18", due_date: "2027-01-20", total_due: 1_800, min_due: 0 }] });

  it("recorded bill: a higher amount added as a spend leaves later bills alone", () => {
    const before = amounts(recorded());
    expect(before["2027-01-20"]).toBe(1_800);
    const after = edit(recorded(), "2027-01-20", 2_500);
    expect(amounts(after)).toEqual({ ...before, "2027-01-20": 2_500 });
    expect(computePositions(after, TODAY).cards.get("c1")!.outstanding).toBe(700);
  });

  it("recorded bill: without the spend, the extra comes off the next bill", () => {
    const before = amounts(recorded());
    expect(amounts(edit(recorded(), "2027-01-20", 2_500, false))).toEqual({ ...before, "2027-01-20": 2_500, "2027-02-20": before["2027-02-20"] - 700 });
  });

  it("recorded bill: a lower amount moves the rest to the next bill", () => {
    const before = amounts(recorded());
    const after = edit(recorded(), "2027-01-20", 1_500);
    expect(after.transactions).toHaveLength(0);
    expect(amounts(after)).toEqual({ ...before, "2027-01-20": 1_500, "2027-02-20": before["2027-02-20"] + 300 });
  });

  it("recorded bill: an amount changed earlier for this bill gives way to the new one", () => {
    const ds = { ...recorded(), event_overrides: [{ id: "o1", source_type: "card", source_id: "c1", occurrence_date: "2027-01-20", action: "adjust", new_amount: 2_000, new_date: null } as EventOverride] };
    expect(amounts(ds)["2027-01-20"]).toBe(2_000);
    const after = edit(ds, "2027-01-20", 2_500);
    expect(after.event_overrides).toHaveLength(0);
    expect(amounts(after)).toEqual({ ...amounts(recorded()), "2027-01-20": 2_500 });
  });

  it("bill date passed but not recorded: saves the bill, and spends after it stay on the next one", () => {
    const ds = dsWith({ credit_cards: [card({ due_day: 8 })], transactions: [spend("2026-12-10", 1_000), spend("2026-12-20", 400)] });
    expect(amounts(ds)).toEqual({ "2027-01-08": 1_000, "2027-02-08": 400 });
    const after = edit(ds, "2027-01-08", 1_250);
    expect(after.card_statements[0]).toMatchObject({ statement_date: "2026-12-18", due_date: "2027-01-08", total_due: 1_250 });
    expect(amounts(after)).toEqual({ "2027-01-08": 1_250, "2027-02-08": 400 });
  });

  it("bill still collecting spends: the extra is a spend, so it keeps growing", () => {
    const ds = dsWith({ loans: [emi] });
    const before = amounts(ds);
    const after = edit(ds, "2027-01-20", 2_500);
    expect(after.event_overrides).toHaveLength(0);
    expect(amounts(after)).toEqual({ ...before, "2027-01-20": 2_500 });
  });

  it("a later bill: only its own amount changes", () => {
    const ds = dsWith({ loans: [emi] });
    const after = edit(ds, "2027-03-20", 2_500);
    expect(after.transactions).toHaveLength(0);
    expect(amounts(after)).toEqual({ ...amounts(ds), "2027-03-20": 2_500 });
  });

  it("paid by month end: newer spends stay on top of the recorded bill", () => {
    const ds = dsWith({
      credit_cards: [card({ statement_day: 31, due_day: 31, pay_by_month_end: true, opening_outstanding: 1_500, opening_date: "2026-12-05" })],
      card_statements: [{ id: "s1", card_id: "c1", statement_date: "2026-12-05", due_date: "2026-12-31", total_due: 1_500, min_due: 0 }],
      transactions: [spend("2026-12-15", 500)],
    });
    expect(amounts(ds)["2026-12-31"]).toBe(2_000);
    const after = edit(ds, "2026-12-31", 2_300);
    expect(after.card_statements[0].total_due).toBe(1_800);
    expect(amounts(after)["2026-12-31"]).toBe(2_300);
  });
});

describe("a bill the card's credit covers", () => {
  // ₹1,819.07 owed on 13 Dec, ₹3,763.70 paid since: ₹1,944.63 in credit, more than January's ₹1,798.33 EMI.
  const ds = dsWith({
    credit_cards: [card({ opening_outstanding: 1_819.07, opening_date: "2026-12-13" })],
    loans: [{ ...emi, principal: 8_991.65, emi_amount: 1_798.33 }],
    transactions: [{ ...spend("2026-12-20", 3_763.7), type: "card_payment" }],
  });

  it("has no bill to edit until the balance is corrected, then reads what the bank shows", () => {
    expect(amounts(ds)["2027-01-20"]).toBeUndefined();
    expect(amounts(ds)["2027-02-20"]).toBe(1_652.03);
    const covered = coveredBill(ds, ds.credit_cards[0], "2027-01-20", TODAY)!;
    expect(covered.base).toBe(-146.3);
    const after = { ...ds, credit_cards: [{ ...ds.credit_cards[0], opening_outstanding: openingForBill(ds.credit_cards[0], covered, 1_819.07) }] };
    expect(amounts(after)["2027-01-20"]).toBe(1_819.07);
    expect(amounts(after)["2027-02-20"]).toBe(1_798.33);
    expect(after.transactions).toEqual(ds.transactions);
  });

  it("is only offered for the next bill, and not for a normal one", () => {
    expect(coveredBill(ds, ds.credit_cards[0], "2027-02-20", TODAY)).toBeNull();
    const more = { ...ds, transactions: [{ ...ds.transactions[0], amount: 6_000 }] };
    expect(amounts(more)["2027-02-20"]).toBeUndefined();
    expect(coveredBill(more, more.credit_cards[0], "2027-02-20", TODAY)).toBeNull();
  });
});
