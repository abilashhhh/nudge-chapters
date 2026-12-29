"use client";

/** The small month tabs at the top of a screen: what's due this month, what's due next month, or any other month. */
import { ChevronDown } from "lucide-react";
import { useMemo } from "react";
import { cn } from "@/lib/cn";
import { addMonths, formatMonth, formatMonthLong, monthKey, startOfMonth } from "@/lib/dates";
import { isPending } from "@/lib/engine/events";
import { monthMetrics, type MonthMetrics } from "@/lib/engine/metrics";
import { useFinance } from "@/lib/finance";
import { useStore } from "@/lib/store";
import type { ISODate } from "@/lib/types";
import { openingMonth, pickableMonths } from "@/lib/v2/due-month";
import { Money } from "../money";
import { useMonth } from "../ui/month-picker";
import { useGridRange } from "./month-grid";

/** Next month's figures (the same ones you get by picking next month). */
export function useNextMonth(): MonthMetrics {
  const f = useFinance();
  return useMemo(() => monthMetrics(f.ds, f.positions, f.today, undefined, addMonths(startOfMonth(f.today), 1)), [f]);
}

/** The month To Pay shows and its figures: the one you picked, else the first with something to pay. */
export function useDueMonth(): { sel: ISODate; month: MonthMetrics } {
  const f = useFinance();
  const next = useNextMonth();
  const picked = useMonth((s) => s.month);
  const sel = picked ?? openingMonth(f.today, f.month.unpaid.length, next.unpaid.length);
  const month = useMemo(
    () => (monthKey(sel) === f.month.month ? f.month : monthKey(sel) === next.month ? next : monthMetrics(f.ds, f.positions, f.today, undefined, sel)),
    [f, next, sel],
  );
  return { sel, month };
}

export const hasEstimate = (m: MonthMetrics) => m.unpaid.some((e) => e.estimated && isPending(e));

export function DueMonths({ sel, className }: { sel: ISODate; className?: string }) {
  const { today, month: now } = useFinance();
  const next = useNextMonth();
  const ahead = useStore((s) => s.ds?.profile.preferences?.gridAhead) ?? 6;
  const cur = startOfMonth(today);
  const list = pickableMonths(today);
  const pick = (m: ISODate) => {
    useMonth.getState().set(m);
    // Month tables start at the picked month when it isn't one of the columns they already show.
    const at = list.indexOf(m) - list.indexOf(cur);
    useGridRange.getState().setOffset(at < 0 || at > ahead ? at : 0);
  };
  const tabs = [
    { m: cur, data: now },
    { m: addMonths(cur, 1), data: next },
  ];
  const other = !tabs.some((t) => t.m === sel);
  const on = "bg-surface text-ink shadow-sm";
  return (
    <div className={cn("inline-flex max-w-full items-center gap-0.5 rounded-xl bg-surface-3 p-1", className)} role="group" aria-label="Month">
      {tabs.map(({ m, data }) => (
        <button
          key={m}
          type="button"
          aria-pressed={m === sel}
          aria-label={`${formatMonthLong(monthKey(m))}, still to pay`}
          aria-describedby={`due-${m}`}
          onClick={() => pick(m)}
          className={cn("h-8 min-w-0 whitespace-nowrap rounded-lg px-2 text-[12.5px] font-medium sm:px-2.5", m === sel ? on : "text-ink-2 hover:text-ink")}
        >
          {formatMonth(monthKey(m), false)}{" "}
          <span id={`due-${m}`}>
            <Money value={data.unpaidAmount} projected={hasEstimate(data)} className="font-semibold" />
          </span>
        </button>
      ))}
      <span className={cn("relative inline-flex h-8 shrink-0 items-center rounded-lg text-[12.5px] font-medium focus-within:ring-2 focus-within:ring-brand", other ? on : "text-ink-2 hover:text-ink")}>
        <span className="pointer-events-none flex items-center gap-0.5 px-2" aria-hidden>
          {other ? formatMonth(monthKey(sel)) : "Month"}
          <ChevronDown className="h-3.5 w-3.5" />
        </span>
        <select aria-label="Choose a month" value={sel} onChange={(e) => pick(e.target.value)} className="absolute inset-0 w-full cursor-pointer opacity-0">
          {(list.includes(sel) ? list : [sel, ...list]).map((m) => (
            <option key={m} value={m}>
              {formatMonthLong(monthKey(m))}
              {m === cur ? " (now)" : ""}
            </option>
          ))}
        </select>
      </span>
    </div>
  );
}
