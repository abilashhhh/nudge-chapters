"use client";

/** My Money → Gold: digital gold, its SIPs with streak bonuses, and pausing, changing or cancelling them. */
import { Check, Coins, Pause, Pencil, Play, Plus, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { formatDate } from "@/lib/dates";
import type { InvestmentPosition } from "@/lib/engine/ledger";
import { useFinance } from "@/lib/finance";
import { gstIn, priceIsEstimate, sipState, STREAK_BONUS, streakBonus, type SipState } from "@/lib/gold";
import { formatMoney, formatPct } from "@/lib/money";
import type { GoldSip } from "@/lib/types";
import { holdingColors } from "@/lib/v2/card-skins";
import { MaskedText, Money, useHidden } from "../money";
import { Button } from "../ui/button";
import { EmptyState } from "../ui/misc";
import { ordinal } from "./card-actions";
import { Cell2, DataTable, Details, type Look } from "./data-table";
import { ColourTile } from "./detail-pages";
import { EntityIcon } from "./entity-icon";
import { EVERY, GoldAddSheet, GoldCancelSheet, GoldDaysSheet, GoldMatchSheet, GoldPauseSheet, GoldSipSheet } from "./gold-sheets";
import { TabTop } from "./holding-list";
import { plClass } from "./holding-table";
import { useView, ViewSwitch } from "./view-choice";

const grams = (n: number) => `${n.toLocaleString("en-IN", { minimumFractionDigits: 4, maximumFractionDigits: 4 })} g`;
const STATUS = { active: "Active", paused: "Paused", cancelled: "Cancelled" } as const;

export function Gold({ list }: { list: InvestmentPosition[] }) {
  const [adding, setAdding] = useState(false);
  return (
    <>
      {!list.length && (
        <EmptyState
          icon={Coins}
          title="No gold yet"
          body="Add digital gold you buy in CRED or another app, and its SIPs."
          action={<Button variant="primary" onClick={() => setAdding(true)}>Add gold</Button>}
        />
      )}
      <div className="flex flex-col gap-6">
        {list.map((p) => <Holding key={p.investment.id} p={p} title={list.length > 1} />)}
      </div>
      {adding && <GoldAddSheet onClose={() => setAdding(false)} />}
    </>
  );
}

type Open = { kind: "sip" | "pause" | "cancel"; sip?: GoldSip } | { kind: "match" | "days" } | null;

function Holding({ p, title }: { p: InvestmentPosition; title: boolean }) {
  const { ds, ctx, today } = useFinance();
  const router = useRouter();
  const choice = useView("Gold SIPs", { fallback: "cards" });
  const [open, setOpen] = useState<Open>(null);
  const close = () => setOpen(null);
  const inv = p.investment;
  const price = p.price ?? 0;
  const est = priceIsEstimate(inv);
  const order = { active: 0, paused: 1, cancelled: 2 };
  const sips = (inv.gold?.sips ?? []).map((s) => sipState(s, ds.transactions, today)).sort((a, b) => order[a.status] - order[b.status] || b.sip.amount - a.sip.amount);
  const bonus = sips.reduce((s, x) => s + x.bonus, 0);
  const waiting = sips.flatMap((s) => s.waiting);
  const m = (n: number) => formatMoney(n, ctx, { decimals: true });

  const actions = (s: SipState) => (
    <>
      {s.status === "active" ? (
        <>
          <Button size="sm" icon={<Pencil className="h-3.5 w-3.5" />} onClick={() => setOpen({ kind: "sip", sip: s.sip })}>Edit</Button>
          <Button size="sm" icon={<Pause className="h-3.5 w-3.5" />} onClick={() => setOpen({ kind: "pause", sip: s.sip })}>Pause</Button>
        </>
      ) : (
        <Button size="sm" icon={<Play className="h-3.5 w-3.5" />} onClick={() => setOpen({ kind: "sip", sip: s.sip })}>Start again</Button>
      )}
      {s.status !== "cancelled" && <Button size="sm" variant="ghost" icon={<X className="h-3.5 w-3.5" />} onClick={() => setOpen({ kind: "cancel", sip: s.sip })}>Cancel</Button>}
    </>
  );

  return (
    <section aria-label={inv.name}>
      {title && <h2 className="mb-2 text-[16px] font-semibold">{inv.name}</h2>}
      <TabTop
        items={[
          { label: "Worth", value: <Money value={p.value} projected={est} />, note: grams(p.units ?? 0), onClick: () => router.push(`/my-money/holding?id=${inv.id}`) },
          { label: "Put in", value: <Money value={p.invested} />, note: `${formatMoney(gstIn(p.invested), ctx)} GST` },
          { label: p.gain >= 0 ? "Profit" : "Loss", value: <Money value={p.gain} sign projected={est} />, tone: est ? undefined : plClass(p.gain), note: p.invested > 0 ? formatPct(p.gainPct) : undefined },
          { label: "Bonus gold", value: <Money value={bonus} />, tone: bonus > 0 ? "text-ok" : undefined },
        ]}
      >
        <ViewSwitch choice={choice} />
        <span className="flex gap-2">
          <Button size="sm" onClick={() => setOpen({ kind: "match" })}>Update</Button>
          <Button size="sm" variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setOpen({ kind: "sip" })}>SIP</Button>
        </span>
      </TabTop>
      <p className="mb-3 text-[12.5px] text-ink-3">
        Gold <Money value={price} decimals projected={est} />/g{est ? " · estimate from the market" : inv.value_as_of ? ` · ${formatDate(inv.value_as_of, "short")}` : ""}
      </p>
      <div className="flex flex-col gap-3">
        {waiting.length > 0 && (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-2.5">
            <span className="text-[14px]"><b>{waiting.length}</b> payment{waiting.length === 1 ? "" : "s"} to add · <Money value={waiting.reduce((s, d) => s + d.amount, 0)} className="font-semibold" /></span>
            <Button size="sm" variant="primary" onClick={() => setOpen({ kind: "days" })}>Add</Button>
          </div>
        )}
        {!sips.length && <EmptyState icon={Coins} title="No gold SIP yet" action={<Button variant="primary" onClick={() => setOpen({ kind: "sip" })}>Add a SIP</Button>} />}
        {choice.cards && sips.length > 0 && (
          <ul aria-label="Gold SIPs, as cards" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {sips.map((s, i) => (
              <li key={s.sip.id} className="flex min-w-0 flex-col gap-2">
                <div className="flex-1"><SipTile s={s} price={price} est={est} app={inv.name} index={i} onClick={() => setOpen({ kind: "sip", sip: s.sip })} /></div>
                <div className="flex flex-wrap gap-1.5">{actions(s)}</div>
              </li>
            ))}
          </ul>
        )}
        {sips.length > 0 && ([...(choice.list ? ["list"] : []), ...(choice.table ? ["table"] : [])] as Look[]).map((look) => (
          <DataTable
            key={look}
            look={look}
            label="Gold SIPs"
            rows={sips}
            rowKey={(s) => s.sip.id}
            rowClassName={(s) => (s.status === "cancelled" ? "text-ink-3" : undefined)}
            columns={[
              { key: "n", header: "SIP", cell: (s) => <Cell2 icon={<EntityIcon kind="sip" name={inv.name} />} main={<MaskedText>{`${formatMoney(s.sip.amount, ctx)} ${s.sip.every}`}</MaskedText>} sub={s.status === "active" ? `${s.streak} day streak` : STATUS[s.status]} /> },
              { key: "g", header: "Gold", align: "right", wide: true, tableOnly: true, total: (l) => grams(l.reduce((t, s) => t + s.grams, 0)), cell: (s) => grams(s.grams) },
              { key: "b", header: "Bonus", align: "right", wide: true, total: (l) => <Money value={l.reduce((t, s) => t + s.bonus, 0)} />, cell: (s) => <Money value={s.bonus} className="text-ok" /> },
              { key: "p", header: "Put in", align: "right", wide: true, total: (l) => <Money value={l.reduce((t, s) => t + s.paid, 0)} />, cell: (s) => <Money value={s.paid} /> },
              { key: "v", header: "Worth", align: "right", total: (l) => <Money value={l.reduce((t, s) => t + s.grams * price, 0)} projected={est} />, cell: (s) => <Money value={s.grams * price} projected={est} className="font-semibold" /> },
            ]}
            details={(s) => (
              <Details
                items={[
                  ["How often", EVERY[s.sip.every]],
                  ["Put in", m(s.paid)],
                  ["Gold", grams(s.grams)],
                  ["Bonus so far", m(s.bonus)],
                  ["Next payment", s.next ? formatDate(s.next.date, "short") : "–"],
                  ["Next bonus", s.nextBonus ? <span key="b" className="projected"><MaskedText>{`${m(s.nextBonus.amount)} · ${formatDate(s.nextBonus.date, "short")}`}</MaskedText></span> : "–"],
                ]}
                actions={actions(s)}
              />
            )}
          />
        ))}
        <BonusDays sips={sips.filter((s) => s.status === "active" && s.sip.every === "daily" && streakBonus(s.sip, 1) > 0)} app={inv.institution ?? "the app"} />
      </div>
      {open?.kind === "match" && <GoldMatchSheet inv={inv} grams={p.units ?? 0} onClose={close} />}
      {open?.kind === "days" && <GoldDaysSheet inv={inv} onClose={close} />}
      {open?.kind === "sip" && <GoldSipSheet inv={inv} sip={open.sip} onClose={close} />}
      {open?.kind === "pause" && open.sip && <GoldPauseSheet inv={inv} sip={open.sip} onClose={close} />}
      {open?.kind === "cancel" && open.sip && <GoldCancelSheet inv={inv} sip={open.sip} onClose={close} />}
    </section>
  );
}

