import { describe, expect, it } from "vitest";
import { cardForMonth, leftInMonth, openingMonth, pickableMonths, type MonthBill } from "./due-month";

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
