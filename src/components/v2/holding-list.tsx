"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useSyncExternalStore, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import type { InvestmentPosition } from "@/lib/engine/ledger";
import { useFinance } from "@/lib/finance";
import { formatPct, toBase } from "@/lib/money";
import { averageCost } from "@/lib/v2/average-cost";
import { Money } from "../money";
import { Segmented } from "../ui/misc";
import { HoldingTile, useHoldingSeries } from "./detail-pages";
import { EntityIcon } from "./entity-icon";

export interface SummaryItem {
  label: string;
  /** Shorter label for phones, used with `oneLine`. */
  short?: string;
  value: ReactNode;
  note?: ReactNode;
  tone?: string;
  onClick?: () => void;
  href?: string;
  /** The figure that matters most: shown on the dark panel. */
  dark?: boolean;
}

/**
 * A few figures side by side in one slim panel. `oneLine` puts label and amount on a single line on phones
 * and leaves the notes to wider screens. Otherwise a note that doesn't fit beside its amount is left out whole.
 */
export function SummaryStrip({ items, oneLine, className }: { items: SummaryItem[]; oneLine?: boolean; className?: string }) {
  return (
    <div className={cn("overflow-hidden rounded-xl border border-line bg-line", className)}>
      <div className={cn("grid gap-px", items.length === 3 ? "grid-cols-3" : "grid-cols-2", items.length === 3 || items.length === 2 ? "" : items.length === 6 ? "sm:grid-cols-3 xl:grid-cols-6" : "sm:grid-cols-4")}>
        {items.map((i) => {
          const cls = cn("min-w-0 px-3 py-2 text-left", i.dark ? "bg-inverse text-on-inverse" : "bg-surface", oneLine && "flex min-h-10 items-center justify-between gap-2 sm:block");
          const body = (
            <>
              <span className={cn("block truncate text-[12px]", i.dark ? "opacity-75" : "text-ink-3")}>
                {oneLine && i.short ? (
                  <>
                    <span className="sm:hidden">{i.short}</span>
                    <span className="hidden sm:inline">{i.label}</span>
                  </>
                ) : (
                  i.label
                )}
              </span>
              <span className={cn("flex min-w-0 items-baseline gap-x-2", oneLine ? "shrink-0 sm:shrink" : "h-6 flex-wrap overflow-hidden")}>
                <span className={cn("num shrink-0 text-[15px] font-semibold leading-snug sm:text-[16px]", i.tone)}>{i.value}</span>
                {i.note && <span className={cn(oneLine ? "min-w-0 truncate" : "whitespace-nowrap leading-6", "text-[11.5px]", i.dark ? "opacity-70" : "text-ink-3", oneLine && "hidden sm:inline")}>{i.note}</span>}
              </span>
            </>
          );
          return i.href ? (
            <Link key={i.label} href={i.href} className={cn(cls, "transition-colors hover:bg-surface-2")}>
              {body}
            </Link>
          ) : i.onClick ? (
            <button key={i.label} type="button" onClick={i.onClick} className={cn(cls, "transition-colors", i.dark ? "hover:opacity-95" : "hover:bg-surface-2")}>
              {body}
            </button>
          ) : (
            <div key={i.label} className={cls}>
              {body}
            </div>
          );
        })}
      </div>
    </div>
  );
}

const COLS = "lg:grid-cols-[minmax(0,1fr)_10.5rem_10rem_7rem_7rem_8.5rem]";
const TYPE_TAG: Record<string, string> = { stock: "Stock", etf: "ETF", mutual_fund: "Mutual fund" };

export interface HoldingGroup {
  id: string;
  title?: string;
  sub?: string;
  rows: { p: InvestmentPosition; note?: string }[];
}

type HoldingView = "list" | "cards" | "both";
const VIEW_KEY = "nudge:holdings-view";
const VIEWS: { id: HoldingView; label: string }[] = [
  { id: "list", label: "List" },
  { id: "cards", label: "Cards" },
  { id: "both", label: "Both" },
];
const listeners = new Set<() => void>();
let chosen: HoldingView | null = null;

