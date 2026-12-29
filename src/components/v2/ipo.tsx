"use client";

/** Markets → IPOs: the live list (open, upcoming, recently closed) with the ones you applied for marked apart. */
import { BadgeCheck, BellRing, CalendarClock, CircleCheck, CircleHelp, CircleX, ChevronDown, ExternalLink, Lock, Plus, RefreshCw, Rocket, Search, SlidersHorizontal, TriangleAlert } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { cn } from "@/lib/cn";
import { formatDate, relativeDays } from "@/lib/dates";
import { useFinance } from "@/lib/finance";
import { findIpos, guessProfit, isFresh, minInvestment, minLots, myApplication, oneLot, freshGmp, pointers, stageOf, USUAL_CHARGES, type IpoQuery, type LiveIpo, type Stage } from "@/lib/ipo";
import { liveIposAvailable, refreshIpos, useIpoFeed } from "@/lib/ipo-feed";
import { assess, quickView, type CompanyFacts, type Verdict } from "@/lib/ipo-company";
import { formatMoney, formatPct } from "@/lib/money";
import { enableAlarmPush, pushSupported } from "@/lib/push";
import { useStore } from "@/lib/store";
import { IPO_STATUS_LABEL, ipoApplied } from "@/lib/trading";
import type { IpoApplication } from "@/lib/types";
import { Money } from "../money";
import { Button } from "../ui/button";
import { AmountInput, Field, NumberInput, Select, Switch } from "../ui/form";
import { EmptyState } from "../ui/misc";
import { Sheet } from "../ui/sheet";
import { billColors } from "@/lib/v2/card-skins";
import { Cell2, DataTable } from "./data-table";
import { ColourTile } from "./detail-pages";
import { CardStrip } from "./holding-list";
import { useView, ViewSwitch } from "./view-choice";

type View = Stage | "mine";
const STAGE_WORD: Record<Stage, string> = { open: "Open", upcoming: "Upcoming", closed: "Closed" };
const STAGE_LOOK: Record<Stage, { icon: typeof Lock; cls: string }> = {
  open: { icon: CircleCheck, cls: "bg-ok-soft text-ok" },
  upcoming: { icon: CalendarClock, cls: "bg-warn-soft text-warn" },
  closed: { icon: Lock, cls: "bg-surface-3 text-ink-2" },
};
const chip = (on: boolean) => cn("h-9 shrink-0 rounded-full px-2.5 text-[12.5px] font-medium sm:px-3.5 sm:text-[13px]", on ? "bg-inverse text-on-inverse" : "bg-surface-3/70 text-ink-2 hover:text-ink");
const readAt = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
const xTimes = (n: number) => `${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}×`;

function StageTag({ stage, listed }: { stage: Stage; listed?: boolean }) {
  const { icon: Icon, cls } = STAGE_LOOK[stage];
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11.5px] font-semibold", cls)}>
      <Icon className="h-3.5 w-3.5" aria-hidden />
      {listed ? "Listed" : STAGE_WORD[stage]}
    </span>
  );
}

function MineTag({ app }: { app: IpoApplication }) {
  const no = app.status === "not_allotted" || app.status === "withdrawn";
  const Icon = no ? CircleX : BadgeCheck;
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-brand-soft px-2 py-0.5 text-[11.5px] font-semibold text-brand-strong">
      <Icon className="h-3.5 w-3.5" aria-hidden />
      {app.status === "applied" ? "You applied" : `You: ${IPO_STATUS_LABEL[app.status].toLowerCase()}`}
    </span>
  );
}

/** "Live from Upstox, read 29 Dec, 1:20 pm", or plainly says it is a saved copy. */
function SourceLine() {
  const { feed, failed } = useIpoFeed();
  if (!feed?.okAt) return null;
  const fresh = isFresh(feed.okAt, Date.now());
  return (
    <span className="text-[12px] text-ink-3">
      {fresh ? "Live" : "Saved copy"} from Upstox, read {readAt(feed.okAt)}
      {!fresh && <span className="text-warn"> · may be out of date</span>}
      {(failed || (feed.error && !fresh)) && <span className="text-warn"> · {failed ?? feed.error}</span>}
    </span>
  );
}

/** Where the premium comes from and when that site updated it. */
function GmpSource() {
  const at = useIpoFeed((s) => s.feed?.ipos.reduce<string | null>((m, i) => (i.gmpAt && (!m || i.gmpAt > m) ? i.gmpAt : m), null));
  if (!at) return null;
  return (
    <span className="block">
      GMP is unofficial, from <a href="https://gmpwala.in/" target="_blank" rel="noopener noreferrer" className="underline">GMPwala</a>, updated {readAt(at)}
    </span>
  );
}

