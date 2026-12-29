"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { formatDate } from "@/lib/dates";
import type { InvestmentPosition } from "@/lib/engine/ledger";
import { useFinance } from "@/lib/finance";
import { formatMoney, formatPct, toBase, type MoneyContext } from "@/lib/money";
import { useUI } from "@/lib/ui";
import { MaskedText, Money } from "../money";
import { Button } from "../ui/button";
import { Cell2, DataTable, Details, type Column } from "./data-table";
import { EntityIcon } from "./entity-icon";

/** Funds and stocks as a table, with buy, sell and edit under each row. Used by My Money and Markets. */
export function HoldingTable({ list, label }: { list: InvestmentPosition[]; label: string }) {
  const { ctx } = useFinance();
  const ui = useUI.getState();
  const m = (n: number) => formatMoney(n, ctx, { decimals: true });
  return (
    <DataTable
      look="table"
      label={label}
      rows={list}
      rowKey={(p) => p.investment.id}
      columns={marketColumns(ctx, "Name")}
      details={(p) => {
        const i = p.investment;
        return (
          <Details
            items={[
              ["Money put in", m(p.invested)],
              [p.gain < 0 ? "Loss" : "Profit", <span key="g" className={plClass(p.gain)}><MaskedText>{`${m(p.gain)} (${formatPct(p.gainPct)})`}</MaskedText></span>],
              ...(i.type === "mutual_fund" ? ([["Monthly SIP", i.sip_active && i.sip_amount > 0 ? `${m(i.sip_amount)} · every ${i.sip_day ?? "month"}` : "–"]] as [string, string][]) : []),
              ["Yearly return", p.xirr != null ? formatPct(p.xirr) : "Not enough history"],
              ...priceDetails(p, m),
              ["Last updated", i.value_as_of ? formatDate(i.value_as_of, "short") : "–"],
            ]}
            actions={
              <>
                <Button size="sm" onClick={() => ui.openTx({ type: "invest_buy", investment_id: i.id, account_id: i.sip_account_id ?? undefined })}>
                  Buy
                </Button>
                <Button size="sm" onClick={() => ui.openTx({ type: "invest_sell", investment_id: i.id })}>
                  Sell
                </Button>
                <Button size="sm" variant="ghost" onClick={() => ui.openEditor("investment", i.id)}>
                  Edit
                </Button>
              </>
            }
          />
        );
      }}
    />
  );
}

/** Average buy price per unit (what you put in ÷ units held). */
const boughtAt = (p: InvestmentPosition) => (p.units && p.units > 0 ? p.invested / p.units : null);
const unitsText = (u: number) => `${u.toLocaleString("en-IN", { maximumFractionDigits: 4 })} ${u === 1 ? "unit" : "units"}`;

/** Fund and stock tables: bought at, price now, invested, value today, profit or loss. */
function marketColumns(ctx: MoneyContext, title: string): Column<InvestmentPosition>[] {
  // Totals are in your own currency, whatever each one is held in.
  const put = (l: InvestmentPosition[]) => l.reduce((s, p) => s + toBase(p.invested, p.investment.currency, ctx), 0);
  const now = (l: InvestmentPosition[]) => l.reduce((s, p) => s + p.valueBase, 0);
  const price = (n: number | null, cur: string) => (n != null ? <Money value={n} currency={cur} decimals /> : "–");
  return [
    {
      key: "n",
      header: title,
      cell: (p) => {
        const i = p.investment;
        const sip = i.sip_active && i.sip_amount > 0 ? `SIP ${formatMoney(i.sip_amount, ctx)} a month` : null;
        return (
          <Cell2
            icon={<EntityIcon kind={i.type === "mutual_fund" ? "fund" : "stock"} name={i.name} />}
            main={i.name}
            sub={
              <>
                {p.units != null && <span>{unitsText(p.units)}</span>}
                {/* Prices are columns on wider screens; on phones they sit here. */}
                {p.units != null && (
                  <span className="sm:hidden">
                    {" "}
                    · {price(boughtAt(p), i.currency)} → {price(p.price, i.currency)}
                  </span>
                )}
                {sip && <span className="block"><MaskedText>{sip}</MaskedText></span>}
              </>
            }
          />
        );
      },
    },
    { key: "b", header: "Bought at", align: "right", wide: true, cell: (p) => <span className="text-ink-2">{price(boughtAt(p), p.investment.currency)}</span> },
    {
      key: "c",
      header: "Price now",
      align: "right",
      wide: true,
      cell: (p) => (
        <span className="block">
          {price(p.price, p.investment.currency)}
          {p.investment.value_as_of && <span className="block text-[11.5px] text-ink-3">{formatDate(p.investment.value_as_of, "short")}</span>}
        </span>
      ),
    },
    { key: "i", header: "Invested", align: "right", wide: true, total: (l) => <Money value={put(l)} decimals />, cell: (p) => <Money value={p.invested} decimals currency={p.investment.currency} /> },
    { key: "v", header: "Current", align: "right", main: true, total: (l) => (
      <span className="block">
        <Money value={now(l)} decimals />
        <Money value={now(l) - put(l)} sign className={cn("block text-[11.5px] sm:hidden", plClass(now(l) - put(l)))} />
      </span>
    ), cell: (p) => (
      <span className="block">
        <Money value={p.value} decimals currency={p.investment.currency} className="font-semibold" />
        {/* Profit is a column on wider screens. */}
        <Money value={p.gain} sign currency={p.investment.currency} className={cn("block text-[11.5px] sm:hidden", plClass(p.gain))} />
      </span>
    ) },
    {
      key: "g",
      header: "Profit / loss",
      align: "right",
      wide: true,
      total: (l) => (
        <span className={cn("block", plClass(now(l) - put(l)))}>
          <Money value={now(l) - put(l)} decimals sign />
          {put(l) > 0 && <span className="block text-[11.5px]">{formatPct(((now(l) - put(l)) / put(l)) * 100)}</span>}
        </span>
      ),
      cell: (p) => (
        <span className={cn("block", plClass(p.gain))}>
          <Money value={p.gain} decimals sign currency={p.investment.currency} />
          {p.invested > 0 && <span className="block text-[11.5px]">{formatPct(p.gainPct)}</span>}
        </span>
      ),
    },
  ];
}

/** Green for a profit, red for a loss. */
export function plClass(n: number) {
  return n > 0 ? "text-ok" : n < 0 ? "text-danger" : "text-ink";
}

function priceDetails(p: InvestmentPosition, m: (n: number) => string): [string, string][] {
  if (p.units == null) return [];
  const b = boughtAt(p);
  return [
    ["Units", p.units.toLocaleString("en-IN", { maximumFractionDigits: 4 })],
    ["Bought at", b != null ? `${m(b)} each` : "–"],
    ["Price now", p.price != null ? `${m(p.price)} each` : "–"],
  ];
}
