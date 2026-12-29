"use client";

/** Markets → IPOs: the live list (open, upcoming, recently closed) with the ones you applied for marked apart. */
import { BadgeCheck, CalendarClock, CircleCheck, CircleHelp, CircleX, ExternalLink, Lock, Plus, RefreshCw, Rocket, Search, TriangleAlert } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { formatDate, relativeDays } from "@/lib/dates";
import { useFinance } from "@/lib/finance";
import { findIpos, guessProfit, isFresh, minInvestment, minLots, myApplication, pointers, stageOf, type IpoQuery, type LiveIpo, type Stage } from "@/lib/ipo";
import { liveIposAvailable, refreshIpos, useIpoFeed } from "@/lib/ipo-feed";
import { formatMoney, formatPct } from "@/lib/money";
import { useStore } from "@/lib/store";
import { IPO_STATUS_LABEL, ipoApplied } from "@/lib/trading";
import type { IpoApplication } from "@/lib/types";
import { Button } from "../ui/button";
import { AmountInput, Field, NumberInput, Select } from "../ui/form";
import { EmptyState } from "../ui/misc";
import { Sheet } from "../ui/sheet";
import { EntityIcon } from "./entity-icon";

type View = Stage | "mine";
const STAGE_WORD: Record<Stage, string> = { open: "Open", upcoming: "Upcoming", closed: "Closed" };
const STAGE_LOOK: Record<Stage, { icon: typeof Lock; cls: string }> = {
  open: { icon: CircleCheck, cls: "bg-ok-soft text-ok" },
  upcoming: { icon: CalendarClock, cls: "bg-warn-soft text-warn" },
  closed: { icon: Lock, cls: "bg-surface-3 text-ink-2" },
};
const chip = (on: boolean) => cn("h-9 shrink-0 rounded-full px-3.5 text-[13px] font-medium", on ? "bg-inverse text-on-inverse" : "bg-surface-3/70 text-ink-2 hover:text-ink");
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

