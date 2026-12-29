"use client";

import { AlertTriangle, CalendarOff, Check, Landmark, Plus, Users } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { cn } from "@/lib/cn";
import { formatDate, relativeDays } from "@/lib/dates";
import { reimbursements, type ReimbursementGroup } from "@/lib/engine/reimburse";
import { useFinance } from "@/lib/finance";
import { formatMoney, formatPct } from "@/lib/money";
import { useStore } from "@/lib/store";
import { useUI } from "@/lib/ui";
import { useTab } from "@/lib/use-tab";
import { billColors } from "@/lib/v2/card-skins";
import { fromOldestDue, owedGrid, withDueDates } from "@/lib/v2/grids";
import type { Account } from "@/lib/types";
import { TxRow } from "../event-row";
import { MaskedText, Money, useHidden } from "../money";
import { Button } from "../ui/button";
import { Field, Select } from "../ui/form";
import { EmptyState, Segmented, Tabs } from "../ui/misc";
import { Sheet } from "../ui/sheet";
import { MonthGrid, useGridMonths, useGridRange } from "./month-grid";
import { CardStrip, SummaryStrip, TabTop } from "./holding-list";
import { LIST_CARDS, useView, ViewSwitch } from "./view-choice";
import { StatusText, useRangeEvents, V2PageHeader } from "./ui";
import { Cell2, DataTable, Details, type Look } from "./data-table";
import { AllMoney } from "./all-money";
import { AccountVisual } from "./card-visual";
import { ColourTile } from "./detail-pages";
import { EntityIcon } from "./entity-icon";
import { useRouter } from "next/navigation";
import { SAVINGS_TABS, SavingsTabBody, useSavings } from "./savings";

const TABS = ["all", "accounts", "owed", ...SAVINGS_TABS] as const;
type Tab = (typeof TABS)[number];

const TYPE_LABEL: Record<Account["type"], string> = { savings: "Savings", current: "Current", cash: "Cash", wallet: "Wallet (UPI)", other: "Other" };

/** My Money: bank accounts, money people owe you, and every saving and investment, in one section. */
export function MyMoneyScreen() {
  const [tab0, setTab] = useTab(TABS, "accounts");
  const { ds, positions, ctx } = useFinance();
  const sv = useSavings();
  const visible: Tab[] = ["all", "accounts", "owed", ...sv.tabs.map((t) => t.id)];
  const tab: Tab = visible.includes(tab0) ? tab0 : "accounts";
  return (
    <>
      <V2PageHeader title="My Money" tab={tab} />
      <Tabs<Tab>
        className="mb-3"
        value={tab}
        onChange={setTab}
        tabs={[{ id: "all", label: "All" }, { id: "accounts", label: "Bank accounts", count: ds.accounts.filter((a) => !a.archived).length }, { id: "owed", label: "People owe me", count: new Set(ds.lendings.filter((l) => l.direction === "lent" && !l.written_off && !l.track_separately && (positions.lendings.get(l.id)?.outstanding ?? 0) > 0.5).map((l) => l.person.split(/\s+[—–-]\s+/)[0].trim().toLowerCase())).size }, ...sv.tabs]}
      />
      {tab === "all" ? (
        <>
          <SummaryStrip
            className="mb-3"
            items={[
              { label: "Money in bank", value: <Money value={positions.totals.cash} />, onClick: () => setTab("accounts") },
              { label: "People owe me", value: <Money value={positions.totals.receivables} />, onClick: () => setTab("owed") },
              { label: "Savings value", value: <Money value={sv.value} />, note: `${formatMoney(sv.putIn, ctx)} put in` },
              { label: sv.profit >= 0 ? "Savings profit" : "Savings loss", value: <Money value={sv.profit} tone="pl" />, note: sv.putIn > 0 ? formatPct((sv.profit / sv.putIn) * 100) : undefined },
            ]}
          />
          <AllMoney />
        </>
      ) : tab === "accounts" ? <Accounts /> : tab === "owed" ? <Owed /> : <SavingsTabBody tab={tab} />}
    </>
  );
}

// ---------------------------------------------------------------------------