function SipTile({ s, price, est, app, onClick, index }: { s: SipState; price: number; est: boolean; app: string; onClick: () => void; index: number }) {
  const { ctx } = useFinance();
  const hidden = useHidden();
  const from = [...STREAK_BONUS].reverse().find((b) => b.n <= s.streak)?.n ?? 0;
  const nb = s.nextBonus;
  return (
    <ColourTile
      colors={s.status === "active" ? holdingColors(app, "gold") : ["#57534e", "#292524"]}
      name={`${formatMoney(s.sip.amount, ctx)} ${s.sip.every}`}
      badge="Au"
      sub={app}
      pill={<span className="num shrink-0 rounded-full bg-black/25 px-2 py-0.5 text-[12px] font-semibold">{s.status !== "active" ? STATUS[s.status] : s.sip.every === "daily" ? `${s.streak} day streak` : "Active"}</span>}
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
      ariaLabel={`Gold SIP${hidden ? "" : ` of ${formatMoney(s.sip.amount, ctx)}`} ${s.sip.every}, ${STATUS[s.status]}`}
      onClick={onClick}
      index={index}
    />
  );
}

/** Which instalments earn extra gold, and roughly how much. */
function BonusDays({ sips, app }: { sips: SipState[]; app: string }) {
  if (!sips.length) return null;
  const amount = (s: SipState, n: number) => streakBonus(s.sip, n);
  return (
    <section aria-label="Bonus days" className="mt-1 sm:max-w-xl">
      <h2 className="mb-2 text-[16px] font-semibold">Bonus days</h2>
      <DataTable
        look="table"
        label="Bonus days"
        rows={STREAK_BONUS}
        rowKey={(b) => String(b.n)}
        columns={[
          { key: "d", header: "Day", cell: (b) => <span className="whitespace-nowrap">{ordinal(b.n)} <span className="text-[12px] text-ink-3">{b.pct}%</span></span> },
          ...sips.map((s) => ({
            key: s.sip.id,
            header: <MaskedText>{`₹${s.sip.amount} SIP`}</MaskedText>,
            align: "right" as const,
            total: () => <Money value={STREAK_BONUS.reduce((t, b) => t + amount(s, b.n), 0)} decimals projected />,
            cell: (b: (typeof STREAK_BONUS)[number]) =>
              b.n <= s.streak ? (
                <span className="inline-flex items-center gap-1 text-ok"><Check className="h-3.5 w-3.5" aria-hidden />Done</span>
              ) : (
                <Money value={amount(s, b.n)} decimals projected />
              ),
          })),
        ]}
      />
      <p className="mt-2 text-[12px] text-ink-3">Extra gold on that day&apos;s payment only. {app} can change the offer.</p>
    </section>
  );
}
