"use client";

/** One SIP into a metal (or its one-time payments): figures, bonuses, every payment, and changing or stopping it. */
import { Check, CircleX, Coins, Pause, Pencil, Play, Plus, RotateCcw, Wallet, X } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { addDays, formatDate } from "@/lib/dates";
import { useFinance } from "@/lib/finance";
import { metalOf, onceHistory, priceIsEstimate, sipHistory, sipState, STREAK_BONUS, streakBonus, type Payment, type SipState } from "@/lib/gold";
import { formatMoney } from "@/lib/money";
import type { Investment } from "@/lib/types";
import { useUI } from "@/lib/ui";
import { Money, useHidden } from "../money";
import { Button } from "../ui/button";
import { EmptyState } from "../ui/misc";
import { ordinal } from "./card-actions";
import { Cell2, DataTable, Details } from "./data-table";
import { DetailHeader, Stat } from "./detail-pages";
import { gramText, OnceTile, SIP_STATUS, SipTile, WaitingBar } from "./gold";
import { EVERY, GoldBuySheet, GoldCancelSheet, GoldDaysSheet, GoldPauseSheet, GoldSipSheet, saveSip } from "./gold-sheets";
import { plClass } from "./holding-table";

const BACK = "/my-money?tab=commodities";

export function MetalSipScreen() {
  const q = useSearchParams();
  const { ds, positions, ctx, today } = useFinance();
  const hidden = useHidden();
  const [open, setOpen] = useState<"edit" | "pause" | "cancel" | "days" | "buy" | null>(null);
  const p = positions.investments.get(q.get("id") ?? "");
  const inv = p?.investment;
  const sip = inv?.gold?.sips.find((s) => s.id === q.get("sip"));
  const once = q.get("sip") === "once";
  if (!p || !inv?.gold || (!sip && !once))
    return (
      <>
        <DetailHeader href={BACK} title="Not found" />
        <EmptyState icon={Wallet} title="Not found" body="It may have been deleted." />
      </>
    );
  const price = p.price ?? 0;
  const est = priceIsEstimate(inv);
  const s = sip ? sipState(sip, ds.transactions, today, metalOf(inv).id) : null;
  const rows = sip ? sipHistory(sip, ds.transactions) : onceHistory(inv, ds.transactions);
  const paid = rows.reduce((t, r) => t + r.paid, 0);
  const grams = rows.reduce((t, r) => t + r.grams, 0);
  const bonus = rows.reduce((t, r) => t + r.bonus, 0);
  const gain = grams * price - paid;
  const close = () => setOpen(null);
  const icon = "h-4 w-4";
  return (
    <>
      <DetailHeader href={BACK} title={!s ? `${inv.name}, one-time` : `${hidden ? "" : `${formatMoney(s.sip.amount, ctx)} `}${s.sip.every} SIP`.replace(/^./, (c) => c.toUpperCase())} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,24rem)_minmax(0,1fr)]">
        <div className="flex flex-col gap-3">
          {s ? <SipTile s={s} inv={inv} price={price} est={est} /> : <OnceTile inv={inv} paid={paid} worth={grams * price} count={rows.length} est={est} />}
          <div className="flex flex-wrap gap-2">
            {!s && <Button variant="primary" icon={<Plus className={icon} />} onClick={() => setOpen("buy")}>Add payment</Button>}
            {s?.status === "active" && <Button icon={<Pencil className={icon} />} onClick={() => setOpen("edit")}>Edit</Button>}
            {s?.status === "active" && <Button icon={<Pause className={icon} />} onClick={() => setOpen("pause")}>Pause</Button>}
            {s && s.status !== "active" && <Button icon={<Play className={icon} />} onClick={() => setOpen("edit")}>Start again</Button>}
            {s && s.status !== "cancelled" && <Button variant="ghost" icon={<X className={icon} />} onClick={() => setOpen("cancel")}>Cancel SIP</Button>}
          </div>
        </div>
        <div className="grid grid-cols-2 content-start gap-2 xl:grid-cols-3">
          <Stat label="Put in" value={<Money value={paid} decimals />} />
          <Stat label="Worth" value={<Money value={grams * price} decimals projected={est} />} note={gramText(grams)} />
          <Stat label={gain >= 0 ? "Profit" : "Loss"} value={<Money value={gain} decimals sign projected={est} className={est ? undefined : plClass(gain)} />} />
          {s && <Stat label="Next payment" value={s.next ? formatDate(s.next.date, "short") : SIP_STATUS[s.status]} note={s.next ? EVERY[s.sip.every] : undefined} />}
          {(bonus > 0 || s?.nextBonus) && <Stat label="Bonus so far" value={<Money value={bonus} decimals />} tone={bonus > 0 ? "ok" : undefined} />}
          {s?.nextBonus && <Stat label="Next bonus" value={<Money value={s.nextBonus.amount} decimals projected />} note={formatDate(s.nextBonus.date, "short")} />}
        </div>
      </div>
      <div className="mt-4 flex flex-col gap-6">
        {s && s.waiting.length > 0 && <WaitingBar count={s.waiting.length} total={s.waiting.reduce((t, d) => t + d.amount, 0)} onAdd={() => setOpen("days")} />}
        <Payments inv={inv} sipId={sip?.id} daily={sip?.every === "daily"} rows={rows} />
        {s && <BonusDays s={s} inv={inv} rows={rows} />}
      </div>
      {open === "buy" && <GoldBuySheet inv={inv} onClose={close} />}
      {open === "days" && <GoldDaysSheet inv={inv} sipId={sip?.id} onClose={close} />}
      {open === "edit" && sip && <GoldSipSheet inv={inv} sip={sip} onClose={close} />}
      {open === "pause" && sip && <GoldPauseSheet inv={inv} sip={sip} onClose={close} />}
      {open === "cancel" && sip && <GoldCancelSheet inv={inv} sip={sip} onClose={close} />}
    </>
  );
}