export function IpoTab({ apps, mine, onAdd, onEdit }: { apps: IpoApplication[]; mine: ReactNode; onAdd: (preset?: Partial<IpoApplication>) => void; onEdit: (a: IpoApplication) => void }) {
  const { today } = useFinance();
  const { feed, busy, failed } = useIpoFeed();
  const [picked, setView] = useState<View | null>(null);
  const [q, setQ] = useState<Omit<IpoQuery, "stage">>({ text: "", type: "all", mine: "all", sort: "date" });
  const [openId, setOpenId] = useState<string | null>(null);
  const [filtering, setFiltering] = useState(false);
  const [alertsOpen, setAlertsOpen] = useState(false);
  useEffect(() => {
    void refreshIpos();
    const again = () => document.visibilityState === "visible" && void refreshIpos();
    document.addEventListener("visibilitychange", again);
    return () => document.removeEventListener("visibilitychange", again);
  }, []);
  const list = useMemo(() => feed?.ipos ?? [], [feed]);
  const view: View = picked ?? (list.length || !apps.length ? "open" : "mine");
  const count = (s: Stage) => list.filter((i) => stageOf(i, today) === s).length;
  const rows = view === "mine" ? [] : findIpos(list, { ...q, stage: view }, apps, today);
  const choice = useView("IPOs");
  const current = openId ? list.find((i) => i.id === openId) ?? null : null;

  return (
    <div className="flex flex-col gap-3">
      <div className="no-scrollbar -mx-4 flex gap-1 overflow-x-auto sm:gap-1.5 px-4 sm:mx-0 sm:px-0" role="radiogroup" aria-label="Which IPOs">
        {(["open", "upcoming", "closed", "mine"] as const).map((v) => (
          <button key={v} type="button" role="radio" aria-checked={view === v} onClick={() => setView(v)} className={chip(view === v)}>
            {v === "mine" ? "I applied" : STAGE_WORD[v]}
            <span className="num ml-1.5 opacity-70">{v === "mine" ? apps.length : list.length ? count(v) : ""}</span>
          </button>
        ))}
      </div>

      {view === "mine" ? (
        mine
      ) : !list.length ? (
        <NoList busy={busy} configured={feed?.configured} failed={failed ?? feed?.error ?? null} onAdd={() => onAdd()} />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" aria-hidden />
              <input value={q.text} onChange={(e) => setQ({ ...q, text: e.target.value })} placeholder="Search IPOs" aria-label="Search IPOs, open or closed" className="h-11 w-full rounded-xl border border-line bg-surface pl-9 pr-3 text-[15px] outline-none focus:border-future" />
            </div>
            <Button variant="secondary" className="h-11 w-11 px-0" aria-label={filtering ? "Hide filters" : "Filter and sort"} aria-expanded={filtering} onClick={() => setFiltering(!filtering)} icon={<SlidersHorizontal className="h-4 w-4" />} />
            {liveIposAvailable() && <Button variant="secondary" className="h-11 w-11 px-0" aria-label="IPO alerts" onClick={() => setAlertsOpen(true)} icon={<BellRing className="h-4 w-4" />} />}
            <span className="flex max-sm:basis-full">
              <ViewSwitch choice={choice} />
            </span>
          </div>
          {(filtering || q.type !== "all" || q.mine !== "all" || q.sort !== "date") && (
            <div className="grid grid-cols-3 gap-2">
              <Select className="max-sm:text-[13px]" aria-label="Mainboard or SME" value={q.type} onChange={(e) => setQ({ ...q, type: e.target.value as IpoQuery["type"] })}>
                <option value="all">All types</option>
                <option value="mainboard">Mainboard</option>
                <option value="sme">SME</option>
              </Select>
              <Select className="max-sm:text-[13px]" aria-label="Applied or not" value={q.mine} onChange={(e) => setQ({ ...q, mine: e.target.value as IpoQuery["mine"] })}>
                <option value="all">All IPOs</option>
                <option value="yes">I applied</option>
                <option value="no">Not applied</option>
              </Select>
              <Select className="max-sm:text-[13px]" aria-label="Sort by" value={q.sort} onChange={(e) => setQ({ ...q, sort: e.target.value as IpoQuery["sort"] })}>
                <option value="date">By date</option>
                <option value="subscription">Most subscribed</option>
                <option value="size">Biggest issue</option>
                <option value="minimum">Lowest minimum</option>
              </Select>
            </div>
          )}
          {!rows.length && <p className="rounded-2xl border border-dashed border-line-strong p-4 text-[13.5px] text-ink-2">{q.text ? "No IPO matches that search." : `No ${view === "closed" ? "recently closed" : view} IPOs match.`}</p>}
          {rows.length > 0 && choice.cards && <Cards rows={rows} onOpen={setOpenId} />}
          {rows.length > 0 && choice.list && <List rows={rows} onOpen={setOpenId} />}
          {rows.length > 0 && choice.table && <Table rows={rows} onOpen={setOpenId} />}
          <div className="flex items-center justify-between gap-2">
            <p className="text-[12px] text-ink-3">
              <SourceLine />
              <GmpSource />
            </p>
            {liveIposAvailable() && (
              <Button variant="ghost" className="h-10 w-10 shrink-0 px-0" aria-label="Check for updates now" disabled={busy} onClick={() => void refreshIpos(true)} icon={<RefreshCw className={cn("h-4 w-4", busy && "animate-spin")} />} />
            )}
          </div>
        </>
      )}
      <IpoDetail ipo={current} app={current ? myApplication(current, apps) : null} onClose={() => setOpenId(null)} onAdd={onAdd} onEdit={onEdit} />
      <AlertSettings open={alertsOpen} onClose={() => setAlertsOpen(false)} />
    </div>
  );
}