function readView(): HoldingView {
  if (chosen) return chosen;
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(VIEW_KEY);
  } catch {
    // Storage blocked: the choice lasts until the page is closed.
  }
  return (chosen = VIEWS.find((v) => v.id === saved)?.id ?? "list");
}

function saveView(v: HoldingView) {
  chosen = v;
  try {
    localStorage.setItem(VIEW_KEY, v);
  } catch {
    // As above.
  }
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => void listeners.delete(l);
}

/** What you own as a list, as cards, or both. The choice is shared by stocks and funds and kept on this device. */
export function HoldingsView({ groups, label, title, total }: { groups: HoldingGroup[]; label: string; title: string; total?: boolean }) {
  const { ctx } = useFinance();
  const router = useRouter();
  const view = useSyncExternalStore(subscribe, readView, () => "list" as const);
  const all = groups.flatMap((g) => g.rows.map((r) => r.p)).sort((a, b) => b.valueBase - a.valueBase);
  const value = all.reduce((s, p) => s + p.valueBase, 0);
  const gain = all.reduce((s, p) => s + p.valueBase - toBase(p.invested, p.investment.currency, ctx), 0);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="min-w-0 text-[14px] font-semibold">
          {title}
          {total && (
            <span className="ml-2 whitespace-nowrap text-[13px] font-normal text-ink-2">
              <Money value={value} /> <Money value={gain} sign tone="pl" className="text-[12px]" />
            </span>
          )}
        </h2>
        <div role="group" aria-label="Show as" className="shrink-0">
          <Segmented size="sm" value={view} onChange={saveView} options={VIEWS} />
        </div>
      </div>
      {view !== "list" && (
        <section aria-label={`${label}, as cards`} className="no-scrollbar -mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-2 pt-1 sm:mx-0 sm:grid sm:grid-cols-2 sm:overflow-visible sm:px-0 lg:grid-cols-3">
          {all.map((p, i) => (
            <div key={p.investment.id} className="w-[82%] max-w-[340px] shrink-0 snap-center sm:w-auto sm:max-w-none">
              <HoldingTile id={p.investment.id} index={i} onClick={() => router.push(`/my-money/holding?id=${p.investment.id}`)} />
            </div>
          ))}
        </section>
      )}
      {view !== "cards" && <HoldingList groups={groups} label={label} />}
    </div>
  );
}

/** Stocks and funds you own, one line each: past-year trend, average price against today's, value and profit. */
export function HoldingList({ groups, label, showType }: { groups: HoldingGroup[]; label: string; showType?: boolean }) {
  return (
    <section aria-label={label} className="overflow-hidden rounded-xl border border-line bg-surface">
      <div className={cn("hidden gap-4 border-b border-line px-4 py-2 text-[11.5px] font-medium text-ink-3 lg:grid", COLS)} aria-hidden>
        <span>Name</span>
        <span>Trend</span>
        <span className="text-right">Average → now</span>
        <span className="text-right">Invested</span>
        <span className="text-right">Value</span>
        <span className="text-right">Profit</span>
      </div>
      {groups
        .filter((g) => g.rows.length)
        .map((g) => (
          <div key={g.id} className="border-b border-line last:border-b-0">
            {g.title && (
              <div className="flex flex-wrap items-baseline gap-x-2 bg-surface-2 px-3 py-1.5 sm:px-4">
                <h2 className="text-[12.5px] font-semibold text-ink-2">{g.title}</h2>
                {g.sub && <p className="text-[11.5px] text-ink-3">{g.sub}</p>}
              </div>
            )}
            <ul className="divide-y divide-line">
              {g.rows.map((r) => (
                <li key={r.p.investment.id}>
                  <HoldingRow {...r} showType={showType} />
                </li>
              ))}
            </ul>
          </div>
        ))}
    </section>
  );
}

