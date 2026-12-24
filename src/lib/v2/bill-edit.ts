// "Edit bill": type the bill's whole amount, as the bank shows it. This only decides what to save; the engine does
// the sums from it as usual.

import { buildEvents, statementDateOnOrAfter, type FinEvent } from "../engine/events";
import { monthKey } from "../dates";
import { round2 } from "../money";
import type { CardStatement, CreditCard, Dataset, EventOverride, ISODate, Transaction } from "../types";
import { billInMonth } from "./grids";

export interface BillEditInfo {
  /** The recorded bill, when there is one. */
  statement: CardStatement | null;
  /** An amount typed earlier for a bill that isn't out yet. */
  override: EventOverride | null;
  /** The bill's closing date. */
  statementDate: ISODate;
  /** The bill is out (recorded, or its bill date has passed): what's typed is saved as the recorded bill. */
  out: boolean;
  /** A higher amount can be put down as spends that weren't added here. */
  canAddSpend: boolean;
}

export function billEditInfo(ds: Dataset, card: CreditCard, bill: FinEvent, today: ISODate): BillEditInfo {
  const statement = ds.card_statements.find((s) => s.id === bill.statementId) ?? null;
  const override =
    ds.event_overrides.find((o) => o.source_type === "card" && o.source_id === card.id && o.occurrence_date === bill.occurrence && o.action === "adjust") ?? null;
  const statementDate = statement?.statement_date ?? billInMonth(card, monthKey(bill.occurrence)).statement;
  const out = !!statement || statementDate <= today;
  // The bill still collecting spends: one added today lands on it. Later bills can't take one yet.
  const collecting = !out && !override && statementDate === statementDateOnOrAfter(card, today);
  return { statement, override, statementDate, out, canAddSpend: out || collecting };
}

export interface BillEditPlan {
  /** New whole amount minus the current one. */
  diff: number;
  patchStatement?: { id: string; total_due: number };
  addStatement?: Partial<CardStatement>;
  addSpend?: Partial<Transaction>;
  /** Fix this one bill's amount (it isn't out yet). */
  setOverride?: Partial<EventOverride>;
  removeOverrideId?: string;
}

/**
 * What to save so the bill reads `amount`. With `asSpend`, a higher amount also adds the difference as a spend on the
 * card, so what you owe goes up with the bill and the next bills stay as they are.
 */
export function planBillEdit(ds: Dataset, card: CreditCard, bill: FinEvent, amount: number, asSpend: boolean, today: ISODate): BillEditPlan {
  const { statement, override, statementDate, out, canAddSpend } = billEditInfo(ds, card, bill, today);
  // Paid by month end: the bill shown is the recorded one plus the month's newer spends, which stay on top of it.
  const onTop = statement && !override ? round2(bill.amount - statement.total_due) : 0;
  const total = round2(amount - onTop);
  const diff = round2(statement ? total - statement.total_due : amount - bill.amount);
  const plan: BillEditPlan = { diff };
  if (asSpend && canAddSpend && diff > 0.005) {
    const date = statementDate < today ? statementDate : today;
    plan.addSpend = {
      date: date < card.opening_date ? card.opening_date : date,
      type: "card_spend",
      amount: diff,
      card_id: card.id,
      account_id: null,
      description: "Other spends on the bill",
      is_partial: false,
      reconciled: false,
      tags: [],
    };
  }
  if (out) {
    if (statement) plan.patchStatement = { id: statement.id, total_due: total };
    else plan.addStatement = { card_id: card.id, statement_date: statementDate, due_date: bill.occurrence, total_due: total, min_due: 0 };
    if (override) plan.removeOverrideId = override.id;
  } else if (!plan.addSpend) {
    plan.setOverride = { source_type: "card", source_id: card.id, occurrence_date: bill.occurrence, action: "adjust", new_amount: amount, new_date: null };
  }
  return plan;
}

export interface CoveredBill {
  /** What the bill would come to before the correction: below zero when the card is in credit. */
  base: number;
  overrideId?: string;
}

/**
 * The card's next bill when the app has none to show because the card is in credit (more paid than owed, so nothing
 * is left to bill). Null when the credit isn't what's behind it, or an earlier bill has to be corrected first.
 */
export function coveredBill(ds: Dataset, card: CreditCard, due: ISODate, today: ISODate): CoveredBill | null {
  const override = ds.event_overrides.find((o) => o.source_type === "card" && o.source_id === card.id && o.occurrence_date === due && o.action === "adjust");
  // Ask the engine: owing this much more, what would this bill be? Only the next bill moves one for one with it.
  const billIf = (extra: number) => {
    const probe: Dataset = {
      ...ds,
      event_overrides: ds.event_overrides.filter((o) => o !== override),
      credit_cards: ds.credit_cards.map((c) => (c.id === card.id ? { ...c, opening_outstanding: round2(c.opening_outstanding + extra) } : c)),
    };
    const from = due < today ? due : today;
    return buildEvents(probe, { from, to: due, today }).find((e) => e.kind === "card_bill" && e.cardId === card.id && e.occurrence === due && !e.statementId)?.amount ?? 0;
  };
  if (billIf(0) > 0.5) return null;
  const big = 10_000_000;
  const one = billIf(big);
  if (Math.abs(billIf(2 * big) - one - big) > 0.01) return null;
  return { base: round2(one - big), overrideId: override?.id };
}

/** The card's starting balance that makes the covered bill come to `amount`. */
export function openingForBill(card: CreditCard, covered: CoveredBill, amount: number): number {
  return round2(card.opening_outstanding + amount - covered.base);
}
