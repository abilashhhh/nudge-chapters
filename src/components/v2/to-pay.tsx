"use client";

import { CreditCard, Landmark, PiggyBank, Plus, Receipt } from "lucide-react";
import { useCardBillsAhead } from "./card-flip";
import { CardVisual } from "./card-visual";
import { DueItems } from "./due-items";
import { EntityIcon } from "./entity-icon";
import { CardActions, cardDatesLabel } from "./card-actions";
import { DueMonths, useDueMonth } from "./due-months";
import { useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { formatDate, formatMonth, monthKey } from "@/lib/dates";
import type { MonthMetrics } from "@/lib/engine/metrics";
import { useFinance } from "@/lib/finance";
import { statusOf } from "@/lib/gold";
import { formatMoney } from "@/lib/money";
import { useStore } from "@/lib/store";
import { useUI } from "@/lib/ui";
import { useTab } from "@/lib/use-tab";
import { billGrid, cardGrid, chitSipGrid, loanGrid, sumCells, type GridGroup, type GridRow } from "@/lib/v2/grids";
import { cardForMonth, dueFigures, duePayments, leftInMonth } from "@/lib/v2/due-month";
import { MaskedText, Money } from "../money";
import { Button } from "../ui/button";
import { EmptyState, Tabs } from "../ui/misc";
import { SummaryStrip } from "./holding-list";
import { LoanPlanSheet } from "./loan-sheet";
import { MonthGrid, useGridMonths } from "./month-grid";
import { useRangeEvents, V2PageHeader } from "./ui";
import { Cell2, DataTable, Details } from "./data-table";
import { useView, ViewSwitch, type ViewChoice } from "./view-choice";

const TABS = ["all", "cards", "bills", "chits", "loans"] as const;
type Tab = (typeof TABS)[number];

export function ToPayScreen() {
  const [tab, setTab] = useTab(TABS, "cards");
  const { month: now, ds, positions, today } = useFinance();
  // The month and the figures are for the open section only (All: everything). It opens on this month, or next
  // once this one is all paid.
  const { sel, month } = useDueMonth(tab);
  const key = monthKey(sel);
  const mon = formatMonth(key, false);
  const due = dueFigures(month, tab);
  const late = dueFigures(now, tab);
  return (
    <>
      <V2PageHeader title="To Pay" tab={tab} />
      <Tabs<Tab>
        className="mb-3"
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "all", label: "All" },
          { id: "cards", label: "Credit cards", count: ds.credit_cards.filter((c) => !c.archived).length },
          { id: "bills", label: "Bills", count: ds.recurring_rules.filter((r) => r.active && r.kind === "expense" && !r.card_id).length },
          { id: "chits", label: "Monthly investments", count: ds.chits.filter((c) => positions.chits.get(c.id)?.remainingCount).length + ds.investments.filter((i) => !i.archived && i.sip_active && i.sip_amount > 0).length + ds.investments.reduce((n, i) => n + (i.archived ? 0 : (i.gold?.sips ?? []).filter((s) => statusOf(s, today) === "active").length), 0) },
          { id: "loans", label: "Loans & borrowed", count: ds.loans.filter((l) => !l.card_id && l.status === "active").length + ds.lendings.filter((l) => l.direction === "borrowed" && (positions.lendings.get(l.id)?.outstanding ?? 0) > 0.5).length },
        ]}
      />
      <div className="mb-3 flex flex-col gap-2 md:flex-row md:items-center md:gap-3">
        <DueMonths sel={sel} section={tab} className="self-start md:shrink-0 md:self-auto" />
        <SummaryStrip
          className="md:min-w-0 md:flex-1"
          items={[
            { label: "Still to pay", value: <Money value={due.left} projected={due.estimated} />, note: `${due.count} in ${mon}` },
            { label: "Late", value: <Money value={late.late} />, tone: late.late > 0.5 ? "text-danger" : undefined, note: late.lateCount ? `${late.lateCount} late` : undefined },
            { label: `Paid in ${mon}`, value: <Money value={due.paid} /> },
          ]}
        />
      </div>
      {tab === "all" && <AllToPay m={key} month={month} goTab={setTab} />}
      {tab === "cards" && <Cards m={key} />}
      {tab === "bills" && <Bills m={key} month={month} />}
      {tab === "chits" && <ChitsSips m={key} month={month} />}
      {tab === "loans" && <Loans m={key} />}
    </>
  );
}