function AlertSettings({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { ds } = useFinance();
  const updatePrefs = useStore((s) => s.updatePrefs);
  const prefs = ds.profile.preferences ?? {};
  const mine = prefs.ipoAlerts ?? {};
  const bell = prefs.notifications?.modules?.ipo !== false;
  return (
    <Sheet open={open} onClose={onClose} title="IPO alerts" size="sm" footer={<div className="flex justify-end"><Button onClick={onClose}>Done</Button></div>}>
      <p className="mb-2 text-[13.5px] text-ink-2">For IPOs you applied for: allotment and listing dates. For others: opening and closing dates.</p>
      <Switch checked={bell} onChange={(v) => updatePrefs({ notifications: { ...prefs.notifications, modules: { ...prefs.notifications?.modules, ipo: v } } })} label="Show them in the app's bell" />
      <Switch
        checked={!!mine.push}
        onChange={async (v) => {
          if (v) {
            const r = pushSupported() ? await enableAlarmPush() : "unsupported";
            if (r !== "on") return void toast.error(r === "denied" ? "Notifications are blocked for this site in your browser settings." : "This device can't receive notifications. On an iPhone, add Nudge Chapters to the Home Screen first.");
          }
          await updatePrefs({ ipoAlerts: { ...mine, push: v } });
        }}
        label="Send them to my devices"
      />
      <Switch checked={!!mine.sme} onChange={(v) => updatePrefs({ ipoAlerts: { ...mine, sme: v } })} label="Include SME IPOs I haven't applied for" />
    </Sheet>
  );
}

function NoList({ busy, configured, failed, onAdd }: { busy: boolean; configured?: boolean; failed: string | null; onAdd: () => void }) {
  const add = <Button icon={<Plus className="h-4 w-4" />} onClick={onAdd}>Add an IPO yourself</Button>;
  if (busy) return <EmptyState icon={RefreshCw} title="Getting the latest IPOs…" />;
  if (!liveIposAvailable()) return <EmptyState icon={Rocket} title="Live IPOs need an account" body="Sign in to see open and upcoming IPOs. You can still note the ones you applied for." action={add} />;
  if (configured === false) return <EmptyState icon={Rocket} title="Live IPOs aren't connected yet" body="Add the Upstox token (UPSTOX_ANALYTICS_TOKEN) to this app's Supabase secrets, then check again." action={<Button onClick={() => void refreshIpos(true)}>Check again</Button>} />;
  return <EmptyState icon={TriangleAlert} title="Couldn't get the IPO list" body={failed ?? "The source sent nothing back."} action={<Button onClick={() => void refreshIpos(true)}>Try again</Button>} />;
}

type Row = { ipo: LiveIpo; app: IpoApplication | null };

function List({ rows, onOpen }: { rows: Row[]; onOpen: (id: string) => void }) {
  return (
    <ul className="divide-y divide-line rounded-2xl border border-line bg-surface">
      {rows.map(({ ipo, app }) => (
        <li key={ipo.id}>
          <button type="button" onClick={() => onOpen(ipo.id)} className="flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition-colors hover:bg-surface-2 sm:px-4">
            <Name ipo={ipo} app={app} />
            <OneLot ipo={ipo} />
          </button>
        </li>
      ))}
    </ul>
  );
}

function Cards({ rows, onOpen }: { rows: Row[]; onOpen: (id: string) => void }) {
  return (
    <CardStrip label="IPOs, as cards">
      {rows.map((r, i) => (
        <IpoTile key={r.ipo.id} {...r} index={i} onClick={() => onOpen(r.ipo.id)} />
      ))}
    </CardStrip>
  );
}

const onTile = "inline-flex items-center gap-1 rounded-full bg-surface px-2 py-0.5 text-[11.5px] font-semibold shadow-sm";

/** One IPO as a coloured card, like the fund cards: profit on one lot below, real once listed, else a dotted estimate. */
function IpoTile({ ipo, app, index, onClick }: Row & { index: number; onClick: () => void }) {
  const { ctx, today } = useFinance();
  const gmp = useGmp(ipo);
  const p = oneLot(ipo, gmp);
  const stage = stageOf(ipo, today);
  const closed = stage === "closed";
  const min = minInvestment(ipo);
  const view = quickView(ipo, assess(ipo, ipo.company ?? null, closed), closed);
  const { cls, icon: Icon } = TONE[view?.tone ?? "none"];
  const showView = view && (view.tone !== "none" || stage === "open");
  const money = (n: number) => formatMoney(n, ctx, { decimals: !Number.isInteger(n) });
  const when = whenLine(ipo, stage, today);
  const facts = [!closed && min != null && `${formatMoney(min, ctx)} to apply`, ipo.subscription != null && `${xTimes(ipo.subscription)} subscribed`].filter(Boolean);
  const profit = p && formatMoney(p.gross, ctx, { sign: true });
  const word = p ? (p.gross > 0 ? "profit" : p.gross < 0 ? "loss" : "no change") : "";
  const left: [string, ReactNode] = p?.real
    ? [`1 lot, ${word}`, profit]
    : p
      ? [`1 lot, est. ${word}`, <span key="v" className="projected on-tile">{profit}</span>]
      : ipo.priceMax
        ? ["Price", money(ipo.priceMax)]
        : ["Price", <span key="v" className="text-[15px]">Not announced</span>];
  const right: [string, ReactNode] | undefined = ipo.status === "listed" ? ["Listed at", ipo.listingPrice != null ? money(ipo.listingPrice) : "No price yet"] : ipo.priceMax ? ["GMP", gmp != null ? money(gmp) : "None yet"] : undefined;
  return (
    <ColourTile
      colors={billColors(ipo.name)}
      name={ipo.name}
      sub={`${when}${ipo.type === "sme" ? " · SME" : ""}`}
      pill={
        p?.real && (
          <span className={cn("num shrink-0 rounded-full px-2 py-0.5 text-[12px] font-semibold shadow-sm", p.gross > 0 ? "bg-[#16a34a]" : p.gross < 0 ? "bg-[#dc2626]" : "bg-black/25")}>
            {p.gross > 0 ? "▲ " : p.gross < 0 ? "▼ " : ""}{formatPct(Math.abs(p.pct))}
          </span>
        )
      }
      middle={
        (facts.length > 0 || showView || app) && (
          <span className="flex flex-col gap-2">
            {(showView || app) && (
              <span className="flex flex-wrap gap-1.5">
                {showView && <span className={cn(onTile, cls)}><Icon className="h-3.5 w-3.5" aria-hidden />{view.label}</span>}
                {app && <MineTag app={app} />}
              </span>
            )}
            {facts.length > 0 && <span className="num flex flex-wrap justify-between gap-x-3 text-[12px] opacity-85">{facts.map((f) => <span key={String(f)}>{f}</span>)}</span>}
          </span>
        )
      }
      left={left}
      right={right}
      ariaLabel={[ipo.name, when, p && `${p.real ? "" : "estimated "}${word} on one lot ${profit}`, showView && view.label, app && "you applied"].filter(Boolean).join(", ")}
      onClick={onClick}
      index={Math.min(index, 8)}
    />
  );
}

function Table({ rows, onOpen }: { rows: Row[]; onOpen: (id: string) => void }) {
  const { ctx, today } = useFinance();
  const [now] = useState(() => Date.now());
  return (
    <DataTable
      look="table"
      label="IPOs, as a table"
      rows={rows}
      rowKey={({ ipo }) => ipo.id}
      onRow={({ ipo }) => onOpen(ipo.id)}
      columns={[
        { key: "n", header: "IPO", cell: ({ ipo, app }) => <Cell2 main={ipo.name} sub={app ? <MineTag app={app} /> : ipo.type === "sme" ? "SME" : undefined} /> },
        { key: "w", header: "When", wide: true, cell: ({ ipo }) => whenLine(ipo, stageOf(ipo, today), today) },
        { key: "m", header: "Lowest amount", align: "right", wide: true, total: (l) => formatMoney(l.reduce((s, r) => s + (minInvestment(r.ipo) ?? 0), 0), ctx), cell: ({ ipo }) => (minInvestment(ipo) != null ? formatMoney(minInvestment(ipo)!, ctx) : "–") },
        { key: "s", header: "Subscribed", align: "right", wide: true, cell: ({ ipo }) => (ipo.subscription != null ? xTimes(ipo.subscription) : "–") },
        {
          key: "p",
          header: "1 lot",
          align: "right",
          total: (l) => {
            const known = l.map((r) => oneLot(r.ipo, freshGmp(r.ipo, now))).filter((p) => p != null);
            if (!known.length) return "–";
            const sum = known.reduce((s, p) => s + p.gross, 0);
            const guess = known.some((p) => !p.real);
            return (
              <span className="block">
                <span className={guess ? estimate : sum < 0 ? "text-danger" : "text-ok"}>{formatMoney(sum, ctx, { sign: true })}</span>
                {known.length < l.length && <span className="block text-[11.5px] font-normal text-ink-3">{known.length} of {l.length} known</span>}
              </span>
            );
          },
          cell: ({ ipo }) => <OneLot ipo={ipo} />,
        },
      ]}
    />
  );
}

/** ₹100 to ₹106, or null before the price is announced. */
function usePrice() {
  const { ctx } = useFinance();
  return (i: LiveIpo) => (i.priceMax == null ? null : i.priceMin != null && i.priceMin !== i.priceMax ? `${formatMoney(i.priceMin, ctx)} to ${formatMoney(i.priceMax, ctx)}` : formatMoney(i.priceMax, ctx));
}

function whenLine(i: LiveIpo, stage: Stage, today: string): string {
  if (stage === "upcoming") return i.openDate ? `Opens ${formatDate(i.openDate, "short")}` : "Dates not announced";
  if (stage === "open") return i.closeDate ? `Closes ${relativeDays(today, i.closeDate)}` : "Open now";
  if (i.status === "listed") return i.listingDate ? `Listed ${formatDate(i.listingDate, "short")}` : "Listed";
  return i.listingDate ? `Closed, lists ${formatDate(i.listingDate, "short")}` : "Closed, not listed yet";
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span className="min-w-0">
      <span className="block text-[11.5px] text-ink-3">{label}</span>
      <span className="num block text-[14px] font-semibold">{children ?? <span className="font-normal text-ink-3">Not given</span>}</span>
    </span>
  );
}

