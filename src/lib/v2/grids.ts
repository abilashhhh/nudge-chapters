// Month-by-month tables for Version 2 (rows = items, columns = months).
//
// These builders only arrange numbers the engine already produces (FinEvents from `buildEvents`, positions
// from `computePositions`, and recorded transactions). They never calculate money of their own, so every
// cell matches what the rest of the app shows.

import { addDays, formatDate, monthKey } from "../dates";
import { dueDateFor, isPending, statementDateOnOrAfter, SETTLED, type FinEvent } from "../engine/events";
import type { Positions } from "../engine/ledger";
import { personKey, type ReimbursementGroup } from "../engine/reimburse";
import { round2 } from "../money";
import type { Dataset, ISODate, Lending } from "../types";

/** ✓ Paid · ⏰ Due this week · ⚠ Late · ○ Upcoming · — Skipped · ½ Part paid */
export type CellStatus = "paid" | "due" | "late" | "upcoming" | "skipped" | "partial";

export interface GridCell {
  amount: number;
  status: CellStatus;
  /** A forecast rather than a known amount: shown in the violet "Estimate" style. */
  estimated: boolean;
  /** Events behind this cell (tapping opens the first one still to pay, else the first one). */
  eventKeys: string[];
  /** Money coming in rather than going out (income, repayments). */
  incoming?: boolean;
}

export interface GridRow {
  id: string;
  label: string;
  /** The "For" / note column. */
  note?: string;
  /** A small line under the name (e.g. the date of a spend). */
  hint?: string;
  /** Sort key for rows with a date. */
  hintDate?: string;
  cells: Record<string, GridCell>;
  /** What the row stands for, so the screen can open the right form. */
  ref?: { kind: "card" | "loan" | "chit" | "sip" | "rule" | "lending" | "person" | "card-spends" | "gold"; id: string; /** The SIP inside a metal holding. */ sip?: string };
}

export interface GridGroup {
  id: string;
  label: string;
  note?: string;
  /** The group's own total row (card total, all chits…). */
  total: GridRow;
  rows: GridRow[];
  ref?: GridRow["ref"];
  /** Extra facts for the screen (e.g. card spends not billed yet). */
  meta?: Record<string, number | string | null>;
  /** A running figure shown under the name (e.g. everything still owed on a card). */
  sub?: { label: string; value: number };
}

export interface MonthGridData {
  months: string[];
  groups: GridGroup[];
  /** Grand total per month (sum of group totals only — nothing is counted twice). */
  grand: Record<string, GridCell>;
}

const WEEK = 7;
const formatShortDate = (d: ISODate) => formatDate(d, "short");

function settledAmount(e: FinEvent): number {
  if (e.status === "skipped" || e.status === "cancelled") return 0;
  return e.paid || e.amount;
}

/** Amount a single event contributes to its month's cell. */
export function eventAmount(e: FinEvent): number {
  // Still to pay (or part paid): only what's left — a bill paid in part shows what remains, not its full amount.
  return SETTLED.includes(e.status) ? settledAmount(e) : e.paid > 0.5 ? e.remaining : e.amount;
}

export function cellStatus(evs: FinEvent[], today: ISODate): CellStatus {
  if (!evs.length) return "upcoming";
  const pending = evs.filter((e) => !SETTLED.includes(e.status));
  if (!pending.length) return evs.every((e) => e.status === "skipped" || e.status === "cancelled") ? "skipped" : "paid";
  if (pending.some((e) => e.status === "overdue" || (e.date < today && isPending(e)))) return "late";
  if (pending.some((e) => e.status === "partial")) return "partial";
  if (pending.some((e) => e.date <= addDays(today, WEEK))) return "due";
  return "upcoming";
}

export function makeCell(evs: FinEvent[], today: ISODate): GridCell {
  return {
    amount: round2(evs.reduce((s, e) => s + eventAmount(e), 0)),
    status: cellStatus(evs, today),
    estimated: evs.some((e) => e.estimated && !SETTLED.includes(e.status)),
    // Still-to-pay first, so tapping the cell opens what needs doing.
    eventKeys: [...evs.filter((e) => !SETTLED.includes(e.status)), ...evs.filter((e) => SETTLED.includes(e.status))].map((e) => e.key),
    incoming: evs.length > 0 && evs.every((e) => e.flow === "in"),
  };
}

/** Group events into cells by month, keeping only the months shown. */
function cellsFrom(evs: FinEvent[], months: string[], today: ISODate, monthOf: (e: FinEvent) => string = (e) => monthKey(e.date)): Record<string, GridCell> {
  const by = new Map<string, FinEvent[]>();
  for (const e of evs) {
    const m = monthOf(e);
    if (!months.includes(m)) continue;
    by.set(m, [...(by.get(m) ?? []), e]);
  }
  const out: Record<string, GridCell> = {};
  for (const [m, list] of by) out[m] = makeCell(list, today);
  return out;
}