// ---------------------------------------------------------------------------

/** Above each section: what you can add, and how to show it. */
function Toolbar({ choice, add = [] }: { choice: ViewChoice; add?: [label: string, run: () => void][] }) {
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      {add.map(([label, run]) => (
        <Button key={label} size="sm" icon={<Plus className="h-4 w-4" />} onClick={run}>
          {label}
        </Button>
      ))}
      <ViewSwitch choice={choice} className="ml-auto" />
    </div>
  );
}

/** Opens the form or sheet for whatever a line in a month table stands for. */
function openRef(ref: GridRow["ref"], toCard: (id: string) => void, toMetal: (id: string, sip?: string) => void = () => undefined) {
  const ui = useUI.getState();
  if (!ref) return;
  if (ref.kind === "loan" || ref.kind === "rule" || ref.kind === "lending") ui.openEditor(ref.kind, ref.id);
  else if (ref.kind === "sip") ui.openEditor("investment", ref.id);
  else if (ref.kind === "gold") toMetal(ref.id, ref.sip);
  else if (ref.kind === "chit") ui.openChitSheet(ref.id);
  else if (ref.kind === "card" || ref.kind === "card-spends") toCard(ref.id);
}

function Cards({ m }: { m: string }) {
  const { ds, positions, ctx } = useFinance();
  const choice = useView("to-pay:cards", { fallback: "cards" });
  const ui = useUI.getState();
  const router = useRouter();
  const ahead = useCardBillsAhead(m);
  // Biggest amount due in the month first, then those with a later bill, then cards with nothing due; tracked-separately last.
  const dueOf = (id: string) => (ahead.get(id) ?? []).find((x) => x.status !== "none" && x.status !== "skipped" && x.status !== "paid")?.amount ?? 0;
  const cards = ds.credit_cards
    .filter((c) => !c.archived)
    .sort((a, b) => Number(!!a.track_separately) - Number(!!b.track_separately) || leftInMonth(ahead.get(b.id) ?? [], m) - leftInMonth(ahead.get(a.id) ?? [], m) || dueOf(b.id) - dueOf(a.id) || a.name.localeCompare(b.name));
  const shared = (c: (typeof cards)[number]) => {
    const k = c.shared_limit_group?.trim().toLowerCase();
    if (!k || cards.filter((x) => x.shared_limit_group?.trim().toLowerCase() === k).length < 2) return undefined;
    return `Shared ${c.shared_limit_group} limit · ${Math.round((positions.cards.get(c.id)?.utilization ?? 0) * 100)}% used`;
  };
  return (
    <>
    {cards.length > 0 && <Toolbar choice={choice} add={[["Card", () => ui.openEditor("card")]]} />}
    {cards.length > 0 && choice.cards && (
      <section aria-label="Your cards" className="mb-4 grid grid-cols-1 gap-3 pt-1 sm:grid-cols-2 sm:pb-2 lg:grid-cols-3">
        {cards.map((c, i) => (
          <div key={c.id} className="min-w-0">
            <CardVisual
              card={c}
              index={i}
              used={positions.cards.get(c.id)?.utilization}
              usedLabel={c.track_separately ? "Tracked separately · not counted" : shared(c)}
              toPay={cardForMonth(ahead.get(c.id) ?? [], `${m}-01`, (n) => formatMoney(n, ctx, { decimals: true }))}
              onClick={() => router.push(`/to-pay/card?id=${c.id}`)}
            />
          </div>
        ))}
      </section>
    )}
    {(choice.list || !cards.length) && <CardGrid m={m} as="list" ids={cards.map((c) => c.id)} />}
    {choice.table && cards.length > 0 && (
      <div className={choice.list ? "mt-3" : undefined}>
        <CardGrid m={m} as="table" ids={cards.map((c) => c.id)} />
      </div>
    )}
    </>
  );
}