function Name({ ipo, app }: Row) {
  const { ctx, today } = useFinance();
  const stage = stageOf(ipo, today);
  const min = minInvestment(ipo);
  const closed = stage === "closed";
  const view = quickView(ipo, assess(ipo, ipo.company ?? null, closed), closed);
  const { cls, icon: Icon } = TONE[view?.tone ?? "none"];
  const bits = [whenLine(ipo, stage, today), stage !== "closed" && min != null && formatMoney(min, ctx), stage === "open" && ipo.subscription != null && `${xTimes(ipo.subscription)} subscribed`, ipo.type === "sme" && "SME"].filter(Boolean);
  return (
    <span className="block min-w-0 flex-1">
      <span className="block text-[15px] font-semibold leading-snug">{ipo.name}</span>
      <span className="num mt-0.5 block text-[12.5px] text-ink-3">{bits.join(" · ")}</span>
      {view && (view.tone !== "none" || stage === "open") && (
        <span className="num mt-0.5 flex items-start gap-1 text-[12.5px] text-ink-3">
          <Icon className={cn("mt-0.5 h-3.5 w-3.5 shrink-0", cls)} aria-hidden />
          <span><span className={cn("font-semibold", cls)}>{view.label}</span>{view.why && `: ${view.why}`}</span>
        </span>
      )}
      {app && <span className="mt-1.5 block"><MineTag app={app} /></span>}
    </span>
  );
}