/** Sum rows into a total row. Status: the most urgent status among the rows. */
export function sumCells(rows: Record<string, GridCell>[], months: string[]): Record<string, GridCell> {
  const order: CellStatus[] = ["late", "partial", "due", "upcoming", "paid", "skipped"];
  const out: Record<string, GridCell> = {};
  for (const m of months) {
    const parts = rows.map((r) => r[m]).filter(Boolean) as GridCell[];
    if (!parts.length) continue;
    out[m] = {
      amount: round2(parts.reduce((s, c) => s + c.amount, 0)),
      status: order.find((st) => parts.some((c) => c.status === st)) ?? "upcoming",
      estimated: parts.some((c) => c.estimated),
      eventKeys: parts.flatMap((c) => c.eventKeys),
      incoming: parts.every((c) => c.incoming),
    };
  }
  return out;
}

/**
 * Payments made before you started tracking in the app (EMIs before `emis_paid_offset`, chit installments marked
 * paid earlier, SIPs before `track_from`). Their cash is already in today's balances, so the engine has no event
 * for them; the month tables still show them as paid so each month reads complete.
 */
function paidBefore(base: Pick<FinEvent, "key" | "source" | "sourceId" | "kind" | "title"> & Partial<FinEvent>, date: ISODate, amount: number): FinEvent {
  return {
    occurrence: date,
    date,
    amount,
    paid: amount,
    remaining: 0,
    status: "paid",
    flow: "out",
    isFixed: true,
    isEssential: false,
    certainty: "known",
    excluded: false,
    estimated: false,
    txIds: [],
    ...base,
  };
}

/** EMIs of a loan that were paid before tracking began, as paid events. */
function emisPaidBefore(ds: Dataset, positions: Positions, loanId: string): FinEvent[] {
  const lp = positions.loans.get(loanId);
  const loan = ds.loans.find((l) => l.id === loanId);
  if (!lp || !loan) return [];
  return lp.state.schedule
    .slice(0, Math.max(0, loan.emis_paid_offset))
    .map((inst, i) => paidBefore({ key: `before:loan:${loanId}:${inst.date}`, source: "loan", sourceId: loanId, loanId, cardId: loan.card_id, kind: "emi", title: `EMI · ${loan.name}`, installment: i + 1 }, inst.date, inst.emi));
}

/**
 * Order for one month: bills still to pay first (late ones on top), then ones already paid, then groups with
 * nothing that month. Within each, the earliest due date first, then the biggest amount.
 */
export function orderForMonth(groups: GridGroup[], month: string): GridGroup[] {
  const rank = (g: GridGroup) => {
    const c = g.total.cells[month];
    if (!c || Math.abs(c.amount) < 0.005) return 3;
    if (c.status === "late") return 0;
    if (c.status === "paid" || c.status === "skipped") return 2;
    return 1;
  };
  const due = (g: GridGroup) => String(g.meta?.[`due:${month}`] ?? "9999");
  const amt = (g: GridGroup) => Math.abs(g.total.cells[month]?.amount ?? 0);
  return groups
    .map((g, i) => ({ g, i }))
    .sort((a, b) => rank(a.g) - rank(b.g) || (due(a.g) < due(b.g) ? -1 : due(a.g) > due(b.g) ? 1 : 0) || amt(b.g) - amt(a.g) || a.i - b.i)
    .map((x) => x.g);
}

/** Table order: by the first month shown; groups with nothing then but something later come before empty ones. */
function billsFirst(groups: GridGroup[], months: string[]): GridGroup[] {
  const later = (g: GridGroup) => (months.slice(1).some((m) => Math.abs(g.total.cells[m]?.amount ?? 0) > 0.005) ? 0 : 1);
  const first = orderForMonth(groups, months[0]);
  const idx = new Map(first.map((g, i) => [g.id, i]));
  return [...first].sort((a, b) => {
    const ra = Math.abs(a.total.cells[months[0]]?.amount ?? 0) > 0.005 ? 0 : 1 + later(a);
    const rb = Math.abs(b.total.cells[months[0]]?.amount ?? 0) > 0.005 ? 0 : 1 + later(b);
    return ra - rb || idx.get(a.id)! - idx.get(b.id)!;
  });
}

/** The bill (statement date and due date) of a card that falls due in `month` ("2026-11"). */
export function billInMonth(card: Dataset["credit_cards"][number], month: string): { statement: ISODate; due: ISODate } {
  let st = statementDateOnOrAfter(card, addDays(`${month}-01`, -75));
  for (let i = 0; i < 6; i++) {
    const due = dueDateFor(card, st);
    if (monthKey(due) === month) return { statement: st, due };
    if (monthKey(due) > month) break;
    st = statementDateOnOrAfter(card, addDays(st, 1));
  }
  const due = `${month}-${String(Math.min(card.due_day || 1, 28)).padStart(2, "0")}`;
  return { statement: addDays(due, -20), due };
}