function Accounts() {
  const { ds, positions, ctx } = useFinance();
  const [showClosed, setShowClosed] = useState(false);
  const choice = useView("Bank accounts");
  const [history, setHistory] = useState<Account | null>(null);
  const ui = useUI.getState();
  const router = useRouter();
  // Biggest balance first; closed accounts at the end.
  const bal = (id: string) => positions.accounts.get(id)?.balanceBase ?? 0;
  // The same accounts as "Money in bank" at the top.
  const counted = (a: Account) => a.include_in_cash && !a.archived;
  const list = ds.accounts.filter((a) => showClosed || !a.archived).sort((a, b) => Number(a.archived) - Number(b.archived) || bal(b.id) - bal(a.id));
  if (!ds.accounts.length) {
    return (
      <EmptyState
        icon={Landmark}
        title="No bank accounts yet"
        body="Add your savings account, salary account, cash in hand or UPI wallet with today's balance."
        action={
          <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => ui.openEditor("account")}>
            Add account
          </Button>
        }
      />
    );
  }
  return (
    <div>
      <TabTop items={[{ label: "Money in bank", value: <Money value={positions.totals.cash} /> }]}>
        <ViewSwitch choice={choice} />
        <span className="flex items-center gap-3">
          {ds.accounts.some((a) => a.archived) && (
            <label className="flex items-center gap-2 text-[13px] text-ink-2">
              <input type="checkbox" className="h-4 w-4 accent-[var(--brand)]" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} />
              Closed<span className="sr-only"> accounts too</span>
            </label>
          )}
          <Button variant="primary" size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => ui.openEditor("account")}>
            Add<span className="sr-only"> account</span>
          </Button>
        </span>
      </TabTop>
      <div className="flex flex-col gap-3">
      {choice.cards && (
        <CardStrip label="Your accounts, as cards">
          {list.map((a, i) => (
            <AccountVisual key={a.id} account={a} index={i} balance={<Money value={positions.accounts.get(a.id)?.balance ?? 0} decimals currency={a.currency} className="text-inherit" />} onClick={() => router.push(`/my-money/account?id=${a.id}`)} />
          ))}
        </CardStrip>
      )}
      {([...(choice.list ? ["list"] : []), ...(choice.table ? ["table"] : [])] as Look[]).map((look) => <DataTable
        key={look}
        look={look}
        label="Bank accounts"
        rows={list}
        rowKey={(a) => a.id}
        rowClassName={(a) => (a.archived ? "text-ink-3" : undefined)}
        columns={[
          {
            key: "name",
            header: "Account",
            total: (l) => <Cell2 main="Total" sub={l.some((a) => !counted(a)) ? "Only what counts as money in bank" : undefined} />,
            cell: (a) => {
              const bal = positions.accounts.get(a.id)?.balance ?? 0;
              return (
                <Cell2
                  icon={<EntityIcon kind={a.type === "wallet" || a.type === "cash" ? "wallet" : "bank"} name={a.name} issuer={a.institution} color={a.color} />}
                  main={a.name}
                  sub={
                    a.archived ? "Closed" : a.min_balance > 0 && bal < a.min_balance ? (
                      <span className="inline-flex items-center gap-1 text-warn">
                        <AlertTriangle className="h-3 w-3" aria-hidden /> Below minimum
                      </span>
                    ) : !a.include_in_cash ? "Not in money in bank" : undefined
                  }
                />
              );
            },
          },
          { key: "type", header: "Type", wide: true, tableOnly: true, cell: (a) => TYPE_LABEL[a.type] },
          { key: "min", header: "Keep at least", align: "right", wide: true, tableOnly: true, cell: (a) => (a.min_balance > 0 ? formatMoney(a.min_balance, ctx) : "–") },
          { key: "seen", header: "Last checked", align: "right", wide: true, tableOnly: true, cell: (a) => (a.last_verified_at ? relativeDays(positions.asOf, a.last_verified_at) : "Not yet") },
          {
            key: "bal",
            header: "Balance",
            align: "right",
            total: (l) => <Money value={l.reduce((s, a) => s + (counted(a) ? bal(a.id) : 0), 0)} decimals />,
            cell: (a) => {
              const bal = positions.accounts.get(a.id)?.balance ?? 0;
              return <Money value={bal} decimals currency={a.currency} className={cn("font-semibold", bal < 0 && "text-danger")} />;
            },
          },
        ]}
        details={(a) => {
          const p = positions.accounts.get(a.id);
          return (
            <Details
              items={[
                ["Type", TYPE_LABEL[a.type]],
                ["Last checked", a.last_verified_at ? relativeDays(positions.asOf, a.last_verified_at) : "Not yet"],
                ...(a.min_balance > 0 ? ([["Keep at least", formatMoney(a.min_balance, ctx)]] as [string, string][]) : []),
                ...(a.currency !== ctx.currency ? ([["In " + ctx.currency, formatMoney(p?.balanceBase ?? 0, ctx)]] as [string, string][]) : []),
                ["Counted in money in bank", a.include_in_cash ? "Yes" : "No"],
              ]}
              actions={
                <>
                  <Button size="sm" variant="primary" onClick={() => ui.openFixBalance(a.id)}>
                    Fix balance
                  </Button>
                  <Button size="sm" onClick={() => setHistory(a)}>
                    History
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => ui.openEditor("account", a.id)}>
                    Edit
                  </Button>
                </>
              }
            />
          );
        }}
      />)}
      </div>
      {history && <HistorySheet a={history} onClose={() => setHistory(null)} />}
    </div>
  );
}

