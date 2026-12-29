"use client";

import { ChevronDown } from "lucide-react";
import { Fragment, useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { MaskedText } from "../money";
import { useView, ViewSwitch, type ViewChoice } from "./view-choice";

export type Look = "list" | "tiles" | "table";

export interface Column<T> {
  key: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  align?: "right";
  /** Hide on phones (the value stays available in the row's details). */
  wide?: boolean;
  /** In the tiles look, leave this out for a row with nothing to show. */
  empty?: (row: T) => boolean;
  /** In the tiles look, the big number on each tile (default: the last right-aligned column). */
  main?: boolean;
  className?: string;
  /** Shown in the table only: the list and cards leave it to the details. */
  tableOnly?: boolean;
  /** This column's cell in the table's Total row. Leave out where a sum means nothing (prices, dates, averages). */
  total?: (rows: T[]) => ReactNode;
}

export interface DataTableProps<T> {
  rows: T[];
  rowKey: (row: T) => string;
  columns: Column<T>[];
  /** Shown under a row when it's tapped. */
  details?: (row: T) => ReactNode;
  /** Opens the row somewhere else (a page or a sheet) instead of unfolding details. */
  onRow?: (row: T) => void;
  /** A total row for every look, one cell per column (null for empty). For the table alone, give columns a `total`. */
  footer?: (ReactNode | null)[];
  label: string;
  rowClassName?: (row: T) => string | undefined;
  initiallyOpen?: string | null;
  /** A small always-visible button per row (e.g. Edit), outside the tap-to-open area. */
  rowAction?: (row: T) => ReactNode;
}

/**
 * One set of rows as a list, as cards, as both, and with or without a table. Tap a row to open its details and
 * actions underneath it. Works one-handed at 360 px without sideways scrolling.
 *
 * With no `look` it has its own List / Cards / Both and Table choice. Screens that place the choice themselves
 * (useView + ViewSwitch) pass `look` for each part that is on. `title` sits on the same line as the choice.
 */
export function DataTable<T>({ look, title, ...props }: DataTableProps<T> & { look?: Look; title?: ReactNode }) {
  const choice = useView(props.label);
  if (look) return <Rows {...props} look={look} />;
  if (!props.rows.length) return null;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {title && <h2 className="min-w-0 text-[16px] font-semibold">{title}</h2>}
        <ViewSwitch choice={choice} className="ml-auto" />
      </div>
      <Views {...props} choice={choice} />
    </div>
  );
}

/** The parts of a list that are on: cards, list, table. */
export function Views<T>({ choice, ...props }: DataTableProps<T> & { choice: ViewChoice }) {
  return (
    <div className="flex flex-col gap-3">
      {choice.cards && <Rows {...props} look="tiles" />}
      {choice.list && <Rows {...props} look="list" />}
      {choice.table && <Rows {...props} look="table" />}
    </div>
  );
}

function TotalLine({ label, value }: { label: ReactNode; value: ReactNode }) {
  if (value == null) return null;
  return (
    <p className="mt-2 flex items-baseline justify-between rounded-xl bg-surface-2 px-4 py-2 text-[14px] font-semibold">
      <span>{label ?? "Total"}</span>
      <span className="num">{value}</span>
    </p>
  );
}