/** Card bills for the chosen month as a list, or month by month as a table, in the order of `ids`. */
function CardGrid({ m, as, ids }: { m: string; as: "list" | "table"; ids: string[] }) {
  const { ds, positions, today } = useFinance();
  const months = useGridMonths(m, as);
  const events = useRangeEvents(months);
  const order = ids.join();
  const data = useMemo(() => {
    const grid = cardGrid(ds, positions, events, months, today);
    const at = new Map(order.split(",").map((id, i) => [id, i]));
    return { ...grid, groups: [...grid.groups].sort((x, y) => (at.get(x.ref?.id ?? "") ?? 999) - (at.get(y.ref?.id ?? "") ?? 999)) };
  }, [ds, positions, events, months, today, order]);
  const router = useRouter();
  const toCard = (id: string) => router.push(`/to-pay/card?id=${id}`);
  return (
    <MonthGrid
      data={data}
      month={m}
      as={as}
      nameHeader="Credit card"
      forHeader="For"
      grandLabel="All cards"
      exportName="card-bills"
      onRow={(row) => openRef(row.ref, toCard)}
      // The card's picture opens the card, just like tapping the card above.
      onGroup={(g) => g.ref && toCard(g.ref.id)}
      groupDetails={(g) => <CardDetails g={g} />}
      bottomAdd={ids.length ? undefined : { label: "Add a card", run: () => useUI.getState().openEditor("card") }}
      empty={<EmptyState icon={CreditCard} title="No credit cards yet" body="Add each card with its bill date and due date." />}
    />
  );
}

/** Rent, electricity, subscriptions… paid from a bank account. */
function Bills({ m, month }: { m: string; month: MonthMetrics }) {
  const { ds, today } = useFinance();
  const choice = useView("to-pay:bills");
  const months = useGridMonths(m, "table");
  const events = useRangeEvents(months);
  const data = useMemo(() => billGrid(ds, events, months, today), [ds, events, months, today]);
  const ui = useUI.getState();
  const add = () => ui.openEditor("rule", undefined, { kind: "expense" });
  if (!data.groups.length && !duePayments(month, "bills").length)
    return <EmptyState icon={Receipt} title="No bills yet" body="Add rent, electricity, phone and other bills you pay every month." action={<Button variant="primary" onClick={add}>Add a bill</Button>} />;
  return (
    <>
      <Toolbar choice={choice} add={[["Bill", add]]} />
              <DueItems month={month} section="bills" view={choice.view} monthName={formatMonth(m)} />
      {choice.table && (
        <MonthGrid
          data={data}
          month={m}
          as="table"
          nameHeader="Bill"
          forHeader={null}
          grandLabel="All bills"
          exportName="bills"
          onRow={(row) => row.ref && ui.openEditor("rule", row.ref.id)}
          onGroup={(g) => g.ref && ui.openEditor("rule", g.ref.id)}
        />
      )}
    </>
  );
}

