// Which month's dues a screen shows, and what a card's front says for that month. Only arranges figures the
// engine already worked out.

import { addMonths, formatDate, formatMonth, monthKey, startOfMonth } from "../dates";
import type { ISODate } from "../types";
import type { CellStatus } from "./grids";

/** The month To Pay opens on: this month, or next once nothing is left to pay in this one. */
export function openingMonth(today: ISODate, leftNow: number, leftNext: number): ISODate {
  const cur = startOfMonth(today);
  return leftNow === 0 && leftNext > 0 ? addMonths(cur, 1) : cur;
}

/** First day of each month offered in the month list: a year back to a year ahead. */
export function pickableMonths(today: ISODate): ISODate[] {
  const cur = startOfMonth(today);
  return Array.from({ length: 25 }, (_, i) => addMonths(cur, i - 12));
}

export interface MonthBill {
  month: string;
  amount: number;
  status: CellStatus | "none";
  due: ISODate;
}

const toPay = (b: MonthBill) => b.status !== "none" && b.status !== "skipped" && b.status !== "paid";

/** What's still to pay on a card in one month (0 when it's paid or there's no bill). */
export function leftInMonth(bills: MonthBill[], month: string): number {
  const b = bills.find((x) => x.month === month);
  return b && toPay(b) ? b.amount : 0;
}

/** The front of a card for one month: its bill that month, or that nothing is due and when the next one is. */
export function cardForMonth(bills: MonthBill[], month: ISODate, m: (n: number) => string): { amount: string; label: string; tone: "late" | "soon" | "paid" | null } {
  const key = monthKey(month);
  const b = bills.find((x) => x.month === key);
  const later = bills.filter((x) => x.month > key && toPay(x));
  if (b && toPay(b)) {
    const late = b.status === "late";
    return {
      amount: m(b.amount),
      label: `${late ? "Late · was due" : "To pay by"} ${formatDate(b.due, "short")}${later.length ? ` · ${later.length} more later` : ""}`,
      tone: late ? "late" : b.status === "due" ? "soon" : null,
    };
  }
  const next = later[0] ? ` · next ${formatDate(later[0].due, "short")}` : "";
  if (b?.status === "paid") return { amount: m(b.amount), label: `Paid in ${formatMonth(key, false)}${next}`, tone: "paid" };
  return { amount: m(0), label: `Nothing to pay in ${formatMonth(key, false)}${next}`, tone: "paid" };
}
