"use client";

/** My Money → Commodities: gold, silver and other metals bought in an app, with their SIPs and one-time payments. */
import { Coins, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { formatDate } from "@/lib/dates";
import type { InvestmentPosition } from "@/lib/engine/ledger";
import { useFinance } from "@/lib/finance";
import { gstIn, metalOf, onceHistory, priceIsEstimate, sipState, STREAK_BONUS, type SipState } from "@/lib/gold";
import { formatMoney, formatPct } from "@/lib/money";
import type { Investment } from "@/lib/types";
import { holdingColors } from "@/lib/v2/card-skins";
import { MaskedText, Money, useHidden } from "../money";
import { Button } from "../ui/button";
import { EmptyState } from "../ui/misc";
import { Cell2, DataTable, type Look } from "./data-table";
import { ColourTile } from "./detail-pages";
import { EntityIcon } from "./entity-icon";
import { GoldAddSheet, GoldBuySheet, GoldDaysSheet, GoldMatchSheet, GoldSipSheet } from "./gold-sheets";
import { TabTop } from "./holding-list";
import { plClass } from "./holding-table";
import { useView, ViewSwitch } from "./view-choice";

export const gramText = (n: number) => `${n.toLocaleString("en-IN", { minimumFractionDigits: 4, maximumFractionDigits: 4 })} g`;
export const SIP_STATUS = { active: "Active", paused: "Paused", cancelled: "Cancelled" } as const;
/** The page of one SIP, or of the one-time payments. */
export const payHref = (invId: string, sipId = "once") => `/my-money/sip?id=${invId}&sip=${sipId}`;

export function Metals({ list, others }: { list: InvestmentPosition[]; others: ReactNode }) {
  const [adding, setAdding] = useState(false);
  return (
    <>
      {!list.length && !others && (
        <EmptyState
          icon={Coins}
          title="No commodities yet"
          body="Add gold, silver, platinum or others, with SIPs and one-time payments."
          action={<Button variant="primary" onClick={() => setAdding(true)}>Add</Button>}
        />
      )}
      <div className="flex flex-col gap-7">
        {list.map((p) => <Holding key={p.investment.id} p={p} />)}
        {others && <div>{others}</div>}
      </div>
      {(list.length > 0 || others) && (
        <Button className="mt-5" icon={<Plus className="h-4 w-4" />} onClick={() => setAdding(true)}>Add silver, platinum or other</Button>
      )}
      {adding && <GoldAddSheet onClose={() => setAdding(false)} />}
    </>
  );
}

/** One line of the section: a SIP, or every one-time payment together. */
interface Row {
  id: string;
  s: SipState | null;
  paid: number;
  grams: number;
  bonus: number;
  count: number;
}

function Holding({ p }: { p: InvestmentPosition }) {
  const { ds, ctx, today } = useFinance();
  const router = useRouter();
  const choice = useView("Gold SIPs", { fallback: "cards" });
  const [open, setOpen] = useState<"match" | "days" | "sip" | "buy" | null>(null);
  const close = () => setOpen(null);
  const inv = p.investment;
  const metal = metalOf(inv);
  const price = p.price ?? 0;
  const est = priceIsEstimate(inv);
  const order = { active: 0, paused: 1, cancelled: 2 };
  const sips = (inv.gold?.sips ?? []).map((s) => sipState(s, ds.transactions, today, metal.id)).sort((a, b) => order[a.status] - order[b.status] || b.sip.amount - a.sip.amount);
  const once = onceHistory(inv, ds.transactions);
  const sum = (f: (r: { paid: number; grams: number; bonus: number }) => number, l: { paid: number; grams: number; bonus: number }[]) => l.reduce((t, r) => t + f(r), 0);
  const rows: Row[] = [
    ...sips.map((s) => ({ id: s.sip.id, s, paid: s.paid, grams: s.grams, bonus: s.bonus, count: 0 })),
    ...(once.length ? [{ id: "once", s: null, paid: sum((r) => r.paid, once), grams: sum((r) => r.grams, once), bonus: sum((r) => r.bonus, once), count: once.length }] : []),
  ];
  const bonus = sum((r) => r.bonus, rows);
  const waiting = sips.flatMap((s) => s.waiting);
  const go = (r: Row) => router.push(payHref(inv.id, r.id));

  return (
    <section aria-label={inv.name}>
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3">
        <h2 className="text-[16px] font-semibold">{inv.name}</h2>
        <p className="text-[12.5px] text-ink-3">
          <Money value={price} decimals projected={est} />/g{est ? " · estimate from the market" : inv.value_as_of ? ` · ${formatDate(inv.value_as_of, "short")}` : ""}
        </p>
      </div>
      <TabTop
        items={[
          { label: "Worth", value: <Money value={p.value} projected={est} />, note: gramText(p.units ?? 0), onClick: () => router.push(`/my-money/holding?id=${inv.id}`) },
          { label: "Put in", value: <Money value={p.invested} />, note: metal.gst ? `${formatMoney(gstIn(p.invested, metal.gst), ctx)} GST` : undefined },
          { label: p.gain >= 0 ? "Profit" : "Loss", value: <Money value={p.gain} sign projected={est} />, tone: est ? undefined : plClass(p.gain), note: p.invested > 0 ? formatPct(p.gainPct) : undefined },
          ...(metal.id === "gold" ? [{ label: "Bonus gold", value: <Money value={bonus} />, tone: bonus > 0 ? "text-ok" : undefined }] : []),
        ]}
      >
        <ViewSwitch choice={choice} />
        <span className="flex gap-2">
          <Button size="sm" onClick={() => setOpen("match")}>Update</Button>
          <Button size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => setOpen("buy")}>One-time</Button>
          <Button size="sm" variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setOpen("sip")}>SIP</Button>
        </span>
      </TabTop>
      <div className="flex flex-col gap-3">
        {waiting.length > 0 && <WaitingBar count={waiting.length} total={waiting.reduce((s, d) => s + d.amount, 0)} onAdd={() => setOpen("days")} />}
        {choice.cards && rows.length > 0 && (
          <ul aria-label={`${inv.name} payments, as cards`} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {rows.map((r, i) => (
              <li key={r.id} className="min-w-0">
                {r.s ? <SipTile s={r.s} inv={inv} price={price} est={est} index={i} onClick={() => go(r)} /> : <OnceTile inv={inv} paid={r.paid} worth={r.grams * price} count={r.count} est={est} index={i} onClick={() => go(r)} />}
              </li>
            ))}
          </ul>
        )}
        {rows.length > 0 && ([...(choice.list ? ["list"] : []), ...(choice.table ? ["table"] : [])] as Look[]).map((look) => (
          <DataTable
            key={look}
            look={look}
            label={`${inv.name} SIPs and payments`}
            rows={rows}
            rowKey={(r) => r.id}
            rowClassName={(r) => (r.s?.status === "cancelled" ? "text-ink-3" : undefined)}
            onRow={go}
            columns={[
              { key: "n", header: "Payment", cell: (r) => <Cell2 icon={<EntityIcon kind="sip" name={inv.name} />} main={r.s ? <MaskedText>{`${formatMoney(r.s.sip.amount, ctx)} ${r.s.sip.every}`}</MaskedText> : "One-time"} sub={r.s ? sipFact(r.s) : `${r.count} payment${r.count === 1 ? "" : "s"}`} /> },
              { key: "g", header: "Grams", align: "right", wide: true, tableOnly: true, total: (l) => gramText(sum((r) => r.grams, l)), cell: (r) => gramText(r.grams) },
              { key: "b", header: "Bonus", align: "right", wide: true, total: (l) => <Money value={sum((r) => r.bonus, l)} />, cell: (r) => <Money value={r.bonus} className={r.bonus > 0 ? "text-ok" : undefined} /> },
              { key: "p", header: "Put in", align: "right", wide: true, total: (l) => <Money value={sum((r) => r.paid, l)} />, cell: (r) => <Money value={r.paid} /> },
              { key: "v", header: "Worth", align: "right", total: (l) => <Money value={sum((r) => r.grams, l) * price} projected={est} />, cell: (r) => <Money value={r.grams * price} projected={est} className="font-semibold" /> },
            ]}
          />
        ))}
      </div>
      {open === "match" && <GoldMatchSheet inv={inv} grams={p.units ?? 0} onClose={close} />}
      {open === "days" && <GoldDaysSheet inv={inv} onClose={close} />}
      {open === "sip" && <GoldSipSheet inv={inv} onClose={close} />}
      {open === "buy" && <GoldBuySheet inv={inv} onClose={close} />}
    </section>
  );
}