export function rowTotal(cells: Record<string, GridCell>, months: string[]): number {
  return round2(months.reduce((s, m) => s + (cells[m]?.amount ?? 0), 0));
}

// ---------------------------------------------------------------------------
// To Pay → Credit cards
// ---------------------------------------------------------------------------

/**
 * One group per card: the card total (= the bill for that month), then each EMI billed on the card, then
 * "Spends (bill)" = bill − EMIs on that bill. EMIs sit in the month of the bill that carries them, exactly as
 * the engine bills them, so the card total is never the bill plus the EMIs again.
 */
export function cardGrid(ds: Dataset, positions: Positions, events: FinEvent[], months: string[], today: ISODate, opts: { separate?: boolean } = {}): MonthGridData {
  const groups: GridGroup[] = [];
  for (const card of ds.credit_cards) {
    if (card.archived) continue;
    // Cards tracked separately only show up when asked for (their own page), never in the totals.
    if (card.track_separately && !opts.separate) continue;
    const cp = positions.cards.get(card.id);
    const bills = events.filter((e) => e.kind === "card_bill" && e.cardId === card.id);
    const emis = [
      ...events.filter((e) => e.kind === "emi" && e.cardId === card.id),
      ...ds.loans.filter((l) => l.card_id === card.id && l.emis_paid_offset > 0).flatMap((l) => emisPaidBefore(ds, positions, l.id)),
    ];

    // Statement → due date, for recorded statements and the engine's projected ones.
    const cycles: { s: ISODate; due: ISODate }[] = [
      ...(cp?.statements ?? []).map((st) => ({ s: st.statement.statement_date, due: st.statement.due_date })),
      ...events.filter((e) => e.kind === "card_statement" && e.cardId === card.id && e.estimated).map((e) => ({ s: e.date, due: dueDateFor(card, e.date) })),
    ].sort((a, b) => (a.s < b.s ? -1 : 1));
    const billMonthOf = (e: FinEvent) => {
      // Like the engine: an unbilled EMI from an earlier date lands on the next bill.
      const d = isPending(e) && e.date < today ? today : e.date;
      const expected = statementDateOnOrAfter(card, d);
      // Use a recorded (or projected) statement only when it is the one closing this cycle — a statement
      // months later must not swallow EMIs from cycles that simply weren't recorded.
      const cyc = cycles.find((c) => c.s >= d);
      const near = cyc && cyc.s <= addDays(expected, 7) ? cyc : null;
      return monthKey(near ? near.due : dueDateFor(card, expected));
    };

    // A bill you moved (e.g. paying November's bill in October) takes everything on it along to the new month.
    const movedTo = new Map<string, string>();
    for (const o of ds.event_overrides) {
      if (o.source_type === "card" && o.source_id === card.id && o.action === "reschedule" && o.new_date) movedTo.set(monthKey(o.occurrence_date), monthKey(o.new_date));
    }
    for (const b of bills) if (b.occurrence) movedTo.set(monthKey(b.occurrence), monthKey(b.date));
    const placed = (e: FinEvent) => {
      const m = billMonthOf(e);
      return movedTo.get(m) ?? m;
    };

    const billCells = cellsFrom(bills, months, today);
    const byLoan = new Map<string, FinEvent[]>();
    for (const e of emis) if (e.loanId) byLoan.set(e.loanId, [...(byLoan.get(e.loanId) ?? []), e]);
    const emiRows: GridRow[] = [];
    for (const [loanId, list] of byLoan) {
      const loan = ds.loans.find((l) => l.id === loanId);
      const cells = cellsFrom(list, months, today, placed);
      // An EMI is paid when the card bill that carries it is paid.
      for (const m of Object.keys(cells)) if (billCells[m]) cells[m] = { ...cells[m], status: billCells[m].status };
      if (!Object.keys(cells).length) continue;
      emiRows.push({ id: `emi:${loanId}`, label: loan?.name ?? "EMI", note: loan?.reimbursable_person || "Me", cells, ref: { kind: "loan", id: loanId } });
    }

    // Every spend on its own row, on the bill that carries it. A spend with the same name in other months (the
    // same thing bought again, or a bill you record every month) stays on one row. Recorded spends open their entry.
    const spendRows: GridRow[] = [];
    const byName = new Map<string, GridRow>();
    const put = (name: string, m: string, cell: GridCell, date: ISODate) => {
      const k = name.trim().toLowerCase();
      let row = byName.get(k);
      if (!row) {
        row = { id: `spend:${card.id}:${k}`, label: name.trim(), hint: formatShortDate(date), hintDate: date, note: "Me", cells: {}, ref: { kind: "card-spends", id: card.id } };
        byName.set(k, row);
        spendRows.push(row);
      } else if (row.hintDate !== date) row.hint = undefined;
      const prev = row.cells[m];
      row.cells[m] = prev
        ? { ...prev, amount: round2(prev.amount + cell.amount), eventKeys: [...prev.eventKeys, ...cell.eventKeys], estimated: prev.estimated || cell.estimated }
        : cell;
    };
    const asEvent = (date: ISODate): FinEvent => ({ date, status: "planned" }) as FinEvent;
    for (const t of ds.transactions) {
      if (t.card_id !== card.id || t.type !== "card_spend") continue;
      const m = placed(asEvent(t.date));
      if (!months.includes(m)) continue;
      const bill = billCells[m];
      // No bill that month means nothing is left to pay on it: it was paid (often ahead of time).
      const status: CellStatus = bill ? bill.status : t.date > today ? "upcoming" : "paid";
      put(t.description || t.category || "Card spend", m, { amount: round2(t.amount), status, estimated: false, eventKeys: [`tx:${t.id}`] }, t.date);
    }
    // Repeating spends on this card that aren't recorded yet (subscriptions and the like).
    for (const e of events) {
      if (e.cardId !== card.id || e.kind !== "card_spend" || e.estimated || SETTLED.includes(e.status)) continue;
      const m = placed(e);
      if (!months.includes(m)) continue;
      const bill = billCells[m];
      put(e.title, m, { ...makeCell([e], today), status: bill ? bill.status : cellStatus([e], today) }, e.date);
    }
    spendRows.sort((a, b) => ((a.hintDate ?? "") < (b.hintDate ?? "") ? -1 : 1));
    const emiSum = sumCells(emiRows.map((r) => r.cells), months);
    const itemSum = sumCells(spendRows.map((r) => r.cells), months);

    const totalCells: Record<string, GridCell> = {};
    // What's left of each bill after its EMIs and itemised spends: one row per bill, so two bills in a month show as two.
    const restRows = new Map<string, GridRow>();
    for (const m of months) {
      const bill = billCells[m];
      const em = emiSum[m];
      const it = itemSum[m];
      if (bill) {
        totalCells[m] = bill;
        const inMonth = bills.filter((x) => monthKey(x.date) === m);
        // Two bills can share a due date (and so an event key): track each by its position.
        const left = new Map<FinEvent, number>(inMonth.map((x) => [x, eventAmount(x)]));
        // Put each EMI and spend on the bill most likely to carry it, so what's left of each bill is its own row.
        const assign = (amount: number, preferRecorded: boolean) => {
          const fits = (x: FinEvent) => (left.get(x) ?? 0) >= amount - 0.5;
          const pick =
            inMonth.find((x) => Math.abs((left.get(x) ?? 0) - amount) <= 0.5) ??
            inMonth.find((x) => fits(x) && !!x.statementId === preferRecorded) ??
            inMonth.find(fits) ??
            [...inMonth].sort((x, y) => (left.get(y) ?? 0) - (left.get(x) ?? 0))[0];
          if (pick) left.set(pick, round2(Math.max(0, (left.get(pick) ?? 0) - amount)));
        };
        for (const r of emiRows) if (r.cells[m]) assign(r.cells[m].amount, true);
        for (const r of spendRows) if (r.cells[m]) assign(r.cells[m].amount, false);
        const seen = new Map<string, number>();
        for (const x of inMonth) {
          const rest = round2(left.get(x) ?? 0);
          if (rest <= 0.5) continue;
          const st = x.statementId ? ds.card_statements.find((y) => y.id === x.statementId) : null;
          const note = st?.notes?.trim();
          const label = note && note.length <= 28 && !/emi/i.test(note) && note.toLowerCase() !== "spends" ? note : st ? "Bill" : spendRows.length ? "Other on the bill" : "Spends (bill)";
          // The same kind of bill every month stays on one row; a second bill in the same month gets a row of its own.
          const n = (seen.get(label) ?? 0) + 1;
          seen.set(label, n);
          const id = `rest:${card.id}:${label}:${n}`;
          const row = restRows.get(id) ?? { id, label: n > 1 ? `${label} ${n}` : label, note: "Me", cells: {}, ref: { kind: "card-spends", id: card.id } };
          row.cells[m] = { ...makeCell([x], today), amount: rest };
          restRows.set(id, row);
        }
      } else if (em || it) {
        // No bill in this month (yet, or already paid): the EMIs and spends are what it carries.
        totalCells[m] = sumCells([em ? { [m]: em } : {}, it ? { [m]: it } : {}], [m])[m];
      }
    }
    const rows: GridRow[] = [...emiRows, ...spendRows, ...restRows.values()];
    // Everything still owed on this card: the unpaid bill, spends not billed yet and the EMIs still to come.
    const emiLeft = round2(
      ds.loans
        .filter((l) => l.card_id === card.id && l.status === "active")
        .reduce((t, l) => {
          const st = positions.loans.get(l.id)?.state;
          return t + (st ? st.schedule.slice(st.paidCount).reduce((a, i) => a + i.emi, 0) : 0);
        }, 0),
    );
    const totalDue = round2(Math.max(0, cp?.outstanding ?? 0) + emiLeft);
    groups.push({
      id: `card:${card.id}`,
      sub: totalDue > 0.5 ? { label: "All dues", value: totalDue } : undefined,
      label: card.name,
      note: [card.issuer, card.last4 ? `··${card.last4}` : null].filter(Boolean).join(" "),
      total: { id: `card-total:${card.id}`, label: "Card total", cells: totalCells, ref: { kind: "card", id: card.id } },
      rows,
      ref: { kind: "card", id: card.id },
      meta: {
        unbilled: cp?.unbilled ?? 0,
        outstanding: cp?.outstanding ?? 0,
        limit: card.credit_limit,
        utilization: cp?.utilization ?? 0,
        statementDay: card.statement_day,
        firstDue: months.map((m) => bills.filter((e) => monthKey(e.date) === m).map((e) => e.date).sort()[0]).find(Boolean) ?? null,
        ...Object.fromEntries(months.map((m) => [`due:${m}`, bills.filter((e) => monthKey(e.date) === m).map((e) => e.date).sort()[0] ?? null])),
        dueDay: card.due_day,
        totalDue,
        emiLeft,
      },
    });
  }
  const ordered = billsFirst(groups, months);
  return { months, groups: ordered, grand: sumCells(ordered.map((g) => g.total.cells), months) };
}

