"use client";

import { useState } from "react";
import { toast } from "sonner";
import { formatDate } from "@/lib/dates";
import type { FinEvent } from "@/lib/engine/events";
import { useFinance } from "@/lib/finance";
import { formatMoney } from "@/lib/money";
import { useStore } from "@/lib/store";
import type { CreditCard } from "@/lib/types";
import { useUI } from "@/lib/ui";
import { billEditInfo, openingForBill, planBillEdit, type CoveredBill } from "@/lib/v2/bill-edit";
import { MaskedText } from "../money";
import { Button } from "../ui/button";
import { AmountInput, Field, Select, Switch } from "../ui/form";
import { Sheet } from "../ui/sheet";

/** Change a card bill's whole amount to what the bank shows. `bills`: the bills due that month (usually one). */
export function EditBillSheet({ card, bills, onClose }: { card: CreditCard; bills: FinEvent[]; onClose: () => void }) {
  const [key, setKey] = useState(bills[0].key);
  const bill = bills.find((b) => b.key === key) ?? bills[0];
  return <EditBill key={bill.key} card={card} bill={bill} bills={bills} onPick={setKey} onClose={onClose} />;
}

function EditBill({ card, bill, bills, onPick, onClose }: { card: CreditCard; bill: FinEvent; bills: FinEvent[]; onPick: (key: string) => void; onClose: () => void }) {
  const { ds, today, ctx } = useFinance();
  const { add, patch, remove } = useStore.getState();
  const [amount, setAmount] = useState<number | null>(bill.amount);
  const [asSpend, setAsSpend] = useState(true);
  const [busy, setBusy] = useState(false);
  const m = (n: number) => formatMoney(n, ctx, { decimals: true });
  const info = billEditInfo(ds, card, bill, today);
  const plan = amount != null ? planBillEdit(ds, card, bill, amount, asSpend, today) : null;
  const diff = plan?.diff ?? 0;
  const tooLow = (plan?.patchStatement?.total_due ?? 0) < 0;
  const valid = !!plan && amount! > 0 && !tooLow;
  const changed = valid && Math.abs(amount! - bill.amount) >= 0.01;

  const run = async (fn: () => Promise<void>, done: string) => {
    setBusy(true);
    try {
      await fn();
      toast.success(done);
      onClose();
    } catch {
      /* toast shown by the store */
    } finally {
      setBusy(false);
    }
  };
  const save = () => {
    if (!changed || busy) return;
    void run(async () => {
      if (plan!.patchStatement) await patch("card_statements", plan!.patchStatement.id, { total_due: plan!.patchStatement.total_due });
      if (plan!.addStatement) await add("card_statements", plan!.addStatement);
      if (plan!.setOverride) {
        // One saved change per bill: an earlier one (such as a skipped or moved bill) is replaced.
        const old = ds.event_overrides.find((o) => o.source_type === "card" && o.source_id === card.id && o.occurrence_date === bill.occurrence);
        if (old) await patch("event_overrides", old.id, plan!.setOverride);
        else await add("event_overrides", plan!.setOverride);
      }
      if (plan!.removeOverrideId) await remove("event_overrides", plan!.removeOverrideId);
      if (plan!.addSpend) await add("transactions", plan!.addSpend);
    }, `Bill changed to ${m(amount!)}`);
  };

  return (
    <Sheet
      open
      onClose={onClose}
      title={`Edit bill · ${card.name}`}
      description={`Due ${formatDate(bill.date, "medium")}`}
      size="sm"
      footer={
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={busy} disabled={!changed} onClick={save}>
            Save bill
          </Button>
        </div>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        {bills.length > 1 && (
          <Field label="Which bill?" htmlFor="bill-pick">
            <Select id="bill-pick" value={bill.key} onChange={(e) => onPick(e.target.value)}>
              {bills.map((b) => (
                <option key={b.key} value={b.key}>
                  {formatDate(b.date, "short")} · <MaskedText>{m(b.amount)}</MaskedText>
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field
          label="Whole bill amount"
          htmlFor="bill-amount"
          help={bill.paid > 0.5 ? `The full bill, including the ${m(bill.paid)} you already paid.` : "The total your bank shows for this bill."}
          error={tooLow ? "This is less than the spends added since the bill" : undefined}
        >
          <AmountInput id="bill-amount" large autoFocus value={amount} onChange={setAmount} />
        </Field>
        {changed && diff > 0 && info.canAddSpend && (
          <Switch
            checked={asSpend}
            onChange={setAsSpend}
            label={`Add the extra ${m(diff)} as a spend`}
            help={
              asSpend
                ? "For spends or charges you haven't added here. Later bills stay the same."
                : info.out
                  ? `Everything on the bill is already added here, so ${m(diff)} comes off the next bill.`
                  : "Only this bill's amount changes. New spends won't add to it."
            }
          />
        )}
        {changed && diff < 0 && info.out && <p className="rounded-xl bg-surface-2 px-3 py-2 text-[13px] text-ink-2">The <MaskedText>{m(-diff)}</MaskedText> taken off moves to the next bill.</p>}
        {changed && !info.out && (diff < 0 || !info.canAddSpend) && <p className="rounded-xl bg-surface-2 px-3 py-2 text-[13px] text-ink-2">Only this bill changes. New spends won&apos;t add to it.</p>}
        {changed && plan!.setOverride && bill.date !== bill.occurrence && (
          <p className="rounded-xl bg-warn-soft px-3 py-2 text-[13px] text-warn">You moved this bill to {formatDate(bill.date, "short")}. Changing the amount puts it back on {formatDate(bill.occurrence, "short")}.</p>
        )}
        <div className="flex flex-wrap gap-2">
          {info.statement && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                onClose();
                useUI.getState().openEditor("statement", info.statement!.id);
              }}
            >
              Change dates or delete this bill
            </Button>
          )}
          {info.override && !info.out && (
            <Button size="sm" variant="ghost" loading={busy} onClick={() => run(() => remove("event_overrides", info.override!.id), "Back to the worked-out amount")}>
              Use the worked-out amount again
            </Button>
          )}
        </div>
        <button type="submit" className="hidden" aria-hidden tabIndex={-1} />
      </form>
    </Sheet>
  );
}

/** Type the total of a bill the app shows as covered by the card's credit: saving corrects what's owed on the card. */
export function CoveredBillSheet({ card, due, shown, credit, covered, onClose }: { card: CreditCard; due: string; shown: number; credit: number; covered: CoveredBill; onClose: () => void }) {
  const { ctx } = useFinance();
  const { patch, remove } = useStore.getState();
  const [amount, setAmount] = useState<number | null>(shown);
  const [busy, setBusy] = useState(false);
  const m = (n: number) => formatMoney(n, ctx, { decimals: true });
  const save = async () => {
    if (!amount || amount <= 0 || busy) return;
    setBusy(true);
    try {
      if (covered.overrideId) await remove("event_overrides", covered.overrideId);
      await patch("credit_cards", card.id, { opening_outstanding: openingForBill(card, covered, amount) });
      toast.success(`Bill changed to ${m(amount)}`);
      onClose();
    } catch {
      /* toast shown by the store */
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet
      open
      onClose={onClose}
      title={`Edit bill · ${card.name}`}
      description={`Due ${formatDate(due, "medium")}`}
      size="sm"
      footer={
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={busy} disabled={!amount || amount <= 0} onClick={save}>
            Save bill
          </Button>
        </div>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <Field label="Whole bill amount" htmlFor="bill-amount" help="The total your bank shows for this bill.">
          <AmountInput id="bill-amount" large autoFocus value={amount} onChange={setAmount} />
        </Field>
        <p className="rounded-xl bg-warn-soft px-3 py-2 text-[13px] text-warn">
          {credit > 0.5 ? `The app has ${m(credit)} more paid on this card than you owed, and that covers this bill.` : "The app has this bill as already covered."} If your bank still asks for it, save its total here: what you owe on the card is
          corrected to match. It doesn&apos;t count as spending.
        </p>
        <button type="submit" className="hidden" aria-hidden tabIndex={-1} />
      </form>
    </Sheet>
  );
}
