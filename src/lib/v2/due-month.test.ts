import { describe, expect, it } from "vitest";
import { buildDemoDataset } from "../data/demo";
import { computePositions } from "../engine/ledger";
import { monthMetrics } from "../engine/metrics";
import { isPending } from "../engine/events";
import { cardForMonth, dueFigures, duePayments, leftInMonth, openingMonth, pickableMonths, type MonthBill } from "./due-month";

const TODAY = "2026-12-29";
const rs = (n: number) => `₹${n}`;
const bills: MonthBill[] = [
  { month: "2026-12", amount: 900, status: "paid", due: "2026-12-25" },
  { month: "2027-01", amount: 8387, status: "upcoming", due: "2027-01-25" },
  { month: "2027-02", amount: 0, status: "none", due: "2027-02-25" },
  { month: "2027-03", amount: 500, status: "upcoming", due: "2027-03-25" },
];

describe("openingMonth", () => {
  it("opens on next month once nothing is left this month, across the year end", () => {
    expect(openingMonth(TODAY, 0, 3)).toBe("2027-01-01");
  });
  it("stays on this month while something is left, or when next month is empty too", () => {
    expect(openingMonth(TODAY, 1, 3)).toBe("2026-12-01");
    expect(openingMonth(TODAY, 0, 0)).toBe("2026-12-01");
  });
});

it("offers a year either side of this month", () => {
  const list = pickableMonths(TODAY);
  expect([list[0], list[12], list.at(-1)]).toEqual(["2025-12-01", "2026-12-01", "2027-12-01"]);
});

describe("cardForMonth", () => {
  it("shows the bill of the month picked", () => {
    expect(cardForMonth(bills, "2027-01-01", rs)).toMatchObject({ amount: "₹8387", label: "To pay by 25 Jan · 1 more later", tone: null });
  });
  it("says when a month is paid, and when the next bill is", () => {
    expect(cardForMonth(bills, "2026-12-01", rs)).toMatchObject({ amount: "₹900", label: "Paid in Dec · next 25 Jan", tone: "paid" });
  });
  it("says when nothing is due that month", () => {
    expect(cardForMonth(bills, "2027-02-01", rs)).toMatchObject({ amount: "₹0", label: "Nothing to pay in Feb · next 25 Mar" });
  });
  it("marks a late bill", () => {
    expect(cardForMonth([{ ...bills[1], status: "late" }], "2027-01-01", rs)).toMatchObject({ label: "Late · was due 25 Jan", tone: "late" });
  });
});

it("counts only what is still to pay", () => {
  expect(leftInMonth(bills, "2026-12")).toBe(0);
  expect(leftInMonth(bills, "2027-01")).toBe(8387);
});

describe("dueFigures", () => {
  const ds = buildDemoDataset(TODAY);
  const positions = computePositions(ds, TODAY);
  const parts = ["cards", "bills", "chits", "loans"] as const;
  for (const month of ["2026-11-01", "2026-12-01", "2027-01-01", "2027-02-01"]) {
    const m = monthMetrics(ds, positions, TODAY, undefined, month);
    it(`${month}: All matches the month's own totals, and the sections add up to it`, () => {
      const all = dueFigures(m);
      expect([all.left, all.count, all.paid, all.late]).toEqual([m.unpaidAmount, m.unpaid.length, m.committedPaid, m.overdueAmount]);
      const each = parts.map((p) => dueFigures(m, p));
      for (const k of ["left", "count", "paid", "late", "lateCount"] as const) expect(each.reduce((s, x) => s + x[k], 0)).toBeCloseTo(all[k], 1);
    });
  }
  it("lists each payment once, adding up to what's still to pay, with paid ones last", () => {
    const m = monthMetrics(ds, positions, TODAY, undefined, "2026-12-01");
    for (const p of ["all", ...parts] as const) {
      const list = duePayments(m, p);
      expect(new Set(list).size).toBe(list.length);
      expect(list.filter(isPending).reduce((s, e) => s + e.remaining, 0)).toBeCloseTo(dueFigures(m, p).left, 1);
      const firstPaid = list.findIndex((e) => !isPending(e));
      if (firstPaid >= 0) expect(list.slice(firstPaid).some(isPending)).toBe(false);
    }
  });
  it("counts only card bills under Credit cards", () => {
    const m = monthMetrics(ds, positions, TODAY, undefined, "2027-01-01");
    const bills = m.unpaid.filter((e) => e.kind === "card_bill");
    expect(bills.length).toBeGreaterThan(0);
    expect(dueFigures(m, "cards").left).toBeCloseTo(bills.reduce((s, e) => s + e.remaining, 0), 1);
    expect(dueFigures(m, "cards").left).toBeLessThan(m.unpaidAmount);
  });
});