const sipFact = (s: SipState) => (s.status !== "active" ? SIP_STATUS[s.status] : s.sip.every === "daily" ? `${s.streak} day streak` : "Active");

/** SIP payments that have come due but aren't added yet. */
export function WaitingBar({ count, total, onAdd }: { count: number; total: number; onAdd: () => void }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-2.5">
      <span className="text-[14px]"><b>{count}</b> payment{count === 1 ? "" : "s"} to add · <Money value={total} className="font-semibold" /></span>
      <Button size="sm" variant="primary" onClick={onAdd}>Add</Button>
    </div>
  );
}

const Pill = ({ children }: { children: ReactNode }) => <span className="num shrink-0 rounded-full bg-black/25 px-2 py-0.5 text-[12px] font-semibold">{children}</span>;

export function SipTile({ s, inv, price, est, onClick, index = 0 }: { s: SipState; inv: Investment; price: number; est: boolean; onClick?: () => void; index?: number }) {
  const { ctx } = useFinance();
  const hidden = useHidden();
  const from = [...STREAK_BONUS].reverse().find((b) => b.n <= s.streak)?.n ?? 0;
  const nb = s.nextBonus;
  return (
    <ColourTile
      colors={s.status === "active" ? holdingColors(inv.name, inv.type) : ["#57534e", "#292524"]}
      name={`${formatMoney(s.sip.amount, ctx)} ${s.sip.every}`}
      badge={metalOf(inv).badge}
      sub={`SIP · ${inv.name}`}
      pill={<Pill>{sipFact(s)}</Pill>}
      middle={
        nb && s.status === "active" ? (
          <>
            <span className="block h-1.5 overflow-hidden rounded-full bg-white/20" aria-hidden>
              <span className="block h-full rounded-full bg-[#fde68a]" style={{ width: `${Math.max(4, Math.min(100, ((s.streak - from) / Math.max(1, nb.n - from)) * 100))}%` }} />
            </span>
            <span className="num mt-1.5 flex justify-between gap-2 text-[11.5px] opacity-85">
              <span>Day {nb.n}: +<Money value={nb.amount} decimals projected className="on-tile" /></span>
              <span>{formatDate(nb.date, "short")}</span>
            </span>
          </>
        ) : undefined
      }
      left={["Worth", <Money key="v" value={s.grams * price} projected={est} className={est ? "on-tile" : undefined} />]}
      right={s.next ? [s.status === "paused" ? "Starts again" : "Next payment", formatDate(s.next.date, "short")] : ["Put in", <Money key="p" value={s.paid} />]}
      ariaLabel={`${inv.name} SIP${hidden ? "" : ` of ${formatMoney(s.sip.amount, ctx)}`} ${s.sip.every}, ${SIP_STATUS[s.status]}`}
      onClick={onClick}
      index={index}
    />
  );
}

export function OnceTile({ inv, paid, worth, count, est, onClick, index = 0 }: { inv: Investment; paid: number; worth: number; count: number; est: boolean; onClick?: () => void; index?: number }) {
  return (
    <ColourTile
      colors={holdingColors(inv.name, inv.type)}
      name="One-time"
      badge={metalOf(inv).badge}
      sub={inv.name}
      pill={<Pill>{count} payment{count === 1 ? "" : "s"}</Pill>}
      left={["Worth", <Money key="v" value={worth} projected={est} className={est ? "on-tile" : undefined} />]}
      right={["Put in", <Money key="p" value={paid} />]}
      ariaLabel={`${inv.name}, one-time payments`}
      onClick={onClick}
      index={index}
    />
  );
}