function HistorySheet({ a, onClose }: { a: Account; onClose: () => void }) {
  const { ds } = useFinance();
  const txs = useMemo(() => ds.transactions.filter((t) => t.account_id === a.id || t.to_account_id === a.id).slice(0, 20), [ds.transactions, a.id]);
  return (
    <Sheet open onClose={onClose} title={`History · ${a.name}`} description="The last 20 entries. Tap one to change it." size="md">
      {txs.length ? txs.map((t) => <TxRow key={t.id} t={t} accountId={a.id} />) : <p className="text-[14px] text-ink-3">Nothing recorded yet.</p>}
    </Sheet>
  );
}

// ---------------------------------------------------------------------------

/** Kept track of but not counted in totals (or counted again). */
async function setTracked(ids: string[], separate: boolean) {
  for (const id of ids) await useStore.getState().patch("lendings", id, { track_separately: separate }).catch(() => undefined);
  toast.success(separate ? "Not counted any more — it's under Tracked separately" : "Counted again in your totals");
}

function Owed() {
  const { ds, positions, today, events: nearEvents } = useFinance();
  // Tracked separately (e.g. someone repaying an EMI on your card): shown on its own, not counted in "People owe me".
  const [apart, setApart] = useState(false);
  const counted = useMemo(() => withDueDates(reimbursements(ds, positions, today, nearEvents), today), [ds, positions, today, nearEvents]);
  const separate = useMemo(() => withDueDates(reimbursements(ds, positions, today, nearEvents, true).filter((g) => g.outstanding > 0.5 || g.loans.length), today), [ds, positions, today, nearEvents]);
  const showApart = separate.length > 0 && (apart || !counted.length);
  const groups = showApart ? separate : counted;
  const base = useGridMonths(undefined, "table");
  const offset = useGridRange((s) => s.offset);
  const months = useMemo(() => (offset === 0 ? fromOldestDue(base, ds, positions, today, showApart) : base), [base, offset, ds, positions, today, showApart]);
  const events = useRangeEvents(months);
  const data = useMemo(() => owedGrid(ds, positions, events, months, today, showApart), [ds, positions, events, months, today, showApart]);
  const toGet = data.groups.find((g) => g.id === "people");
  const [repay, setRepay] = useState<ReimbursementGroup | null>(null);
  // The card that's open, by person, so its page follows what you change there.
  const [opened, setOpened] = useState<string | null>(null);
  const person = groups.find((g) => g.key === opened);
  const choice = useView("People who owe me", { options: LIST_CARDS });
  const sum = (f: (g: ReimbursementGroup) => number) => groups.reduce((s, g) => s + f(g), 0);
  const late = sum((g) => g.overdue);
  const ui = useUI.getState();

  if (!groups.length) {
    return (
      <EmptyState
        icon={Users}
        title="Nobody owes you money"
        body="When you lend money or pay for someone (like a laptop EMI on your card), add it here and see when they should pay you back."
        action={
          <Button variant="primary" onClick={() => ui.openEditor("lending", undefined, { direction: "lent" })}>
            I lent money
          </Button>
        }
      />
    );
  }
  return (
    <div>
      <TabTop
        items={[
          { label: "Still to get", value: <Money value={sum((g) => g.outstanding)} />, note: showApart ? "Not in your totals" : undefined },
          ...(late > 0.5 ? [{ label: "Late", value: <Money value={late} />, tone: "text-danger" }] : []),
          { label: "Got back", value: <Money value={sum((g) => g.received)} /> },
        ]}
      >
        <ViewSwitch choice={choice} />
        <Button variant="primary" size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => ui.openEditor("lending", undefined, { direction: "lent", ...(showApart ? { track_separately: true } : {}) })}>
          I lent money
        </Button>
      </TabTop>
      {separate.length > 0 && counted.length > 0 && (
        <Segmented
          size="sm"
          className="mb-3"
          value={showApart ? "apart" : "counted"}
          onChange={(v) => setApart(v === "apart")}
          options={[
            { id: "counted", label: "In my totals" },
            { id: "apart", label: `Tracked separately (${separate.length})` },
          ]}
        />
      )}
      {choice.cards ? (
        <CardStrip label={showApart ? "Tracked separately, as cards" : "People who owe me, as cards"}>
          {groups.map((g, i) => (
            <PersonTile key={g.key} g={g} index={i} onClick={() => setOpened(g.key)} />
          ))}
        </CardStrip>
      ) : (
        <DataTable
          key={showApart ? "apart" : "counted"}
          look="list"
          label={showApart ? "Tracked separately" : "People who owe me"}
          rows={groups}
          rowKey={(g) => g.key}
          columns={[
            {
              key: "p",
              header: "Person",
              cell: (g) => (
                <Cell2
                  icon={<EntityIcon kind="person" name={g.person} />}
                  main={g.person}
                  sub={<OwedStatus g={g} />}
                />
              ),
            },
            { key: "next", header: "Next", empty: (g) => !g.next, cell: (g) => (g.next ? formatDate(g.next.date, "short") : "–") },
            { key: "left", header: "Still to get", align: "right", cell: (g) => <Money value={g.outstanding} decimals className="font-semibold" /> },
          ]}
          details={(g) => <OwedDetails g={g} separate={showApart} onRepay={() => setRepay(g)} />}
        />
      )}
      {choice.table && (
        <section aria-label="When they should pay back" className="mt-6">
          <h2 className="mb-2 text-[16px] font-semibold">When they should pay back</h2>
          <MonthGrid
            as="table"
            data={toGet ? { ...data, grand: toGet.total.cells } : data}
            nameHeader="Person"
            forHeader={null}
            // What came back isn't added to what is still to come.
            grandLabel={toGet ? "Total still to get" : null}
            openGroups={["people"]}
            oldestFirst
            exportName="people-owe-me"
            incoming
            onRow={(row) => {
              const g = groups.find((x) => x.person.toLowerCase() === row.ref?.id.toLowerCase());
              if (g) setRepay(g);
            }}
            empty={<p className="rounded-2xl border border-dashed border-line-strong p-4 text-[13.5px] text-ink-2">No repayments expected in these months.</p>}
          />
        </section>
      )}
      {person && (
        <Sheet open onClose={() => setOpened(null)} title={person.person}>
          <OwedDetails g={person} separate={showApart} onRepay={() => setRepay(person)} />
        </Sheet>
      )}
      {repay && <RepaySheet g={repay} onClose={() => setRepay(null)} />}
    </div>
  );
}

