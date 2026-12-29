"use client";

/** Each card's bills ahead, and what its front shows: the next amount still to pay. */
import { useMemo } from "react";
import { formatDate, monthKey, startOfMonth } from "@/lib/dates";
import { isPending, type FinEvent } from "@/lib/engine/events";
import { useFinance } from "@/lib/finance";
import type { ISODate } from "@/lib/types";
import { billInMonth, cardGrid, monthRange, type CellStatus } from "@/lib/v2/grids";
import { useRangeEvents } from "./ui";

export interface BillAhead {
  month: string;
  amount: number;
  status: CellStatus | "none";
  estimated: boolean;
  due: ISODate;
  /** The month's bills still to pay (usually one), for editing. */
  open: FinEvent[];
}

/** Each card's bill this month and the 11 after, plus `include` if it's another month (the same figures as To Pay → Credit cards). */
export function useCardBillsAhead(include?: string): Map<string, BillAhead[]> {
  const { ds, positions, today } = useFinance();
  const months = useMemo(() => {
    const base = monthRange(startOfMonth(today), 12);
    return !include || base.includes(include) ? base : [...base, include].sort();
  }, [today, include]);
  const events = useRangeEvents(months);
  return useMemo(() => {
    const grid = cardGrid(ds, positions, events, months, today, { separate: true });
    const out = new Map<string, BillAhead[]>();
    for (const card of ds.credit_cards) {
      const g = grid.groups.find((x) => x.ref?.id === card.id);
      const bills = events.filter((e) => e.kind === "card_bill" && e.cardId === card.id && isPending(e));
      out.set(
        card.id,
        months.map((m) => {
          const cell = g?.total.cells[m];
          const amount = cell?.amount ?? 0;
          return { month: m, amount, status: amount > 0.005 ? (cell?.status ?? "upcoming") : "none", estimated: !!cell?.estimated, due: billInMonth(card, m).due, open: bills.filter((e) => monthKey(e.date) === m) };
        }),
      );
    }
    return out;
  }, [ds, positions, events, months, today]);
}

/** The front of a card: the next bill still to pay (late first), or that nothing is due. */
export function cardToPay(bills: BillAhead[], m: (n: number) => string): { amount: string; label: string; tone: "late" | "soon" | "paid" | null } {
  const pending = bills.filter((b) => b.status !== "none" && b.status !== "skipped" && b.status !== "paid");
  const next = pending.find((b) => b.status === "late") ?? pending[0];
  if (!next) return { amount: m(0), label: "Nothing to pay", tone: "paid" };
  const late = next.status === "late";
  return {
    amount: m(next.amount),
    label: `${late ? "Late · was due" : "To pay by"} ${formatDate(next.due, "short")}${pending.length > 1 ? ` · ${pending.length - 1} more later` : ""}`,
    tone: late ? "late" : next.status === "due" ? "soon" : null,
  };
}