const toNumber = (t: string) => (t.trim() === "" || !Number.isFinite(Number(t)) ? null : Number(t));

/** Real profit or loss: green or red, always with a sign and the word. */
function Result({ value, note }: { value: number; note?: string }) {
  const { ctx } = useFinance();
  return (
    <span className="num block">
      <span className={cn("block text-[15px] font-semibold", value > 0 ? "text-ok" : value < 0 ? "text-danger" : "text-ink")}>{formatMoney(value, ctx, { sign: true })}</span>
      <span className="block text-[12px] text-ink-3">{value > 0 ? "profit" : value < 0 ? "loss" : "no change"}{note}</span>
    </span>
  );
}

const estimate = "border-b-2 border-dotted border-future font-semibold text-future-ink";

/** The real profit or loss on one lot once listed, else the estimate from today's grey market premium. */
function OneLot({ ipo }: { ipo: LiveIpo }) {
  const { ctx } = useFinance();
  const gmp = useGmp(ipo);
  const p = oneLot(ipo, gmp);
  const box = "block shrink-0 text-right";
  if (p?.real) return <span className={box}><Result value={p.gross} note={` ${formatPct(Math.abs(p.pct))}, 1 lot`} /></span>;
  if (ipo.status === "listed") return <span className={cn(box, "text-[12px] text-ink-3")}>No listing price yet</span>;
  // Nothing to work out before the price is announced.
  if (!ipo.priceMax) return null;
  return (
    <span className={cn(box, "num")}>
      {p && <span className={cn("text-[15px]", estimate)}>{formatMoney(p.gross, ctx, { sign: true })}</span>}
      <span className="mt-0.5 block text-[12px] text-ink-3">{gmp == null ? "No GMP yet" : `GMP ${formatMoney(gmp, ctx, { decimals: !Number.isInteger(gmp) })}${p ? ", est. 1 lot" : ""}`}</span>
    </span>
  );
}

/** Today's premium, judged against when the list was last looked at. */
function useGmp(ipo: LiveIpo): number | null {
  const [now] = useState(() => Date.now());
  return freshGmp(ipo, now);
}

// ---------------------------------------------------------------------------
// Inside one IPO
// ---------------------------------------------------------------------------

function Box({ title, sub, children, yours }: { title: string; sub?: ReactNode; children: ReactNode; yours?: boolean }) {
  return (
    <section className={cn("rounded-2xl bg-surface p-4", yours ? "border-2 border-brand" : "border border-line")}>
      <h3 className="text-[15px] font-semibold">{title}</h3>
      {sub && <p className="text-[12.5px] text-ink-3">{sub}</p>}
      <div className="mt-3">{children}</div>
    </section>
  );
}

function IpoDetail({ ipo, app, onClose, onAdd, onEdit }: { ipo: LiveIpo | null; app: IpoApplication | null; onClose: () => void; onAdd: (p: Partial<IpoApplication>) => void; onEdit: (a: IpoApplication) => void }) {
  return (
    <Sheet open={!!ipo} onClose={onClose} title={ipo?.name ?? "IPO"} size="lg" footer={<div className="flex justify-end"><Button onClick={onClose}>Close</Button></div>}>
      {ipo && <DetailBody key={ipo.id} ipo={ipo} app={app} onAdd={onAdd} onEdit={onEdit} />}
    </Sheet>
  );
}