/** Everything to pay in one month, section by section, or all of it month by month. */
function AllToPay({ m, month, goTab }: { m: string; month: MonthMetrics; goTab: (t: Tab) => void }) {
  const { ds, positions, today } = useFinance();
  const choice = useView("to-pay:all");
  const router = useRouter();
  const months = useGridMonths(m, "table");
  const events = useRangeEvents(months);
  const data = useMemo(() => {
    const groups = [
      ...cardGrid(ds, positions, events, months, today).groups,
      ...billGrid(ds, events, months, today).groups,
      ...chitSipGrid(ds, positions, events, months, today).groups,
      ...loanGrid(ds, positions, events, months, today).groups,
    ];
    return { months, groups, grand: sumCells(groups.map((g) => g.total.cells), months) };
  }, [ds, positions, events, months, today]);
  const toCard = (id: string) => router.push(`/to-pay/card?id=${id}`);
  return (
    <>
      <Toolbar choice={choice} />
              <DueItems month={month} section="all" view={choice.view} monthName={formatMonth(m)} onSection={goTab} />
      {choice.table && (
        <MonthGrid data={data} month={m} as="table" nameHeader="Name" forHeader={null} grandLabel="Total" exportName="to-pay" onRow={(row) => openRef(row.ref, toCard, (id, sip) => router.push(`/my-money/sip?id=${id}&sip=${sip}`))} empty={<EmptyState icon={Receipt} title="Nothing to pay yet" body="Add a card, bill, investment or loan." />} />
      )}
    </>
  );
}

function CardDetails({ g }: { g: GridGroup }) {
  const { ds, positions, ctx } = useFinance();
  const card = ds.credit_cards.find((c) => c.id === g.ref?.id);
  const cp = card ? positions.cards.get(card.id) : undefined;
  if (!card || !cp) return null;
  return (
    <div className="flex flex-col gap-3 text-[13px]">
      <div className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
        <Fact k="Pay by" v={cardDatesLabel(card)} />
        <Fact k="You owe now" v={<Money value={Math.max(0, cp.outstanding)} decimals />} />
        <Fact k="Available" v={card.credit_limit > 0 ? formatMoney(cp.available, ctx) : "–"} />
        <Fact k="All dues on this card" v={<Money value={Number(g.meta?.totalDue ?? 0)} decimals />} />
      </div>
      <CardActions card={card} size="sm" open />
    </div>
  );
}

function Fact({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="text-[12px] text-ink-3">{k}</p>
      <p className="num font-medium text-ink">{v}</p>
    </div>
  );
}


// ---------------------------------------------------------------------------

function ChitsSips({ m, month }: { m: string; month: MonthMetrics }) {
  const { ds, positions, today } = useFinance();
  const router = useRouter();
  const choice = useView("to-pay:chits");
  const months = useGridMonths(m, "table");
  const events = useRangeEvents(months);
  const data = useMemo(() => chitSipGrid(ds, positions, events, months, today), [ds, positions, events, months, today]);
  const ui = useUI.getState();
  const addChit = () => ui.openEditor("chit");
  const addSip = () => ui.openEditor("investment", undefined, { type: "mutual_fund", sip_active: true });
  if (!data.groups.length && !duePayments(month, "chits").length)
    return (
      <EmptyState
        icon={PiggyBank}
        title="No chits or monthly investments"
        body="Add a chit or a monthly investment (SIP)."
        action={
          <div className="flex flex-wrap justify-center gap-2">
            <Button variant="primary" onClick={addSip}>Add a SIP</Button>
            <Button onClick={addChit}>Add a chit</Button>
          </div>
        }
      />
    );
  return (
    <>
      <Toolbar choice={choice} add={[["SIP", addSip], ["Chit", addChit]]} />
              <DueItems month={month} section="chits" view={choice.view} monthName={formatMonth(m)} />
      {choice.table && (
        <MonthGrid data={data} month={m} as="table" nameHeader="Item" forHeader={null} grandLabel="Total" exportName="chits-and-sips" onRow={(row) => openRef(row.ref, () => undefined, (id, sip) => router.push(`/my-money/sip?id=${id}&sip=${sip}`))} />
      )}
    </>
  );
}

// ---------------------------------------------------------------------------