/** Every payment, newest first. Totals cover all of them, also the ones not shown yet. */
function Payments({ inv, sipId, daily, rows }: { inv: Investment; sipId?: string; daily: boolean; rows: Payment[] }) {
  const { ds } = useFinance();
  const [limit, setLimit] = useState(10);
  const sum = (f: (r: Payment) => number) => rows.reduce((t, r) => t + f(r), 0);
  if (!rows.length) return <EmptyState icon={Coins} title="No payments yet" />;
  const what = (r: Payment) =>
    r.failed ? <span className="inline-flex items-center gap-1 text-danger"><CircleX className="h-3.5 w-3.5" aria-hidden />Failed</span>
    : r.before != null && r.before !== 1 ? "Before tracking"
    : [r.n ? `${daily ? "Day" : "Payment"} ${r.n}` : "One-time", r.bonus > 0 ? "bonus" : ""].filter(Boolean).join(" · ");
  const g = (r: Payment) => (r.failed ? "–" : <span className={r.est ? "projected" : undefined}>{gramText(r.grams)}</span>);
  const bonusTotal = sum((r) => r.bonus);
  return (
    <section aria-label="Payments">
      <DataTable
        title="Payments"
        label="SIP payments"
        rows={rows.slice(0, limit)}
        rowKey={(r) => r.id}
        columns={[
          { key: "d", header: "Date", cell: (r) => <Cell2 main={formatDate(r.date, "medium")} sub={what(r)} /> },
          { key: "g", header: "Grams", align: "right", wide: true, empty: (r) => !!r.failed, total: () => gramText(sum((r) => r.grams)), cell: g },
          ...(bonusTotal > 0 ? [{ key: "b", header: "Bonus", align: "right" as const, wide: true, empty: (r: Payment) => !r.bonus, total: () => <Money value={bonusTotal} decimals />, cell: (r: Payment) => (r.bonus > 0 ? <Money value={r.bonus} decimals className="text-ok" /> : "–") }] : []),
          { key: "p", header: "Paid", align: "right", total: () => <Money value={sum((r) => r.paid)} decimals />, cell: (r) => (r.failed ? "–" : <Money value={r.paid} decimals className="font-semibold" />) },
        ]}
        details={(r) => {
          const t = r.tx;
          return (
            <Details
              items={r.failed ? [] : [
                ["Grams", g(r)],
                ["Bonus", r.bonus > 0 ? <Money key="b" value={r.bonus} decimals /> : "–"],
                ["Price (per g)", r.price ? <Money key="p" value={r.price} decimals projected={r.est} /> : "–"],
                ["Paid from", t ? ds.accounts.find((a) => a.id === t.account_id)?.name ?? "–" : "–"],
              ]}
              actions={
                t ? <Button size="sm" icon={<Pencil className="h-3.5 w-3.5" />} onClick={() => useUI.getState().openTx(null, t)}>Edit</Button>
                : r.failed && sipId ? (
                  <Button size="sm" icon={<RotateCcw className="h-3.5 w-3.5" />} onClick={() => {
                    const cur = inv.gold!.sips.find((x) => x.id === sipId)!;
                    void saveSip(inv.id, { ...cur, missed: (cur.missed ?? []).filter((d) => d !== r.date) }).catch(() => undefined);
                  }}>It did go through</Button>
                ) : undefined
              }
            />
          );
        }}
      />
      {rows.length > limit && <Button variant="ghost" className="mt-2" onClick={() => setLimit(limit + 30)}>Show more ({rows.length - limit} left)</Button>}
    </section>
  );
}