function HoldingRow({ p, note, showType }: { p: InvestmentPosition; note?: string; showType?: boolean }) {
  const router = useRouter();
  const i = p.investment;
  const fund = i.type === "mutual_fund";
  const cost = averageCost(p);
  const units = p.units != null ? `${p.units.toLocaleString("en-IN", { maximumFractionDigits: 3 })} ${fund ? "units" : p.units === 1 ? "share" : "shares"}` : null;
  const facts = [showType ? TYPE_TAG[i.type] : null, units, note].filter(Boolean).join(" · ");
  const tone = Math.abs(p.gain) < 0.005 ? "text-ink-2" : p.gain > 0 ? "text-ok" : "text-danger";
  const prices = p.price != null && (
    <>
      {cost != null && (
        <>
          <Money value={cost} currency={i.currency} decimals /> →{" "}
        </>
      )}
      <Money value={p.price} currency={i.currency} decimals className="text-ink" />
    </>
  );
  const pct = `${p.gainPct >= 0 ? "+" : ""}${formatPct(p.gainPct)}`;
  return (
    <button
      type="button"
      onClick={() => router.push(`/my-money/holding?id=${i.id}`)}
      className={cn("flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors hover:bg-surface-2 sm:px-4 lg:grid lg:gap-4", COLS)}
    >
      <span className="flex min-w-0 flex-1 items-center gap-3">
        <EntityIcon kind={fund ? "fund" : "stock"} name={i.name} />
        <span className="min-w-0">
          <span className="line-clamp-2 text-[14px] font-medium leading-snug lg:line-clamp-1">{i.name}</span>
          {facts && <span className="num block text-[12px] text-ink-3 lg:truncate">{facts}</span>}
          {prices && <span className="num block text-[12px] text-ink-3 lg:hidden">{prices}</span>}
        </span>
      </span>
      <Trend id={i.id} />
      <span className="num hidden text-right text-[13px] text-ink-3 lg:block">{prices || "–"}</span>
      <span className="hidden text-right text-[13px] text-ink-2 lg:block">
        <Money value={p.invested} currency={i.currency} />
      </span>
      <span className="min-w-24 shrink-0 text-right lg:contents">
        <Money value={p.value} currency={i.currency} className="block text-[14px] font-semibold" />
        <span className={cn("num block text-[12px] lg:text-[13px]", tone)}>
          <Money value={p.gain} currency={i.currency} sign /> ({pct})
        </span>
      </span>
    </button>
  );
}

/** A small line of the past year's prices (or of the values you recorded), with the change beside it on wide screens. */
function Trend({ id }: { id: string }) {
  const { pts, kind } = useHoldingSeries(id);
  const v = pts.map(([, x]) => x);
  if (v.length < 2) return <span className="hidden text-[12px] text-ink-3 lg:block">–</span>;
  const lo = Math.min(...v);
  const span = Math.max(...v) - lo || 1;
  const line = v.map((x, k) => `${((k / (v.length - 1)) * 100).toFixed(2)},${(26 - ((x - lo) / span) * 24).toFixed(2)}`).join(" ");
  const change = v[0] > 0 ? ((v[v.length - 1] - v[0]) / v[0]) * 100 : null;
  const up = (change ?? 0) >= 0;
  return (
    <span className="hidden shrink-0 items-center gap-2 sm:flex">
      <svg viewBox="0 0 100 28" preserveAspectRatio="none" className={cn("h-6 w-20", up ? "text-ok" : "text-danger")} aria-hidden>
        <polyline points={line} fill="none" stroke="currentColor" strokeWidth="1.5" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
      </svg>
      {change != null && (
        <span className="num hidden whitespace-nowrap text-[11.5px] text-ink-3 lg:inline">
          {up ? "+" : ""}
          {formatPct(change)} {kind === "price" ? "1Y" : "so far"}
        </span>
      )}
    </span>
  );
}