function Loans({ m: picked }: { m: string }) {
  const { ds, positions, today, ctx } = useFinance();
  const choice = useView("to-pay:loans");
  const months = useGridMonths(picked, "table");
  const events = useRangeEvents(months);
  const data = useMemo(() => loanGrid(ds, positions, events, months, today), [ds, positions, events, months, today]);
  const params = useSearchParams();
  const [sheet, setSheet] = useState<{ id: string; view: "plan" | "extra" } | null>(null);
  useEffect(() => {
    const id = params.get("loan");
    if (id && positions.loans.has(id)) setSheet({ id, view: "plan" });
  }, [params, positions.loans]);
  const ui = useUI.getState();
  const loans = [...positions.loans.values()].filter((l) => !l.loan.card_id).sort((a, b) => (a.loan.status === b.loan.status ? b.state.outstanding - a.state.outstanding : a.loan.status === "active" ? -1 : 1));
  const borrowed = ds.lendings.filter((l) => l.direction === "borrowed").map((l) => ({ l, p: positions.lendings.get(l.id) }));
  const m = (n: number) => formatMoney(n, ctx, { decimals: true });
  const TYPE: Record<string, string> = { home: "Home", personal: "Personal", vehicle: "Vehicle", education: "Education", gold: "Gold", consumer: "Shopping", other: "Other", card_emi: "Card EMI" };
  const any = loans.length + borrowed.length > 0;
  // Paid off / paid back: kept out of the way, one tap to see them.
  const [showDone, setShowDone] = useState(false);
  const isDone = (r: { kind: "loan" | "borrow"; l?: (typeof loans)[number]; b?: (typeof borrowed)[number] }) =>
    r.kind === "loan" ? r.l!.loan.status !== "active" || r.l!.state.outstanding <= 0.5 : (r.b!.p?.outstanding ?? 0) <= 0.5;
  const allRows = [...loans.map((l) => ({ kind: "loan" as const, id: l.loan.id, l })), ...borrowed.map((b) => ({ kind: "borrow" as const, id: b.l.id, b }))];
  const doneCount = allRows.filter(isDone).length;
  // Balances as cards, as a list, or both.
  const looks = [...(choice.cards ? (["tiles"] as const) : []), ...(choice.list ? (["list"] as const) : [])];
  const rows = showDone ? allRows : allRows.filter((r) => !isDone(r));

  return (
    <>
      {any && <Toolbar choice={choice} add={[["Loan", () => ui.openEditor("loan")], ["Borrowed", () => ui.openEditor("lending", undefined, { direction: "borrowed" })]]} />}
    <div className="flex flex-col gap-3">
      {!any ? (
        <EmptyState
          icon={Landmark}
          title="No loans or money borrowed"
          body="Add a bank loan or money you borrowed from someone. EMIs on a credit card stay with the card."
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Button variant="primary" onClick={() => ui.openEditor("loan")}>
                Add a loan
              </Button>
              <Button onClick={() => ui.openEditor("lending", undefined, { direction: "borrowed" })}>I borrowed money</Button>
            </div>
          }
        />
      ) : (
        <>
        {rows.length === 0 && <p className="rounded-2xl border border-dashed border-line-strong p-4 text-[13.5px] text-ink-2">Nothing left to pay on loans or borrowed money.</p>}
        {rows.length > 0 && looks.map((look) => <DataTable
          key={look}
          look={look}
          label="Loans and money borrowed"
          rows={rows}
          rowKey={(r) => r.id}
          initiallyOpen={params.get("loan")}
          rowClassName={(r) => ((r.kind === "loan" ? r.l.loan.status !== "active" : (r.b.p?.outstanding ?? 0) <= 0.5) ? "text-ink-3" : undefined)}
          columns={[
            {
              key: "n",
              header: "Name",
              cell: (r) => (r.kind === "loan" ? <Cell2 icon={<EntityIcon kind="loan" name={r.l.loan.name} />} main={r.l.loan.name} sub={r.l.loan.lender ?? TYPE[r.l.loan.type]} /> : <Cell2 icon={<EntityIcon kind="person" name={r.b.l.person} />} main={r.b.l.person} sub={r.b.l.track_separately ? "Borrowed · not counted" : "Borrowed"} />),
            },
            { key: "m", header: "Monthly", align: "right", wide: false, empty: (r) => r.kind !== "loan", cell: (r) => (r.kind === "loan" ? m(r.l.state.emi) : "–") },
            {
              key: "left",
              header: "Still to pay",
              align: "right",
              cell: (r) => <span className="font-semibold"><MaskedText>{m(r.kind === "loan" ? r.l.state.outstanding : r.b.p?.outstanding ?? 0)}</MaskedText></span>,
            },
          ]}
          details={(r) =>
            r.kind === "loan" ? (
              <Details
                items={[
                  ["From", r.l.loan.lender ?? "–"],
                  ["Type", TYPE[r.l.loan.type] ?? "Other"],
                  ["Paid so far", m(r.l.state.principalPaid + r.l.state.interestPaid)],
                  ["EMIs left", String(r.l.state.remainingInstallments)],
                  ["Last EMI", formatDate(r.l.state.endDate)],
                ]}
                actions={
                  <>
                    {r.l.loan.status === "active" && (
                      <Button size="sm" variant="primary" onClick={() => ui.openTx({ type: "loan_emi", loan_id: r.l.loan.id })}>
                        EMI paid
                      </Button>
                    )}
                    {r.l.loan.status === "active" && (
                      <Button size="sm" onClick={() => setSheet({ id: r.l.loan.id, view: "extra" })}>
                        Pay extra
                      </Button>
                    )}
                    <Button size="sm" onClick={() => setSheet({ id: r.l.loan.id, view: "plan" })}>
                      Payment plan
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => ui.openEditor("loan", r.l.loan.id)}>
                      Edit
                    </Button>
                  </>
                }
              />
            ) : (
              <Details
                items={[
                  ["Borrowed", m(r.b.l.amount)],
                  ["Paid back", m(r.b.p?.repaid ?? 0)],
                  ["Pay back by", r.b.l.expected_date ? formatDate(r.b.l.expected_date) : "No date"],
                  ...(r.b.l.notes ? ([["Note", r.b.l.notes]] as [string, string][]) : []),
                ]}
                actions={
                  <>
                    {(r.b.p?.outstanding ?? 0) > 0.5 && (
                      <Button size="sm" variant="primary" onClick={() => ui.openTx({ type: "borrow_repayment", lending_id: r.b.l.id })}>
                        Paid back
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => void useStore.getState().patch("lendings", r.b.l.id, { track_separately: !r.b.l.track_separately }).catch(() => undefined)}
                    >
                      {r.b.l.track_separately ? "Count again" : "Don't count"}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => ui.openEditor("lending", r.b.l.id)}>
                      Edit
                    </Button>
                  </>
                }
              />
            )
          }
        />)}
        {doneCount > 0 && (
          <button type="button" onClick={() => setShowDone((v) => !v)} className="self-start text-[13px] font-medium text-ink-3 underline-offset-2 hover:text-ink hover:underline">
            {showDone ? "Hide paid off" : `Show paid off (${doneCount})`}
          </button>
        )}
        {choice.table && (
        <MonthGrid
          data={data}
          month={picked}
          as="table"
          nameHeader="Loan or person"
          forHeader={null}
          grandLabel="Total"
          exportName="loans-and-borrowed"
          onRow={(row) => {
            if (row.ref?.kind === "loan") setSheet({ id: row.ref.id, view: "plan" });
            else if (row.ref?.kind === "lending") ui.openEditor("lending", row.ref.id);
          }}
          empty={<p className="rounded-2xl border border-dashed border-line-strong p-4 text-[13.5px] text-ink-2">Nothing to pay on loans in these months.</p>}
        />)}
        </>
      )}
      {sheet && <LoanPlanSheet loanId={sheet.id} view={sheet.view} onClose={() => setSheet(null)} />}
    </div>
    </>
  );
}