function DetailBody({ ipo, app, onAdd, onEdit }: { ipo: LiveIpo; app: IpoApplication | null; onAdd: (p: Partial<IpoApplication>) => void; onEdit: (a: IpoApplication) => void }) {
  const { ctx, today } = useFinance();
  const price = usePrice();
  const days = useIpoFeed((s) => s.feed?.days[ipo.id]) ?? [];
  const stage = stageOf(ipo, today);
  const p = pointers(ipo, today);
  const c = ipo.company ?? null;
  const a = assess(ipo, c, stage === "closed");
  const quick = quickView(ipo, a, stage === "closed");
  const QuickIcon = TONE[quick?.tone ?? "none"].icon;
  const d = (x: string | null) => (x ? formatDate(x, "medium") : null);
  const min = minInvestment(ipo);
  const real = ipo.listingPrice != null ? oneLot(ipo, null) : null;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2 text-[13px] text-ink-3">
        <StageTag stage={stage} listed={ipo.status === "listed"} />
        {[ipo.type === "sme" ? "SME" : "Mainboard", ipo.industry].filter(Boolean).join(" · ")}
      </div>
      <div className="grid grid-cols-2 gap-x-3 gap-y-4 sm:grid-cols-3">
        <Fact label="Price per share">{price(ipo)}</Fact>
        <Fact label={minLots(ipo) > 1 ? `You need, for ${minLots(ipo)} lots` : "You need, for 1 lot"}>{min != null ? formatMoney(min, ctx) : null}</Fact>
        <Fact label="Subscribed">{ipo.subscription != null ? xTimes(ipo.subscription) : stage === "upcoming" ? "Not open" : null}</Fact>
        <Fact label={stage === "upcoming" ? "Opens" : "Closes"}>{d(stage === "upcoming" ? ipo.openDate : ipo.closeDate)}</Fact>
        <Fact label="Allotment">{d(ipo.allotmentDate)}</Fact>
        <Fact label="Listing">{d(ipo.listingDate)}</Fact>
      </div>
      <Yours ipo={ipo} app={app} stage={stage} onAdd={onAdd} onEdit={onEdit} />
      {real ? (
        <Box title="One lot since the issue">
          <Result value={real.gross} note={` of ${formatPct(Math.abs(real.pct))}, before charges`} />
          <p className="num mt-1 text-[13px] text-ink-2">Issued at {formatMoney(ipo.priceMax!, ctx, { decimals: true })}, listed at {formatMoney(ipo.listingPrice!, ctx, { decimals: true })}</p>
        </Box>
      ) : ipo.status !== "listed" && <WhatIf ipo={ipo} app={app} />}
      <Box title="Quick view">
        {quick && (
          <p className={cn("-mt-1 mb-3 flex items-start gap-1.5 text-[15px] font-semibold", TONE[quick.tone].cls)}>
            <QuickIcon className="mt-0.5 h-4.5 w-4.5 shrink-0" aria-hidden />
            <span>{quick.label}{quick.why && <span className="font-normal text-ink-2">: {quick.why}</span>}</span>
          </p>
        )}
        <dl className="flex flex-col gap-2.5">
          <VerdictLine title="Long term" v={a.business} />
          <VerdictLine title="Price" v={a.valuation} />
          <VerdictLine title="Listing day" v={a.listing} />
        </dl>
        <p className="mt-3 text-[12px] text-ink-3">The same rules for every IPO, without GMP. Not personal advice: read the prospectus and decide for yourself.</p>
      </Box>
      <div className="divide-y divide-line rounded-2xl border border-line bg-surface">
        {c && (
          <More title="Company figures">
            {c.about && <p className="text-[13.5px] text-ink-2">{c.about}</p>}
            <Years c={c} />
            <p className="mt-2 text-[12px] text-ink-3">From Upstox{ipo.companyAt && `, read ${readAt(ipo.companyAt)}`}</p>
          </More>
        )}
        <More title="Good and bad points">
          <div className="grid gap-4 sm:grid-cols-2">
            <PointList icon={CircleCheck} cls="text-ok" title="Good" items={[...a.checks.filter((x) => x.ok).map((x) => x.text), ...p.good]} empty="Nothing stands out yet." />
            <PointList icon={TriangleAlert} cls="text-warn" title="Watch out for" items={[...a.checks.filter((x) => !x.ok).map((x) => x.text), ...p.watch]} empty="Nothing stands out yet." />
          </div>
          <p className="mt-3 text-[12.5px] text-ink-3">
            {!c && "No company figures from Upstox yet, which is common before listing. "}
            Not checked: how the money will be used, new shares against shares sold by owners, business risks and court cases. The prospectus has these.
          </p>
        </More>
        <More title="More details and documents">
          <div className="grid grid-cols-2 gap-x-3 gap-y-4 sm:grid-cols-3">
            <Fact label="Shares in one lot">{ipo.lotSize?.toLocaleString("en-IN") ?? null}</Fact>
            <Fact label="Issue size">{ipo.issueSize != null ? `₹${ipo.issueSize.toLocaleString("en-IN")} crore` : null}</Fact>
            <Fact label="Exchange">{ipo.exchange?.replace(/,\s*/g, ", ") ?? null}</Fact>
            <Fact label={stage === "upcoming" ? "Closes" : "Opened"}>{d(stage === "upcoming" ? ipo.closeDate : ipo.openDate)}</Fact>
            <Fact label="Refunds start">{d(ipo.refundDate)}</Fact>
          </div>
          {days.length > 1 && <p className="num mt-4 text-[12.5px] text-ink-2">Subscribed by day: {days.map(([day, t]) => `${formatDate(day, "short")} ${xTimes(t)}`).join(" · ")}</p>}
          <div className="mt-4 flex flex-col gap-2 text-[13.5px]">
            {ipo.rhpUrl && <Out href={ipo.rhpUrl}>Final prospectus (RHP)</Out>}
            {ipo.drhpUrl && <Out href={ipo.drhpUrl}>Draft prospectus (DRHP)</Out>}
            {ipo.registrar?.website && <Out href={ipo.registrar.website}>Check allotment with {ipo.registrar.name}</Out>}
            {ipo.registrar && (ipo.registrar.phone || ipo.registrar.email) && <p className="text-ink-3">{[ipo.registrar.phone, ipo.registrar.email].filter(Boolean).join(" · ")}</p>}
          </div>
          <p className="mt-3 text-[12px] text-ink-3">Upstox doesn&apos;t give subscription by investor type, or the split between new shares and shares sold by owners.</p>
        </More>
      </div>
      <SourceLine />
    </div>
  );
}