// ---------------------------------------------------------------------------
// To Pay → Monthly investments (chits and SIPs)
// ---------------------------------------------------------------------------

export function chitSipGrid(ds: Dataset, positions: Positions, events: FinEvent[], months: string[], today: ISODate): MonthGridData {
  const groups: GridGroup[] = [];
  // Installments paid before tracking, shown as paid in their own month.
  const chitBefore = (chitId: string): FinEvent[] =>
    (positions.chits.get(chitId)?.summary.rows ?? [])
      .filter((r) => !r.tracked && r.paid != null && r.paid > 0)
      .map((r) => paidBefore({ key: `before:chit:${chitId}:${r.scheduledDate}`, source: "chit", sourceId: chitId, chitId, kind: "chit", title: "Chit", installment: r.no }, r.scheduledDate, r.paid!));
  const sipBefore = (inv: Dataset["investments"][number]): FinEvent[] => {
    const out: FinEvent[] = [];
    if (!inv.start_date || !inv.sip_amount) return out;
    const [y, m] = inv.start_date.split("-").map(Number);
    for (let i = 0; i < 240; i++) {
      const mm = m - 1 + i;
      const yy = y + Math.floor(mm / 12);
      const mo = (mm % 12) + 1;
      const day = Math.min(inv.sip_day ?? Number(inv.start_date.slice(8, 10)), new Date(Date.UTC(yy, mo, 0)).getUTCDate());
      const d = `${yy}-${String(mo).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      if (d < inv.start_date) continue;
      if (d >= inv.track_from || d > today) break;
      out.push(paidBefore({ key: `before:sip:${inv.id}:${d}`, source: "sip", sourceId: inv.id, investmentId: inv.id, kind: "sip", title: `SIP · ${inv.name}` }, d, inv.sip_amount));
    }
    return out;
  };

  const chitRows: GridRow[] = ds.chits
    .filter((c) => c.status === "active")
    .map((c) => ({
      id: `chit:${c.id}`,
      label: c.name,
      cells: cellsFrom([...chitBefore(c.id), ...events.filter((e) => e.kind === "chit" && e.chitId === c.id)], months, today),
      ref: { kind: "chit" as const, id: c.id },
    }));
  if (chitRows.length) groups.push({ id: "chits", label: "Chits", total: { id: "chits-total", label: "All chits", cells: sumCells(chitRows.map((r) => r.cells), months) }, rows: chitRows });

  const sipRows: GridRow[] = ds.investments
    .filter((i) => !i.archived && i.sip_active && i.sip_amount > 0)
    .map((i) => ({
      id: `sip:${i.id}`,
      label: i.name,
      cells: cellsFrom([...sipBefore(i), ...events.filter((e) => e.kind === "sip" && e.investmentId === i.id)], months, today),
      ref: { kind: "sip" as const, id: i.id },
    }));
  if (sipRows.length)
    groups.push({ id: "sips", label: "Mutual funds", total: { id: "sips-total", label: "All SIPs", cells: sumCells(sipRows.map((r) => r.cells), months) }, rows: sipRows });

  // Gold SIPs: a line each, with what was bought before tracking shown as paid.
  const goldRows: GridRow[] = ds.investments
    .filter((i) => !i.archived)
    .flatMap((i) =>
      (i.gold?.sips ?? []).map((s) => ({
        id: `gold:${s.id}`,
        label: `${i.name} (₹${s.amount} ${s.every})`,
        cells: cellsFrom(
          [
            ...(s.before ? [paidBefore({ key: `before:gold:${s.id}`, source: "sip", sourceId: s.id, investmentId: i.id, kind: "sip", title: `SIP · ${i.name}` }, s.before.date, s.before.paid)] : []),
            ...events.filter((e) => e.goldSipId === s.id),
          ],
          months,
          today,
        ),
        ref: { kind: "gold" as const, id: i.id, sip: s.id },
      })),
    )
    .filter((r) => Object.keys(r.cells).length > 0);
  if (goldRows.length) groups.push({ id: "gold", label: "Commodities", total: { id: "gold-total", label: "All commodity SIPs", cells: sumCells(goldRows.map((r) => r.cells), months) }, rows: goldRows });

  return { months, groups, grand: sumCells(groups.map((g) => g.total.cells), months) };
}

// ---------------------------------------------------------------------------
// To Pay → Bills (rent, electricity, subscriptions… paid from a bank account; bills on a card stay with the card)
// ---------------------------------------------------------------------------

export function billGrid(ds: Dataset, events: FinEvent[], months: string[], today: ISODate): MonthGridData {
  const bills = events.filter((e) => e.kind === "expense" && e.flow === "out" && !e.cardId && !e.budget && (e.source === "rule" || e.source === "task"));
  // One line per bill, like one per card.
  const groups: GridGroup[] = [];
  for (const r of ds.recurring_rules.filter((x) => x.kind === "expense" && !x.card_id)) {
    const evs = bills.filter((e) => e.source === "rule" && e.sourceId === r.id);
    if (!evs.length) continue;
    const ref = { kind: "rule" as const, id: r.id };
    groups.push({ id: `rule:${r.id}`, label: r.name, ref, total: { id: `rule:${r.id}:total`, label: r.category ?? "Bill", cells: cellsFrom(evs, months, today), ref }, rows: [] });
  }
  const tasks = bills.filter((e) => e.source === "task");
  if (tasks.length) groups.push({ id: "tasks", label: "Planned one-offs", total: { id: "tasks-total", label: "One-off", cells: cellsFrom(tasks, months, today) }, rows: [] });
  return { months, groups, grand: sumCells(groups.map((g) => g.total.cells), months) };
}

// ---------------------------------------------------------------------------
// To Pay → Loans & borrowed (card EMIs stay with their card)
// ---------------------------------------------------------------------------

export function loanGrid(ds: Dataset, positions: Positions, events: FinEvent[], months: string[], today: ISODate): MonthGridData {
  const groups: GridGroup[] = [];
  const loanRows: GridRow[] = ds.loans
    .filter((l) => l.status === "active" && !l.card_id)
    .map((l) => ({
      id: `loan:${l.id}`,
      label: l.name,
      cells: cellsFrom([...emisPaidBefore(ds, positions, l.id), ...events.filter((e) => e.kind === "emi" && e.loanId === l.id && !e.cardId)], months, today),
      ref: { kind: "loan" as const, id: l.id },
    }));
  if (loanRows.length) groups.push({ id: "loans", label: "Loans", total: { id: "loans-total", label: "All loans", cells: sumCells(loanRows.map((r) => r.cells), months) }, rows: loanRows });

  const borrowRows: GridRow[] = ds.lendings
    .filter((l) => l.direction === "borrowed" && !l.track_separately)
    .map((l) => ({
      id: `borrow:${l.id}`,
      label: l.person,
      cells: cellsFrom(events.filter((e) => e.kind === "borrow_due" && e.lendingId === l.id), months, today),
      ref: { kind: "lending" as const, id: l.id },
    }))
    .filter((r) => Object.keys(r.cells).length);
  if (borrowRows.length)
    groups.push({ id: "borrowed", label: "Borrowed from people", total: { id: "borrowed-total", label: "All borrowed", cells: sumCells(borrowRows.map((r) => r.cells), months) }, rows: borrowRows });

  return { months, groups, grand: sumCells(groups.map((g) => g.total.cells), months) };
}

// ---------------------------------------------------------------------------
// My Money → People owe me
// ---------------------------------------------------------------------------

/** A repayment with no expected date: the engine has no event for it, so tapping it opens "money received". */
export const OPEN_LENDING = "lend-open:";

/**
 * People owe me groups where only money past a due date you set counts as late. The engine takes the day you lent
 * it as the due date when there is none, so everything undated would read as late (or due that day).
 */
export function withDueDates(groups: ReimbursementGroup[], today: ISODate): (ReimbursementGroup & { undated: boolean })[] {
  return groups.map((g) => {
    const left = g.items.filter((i) => i.outstanding > 0.5);
    const dated = left.filter((i) => i.lending.expected_date);
    const overdue = round2(dated.filter((i) => i.lending.expected_date! < today).reduce((s, i) => s + i.outstanding, 0));
    const next = dated.filter((i) => i.lending.expected_date! >= today).sort((a, b) => (a.lending.expected_date! < b.lending.expected_date! ? -1 : 1))[0];
    return {
      ...g,
      overdue,
      scheduled: round2(g.outstanding - overdue),
      next: next ? { date: next.lending.expected_date!, amount: next.outstanding } : null,
      status: g.status === "overdue" || g.status === "active" ? (overdue > 0.5 ? "overdue" : "active") : g.status,
      undated: left.length > 0 && !dated.length,
    };
  });
}

/** The months of the People owe me table, starting earlier when someone hasn't paid a due from an earlier month (up to a year back). */
export function fromOldestDue(months: string[], ds: Dataset, positions: Positions, today: ISODate, separate = false): string[] {
  const oldest = ds.lendings
    .filter((l) => l.direction === "lent" && !!l.track_separately === separate && l.expected_date && l.expected_date < today && (positions.lendings.get(l.id)?.outstanding ?? 0) > 0.5)
    .map((l) => monthKey(l.expected_date!))
    .sort()[0];
  if (!oldest || !months.length || oldest >= months[0]) return months;
  const limit = monthRange(`${Number(months[0].slice(0, 4)) - 1}-${months[0].slice(5)}-01`, 1)[0];
  const start = oldest < limit ? limit : oldest;
  const span = (Number(months[0].slice(0, 4)) - Number(start.slice(0, 4))) * 12 + Number(months[0].slice(5)) - Number(start.slice(5));
  return [...monthRange(`${start}-01`, span), ...months];
}

/**
 * Two groups, one row per person in each: what's still to get, and what was paid back. They're kept apart so
 * "Still to get" adds up to the same money as the People owe me list.
 *
 * Late money shows in the month it was due (see `fromOldestDue`). Money lent without a date is still owed now, so
 * it sits in the current month, marked "No date set", but isn't called late. `separate`: people tracked separately.
 */
export function owedGrid(ds: Dataset, positions: Positions, events: FinEvent[], months: string[], today: ISODate, separate = false): MonthGridData {
  const cur = monthKey(today);
  const lent = new Map(ds.lendings.filter((l) => l.direction === "lent" && !!l.track_separately === separate).map((l) => [l.id, l]));
  const received: FinEvent[] = [];
  const open: FinEvent[] = [];
  const base = (l: Lending, date: ISODate, amount: number) => ({
    source: "lending" as const,
    sourceId: l.id,
    lendingId: l.id,
    occurrence: date,
    date,
    kind: "lend_due" as const,
    title: `Repayment from ${l.person}`,
    amount,
    flow: "in" as const,
    isFixed: false,
    isEssential: false,
    excluded: false,
    estimated: false,
  });

  const planned = new Set<string>();
  for (const e of events) {
    if (e.kind !== "lend_due" || !e.lendingId || !lent.has(e.lendingId)) continue;
    planned.add(e.lendingId);
    open.push(e);
  }
  for (const l of lent.values()) {
    const left = positions.lendings.get(l.id)?.outstanding ?? 0;
    if (left <= 0.5 || planned.has(l.id)) continue;
    // Due after the months shown: nothing to show yet.
    if (l.expected_date && l.expected_date >= today) continue;
    // No date, or due so long ago that the events don't reach back to it.
    open.push({
      ...base(l, l.expected_date ?? l.date, left),
      key: l.expected_date ? `lending:${l.id}:${l.expected_date}` : `${OPEN_LENDING}${l.id}`,
      paid: 0,
      remaining: left,
      status: l.expected_date ? "overdue" : "planned",
      certainty: "expected",
      txIds: [],
    });
  }
  for (const t of ds.transactions) {
    const l = t.type === "lend_repayment" && t.lending_id ? lent.get(t.lending_id) : undefined;
    if (l) received.push({ ...base(l, t.date, t.amount), key: `tx:${t.id}`, paid: t.amount, remaining: 0, status: "received", certainty: "known", txIds: [t.id] });
  }

  const undated = (e: FinEvent) => e.key.startsWith(OPEN_LENDING);
  // Due before the first month shown, with this month on screen: kept in the first month so it's never left out.
  const tooOld = (e: FinEvent) => !undated(e) && isPending(e) && e.date < today && monthKey(e.date) < months[0] && months.includes(cur);
  const openMonth = (e: FinEvent) => (undated(e) ? cur : tooOld(e) ? months[0] : monthKey(e.date));
  const hintFor = (evs: FinEvent[]) => {
    const old = evs.filter(tooOld).map((e) => e.date).sort()[0];
    return old ? `Was due ${formatDate(old)}` : months.includes(cur) && evs.some(undated) ? "No date set" : undefined;
  };

  const group = (id: string, label: string, evs: FinEvent[], monthOf?: (e: FinEvent) => string): GridGroup | null => {
    // Without a due date nothing is late: only what does have one decides the status.
    const cells = (list: FinEvent[]) => {
      const out = cellsFrom(list, months, today, monthOf);
      const c = out[cur];
      if (c && list.some(undated)) c.status = cellStatus(list.filter((e) => !undated(e) && (monthOf ? monthOf(e) : monthKey(e.date)) === cur), today);
      return out;
    };
    const people = new Map<string, { person: string; evs: FinEvent[] }>();
    for (const e of evs) {
      const person = personKey(lent.get(e.lendingId!)!.person);
      const p = people.get(person.toLowerCase()) ?? { person, evs: [] };
      p.evs.push(e);
      people.set(person.toLowerCase(), p);
    }
    const rows: GridRow[] = [...people.values()]
      .map((p) => ({ id: `${id}:${p.person.toLowerCase()}`, label: p.person, hint: monthOf ? hintFor(p.evs) : undefined, cells: cells(p.evs), ref: { kind: "person" as const, id: p.person } }))
      .filter((r) => Object.keys(r.cells).length)
      .sort((a, b) => rowTotal(b.cells, months) - rowTotal(a.cells, months));
    return rows.length ? { id, label, total: { id: `${id}-total`, label: "All people", cells: sumCells(rows.map((r) => r.cells), months) }, rows } : null;
  };
  const groups = [group("people", "Still to get", open, openMonth), group("people-received", "Received", received)].filter((g): g is GridGroup => !!g);
  return { months, groups, grand: sumCells(groups.map((g) => g.total.cells), months) };
}

// ---------------------------------------------------------------------------
// Menu → My jobs & income
// ---------------------------------------------------------------------------

export function incomeGrid(ds: Dataset, events: FinEvent[], months: string[], today: ISODate): MonthGridData {
  const rows: GridRow[] = ds.recurring_rules
    .filter((r) => r.kind === "income")
    .map((r) => ({
      id: `rule:${r.id}`,
      label: r.name,
      note: r.category ?? "",
      cells: cellsFrom(events.filter((e) => e.kind === "income" && e.ruleId === r.id && !e.excluded), months, today),
      ref: { kind: "rule" as const, id: r.id },
    }))
    .filter((r) => Object.keys(r.cells).length || ds.recurring_rules.find((x) => `rule:${x.id}` === r.id)?.active);
  // Money received that isn't from a planned source (one-off income), shown as received.
  const other: FinEvent[] = ds.transactions
    .filter((t) => t.type === "income" && !t.rule_id && !(t.tags ?? []).includes("refund") && !(t.tags ?? []).includes("opening"))
    .map((t) => ({
      key: `tx:${t.id}`,
      source: "rule" as const,
      sourceId: t.id,
      occurrence: t.date,
      date: t.date,
      kind: "income" as const,
      title: t.description || t.category || "Income",
      amount: t.amount,
      paid: t.amount,
      remaining: 0,
      status: "received" as const,
      flow: "in" as const,
      isFixed: false,
      isEssential: false,
      certainty: "known" as const,
      excluded: false,
      estimated: false,
      txIds: [t.id],
    }));
  const otherCells = cellsFrom(other, months, today);
  if (Object.keys(otherCells).length) rows.push({ id: "income:other", label: "Other money received", note: "One-off", cells: otherCells });
  const groups: GridGroup[] = rows.length ? [{ id: "income", label: "Income", total: { id: "income-total", label: "All income", cells: sumCells(rows.map((r) => r.cells), months) }, rows }] : [];
  return { months, groups, grand: sumCells(groups.map((g) => g.total.cells), months) };
}

/** Months from `first` (YYYY-MM-01) for `count` months, as "YYYY-MM" keys. */
export function monthRange(first: ISODate, count: number): string[] {
  const out: string[] = [];
  const [y, m] = first.split("-").map(Number);
  for (let i = 0; i < count; i++) {
    const mm = m - 1 + i;
    out.push(`${y + Math.floor(mm / 12)}-${String((mm % 12) + 1).padStart(2, "0")}`);
  }
  return out;
}