/** Which payments of this SIP earn extra gold: what came, and roughly what's ahead. */
function BonusDays({ s, inv, rows }: { s: SipState; inv: Investment; rows: Payment[] }) {
  if (metalOf(inv).id !== "gold" || s.status !== "active" || s.sip.every !== "daily" || !streakBonus(s.sip, 1)) return null;
  const { nextBonus: nb } = s;
  // This streak's payments only: an earlier streak earned its own.
  const got = (n: number) => (n <= s.streak ? rows.find((r) => r.n === n && r.bonus > 0) : undefined);
  const worth = (n: number) => got(n)?.bonus ?? streakBonus(s.sip, n);
  return (
    <section aria-label="Bonus days" className="sm:max-w-xl">
      <h2 className="mb-2 text-[16px] font-semibold">Bonuses</h2>
      <DataTable
        look="table"
        label="Bonus days"
        rows={STREAK_BONUS}
        rowKey={(b) => String(b.n)}
        columns={[
          { key: "d", header: "Day", cell: (b) => <span className="whitespace-nowrap">{ordinal(b.n)} <span className="text-[12px] text-ink-3">{b.pct}%</span></span> },
          { key: "w", header: "When", cell: (b) => (b.n <= s.streak ? <span className="inline-flex items-center gap-1 whitespace-nowrap text-ok"><Check className="h-3.5 w-3.5" aria-hidden />{got(b.n) ? `Got it · ${formatDate(got(b.n)!.date, "short")}` : "Done"}</span> : nb ? <span className="projected whitespace-nowrap">{formatDate(addDays(nb.date, b.n - nb.n), "medium")}</span> : "–") },
          { key: "a", header: "Extra gold", align: "right", total: () => <Money value={STREAK_BONUS.reduce((t, b) => t + worth(b.n), 0)} decimals projected />, cell: (b) => <Money value={worth(b.n)} decimals projected={!got(b.n)} /> },
        ]}
      />
      <p className="mt-2 text-[12px] text-ink-3">Extra gold on that day&apos;s payment only. {inv.institution ?? "The app"} can change the offer.</p>
    </section>
  );
}