export function IpoTab({ apps, mine, onAdd, onEdit }: { apps: IpoApplication[]; mine: ReactNode; onAdd: (preset?: Partial<IpoApplication>) => void; onEdit: (a: IpoApplication) => void }) {
  const { today } = useFinance();
  const { feed, busy, failed } = useIpoFeed();
  const [picked, setView] = useState<View | null>(null);
  const [q, setQ] = useState<Omit<IpoQuery, "stage">>({ text: "", type: "all", mine: "all", sort: "date" });
  const [openId, setOpenId] = useState<string | null>(null);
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
  const yours = rows.filter((r) => r.app);
  const others = rows.filter((r) => !r.app);
  const current = openId ? list.find((i) => i.id === openId) ?? null : null;

  return (
    <div className="flex flex-col gap-3">
      <div className="no-scrollbar -mx-4 flex gap-1.5 overflow-x-auto px-4 sm:mx-0 sm:px-0" role="radiogroup" aria-label="Which IPOs">
        {(["open", "upcoming", "closed", "mine"] as const).map((v) => (
          <button key={v} type="button" role="radio" aria-checked={view === v} onClick={() => setView(v)} className={chip(view === v)}>
            {v === "mine" ? "My applications" : v === "closed" ? "Recently closed" : STAGE_WORD[v]}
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
          <div className="flex flex-col gap-1.5">
           <div className="flex flex-col gap-2 lg:flex-row">
            <div className="relative lg:flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" aria-hidden />
              <input value={q.text} onChange={(e) => setQ({ ...q, text: e.target.value })} placeholder="Search a company, open or closed" aria-label="Search IPOs" className="h-11 w-full rounded-xl border border-line bg-surface pl-9 pr-3 text-[15px] outline-none focus:border-future" />
            </div>
            <div className="grid grid-cols-3 gap-2 lg:w-[30rem]">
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
           </div>
            <div className="flex items-center justify-between gap-2">
              <SourceLine />
              {liveIposAvailable() && (
                <button type="button" onClick={() => void refreshIpos(true)} disabled={busy} className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-2 text-[12.5px] font-medium text-ink-2 hover:text-ink disabled:opacity-60">
                  <RefreshCw className={cn("h-3.5 w-3.5", busy && "animate-spin")} aria-hidden />
                  {busy ? "Checking…" : "Check again"}
                </button>
              )}
            </div>
          </div>
          {!rows.length && <p className="rounded-2xl border border-dashed border-line-strong p-4 text-[13.5px] text-ink-2">{q.text ? "No IPO matches that search." : `No ${view === "closed" ? "recently closed" : view} IPOs match.`}</p>}
          {yours.length > 0 && <Group title="You applied" yours rows={yours} onOpen={setOpenId} />}
          {others.length > 0 && <Group title={yours.length ? "Others" : "You haven't applied for these"} rows={others} onOpen={setOpenId} />}
        </>
      )}
      <IpoDetail ipo={current} app={current ? myApplication(current, apps) : null} onClose={() => setOpenId(null)} onAdd={onAdd} onEdit={onEdit} />
    </div>
  );
}

function NoList({ busy, configured, failed, onAdd }: { busy: boolean; configured?: boolean; failed: string | null; onAdd: () => void }) {
  const add = <Button icon={<Plus className="h-4 w-4" />} onClick={onAdd}>Add an IPO yourself</Button>;
  if (busy) return <EmptyState icon={RefreshCw} title="Getting the latest IPOs…" />;
  if (!liveIposAvailable()) return <EmptyState icon={Rocket} title="Live IPOs need an account" body="Sign in to see open and upcoming IPOs. You can still note the ones you applied for." action={add} />;
  if (configured === false) return <EmptyState icon={Rocket} title="Live IPOs aren't connected yet" body="Add the Upstox token (UPSTOX_ANALYTICS_TOKEN) to this app's Supabase secrets, then check again." action={<Button onClick={() => void refreshIpos(true)}>Check again</Button>} />;
  return <EmptyState icon={TriangleAlert} title="Couldn't get the IPO list" body={failed ?? "The source sent nothing back."} action={<Button onClick={() => void refreshIpos(true)}>Try again</Button>} />;
}

function Group({ title, yours, rows, onOpen }: { title: string; yours?: boolean; rows: { ipo: LiveIpo; app: IpoApplication | null }[]; onOpen: (id: string) => void }) {
  return (
    <section className={cn("rounded-2xl bg-surface", yours ? "border-2 border-brand" : "border border-line")}>
      <h2 className="px-3 pb-1 pt-2.5 text-[13px] font-semibold sm:px-4">
        {title} <span className="num font-normal text-ink-3">{rows.length}</span>
      </h2>
      <ul className="divide-y divide-line">
        {rows.map(({ ipo, app }) => (
          <li key={ipo.id}>
            <IpoRow ipo={ipo} app={app} onOpen={() => onOpen(ipo.id)} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** ₹100 to ₹106, or null before the price is announced. */
function usePrice() {
  const { ctx } = useFinance();
  return (i: LiveIpo) => (i.priceMax == null ? null : i.priceMin != null && i.priceMin !== i.priceMax ? `${formatMoney(i.priceMin, ctx)} to ${formatMoney(i.priceMax, ctx)}` : formatMoney(i.priceMax, ctx));
}

function whenLine(i: LiveIpo, stage: Stage, today: string): string {
  if (stage === "upcoming") return i.openDate ? `Opens ${formatDate(i.openDate, "medium")}${i.closeDate ? `, closes ${formatDate(i.closeDate, "medium")}` : ""}` : "Dates not announced";
  if (stage === "open") return i.closeDate ? `Closes ${formatDate(i.closeDate, "medium")} (${relativeDays(today, i.closeDate)})` : "Open now";
  if (i.listingPrice != null && i.listingDate) return `Listed ${formatDate(i.listingDate, "medium")}`;
  return i.listingDate && i.listingDate >= today ? `Closed. Lists ${formatDate(i.listingDate, "medium")}` : i.closeDate ? `Closed ${formatDate(i.closeDate, "medium")}` : "Closed";
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span className="min-w-0">
      <span className="block text-[11.5px] text-ink-3">{label}</span>
      <span className="num block text-[14px] font-semibold">{children ?? <span className="font-normal text-ink-3">Not given</span>}</span>
    </span>
  );
}

function IpoRow({ ipo, app, onOpen }: { ipo: LiveIpo; app: IpoApplication | null; onOpen: () => void }) {
  const { ctx, today } = useFinance();
  const price = usePrice()(ipo);
  const stage = stageOf(ipo, today);
  const min = minInvestment(ipo);
  const right = ipo.listingPrice != null ? [formatMoney(ipo.listingPrice, ctx, { decimals: true }), "listed at"] : ipo.subscription != null ? [xTimes(ipo.subscription), "subscribed"] : null;
  return (
    <button type="button" onClick={onOpen} className="flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors hover:bg-surface-2 sm:px-4">
      <EntityIcon kind="stock" name={ipo.name} />
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-[14.5px] font-semibold leading-snug">{ipo.name}</span>
          {app && <MineTag app={app} />}
          <StageTag stage={stage} listed={ipo.status === "listed"} />
          <span className="rounded-full bg-surface-3 px-2 py-0.5 text-[11.5px] font-medium text-ink-2">{ipo.type === "sme" ? "SME" : "Mainboard"}</span>
        </span>
        <span className="num mt-0.5 block text-[12.5px] text-ink-3">
          {whenLine(ipo, stage, today)} · {price ?? "price not announced"}
          {min != null && ` · minimum ${formatMoney(min, ctx)}`}
        </span>
      </span>
      {right && (
        <span className="shrink-0 text-right">
          <span className="num block text-[14.5px] font-semibold">{right[0]}</span>
          <span className="block text-[11.5px] text-ink-3">{right[1]}</span>
        </span>
      )}
    </button>
  );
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
  const d = (x: string | null) => (x ? formatDate(x, "medium") : null);
  const min = minInvestment(ipo);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-1.5">
        {app && <MineTag app={app} />}
        <StageTag stage={stage} listed={ipo.status === "listed"} />
        <span className="rounded-full bg-surface-3 px-2 py-0.5 text-[11.5px] font-medium text-ink-2">{ipo.type === "sme" ? "SME" : "Mainboard"}</span>
        {ipo.industry && <span className="rounded-full bg-surface-3 px-2 py-0.5 text-[11.5px] font-medium text-ink-2">{ipo.industry}</span>}
      </div>
      <Yours ipo={ipo} app={app} stage={stage} onAdd={onAdd} onEdit={onEdit} />
      <Box title="The issue" sub={<SourceLine />}>
        <div className="grid grid-cols-2 gap-x-3 gap-y-4 sm:grid-cols-3">
          <Fact label="Price per share">{price(ipo)}</Fact>
          <Fact label="Shares in one lot">{ipo.lotSize?.toLocaleString("en-IN") ?? null}</Fact>
          <Fact label={`Minimum (${minLots(ipo)} lot${minLots(ipo) === 1 ? "" : "s"})`}>{min != null ? formatMoney(min, ctx) : null}</Fact>
          <Fact label="Issue size">{ipo.issueSize != null ? `₹${ipo.issueSize.toLocaleString("en-IN")} crore` : null}</Fact>
          <Fact label="Exchange">{ipo.exchange?.replace(/,\s*/g, ", ") ?? null}</Fact>
          <Fact label="Subscribed (all investors)">{ipo.subscription != null ? xTimes(ipo.subscription) : stage === "upcoming" ? "Not open" : null}</Fact>
          <Fact label="Opens">{d(ipo.openDate)}</Fact>
          <Fact label="Closes">{d(ipo.closeDate)}</Fact>
          <Fact label="Allotment">{d(ipo.allotmentDate)}</Fact>
          <Fact label="Refunds start">{d(ipo.refundDate)}</Fact>
          <Fact label={ipo.listingPrice != null ? "Listed on" : "Expected listing"}>{d(ipo.listingDate)}</Fact>
          {ipo.listingPrice != null && <Fact label="Listed at">{formatMoney(ipo.listingPrice, ctx, { decimals: true })}</Fact>}
        </div>
        {days.length > 1 && (
          <p className="num mt-4 text-[12.5px] text-ink-2">Subscribed day by day: {days.map(([day, t]) => `${formatDate(day, "short")} ${xTimes(t)}`).join(" · ")}</p>
        )}
        <p className="mt-4 border-t border-line pt-3 text-[12.5px] text-ink-3">Not available from our source: retail, NII and QIB subscription, the fresh issue and OFS split, and grey market premium.</p>
      </Box>
      {ipo.listingPrice == null && <WhatIf ipo={ipo} app={app} />}
      <Box title="Before you decide" sub="From the figures above only. This is not advice to buy or avoid.">
        <div className="grid gap-4 sm:grid-cols-2">
          <PointList icon={CircleCheck} cls="text-ok" title="In its favour" items={p.good} empty="Nothing stands out yet." />
          <PointList icon={TriangleAlert} cls="text-warn" title="Watch out for" items={p.watch} empty="Nothing stands out yet." />
        </div>
        <div className="mt-4 border-t border-line pt-4">
          <PointList icon={CircleHelp} cls="text-ink-3" title="Not checked here: look in the prospectus" items={p.unknown} empty="" />
        </div>
      </Box>
      <Box title="Documents and registrar">
        <div className="flex flex-col gap-2 text-[13.5px]">
          {ipo.rhpUrl && <Out href={ipo.rhpUrl}>Final prospectus (RHP)</Out>}
          {ipo.drhpUrl && <Out href={ipo.drhpUrl}>Draft prospectus (DRHP)</Out>}
          {!ipo.rhpUrl && !ipo.drhpUrl && <p className="text-ink-3">No prospectus link from the source yet.</p>}
          {ipo.registrar ? (
            <p className="text-ink-2">
              Registrar: {ipo.registrar.name}
              {ipo.registrar.phone && ` · ${ipo.registrar.phone}`}
              {ipo.registrar.email && ` · ${ipo.registrar.email}`}
            </p>
          ) : <p className="text-ink-3">Registrar not given yet.</p>}
          {ipo.registrar?.website && <Out href={ipo.registrar.website}>Registrar&apos;s website, for checking allotment</Out>}
        </div>
      </Box>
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
      <Box title="Did you apply for this?" sub={stage === "upcoming" ? "Bidding hasn't started. Come back and mark it once you have applied." : "Marking it here only keeps your record. It doesn't send an application."}>
        {stage === "upcoming" ? (
          <p className="text-[13.5px] text-ink-2">Not applied</p>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <Button
              variant="primary"
              icon={<BadgeCheck className="h-4 w-4" />}
              onClick={() => onAdd({ name: ipo.name, symbol: ipo.symbol, price: ipo.priceMax ?? undefined, lot_size: ipo.lotSize ?? undefined, lots: minLots(ipo), apply_date: ipo.closeDate && ipo.closeDate < today ? ipo.closeDate : today })}
            >
              Yes, I applied
            </Button>
            <span className="text-[13px] text-ink-3">Marked as not applied</span>
          </div>
        )}
      </Box>
    );
  const waiting = app.status === "applied" && ipo.allotmentDate && ipo.allotmentDate <= today;
  const canList = app.status === "allotted" && ipo.listingPrice != null;
  return (
    <Box title="Your application" yours>
      <div className="grid grid-cols-2 gap-x-3 gap-y-4 sm:grid-cols-4">
        <Fact label="Status">{IPO_STATUS_LABEL[app.status]}</Fact>
        <Fact label="Applied on">{formatDate(app.apply_date, "medium")}</Fact>
        <Fact label="Lots">{app.lots} × {app.lot_size.toLocaleString("en-IN")} shares</Fact>
        <Fact label="Amount">{formatMoney(ipoApplied(app), ctx)}</Fact>
        {app.allotted_shares > 0 && <Fact label="Shares you got">{app.allotted_shares.toLocaleString("en-IN")}</Fact>}
      </div>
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
  const least = minLots(ipo);
  const [lots, setLots] = useState(String(app?.lots ?? least));
  const [premium, setPremium] = useState("");
  const [flat, setFlat] = useState<number | null>(20);
  const price = app?.price ?? ipo.priceMax;
  const lot = ipo.lotSize ?? app?.lot_size ?? null;
  if (!price || !lot) return <Box title="What if it lists higher or lower?"><p className="text-[13.5px] text-ink-3">You can work this out once the price and lot size are announced.</p></Box>;
  const n = Math.max(0, Math.floor(Number(lots) || 0));
  const guess = premium.trim() === "" || !Number.isFinite(Number(premium)) ? null : Number(premium);
  const all = guess == null || n < 1 ? null : guessProfit(price, guess, n * lot, flat ?? 0);
  const small = guess == null || n <= least ? null : guessProfit(price, guess, least * lot, flat ?? 0);
  const m = (v: number) => formatMoney(v, ctx, { sign: true });
  return (
    <Box title="What if it lists higher or lower?" sub="Type your own guess for the change per share on listing day. No official source gives one.">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Field label="Lots">
          <NumberInput min={least} step={1} value={lots} onChange={(e) => setLots(e.target.value)} />
        </Field>
        <Field label="Your guess, ₹ per share" help="Use a minus for a fall, such as -10.">
          <NumberInput step="any" value={premium} onChange={(e) => setPremium(e.target.value)} placeholder="e.g. 12" inputMode="text" />
        </Field>
        <Field label="Broker and demat charges">
          <AmountInput value={flat} onChange={setFlat} currency={ctx.currency} locale={ctx.locale} ariaLabel="Broker and demat charges" />
        </Field>
      </div>
      <p className="num mt-3 text-[13.5px] text-ink-2">
        You put in <span className="font-semibold text-ink">{formatMoney(n * lot * price, ctx)}</span> for {(n * lot).toLocaleString("en-IN")} shares at {formatMoney(price, ctx, { decimals: !Number.isInteger(price) })}.
        {n < least && <span className="text-warn"> The smallest application is {least} lots.</span>}
      </p>
      {all && (
        <div className="mt-3 rounded-2xl border-2 border-dotted border-future bg-future-soft p-4 text-future-ink">
          <p className="text-[12.5px] font-semibold">Estimate from your guess</p>
          <div className="num mt-2 grid grid-cols-2 gap-x-3 gap-y-3 text-[14px] sm:grid-cols-4">
            <Est label="Listing price" value={formatMoney(all.listingPrice, ctx, { decimals: true })} />
            <Est label="Per share" value={`${formatMoney(all.perShare, ctx, { sign: true, decimals: true })} (${all.pct >= 0 ? "+" : ""}${formatPct(all.pct)})`} />
            <Est label="Before charges" value={m(all.gross)} />
            <Est label="After charges" value={m(all.net)} />
          </div>
          {small && <p className="num mt-3 text-[13px]">If you only get the smallest lot ({(least * lot).toLocaleString("en-IN")} shares): {m(small.net)} after charges.</p>}
        </div>
      )}
      <p className="mt-3 text-[12px] text-ink-3">Real listing prices can be very different, and you may get fewer shares or none. Charges include 0.1% securities tax and exchange fees on the sale. Income tax isn&apos;t included.</p>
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
