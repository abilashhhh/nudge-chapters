// Which month's dues a screen shows, and what a card's front says for that month. Only arranges figures the
// engine already worked out.

import { addMonths, formatDate, formatMonth, monthKey, startOfMonth } from "../dates";
import { isPending, type FinEvent } from "../engine/events";
import type { MonthMetrics } from "../engine/metrics";
import { round2 } from "../money";
import type { ISODate } from "../types";
import type { CellStatus } from "./grids";

/** The parts of To Pay. "all" is every one of them together. */
export type DueSection = "all" | "cards" | "bills" | "chits" | "loans";

/** Which part of To Pay a payment belongs to. Anything that isn't a card bill, investment or loan is a bill. */
export function sectionOf(e: Pick<FinEvent, "kind">): Exclude<DueSection, "all"> {
  if (e.kind === "card_bill") return "cards";
  if (e.kind === "chit" || e.kind === "sip") return "chits";
  if (e.kind === "emi" || e.kind === "borrow_due") return "loans";
  return "bills";
}

export interface DueFigures {
  left: number;
  count: number;
  paid: number;
  late: number;
  lateCount: number;
  /** Some of what's left is a forecast. */
  estimated: boolean;
}

/** A month's figures for one part of To Pay, added up the same way as the whole month's. */
export function dueFigures(month: Pick<MonthMetrics, "committedItems" | "unpaid" | "overdue" | "from">, section: DueSection = "all"): DueFigures {
  const only = (list: FinEvent[]) => (section === "all" ? list : list.filter((e) => sectionOf(e) === section));
  const left = only(month.unpaid);
  const late = only(month.overdue);
  return {
    left: round2(left.reduce((s, e) => s + e.remaining, 0)),
    count: left.length,
    paid: round2(only(month.committedItems).reduce((s, e) => s + (e.date >= month.from ? e.paid : 0), 0)),
    late: round2(late.reduce((s, e) => s + e.remaining, 0)),
    lateCount: late.length,
    estimated: left.some((e) => e.estimated && isPending(e)),
  };
}

/** A month's payments in one part of To Pay: late first, then still to pay by date, then paid. Skipped ones are left out. */
export function duePayments(month: Pick<MonthMetrics, "committedItems">, section: DueSection = "all"): FinEvent[] {
  const rank = (e: FinEvent) => (e.status === "overdue" ? 0 : isPending(e) ? 1 : 2);
  return month.committedItems
    .filter((e) => (section === "all" || sectionOf(e) === section) && e.status !== "skipped" && e.status !== "cancelled")
    .sort((a, b) => rank(a) - rank(b) || (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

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