/** A closed row that opens to show more. */
function More({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="group">
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between px-4 text-[14px] font-medium [&::-webkit-details-marker]:hidden">
        {title}
        <ChevronDown className="h-4 w-4 text-ink-3 transition-transform group-open:rotate-180 motion-reduce:transition-none" aria-hidden />
      </summary>
      <div className="px-4 pb-4">{children}</div>
    </details>
  );
}

const TONE: Record<Verdict["tone"], { cls: string; icon: typeof Lock }> = {
  ok: { cls: "text-ok", icon: CircleCheck },
  warn: { cls: "text-warn", icon: TriangleAlert },
  danger: { cls: "text-danger", icon: CircleX },
  none: { cls: "text-ink-3", icon: CircleHelp },
};

function VerdictLine({ title, v }: { title: string; v: Verdict }) {
  const { cls, icon: Icon } = TONE[v.tone];
  return (
    <div className="grid grid-cols-[4.5rem_1fr] text-[13.5px]">
      <dt className="text-ink-3">{title}</dt>
      <dd>
        <span className={cn("flex items-center gap-1.5 font-semibold", cls)}>
          <Icon className="h-4 w-4 shrink-0" aria-hidden />
          {v.label}
        </span>
        <span className="block text-[12.5px] text-ink-3">{v.why}</span>
      </dd>
    </div>
  );
}