const OWED_STATUS = { active: "upcoming", completed: "paid", overdue: "late", written_off: "skipped" } as const;

/** "Not received", "No due date"… for one person. */
function OwedStatus({ g }: { g: ReimbursementGroup & { undated: boolean } }) {
  if (g.cardRisk)
    return (
      <span className="inline-flex items-center gap-1 whitespace-nowrap text-[11.5px] font-medium text-warn">
        <AlertTriangle className="h-3.5 w-3.5" aria-hidden /> You pay first
      </span>
    );
  if (g.undated)
    return (
      <span className="inline-flex items-center gap-1 whitespace-nowrap text-[11.5px] font-medium text-ink-3">
        <CalendarOff className="h-3.5 w-3.5" aria-hidden /> No due date
      </span>
    );
  return <StatusText status={OWED_STATUS[g.status]} incoming className="text-[11.5px]" />;
}

/** One person as a coloured card, like the fund and chit cards: what's left, and how much has come back. */
function PersonTile({ g, onClick, index }: { g: ReimbursementGroup & { undated: boolean }; onClick: () => void; index: number }) {
  const { ctx } = useFinance();
  const hidden = useHidden();
  const done = g.outstanding <= 0.5;
  return (
    <ColourTile
      colors={billColors(g.person)}
      name={g.person}
      sub={g.description}
      middle={
        <>
          <span className="block h-1.5 overflow-hidden rounded-full bg-white/20" aria-hidden>
            <span className="block h-full rounded-full bg-[#86efac]" style={{ width: `${Math.min(100, (g.received / Math.max(1, g.total)) * 100)}%` }} />
          </span>
          <span className="num mt-1.5 flex justify-between gap-2 text-[11.5px] opacity-80">
            <span>Got back <Money value={g.received} /></span>
            <span>of <Money value={g.total} /></span>
          </span>
        </>
      }
      left={["Still to get", <Money key="m" value={g.outstanding} decimals />]}
      right={[
        g.next ? `Next ${formatDate(g.next.date, "short")}` : "",
        <span key="s" className="mt-0.5 inline-flex rounded-full bg-surface px-2 py-0.5 shadow-sm">
          <OwedStatus g={g} />
        </span>,
      ]}
      ariaLabel={`${g.person}: ${done ? "all received" : hidden ? "amount hidden" : `${formatMoney(g.outstanding, ctx)} still to get`}`}
      onClick={onClick}
      index={index}
    />
  );
}

