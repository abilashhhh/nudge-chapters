import { describe, expect, it } from "vitest";
import { investmentPosition, moneyCtx } from "@/lib/engine/ledger";
import type { Investment, Transaction } from "@/lib/types";
import { epfBalanceUpdate, providentFigures, sumProvident } from "./epf";

const ctx = moneyCtx({ profile: { currency: "INR", locale: "en-IN", fx_rates: {} } } as never);
const inv = (o: Partial<Investment>) =>
  ({ id: "a", type: "epf", name: "Old Co EPF", asset_class: "debt", invested_amount: 70_000, current_value: 75_000, value_as_of: "2026-06-20", track_from: "2026-06-20", employee_contribution: 0, employer_contribution: 0, pension_contribution: 0, sip_amount: 0, sip_active: false, is_international: false, currency: "INR", archived: false, ...o }) as Investment;
const out = (o: Partial<Transaction>) => ({ id: "t", type: "invest_sell", investment_id: "a", amount: 30_000, date: "2026-05-01", tags: ["opening"], ...o }) as Transaction;
const figures = (i: Investment, txs: Transaction[], today: string) => providentFigures(investmentPosition(i, txs, today, ctx), txs, today);

describe("EPF figures", () => {
  it("shows a past withdrawal as taken out, without lowering the balance again or making a loss", () => {
    expect(figures(inv({ pension_balance: 20_000 }), [out({})], "2026-07-01")).toEqual({ putIn: 100_000, takenOut: 30_000, interest: 5_000, balance: 75_000, pension: 20_000 });
  });
  it("lowers the balance, not the interest, for a withdrawal recorded later", () => {
    expect(figures(inv({}), [out({ amount: 10_000, date: "2026-07-05", tags: [] })], "2026-07-10")).toMatchObject({ putIn: 70_000, takenOut: 10_000, interest: 5_000, balance: 65_000 });
  });
  it("adds companies together", () => {
    const a = figures(inv({}), [out({})], "2026-07-01");
    const b = figures(inv({ id: "b", invested_amount: 6_000, current_value: 6_000 }), [out({})], "2026-07-01");
    expect(sumProvident([a, b])).toEqual({ putIn: 106_000, takenOut: 30_000, interest: 5_000, balance: 81_000, pension: 0 });
  });
});

describe("updating an EPF balance", () => {
  const working = inv({ invested_amount: 10_000, current_value: 10_000, employee_contribution: 1_000, employer_contribution: 1_000 });
  it("keeps the months since the last balance as money put in", () => {
    const next = { ...working, ...epfBalanceUpdate(working, 14_500, "2026-08-20") };
    expect(figures(next, [], "2026-08-21")).toMatchObject({ putIn: 14_000, interest: 500, balance: 14_500 });
  });
  it("undoes them when the date moves back, and leaves other savings alone", () => {
    const later = { ...working, ...epfBalanceUpdate(working, 14_000, "2026-08-20") };
    expect(epfBalanceUpdate(later, 10_000, "2026-06-20").invested_amount).toBe(10_000);
    expect(epfBalanceUpdate(inv({ type: "ppf" }), 5, "2026-09-01")).toEqual({ current_value: 5, value_as_of: "2026-09-01" });
  });
});