function Rows<T>({ rows, rowKey, columns, details, footer, label, rowClassName, initiallyOpen, look, rowAction, onRow }: DataTableProps<T> & { look: Look }) {
  const [open, setOpen] = useState<string | null>(initiallyOpen ?? null);
  const span = columns.length + (details ? 1 : 0) + (rowAction ? 1 : 0);
  const tap = onRow || details ? (r: T, k: string) => (onRow ? onRow(r) : setOpen(open === k ? null : k)) : undefined;
  const totals = footer ?? (columns.some((c) => c.total) ? columns.map((c, i) => c.total?.(rows) ?? (i === 0 ? "Total" : null)) : undefined);
  const hide = (c: Column<T>) => (c.wide ? "hidden sm:table-cell" : "");

  if (look === "tiles") {
    const [title, ...rest] = columns.filter((c) => !c.tableOnly);
    const main = rest.find((c) => c.main) ?? [...rest].reverse().find((c) => c.align === "right");
    const others = rest.filter((c) => c !== main);
    return (
      <div>
        <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3" aria-label={label}>
          {rows.map((r) => {
            const k = rowKey(r);
            const isOpen = open === k;
            const extra = others.filter((c) => !c.empty?.(r));
            return (
              <li key={k} className={cn("relative rounded-2xl border border-line bg-surface", isOpen && "sm:col-span-2 lg:col-span-3", rowClassName?.(r))}>
                {rowAction && <div className="absolute right-9 top-2.5">{rowAction(r)}</div>}
                <button type="button" className={cn("block w-full px-4 py-3 text-left sm:p-4", rowAction && "pr-20")} aria-expanded={details ? isOpen : undefined} onClick={tap ? () => tap(r, k) : undefined}>
                  <span className="flex items-start justify-between gap-2">
                    <span className="min-w-0 text-[14px]">{blur(title.cell(r))}</span>
                    {details && <ChevronDown className={cn("mt-0.5 h-4 w-4 shrink-0 text-ink-3 transition-transform", isOpen && "rotate-180")} aria-hidden />}
                  </span>
                  {/* Phones keep a card short: one other figure sits beside the amount, more go on one line under it. */}
                  <span className={extra.length === 1 ? "flex items-end justify-between gap-3 sm:block" : "block"}>
                  {main && <span className="num mt-2 block text-[20px] font-semibold leading-tight">{blur(main.cell(r))}</span>}
                  {extra.length > 0 && (
                    <span className={cn("mt-2 grid gap-x-3 gap-y-1 text-[12.5px] sm:grid-cols-2", extra.length === 1 ? "max-sm:text-right" : extra.length === 3 ? "grid-cols-3" : extra.length > 3 ? "grid-cols-4" : "grid-cols-2")}>
                      {extra.map((c) => (
                        <span key={c.key} className="min-w-0">
                          <span className="block text-ink-3">{c.header}</span>
                          <span className="num block truncate text-ink">{blur(c.cell(r))}</span>
                        </span>
                      ))}
                    </span>
                  )}
                  </span>
                </button>
                {isOpen && details && <div className="px-3 pb-3">{details(r)}</div>}
              </li>
            );
          })}
        </ul>
        {footer && <TotalLine label={footer[0]} value={main && footer[columns.indexOf(main)]} />}
      </div>
    );
  }

  if (look === "list") {
    const [title, ...rest] = columns.filter((c) => !c.tableOnly);
    const main = rest.find((c) => c.main) ?? [...rest].reverse().find((c) => c.align === "right") ?? rest.at(-1);
    const others = rest.filter((c) => c !== main);
    return (
      <div>
        <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface text-[13.5px]" aria-label={label}>
          {rows.map((r) => {
            const k = rowKey(r);
            const isOpen = open === k;
            const extra = others.filter((c) => !c.empty?.(r));
            return (
              <li key={k} className={cn(isOpen && "bg-surface-2", rowClassName?.(r))}>
                <div className="flex items-center">
                  <button type="button" className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2.5 text-left hover:bg-surface-2 sm:flex-nowrap sm:px-4" aria-expanded={details ? isOpen : undefined} onClick={tap ? () => tap(r, k) : undefined}>
                    <span className="min-w-0 flex-1">{blur(title.cell(r))}</span>
                    {extra.length > 0 && (
                      <span className="order-last flex basis-full flex-wrap gap-x-5 gap-y-1 sm:order-none sm:shrink-0 sm:basis-auto">
                        {extra.map((c) => (
                          <span key={c.key} className={cn("sm:block sm:text-right", c.wide ? "hidden" : "flex items-baseline gap-1.5")}>
                            <span className="text-[11.5px] text-ink-3 sm:block">{c.header}</span>
                            <span className="num text-[13px] sm:block">{blur(c.cell(r))}</span>
                          </span>
                        ))}
                      </span>
                    )}
                    {main && <span className="num shrink-0 text-right text-[14px] sm:min-w-24">{blur(main.cell(r))}</span>}
                    {details && <ChevronDown className={cn("h-4 w-4 shrink-0 text-ink-3 transition-transform", isOpen && "rotate-180")} aria-hidden />}
                  </button>
                  {rowAction && <div className="shrink-0 pr-2">{rowAction(r)}</div>}
                </div>
                {isOpen && details && <div className="px-3 pb-3">{details(r)}</div>}
              </li>
            );
          })}
        </ul>
        {footer && <TotalLine label={footer[0]} value={main && footer[columns.indexOf(main)]} />}
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-2xl border border-line bg-surface">
      <table className="w-full table-auto text-[13.5px]" aria-label={label}>
        <thead className="text-left text-[12px] text-ink-3">
          <tr className="border-b border-line">
            {columns.map((c) => (
              <th key={c.key} scope="col" className={cn("px-3 py-2.5 font-medium", c.align === "right" && "text-right", hide(c))}>
                {c.header}
              </th>
            ))}
            {rowAction && (
              <th scope="col" className="w-10 px-1">
                <span className="sr-only">Actions</span>
              </th>
            )}
            {details && (
              <th scope="col" className="w-8 px-1">
                <span className="sr-only">Details</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody className="num">
          {rows.map((r) => {
            const k = rowKey(r);
            const isOpen = open === k;
            return (
              <Fragment key={k}>
                <tr
                  className={cn("border-t border-line align-middle", tap && "cursor-pointer hover:bg-surface-2", isOpen && "bg-surface-2", rowClassName?.(r))}
                  onClick={tap ? () => tap(r, k) : undefined}
                >
                  {columns.map((c, i) => (
                    <td key={c.key} className={cn("px-3 py-3", c.align === "right" && "text-right", hide(c), i === 0 && "min-w-0", c.className)}>
                      {i === 0 && tap ? (
                        <button type="button" className="text-left" aria-expanded={details ? isOpen : undefined} onClick={(e) => (e.stopPropagation(), tap(r, k))}>
                          {blur(c.cell(r))}
                        </button>
                      ) : (
                        blur(c.cell(r))
                      )}
                    </td>
                  ))}
                  {rowAction && (
                    <td className="w-10 px-1" onClick={(e) => e.stopPropagation()}>
                      {rowAction(r)}
                    </td>
                  )}
                  {details && (
                    <td className="w-8 px-1 text-ink-3">
                      <ChevronDown className={cn("h-4 w-4 transition-transform", isOpen && "rotate-180")} aria-hidden />
                    </td>
                  )}
                </tr>
                {isOpen && details && (
                  <tr className="bg-surface-2">
                    <td colSpan={span} className="px-3 pb-3 pt-0">
                      {/* Zero intrinsic width: long text inside can't stretch the table past the screen on phones. */}
                      <div className="w-0 min-w-full">{details(r)}</div>
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
        {totals && (
          <tfoot className="num">
            <tr className="border-t-2 border-ink align-top font-bold">
              {columns.map((c, i) => (
                <td key={c.key} className={cn("px-3 py-2.5", c.align === "right" && "text-right", hide(c))}>
                  {blur(totals[i])}
                </td>
              ))}
              {rowAction && <td />}
              {details && <td />}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}

/** Plain text amounts follow "Hide amounts" too. */
const blur = (v: ReactNode) => (typeof v === "string" ? <MaskedText>{v}</MaskedText> : v);

/** Label → value pairs and action buttons for an opened row. */
export function Details({ items, actions, children }: { items?: [ReactNode, ReactNode][]; actions?: ReactNode; children?: ReactNode }) {
  return (
    <div className="rounded-xl border border-line bg-surface p-3" onClick={(e) => e.stopPropagation()}>
      {items && items.length > 0 && (
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3 lg:grid-cols-4">
          {items.map(([k, v], i) => (
            <div key={i} className="min-w-0">
              <dt className="text-[11.5px] text-ink-3">{k}</dt>
              <dd className="num truncate text-[13.5px] font-medium text-ink">{blur(v)}</dd>
            </div>
          ))}
        </dl>
      )}
      {children}
      {actions && <div className={cn("flex flex-wrap gap-2", (!!items?.length || !!children) && "mt-3")}>{actions}</div>}
    </div>
  );
}

/** Main text plus a muted second line, for the first column. */
export function Cell2({ main, sub, icon }: { main: ReactNode; sub?: ReactNode; icon?: ReactNode }) {
  const body = (
    <span className="block min-w-0">
      <span className="block font-medium text-ink">{main}</span>
      {sub && <span className="block text-[12px] font-normal text-ink-3">{sub}</span>}
    </span>
  );
  if (!icon) return body;
  return (
    <span className="flex min-w-0 items-center gap-3">
      {icon}
      {body}
    </span>
  );
}