/**
 * One person's details: every amount with its own actions (received, edit or delete, count or not, won't get it).
 * The same for people counted in "People owe me" and those tracked separately.
 */
function OwedDetails({ g, separate = false, onRepay }: { g: ReimbursementGroup; separate?: boolean; onRepay: () => void }) {
  const { ctx } = useFinance();
  const ui = useUI.getState();
  return (
    <Details
      items={[
        ["Reason", g.description],
        ["Total", formatMoney(g.total, ctx, { decimals: true })],
        ["Got back", formatMoney(g.received, ctx, { decimals: true })],
        ["Next amount", g.next ? formatMoney(g.next.amount, ctx, { decimals: true }) : "–"],
      ]}
      actions={
        <>
          {g.outstanding > 0.5 && (
            <Button size="sm" variant="primary" onClick={onRepay}>
              Got money back
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => void setTracked(g.items.map((i) => i.lending.id), !separate)}>
            {separate ? "Count again in totals" : <>Don&apos;t count {g.person}</>}
          </Button>
        </>
      }
    >
      <ul className="mt-3 divide-y divide-line rounded-lg border border-line">
        {g.items.map((i, n) => {
          const left = i.outstanding > 0.5 && !i.lending.written_off;
          return (
            <li key={i.lending.id} className="flex flex-col gap-1.5 px-3 py-2 sm:flex-row sm:items-center sm:gap-2">
              <span className="min-w-0 sm:flex-1">
                <span className="flex items-baseline gap-2 text-[13.5px]">
                  <span className="min-w-0 truncate font-medium">{shortLabel(i.lending.person, g.items.length > 1 ? `${n + 1}/${g.items.length}` : null)}</span>
                  <span className="num shrink-0 text-ink-2"><MaskedText>{formatMoney(i.lending.amount, ctx, { decimals: true })}</MaskedText></span>
                </span>
                <span className="block text-[12px] text-ink-3">
                  {i.lending.expected_date ? `Due ${formatDate(i.lending.expected_date, "short")}` : formatDate(i.lending.date, "short")}
                  {i.lending.written_off ? " · not counted" : left ? (i.outstanding < i.lending.amount - 0.5 ? ` · ${formatMoney(i.outstanding, ctx, { decimals: true })} left` : "") : " · received"}
                </span>
              </span>
              <span className="-ml-1 flex flex-wrap items-center gap-1 sm:ml-0 sm:shrink-0">
              {left && (
                <Button size="sm" variant="primary" onClick={() => ui.openTx({ type: "lend_repayment", lending_id: i.lending.id, amount: i.outstanding })}>
                  Received
                </Button>
              )}
              {!left && !i.lending.written_off && <Check className="h-4 w-4 text-ok" aria-label="Received" />}
              <Button size="sm" variant="ghost" onClick={() => ui.openEditor("lending", i.lending.id)}>
                Edit
              </Button>
              {left && (
                <Button size="sm" variant="ghost" className="text-ink-3" onClick={() => void setTracked([i.lending.id], !separate)}>
                  {separate ? "Count in totals" : <>Don&apos;t count</>}
                </Button>
              )}
              {i.lending.written_off ? (
                <Button size="sm" variant="ghost" onClick={() => void useStore.getState().patch("lendings", i.lending.id, { written_off: false }).catch(() => undefined)}>
                  Count again
                </Button>
              ) : (
                left && (
                  <Button size="sm" variant="ghost" className="text-ink-3" onClick={() => void useStore.getState().patch("lendings", i.lending.id, { written_off: true }).catch(() => undefined)}>
                    Won&apos;t get it
                  </Button>
                )
              )}
              </span>
            </li>
          );
        })}
      </ul>
      {g.cardRisk && (
        <p className="mt-2 flex items-start gap-1 text-[12.5px] text-warn">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          Your {g.cardRisk.card} bill is due {formatDate(g.cardRisk.billDate, "short")}, {g.person} pays {formatDate(g.cardRisk.repaymentDate, "short")} — you pay first.
        </p>
      )}
    </Details>
  );
}

/** "Got money back": pick which of the person's amounts it's for, then record the repayment (full or part). */
function RepaySheet({ g, onClose }: { g: ReimbursementGroup; onClose: () => void }) {
  const { ctx } = useFinance();
  const open = g.items.filter((i) => i.outstanding > 0.5);
  const [id, setId] = useState(open[0]?.lending.id ?? "");
  const item = open.find((i) => i.lending.id === id);
  return (
    <Sheet
      open
      onClose={onClose}
      title={`Got money back from ${g.person}`}
      size="sm"
      footer={
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!item}
            onClick={() => {
              onClose();
              if (item) useUI.getState().openTx({ type: "lend_repayment", lending_id: item.lending.id, amount: item.outstanding });
            }}
          >
            Next
          </Button>
        </div>
      }
    >
      {open.length === 0 ? (
        <p className="text-[14px] text-ink-2">Nothing left to get back.</p>
      ) : (
        <Field label="Which amount is this for?" htmlFor="repay-item" help="You can change the amount on the next step if they paid only part.">
          <Select id="repay-item" value={id} onChange={(e) => setId(e.target.value)}>
            {open.map((i) => (
              <option key={i.lending.id} value={i.lending.id}>
                {i.lending.person} · <MaskedText>{formatMoney(i.outstanding, ctx, { decimals: true })}</MaskedText> left{i.lending.expected_date ? ` · due ${formatDate(i.lending.expected_date, "short")}` : ""}
              </option>
            ))}
          </Select>
        </Field>
      )}
    </Sheet>
  );
}

/** "Surya — laptop EMI 3/7" → "Laptop EMI 3/7"; a plain name → "Payment 2/5" (or "Lent" when there's one). */
function shortLabel(person: string, pos: string | null): string {
  const m = person.match(/\s[—–-]\s(.+)$/);
  const tail = m?.[1]?.trim();
  if (tail) return tail.charAt(0).toUpperCase() + tail.slice(1);
  return pos ? `Payment ${pos}` : "Lent";
}
