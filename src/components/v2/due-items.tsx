"use client";

/** To Pay's one list of payments for a month, shown as a list, as cards or both, and the switch that picks. */
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/cn";
import { formatDate } from "@/lib/dates";
import { isPending, type FinEvent } from "@/lib/engine/events";
import { useFinance } from "@/lib/finance";
import { useStore } from "@/lib/store";
import { useUI } from "@/lib/ui";
import { duePayments, sectionOf, type DueSection } from "@/lib/v2/due-month";
import { Money } from "../money";
import { Segmented } from "../ui/misc";
import { EventIcon } from "./entity-icon";
import { AMOUNT_CLS, StatusText } from "./ui";
import { rowStatus } from "./upcoming";

export type DueView = "list" | "cards" | "both" | "table";
const VIEWS: { id: DueView; label: string }[] = [
  { id: "list", label: "List" },
  { id: "cards", label: "Cards" },
  { id: "both", label: "Both" },
  { id: "table", label: "Table" },
];

/** How one section of To Pay is shown. Saved per section with your settings. */
export function useDueView(section: DueSection): [DueView, (v: DueView) => void] {
  const key = `to-pay:${section}`;
  const saved = useStore((s) => s.ds?.profile.preferences?.listViews?.[key]);
  const set = (v: DueView) => {
    const prefs = useStore.getState().ds?.profile.preferences;
    void useStore.getState().updatePrefs({ listViews: { ...(prefs?.listViews ?? {}), [key]: v } }).catch(() => undefined);
  };
  return [VIEWS.find((v) => v.id === saved)?.id ?? (section === "cards" ? "cards" : "list"), set];
}

export function DueViewSwitch({ value, onChange }: { value: DueView; onChange: (v: DueView) => void }) {
  return (
    <div role="group" aria-label="Show as" className="ml-auto shrink-0">
      <Segmented size="sm" value={value} onChange={onChange} options={VIEWS} />
    </div>
  );
}

const SECTIONS: { id: Exclude<DueSection, "all">; title: string }[] = [
  { id: "cards", title: "Credit cards" },
  { id: "bills", title: "Bills" },
  { id: "chits", title: "Monthly investments" },
  { id: "loans", title: "Loans & borrowed" },
];

const nameOf = (e: FinEvent) => e.title.replace(/^(EMI|SIP|Chit) · /, "");
const open = (e: FinEvent) => useUI.getState().openEvent(e.key);

function Amount({ e, className }: { e: FinEvent; className?: string }) {
  const { today } = useFinance();
  const pending = isPending(e);
  return <Money value={pending ? e.remaining : e.paid || e.amount} decimals projected={e.estimated && pending} className={cn("font-semibold", AMOUNT_CLS[rowStatus(e, today)], className)} />;
}

function When({ e }: { e: FinEvent }) {
  const { today } = useFinance();
  return (
    <span className="flex flex-wrap items-center gap-x-2 text-[12px] text-ink-3">
      {formatDate(e.date, "short")}
      <StatusText status={rowStatus(e, today)} className="text-[12px]" />
    </span>
  );
}

function Rows({ items }: { items: FinEvent[] }) {
  return (
    <ul className="divide-y divide-line/70">
      {items.map((e, i) => (
        <li key={`${e.key}:${i}`}>
          <button type="button" onClick={() => open(e)} className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-surface-2 sm:px-4">
            <EventIcon e={e} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[14px] font-medium">{nameOf(e)}</span>
              <When e={e} />
            </span>
            <Amount e={e} className="shrink-0 text-[14.5px]" />
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Every payment of the month in one section (or all of them, by section), each shown once per view. */
export function DueItems({ month, section, view, monthName, onSection }: { month: Parameters<typeof duePayments>[0]; section: DueSection; view: DueView; monthName: string; onSection?: (s: DueSection) => void }) {
  const items = duePayments(month, section);
  if (!items.length) return <p className="rounded-xl border border-dashed border-line-strong px-4 py-3 text-[13.5px] text-ink-2">Nothing to pay in {monthName}.</p>;
  const box = "overflow-hidden rounded-xl border border-line bg-surface";
  return (
    <div className="flex flex-col gap-3">
      {view !== "list" && (
        <ul className="grid grid-cols-2 gap-2 lg:grid-cols-3 xl:grid-cols-4" aria-label="Payments, as cards">
          {items.map((e, i) => (
            <li key={`${e.key}:${i}`}>
              <button type="button" onClick={() => open(e)} className="flex h-full w-full flex-col gap-2 rounded-xl border border-line bg-surface p-3 text-left transition-colors hover:border-line-strong">
                <span className="flex w-full items-center gap-2.5">
                  <EventIcon e={e} size="sm" />
                  <span className="line-clamp-2 min-w-0 text-[13.5px] font-medium leading-snug">{nameOf(e)}</span>
                </span>
                <span className="mt-auto">
                  <Amount e={e} className="block text-[17px]" />
                  <When e={e} />
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {view !== "cards" &&
        (section !== "all" ? (
          <div className={box}>
            <Rows items={items} />
          </div>
        ) : (
          SECTIONS.map((s) => {
            const mine = items.filter((e) => sectionOf(e) === s.id);
            if (!mine.length) return null;
            return (
              <section key={s.id} aria-label={s.title} className={box}>
                <button type="button" onClick={() => onSection?.(s.id)} className="flex w-full items-center justify-between border-b border-line bg-surface-2/60 px-3 py-1.5 text-left hover:bg-surface-2 sm:px-4">
                  <span className="text-[12.5px] font-semibold text-ink-2">{s.title}</span>
                  <ChevronRight className="h-3.5 w-3.5 text-ink-3" aria-hidden />
                </button>
                <Rows items={mine} />
              </section>
            );
          })
        ))}
    </div>
  );
}