function Years({ c }: { c: CompanyFacts }) {
  const years = c.revenue.slice(0, 3).map((r) => r[0]).reverse();
  if (!years.length) return null;
  const rows = ([["Sales", c.revenue], ["Operating profit", c.operatingProfit], ["Net profit", c.netProfit], ["Cash from business", c.operatingCash]] as const).filter(([, p]) => p.length);
  return (
    <div className="mt-4 overflow-x-auto">
      <table className="num w-full text-[13px]">
        <caption className="pb-1 text-left text-[12px] text-ink-3">₹ crore, {c.basis === "consolidated" ? "whole group" : "the company alone"}</caption>
        <thead>
          <tr className="border-b border-line text-ink-3">
            <th className="sticky left-0 bg-surface py-1.5 text-left font-medium">Year to</th>
            {years.map((y) => <th key={y} className="whitespace-nowrap py-1.5 pl-3 text-right font-medium">{y}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, p]) => (
            <tr key={label} className="border-b border-line last:border-0">
              <th className="sticky left-0 bg-surface py-1.5 text-left font-normal text-ink-2">{label}</th>
              {years.map((y) => {
                const v = p.find((x) => x[0] === y)?.[1];
                return <td key={y} className={cn("whitespace-nowrap py-1.5 pl-3 text-right font-medium", v != null && v < 0 && "text-danger")}>{v == null ? "–" : v.toLocaleString("en-IN", { maximumFractionDigits: 1 })}</td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Out({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-9 items-center gap-1.5 self-start font-medium text-brand underline-offset-2 hover:underline">
      {children}
      <ExternalLink className="h-3.5 w-3.5" aria-hidden />
    </a>
  );
}

function PointList({ icon: Icon, cls, title, items, empty }: { icon: typeof Lock; cls: string; title: string; items: string[]; empty: string }) {
  return (
    <div>
      <p className="mb-1.5 text-[13px] font-semibold">{title}</p>
      <ul className="flex flex-col gap-1.5 text-[13.5px] text-ink-2">
        {items.map((t) => (
          <li key={t} className="flex gap-2">
            <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", cls)} aria-hidden />
            {t}
          </li>
        ))}
        {!items.length && <li className="text-ink-3">{empty}</li>}
      </ul>
    </div>
  );
}

function Yours({ ipo, app, stage, onAdd, onEdit }: { ipo: LiveIpo; app: IpoApplication | null; stage: Stage; onAdd: (p: Partial<IpoApplication>) => void; onEdit: (a: IpoApplication) => void }) {
  const { ctx, today } = useFinance();
  const [busy, setBusy] = useState(false);
  if (!app)
    return (
      <div className="flex items-center justify-between gap-3 rounded-2xl border border-line bg-surface p-4">
        <span>
          <span className="block text-[15px] font-semibold">Not applied</span>
          <span className="block text-[12.5px] text-ink-3">{stage === "upcoming" ? "Bidding hasn't started." : "Marking it only keeps your record."}</span>
        </span>
        {stage !== "upcoming" && (
          <Button
            variant="primary"
            icon={<BadgeCheck className="h-4 w-4" />}
            onClick={() => onAdd({ name: ipo.name, symbol: ipo.symbol, price: ipo.priceMax ?? undefined, lot_size: ipo.lotSize ?? undefined, lots: minLots(ipo), apply_date: ipo.closeDate && ipo.closeDate < today ? ipo.closeDate : today })}
          >
            I applied
          </Button>
        )}
      </div>
    );
  const waiting = app.status === "applied" && ipo.allotmentDate && ipo.allotmentDate <= today;
  const canList = app.status === "allotted" && ipo.listingPrice != null;
  return (
    <Box title="You applied" yours>
      <p className="num -mt-2 text-[13.5px] text-ink-2">
        {IPO_STATUS_LABEL[app.status]} · {app.lots} lot{app.lots === 1 ? "" : "s"} · <Money value={ipoApplied(app)} />
        {[app.allotted_shares > 0 && `${app.allotted_shares.toLocaleString("en-IN")} shares received`, app.apply_date && formatDate(app.apply_date, "short")].filter(Boolean).map((x) => ` · ${x}`).join("")}
      </p>
      {waiting && <p className="mt-3 text-[13px] text-warn">Allotment was due {formatDate(ipo.allotmentDate, "medium")}. Check with the registrar, then update your status.</p>}
      <div className="mt-4 flex flex-wrap gap-2">
        <Button variant={canList ? "secondary" : "primary"} onClick={() => onEdit(app)}>Update status or edit</Button>
        {canList && (
          <Button
            variant="primary"
            loading={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await useStore.getState().patch("ipo_applications", app.id, { status: "listed", listing_price: ipo.listingPrice, listing_date: ipo.listingDate });
              } catch {
                /* shown by the store */
              } finally {
                setBusy(false);
              }
            }}
          >
            Mark listed at {formatMoney(ipo.listingPrice!, ctx, { decimals: true })}
          </Button>
        )}
      </div>
    </Box>
  );
}

function WhatIf({ ipo, app }: { ipo: LiveIpo; app: IpoApplication | null }) {
  const { ctx } = useFinance();
  const [lots, setLots] = useState("1");
  const gmp = useGmp(ipo);
  const [typed, setTyped] = useState<string | null>(null);
  const premium = typed ?? (gmp == null ? "" : String(gmp));
  const price = app?.price ?? ipo.priceMax;
  const lot = ipo.lotSize ?? app?.lot_size ?? null;
  if (!price || !lot) return null;
  const n = Math.max(0, Math.floor(Number(lots) || 0));
  const guess = toNumber(premium);
  const all = guess == null || n < 1 ? null : guessProfit(price, guess, n * lot, USUAL_CHARGES);
  const m = (v: number) => formatMoney(v, ctx, { sign: true });
  return (
    <Box title="Estimated profit">
      <div className="grid grid-cols-2 gap-3">
        <Field label="GMP, ₹ per share">
          {/* "text": the number pad on iPhones has no minus key. */}
          <NumberInput step="any" inputMode="text" value={premium} onChange={(e) => setTyped(e.target.value)} placeholder="e.g. 12 or -5" />
        </Field>
        <Field label="Lots">
          <NumberInput min={1} step={1} value={lots} onChange={(e) => setLots(e.target.value)} />
        </Field>
      </div>
      {all && (
        <div className="num mt-3 grid grid-cols-3 gap-3 rounded-2xl border-2 border-dotted border-future bg-future-soft p-3 text-[14px] text-future-ink">
          <Est label="Lists at" value={formatMoney(all.listingPrice, ctx, { decimals: !Number.isInteger(all.listingPrice) })} />
          <Est label="Profit" value={m(all.gross)} />
          <Est label="After charges" value={m(all.net)} />
        </div>
      )}
      <p className="mt-2 text-[12px] text-ink-3">{gmp != null && ipo.gmpAt ? `GMP from GMPwala, ${readAt(ipo.gmpAt)}. ` : "No GMP found today, so type your own. "}It is unofficial: the real price can be very different, and you may not get shares.</p>
    </Box>
  );
}

function Est({ label, value }: { label: string; value: string }) {
  return (
    <span className="min-w-0">
      <span className="block text-[11.5px] opacity-80">{label}</span>
      <span className="block font-semibold">{value}</span>
    </span>
  );
}
