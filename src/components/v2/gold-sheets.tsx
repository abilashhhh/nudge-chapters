"use client";

/** Forms for gold and other metals bought in an app: the holding, its SIPs, one-time payments, and the days a SIP bought. */
import { useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { mergeIntoBankEntry, IN_BALANCE } from "@/lib/bank-match";
import { newId } from "@/lib/data/repo";
import { addDays, diffDays, formatDate } from "@/lib/dates";
import { useFinance } from "@/lib/finance";
import { BONUS_MIN_SIP, cancelSip, changeSip, instalmentDraft, matchApp, METALS, metalOf, newSip, onceDraft, pauseSip, sipState, statusOf } from "@/lib/gold";
import { formatMoney } from "@/lib/money";
import { useStore } from "@/lib/store";
import { useUI } from "@/lib/ui";
import type { GoldEvery, GoldSip, Investment, Transaction } from "@/lib/types";
import { MaskedText } from "../money";
import { goldPricesOn } from "../price-refresher";
import { Button } from "../ui/button";
import { AmountInput, DateInput, Field, Input, NumberInput, Select, Switch } from "../ui/form";
import { Sheet } from "../ui/sheet";

export const EVERY: Record<GoldEvery, string> = { daily: "Every day", weekly: "Every week", monthly: "Every month" };

const appName = (inv: Investment) => inv.institution || "the app";

function FormSheet({ title, onClose, save, label, disabled, danger, children }: { title: string; onClose: () => void; save: () => Promise<void>; label: string; disabled?: boolean; danger?: boolean; children: ReactNode }) {
  const [busy, setBusy] = useState(false);
  return (
    <Sheet
      open
      onClose={onClose}
      title={title}
      size="sm"
      footer={
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Close</Button>
          <Button
            variant={danger ? "danger" : "primary"}
            loading={busy}
            disabled={disabled}
            onClick={async () => {
              setBusy(true);
              try {
                await save();
                onClose();
              } catch {
                /* the store has shown what went wrong; the form stays open */
              } finally {
                setBusy(false);
              }
            }}
          >
            {label}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4">{children}</div>
    </Sheet>
  );
}

function AppNote({ inv, what }: { inv: Investment; what: string }) {
  return (
    <p className="rounded-xl bg-warn-soft px-3 py-2 text-[13px] text-warn">
      This only changes Nudge Chapters. {what} it in {appName(inv)} too.
    </p>
  );
}

function AccountField({ value, onChange, label = "Paid from" }: { value: string; onChange: (v: string) => void; label?: string }) {
  const { ds } = useFinance();
  return (
    <Field label={label}>
      <Select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Choose an account</option>
        {ds.accounts.filter((a) => !a.archived || a.id === value).map((a) => (
          <option key={a.id} value={a.id}>{a.name}</option>
        ))}
      </Select>
    </Field>
  );
}

/** Saves one SIP back onto the newest copy of its holding. */
export async function saveSip(invId: string, sip: GoldSip, more: Partial<Investment> = {}) {
  const inv = useStore.getState().ds?.investments.find((i) => i.id === invId);
  if (!inv) return;
  const sips = inv.gold?.sips ?? [];
  await useStore.getState().patch("investments", invId, {
    ...more,
    gold: { ...inv.gold, sips: sips.some((s) => s.id === sip.id) ? sips.map((s) => (s.id === sip.id ? sip : s)) : [...sips, sip] },
  });
}

/** Add or change a SIP. A paused one starts again from the date picked. */
export function GoldSipSheet({ inv, sip, onClose }: { inv: Investment; sip?: GoldSip; onClose: () => void }) {
  const { ds, today } = useFinance();
  const st = sip ? sipState(sip, ds.transactions, today, metalOf(inv).id) : null;
  const paused = !!sip && statusOf(sip, today) !== "active";
  const [amount, setAmount] = useState<number | null>(sip?.amount ?? null);
  const [every, setEvery] = useState<GoldEvery>(sip?.every ?? "daily");
  const [from, setFrom] = useState(!paused && st?.next ? st.next.date : addDays(today, 1));
  const [account, setAccount] = useState(inv.sip_account_id ?? "");
  const [streak, setStreak] = useState<number | null>(st?.streak ?? null);
  const terms = !sip || paused || amount !== sip.amount || every !== sip.every;
  return (
    <FormSheet
      title={!sip ? `Add a ${metalOf(inv).label.toLowerCase()} SIP` : paused ? "Start again" : "Edit SIP"}
      onClose={onClose}
      label={paused ? "Start again" : "Save"}
      disabled={!amount || amount <= 0 || !from}
      save={async () => {
        let next = sip ? (terms ? changeSip(sip, from, amount!, every) : sip) : newSip(newId(), from, amount!, every);
        if (st && streak != null && streak !== st.streak) next = { ...next, streak: { date: today, n: Math.max(0, Math.round(streak)) } };
        await saveSip(inv.id, next, { sip_account_id: account || null });
      }}
    >
      <Field label="Amount" help={metalOf(inv).id === "gold" && every === "daily" && amount != null && amount > 0 && amount < BONUS_MIN_SIP ? `Streak bonuses need ₹${BONUS_MIN_SIP} or more` : undefined}>
        <AmountInput value={amount} onChange={setAmount} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="How often">
          <Select value={every} onChange={(e) => setEvery(e.target.value as GoldEvery)}>
            {(Object.keys(EVERY) as GoldEvery[]).map((k) => <option key={k} value={k}>{EVERY[k]}</option>)}
          </Select>
        </Field>
        {terms && (
          <Field label={sip && !paused ? "Change from" : "First payment"}>
            <DateInput value={from} onChange={(e) => setFrom(e.target.value)} />
          </Field>
        )}
      </div>
      <AccountField value={account} onChange={setAccount} />
      {sip && !paused && every === "daily" && metalOf(inv).id === "gold" && (
        <Field label="Day streak today" help={`As ${appName(inv)} shows it`}>
          <NumberInput min={0} value={streak ?? ""} onChange={(e) => setStreak(e.target.value === "" ? null : Number(e.target.value))} />
        </Field>
      )}
      {sip && terms && <AppNote inv={inv} what="Change" />}
    </FormSheet>
  );
}

export function GoldPauseSheet({ inv, sip, onClose }: { inv: Investment; sip: GoldSip; onClose: () => void }) {
  const { today } = useFinance();
  const [from, setFrom] = useState(addDays(today, 1));
  const [resume, setResume] = useState("");
  const bad = !!resume && resume <= from;
  return (
    <FormSheet title="Pause SIP" onClose={onClose} label="Pause" disabled={!from || bad} save={() => saveSip(inv.id, pauseSip(sip, from, resume || null))}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="No payments from"><DateInput value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="Start again on" optional error={bad ? "Pick a later day" : null}><DateInput value={resume} onChange={(e) => setResume(e.target.value)} /></Field>
      </div>
      {sip.every === "daily" && metalOf(inv).id === "gold" && <p className="text-[13px] text-ink-2">Your day streak starts again from 1.</p>}
      <AppNote inv={inv} what="Pause" />
    </FormSheet>
  );
}

export function GoldCancelSheet({ inv, sip, onClose }: { inv: Investment; sip: GoldSip; onClose: () => void }) {
  const { today } = useFinance();
  const [from, setFrom] = useState(addDays(today, 1));
  return (
    <FormSheet title="Cancel SIP" onClose={onClose} label="Cancel SIP" danger disabled={!from} save={() => saveSip(inv.id, cancelSip(sip, from))}>
      <Field label="No payments from"><DateInput value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
      <p className="text-[13px] text-ink-2">What you already bought stays.</p>
      <AppNote inv={inv} what="Cancel" />
    </FormSheet>
  );
}

/** A new metal holding: what the app shows today. */
export function GoldAddSheet({ onClose }: { onClose: () => void }) {
  const { today } = useFinance();
  const [metal, setMetal] = useState("gold");
  const [other, setOther] = useState("");
  const [app, setApp] = useState("CRED");
  const [grams, setGrams] = useState<number | null>(null);
  const [paid, setPaid] = useState<number | null>(null);
  const [price, setPrice] = useState<number | null>(null);
  const label = metal === "other" ? other.trim() : METALS[metal].label;
  const gold = metal === "gold";
  return (
    <FormSheet
      title="Add gold, silver or other"
      onClose={onClose}
      label="Save"
      disabled={!app.trim() || !label || grams == null || paid == null || !price}
      save={async () => {
        await useStore.getState().add("investments", {
          type: gold ? "gold" : "other", name: `${app.trim()} ${label}`, institution: app.trim(), asset_class: gold ? "gold" : "other", units: grams, invested_amount: paid!,
          avg_cost: grams ? Math.round((paid! / grams) * 100) / 100 : null, current_price: price, value_as_of: today, start_date: today,
          // Already bought and already out of the bank: only purchases from tomorrow are added on top.
          track_from: addDays(today, 1),
          sip_amount: 0, sip_active: false, employee_contribution: 0, employer_contribution: 0, pension_contribution: 0,
          is_international: false, currency: "INR", archived: false, gold: { ...(gold ? {} : { metal: metal === "other" ? label : metal }), sips: [], ref: { date: today, price: price! } },
        });
      }}
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="What">
          <Select value={metal} onChange={(e) => setMetal(e.target.value)}>
            {Object.entries(METALS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            <option value="other">Something else</option>
          </Select>
        </Field>
        <Field label="App"><Input value={app} onChange={(e) => setApp(e.target.value)} /></Field>
      </div>
      {metal === "other" && <Field label="Name"><Input value={other} maxLength={40} onChange={(e) => setOther(e.target.value)} /></Field>}
      <div className="grid grid-cols-2 gap-3">
        <Field label="Grams you own"><NumberInput step="0.0001" min={0} value={grams ?? ""} onChange={(e) => setGrams(e.target.value === "" ? null : Number(e.target.value))} /></Field>
        <Field label="Price (per g)"><AmountInput value={price} onChange={setPrice} /></Field>
      </div>
      <Field label="Total paid, with GST"><AmountInput value={paid} onChange={setPaid} /></Field>
      <button type="button" className="self-start text-[13px] text-ink-2 underline" onClick={() => { onClose(); useUI.getState().openEditor("investment", undefined, { type: "gold" }); }}>Gold bond, coins or jewellery instead</button>
    </FormSheet>
  );
}

/** Match the grams and price the app shows now. */
export function GoldMatchSheet({ inv, grams: here, onClose }: { inv: Investment; grams: number; onClose: () => void }) {
  const { today } = useFinance();
  const [grams, setGrams] = useState<number | null>(Math.round(here * 1e4) / 1e4);
  const [price, setPrice] = useState<number | null>(null);
  return (
    <FormSheet
      title={`Match ${appName(inv)}`}
      onClose={onClose}
      label="Save"
      disabled={grams == null || !price}
      save={() => useStore.getState().patch("investments", inv.id, matchApp(inv, here, grams!, price!, today))}
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="Grams you own"><NumberInput step="0.0001" min={0} value={grams ?? ""} onChange={(e) => setGrams(e.target.value === "" ? null : Number(e.target.value))} /></Field>
        <Field label="Price (per g)"><AmountInput value={price} onChange={setPrice} autoFocus /></Field>
      </div>
    </FormSheet>
  );
}

/** The bank entry (usually from an SMS) for one payment: same amount, a day either way, and it names the app or metal. */
function bankEntryFor(txs: Transaction[], amount: number, date: string, inv: Investment, used: Set<string> = new Set()): Transaction | null {
  const words = new RegExp([metalOf(inv).label, inv.institution ?? ""].map((w) => w.replace(/[^a-z0-9 ]/gi, "").trim()).filter(Boolean).join("|"), "i");
  return txs.find((t) => t.type === "expense" && !used.has(t.id) && !!t.account_id && Math.abs(t.amount - amount) < 1 && Math.abs(diffDays(t.date, date)) <= 1 && t.date >= inv.track_from && words.test(`${t.description ?? ""} ${t.notes ?? ""}`)) ?? null;
}

/** One payment outside any SIP. */
export function GoldBuySheet({ inv, onClose }: { inv: Investment; onClose: () => void }) {
  const { ds, today } = useFinance();
  const metal = metalOf(inv);
  const [amount, setAmount] = useState<number | null>(null);
  const [date, setDate] = useState(today);
  const [grams, setGrams] = useState<number | null>(null);
  const [account, setAccount] = useState(inv.sip_account_id ?? "");
  const [inBalance, setInBalance] = useState(false);
  const early = !!date && date < inv.track_from;
  return (
    <FormSheet
      title="One-time payment"
      onClose={onClose}
      label="Add"
      disabled={!amount || amount <= 0 || !date || date > today || (!account && !inBalance)}
      save={async () => {
        const store = useStore.getState();
        // Purchases count from the day tracking began: take that day back to include this one.
        if (early) await store.patch("investments", inv.id, { track_from: date });
        const cur = useStore.getState().ds!.investments.find((i) => i.id === inv.id)!;
        const price = grams ? 0 : (await goldPricesOn(cur, [date]))[date];
        const draft = { ...onceDraft(cur, { date, amount: amount!, grams, price }), account_id: account || null };
        const bank = inBalance ? null : bankEntryFor(ds.transactions, amount!, date, cur);
        if (bank) await mergeIntoBankEntry(bank, draft, store);
        else await store.add("transactions", inBalance ? { ...draft, tags: [...(draft.tags ?? []), IN_BALANCE] } : draft);
        toast.success("Payment added");
      }}
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="Amount"><AmountInput value={amount} onChange={setAmount} autoFocus /></Field>
        <Field label="Date" error={date > today ? "Pick today or earlier" : null}><DateInput value={date} max={today} onChange={(e) => setDate(e.target.value)} /></Field>
      </div>
      <Field label={`${metal.label} you got (g)`} optional help={`Left empty, it's estimated from the price${metal.gst ? " after GST" : ""}`}>
        <NumberInput step="0.0001" min={0} value={grams ?? ""} onChange={(e) => setGrams(e.target.value === "" ? null : Number(e.target.value))} />
      </Field>
      {early && <p className="rounded-xl bg-warn-soft px-3 py-2 text-[13px] text-warn">Add it only if it isn&apos;t already part of the {inv.units ?? 0} g you started with.</p>}
      <AccountField value={account} onChange={setAccount} />
      <Switch checked={inBalance} onChange={setInBalance} label="My bank balance already includes this" />
    </FormSheet>
  );
}

/** The days still to add, for one SIP or all of them. Untick a day whose payment failed. */
export function GoldDaysSheet({ inv, sipId, onClose }: { inv: Investment; sipId?: string; onClose: () => void }) {
  const { ds, ctx, today } = useFinance();
  const rows = useMemo(
    () => (inv.gold?.sips ?? []).filter((s) => !sipId || s.id === sipId).flatMap((sip) => sipState(sip, ds.transactions, today, metalOf(inv).id).waiting.map((due) => ({ sip, due, id: `${sip.id}:${due.date}` }))).sort((a, b) => (a.due.date < b.due.date ? -1 : 1)),
    [inv, sipId, ds.transactions, today],
  );
  const [failed, setFailed] = useState<Set<string>>(new Set());
  const [account, setAccount] = useState(inv.sip_account_id ?? "");
  const [inBalance, setInBalance] = useState(false);
  const went = rows.filter((r) => !failed.has(r.id));
  const total = went.reduce((s, r) => s + r.due.amount, 0);
  const next = (inv.gold?.sips ?? []).filter((s) => !sipId || s.id === sipId).map((s) => sipState(s, ds.transactions, today, metalOf(inv).id).next?.date).filter(Boolean).sort()[0];
  if (!rows.length)
    return (
      <Sheet open onClose={onClose} title={inv.name} size="sm">
        <p className="text-[14px] text-ink-2">Everything is added up to today.{next ? ` Next payment ${formatDate(next, "short")}.` : ""}</p>
      </Sheet>
    );
  return (
    <FormSheet
      title="Add SIP payments"
      onClose={onClose}
      label={went.length ? `Add ${went.length}` : "Save"}
      disabled={went.length > 0 && !account && !inBalance}
      save={async () => {
        const store = useStore.getState();
        // Failed days first: they decide which day of the streak the others are.
        for (const sip of inv.gold?.sips ?? []) {
          const days = rows.filter((r) => r.sip.id === sip.id && failed.has(r.id)).map((r) => r.due.date);
          if (days.length) await saveSip(inv.id, { ...sip, missed: [...new Set([...(sip.missed ?? []), ...days])] });
        }
        if (account && account !== inv.sip_account_id) await store.patch("investments", inv.id, { sip_account_id: account });
        const cur = useStore.getState().ds!.investments.find((i) => i.id === inv.id)!;
        const prices = await goldPricesOn(cur, [...new Set(went.map((r) => r.due.date))]);
        const used = new Set<string>();
        for (const r of went) {
          const sip = cur.gold!.sips.find((s) => s.id === r.sip.id)!;
          const draft = { ...instalmentDraft(cur, sip, r.due, prices[r.due.date]), account_id: account || null };
          const bank = inBalance ? null : bankEntryFor(ds.transactions, r.due.amount, r.due.date, cur, used);
          if (bank) {
            used.add(bank.id);
            await mergeIntoBankEntry(bank, draft, store);
          } else await store.add("transactions", inBalance ? { ...draft, tags: [...(draft.tags ?? []), IN_BALANCE] } : draft);
        }
        if (went.length) toast.success(`Added ${went.length} payment${went.length === 1 ? "" : "s"}`);
      }}
    >
      <ul className="divide-y divide-line rounded-xl border border-line">
        {rows.map((r) => (
          <li key={r.id}>
            <label className="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2 text-[14px]">
              <input
                type="checkbox"
                className="h-4 w-4 accent-[var(--brand)]"
                checked={!failed.has(r.id)}
                onChange={(e) => {
                  const f = new Set(failed);
                  if (e.target.checked) f.delete(r.id);
                  else f.add(r.id);
                  setFailed(f);
                }}
              />
              <span className="flex-1">{formatDate(r.due.date, "short")}{failed.has(r.id) && <span className="ml-2 text-[12px] text-ink-3">Failed</span>}</span>
              <span className="num font-medium"><MaskedText>{formatMoney(r.due.amount, ctx)}</MaskedText></span>
            </label>
          </li>
        ))}
        <li className="flex justify-between px-3 py-2 text-[14px] font-semibold"><span>Total</span><span className="num"><MaskedText>{formatMoney(total, ctx)}</MaskedText></span></li>
      </ul>
      <p className="-mt-2 text-[12.5px] text-ink-3">Untick a day that failed.</p>
      <AccountField value={account} onChange={setAccount} />
      <Switch checked={inBalance} onChange={setInBalance} label="My bank balance already includes these" />
    </FormSheet>
  );
}
