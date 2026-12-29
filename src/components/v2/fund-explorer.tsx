"use client";

/** Markets → Mutual funds: search every fund, compare a few, and try the SIP calculator. */
import { BadgeCheck, Ban, Calculator, Check, CircleHelp, CircleMinus, Flame, Plus, Scale, Search, SlidersHorizontal, Star, ThumbsUp } from "lucide-react";
import { useRouter } from "next/navigation";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { cn } from "@/lib/cn";
import { formatDate } from "@/lib/dates";
import { xirr } from "@/lib/engine/xirr";
import { useFinance } from "@/lib/finance";
import {
  NEW_QUERY, SORT_LABEL, VERDICT_WORD, categoriesIn, extremes, findFunds, returnsOf, terOf, type FundBook, type FundQuery, type FundRow, type FundSort, type Plan, type Verdict,
} from "@/lib/funds/analysis";
import { loadFunds, readCompare, toggleCompare, useCompare, useFunds, useManyNavs, useManyWeekly, useOwnedFunds } from "@/lib/funds/data";
import { lumpValue, pastValue, sipValue } from "@/lib/funds/metrics";
import { GROUP_LABEL, fundCategory, type FundGroup } from "@/lib/funds/names";
import { formatMoney } from "@/lib/money";
import { Button } from "../ui/button";
import { AmountInput, Field, NumberInput, Select } from "../ui/form";
import { Segmented, Skeleton } from "../ui/misc";
import { EntityIcon } from "./entity-icon";

const PAGE = 20;
export const pct = (n: number | null | undefined, digits = 1, sign = false) => (n == null ? "–" : `${sign && n > 0 ? "+" : ""}${n.toFixed(digits)}%`);
export const crore = (n: number | null | undefined) => (n == null ? "–" : `₹${n.toLocaleString("en-IN", { maximumFractionDigits: n < 100 ? 1 : 0 })} cr`);
export const signTone = (n: number | null | undefined) => (n == null || Math.abs(n) < 0.005 ? "text-ink" : n > 0 ? "text-ok" : "text-danger");
export const fundHref = (f: FundRow, plan: Plan) => `/trading/fund?id=${f.c}${plan === "regular" ? "&plan=regular" : ""}`;

const VERDICT_LOOK: Record<Verdict, { icon: typeof Star; cls: string }> = {
  strong: { icon: Star, cls: "bg-ok-soft text-ok" },
  worth: { icon: ThumbsUp, cls: "bg-brand-soft text-brand-strong" },
  average: { icon: CircleMinus, cls: "bg-surface-3 text-ink-2" },
  risky: { icon: Flame, cls: "bg-warn-soft text-warn" },
  research: { icon: CircleHelp, cls: "bg-surface-3 text-ink-2" },
};

export function VerdictTag({ verdict, className }: { verdict: Verdict; className?: string }) {
  const { icon: Icon, cls } = VERDICT_LOOK[verdict];
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11.5px] font-semibold", cls, className)}>
      <Icon className="h-3.5 w-3.5" aria-hidden />
      {VERDICT_WORD[verdict]}
    </span>
  );
}

export function OwnTag({ short }: { short?: boolean }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-brand px-2 py-0.5 text-[11.5px] font-semibold text-on-brand">
      <BadgeCheck className="h-3.5 w-3.5" aria-hidden />
      {short ? "Yours" : "You own this"}
    </span>
  );
}

export function CompareButton({ code, full }: { code: number; full?: boolean }) {
  const on = useCompare((s) => s.codes.includes(code));
  const press = () => {
    if (!toggleCompare(code)) toast.error("You can compare up to five funds. Remove one first.");
  };
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={full ? undefined : on ? "Remove from compare" : "Add to compare"}
      onClick={press}
      className={cn("inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl border text-[13px] font-medium", full ? "px-3.5" : "w-10 lg:h-9 lg:w-auto lg:px-2.5", on ? "border-brand bg-brand-soft text-brand-strong" : "border-line text-ink-2 hover:text-ink")}
    >
      {on ? <Check className="h-4 w-4" aria-hidden /> : <Plus className="h-4 w-4" aria-hidden />}
      <span className={cn(!full && "hidden lg:inline")}>{on ? "Comparing" : "Compare"}</span>
    </button>
  );
}

const at = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

export function FundSource({ book }: { book: FundBook }) {
  const old = Date.now() - Date.parse(book.list.at) > 5 * 864e5;
  return (
    <p className="text-[12px] text-ink-3">
      NAVs of {formatDate(book.list.day, "medium")}, collected {at(book.list.at)} from AMFI and mfapi.in.
      {old && <span className="text-warn"> This copy is more than five days old.</span>}
    </p>
  );
}

export function FundsUnavailable({ busy }: { busy: boolean }) {
  if (busy)
    return (
      <div className="flex flex-col gap-2" aria-label="Loading funds">
        {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-14" />)}
      </div>
    );
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-dashed border-line-strong p-4 text-[13.5px] text-ink-2">
      <span>The fund list couldn&apos;t load.</span>
      <Button size="sm" onClick={() => void loadFunds()}>Try again</Button>
    </div>
  );
}

type View = "find" | "compare" | "calc";

/** From the page's header, since your own funds come first and push the search down. */
export function focusFundSearch() {
  const box = document.getElementById("find-funds") ?? document.getElementById("explore-funds");
  box?.scrollIntoView({ block: "start" });
  box?.focus({ preventScroll: true });
}

export function FundExplorer() {
  const { book, busy, failed } = useFunds();
  const { ds } = useFinance();
  const owned = useOwnedFunds(book, ds.investments, ds.profile.preferences.livePrices?.codes);
  const [view, setView] = useState<View>("find");
  const picked = useCompare((s) => s.codes);
  // Typed before the list arrived: kept, and searched once it does.
  const [early, setEarly] = useState("");
  useEffect(readCompare, []);
  return (
    <section aria-labelledby="explore-funds" className="mt-2 flex flex-col gap-3 border-t border-line pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="explore-funds" className="scroll-mt-28 text-[16px] font-semibold">Explore funds</h2>
        <Segmented<View>
          size="sm"
          value={view}
          onChange={setView}
          options={[
            { id: "find", label: <span className="inline-flex items-center gap-1.5"><Search className="h-3.5 w-3.5" aria-hidden />Find</span> },
            { id: "compare", label: <span className="inline-flex items-center gap-1.5"><Scale className="h-3.5 w-3.5" aria-hidden />Compare{picked.length ? ` (${picked.length})` : ""}</span> },
            { id: "calc", label: <span className="inline-flex items-center gap-1.5"><Calculator className="h-3.5 w-3.5" aria-hidden />Calculator</span> },
          ]}
        />
      </div>
      {view === "calc" ? (
        <SipCalculator />
      ) : !book ? (
        <>
          {view === "find" && <SearchBox value={early} onChange={setEarly} />}
          <FundsUnavailable busy={busy || !failed} />
        </>
      ) : view === "find" ? (
        <Find start={early} book={book} owned={new Set(owned.keys())} onCompare={() => setView("compare")} />
      ) : (
        <Compare book={book} owned={new Set(owned.keys())} onFind={() => setView("find")} />
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Find
// ---------------------------------------------------------------------------

const ASKS: { id: string; label: string; note: string; q: Partial<FundQuery> }[] = [
  { id: "beat", label: "Beat their benchmark", note: "Ahead of their benchmark over both 3 and 5 years, the most consistent first.", q: { bench: 1, sort: "steady" } },
  { id: "behind", label: "Behind their benchmark", note: "Behind their benchmark over both 3 and 5 years, the biggest funds first.", q: { bench: -1, sort: "size" } },
  { id: "cheap", label: "Low-cost index funds", note: "Index funds, the lowest yearly cost first.", q: { cat: "index", sort: "cost" } },
  { id: "five", label: "For 5 years or so", note: "Large Cap funds: the steadier end of equity, the best overall score first. A rule of thumb, not advice for you.", q: { cat: "large", sort: "score" } },
  { id: "calm", label: "Smallest ups and downs", note: "Hybrid funds that swing the least.", q: { cat: "g:hybrid", sort: "vol" } },
];

const COLS = "lg:grid-cols-[minmax(0,1fr)_4.5rem_4.5rem_4.5rem_4.5rem_10.5rem_7rem]";

function SearchBox({ value, onChange, autoFocus }: { value: string; onChange: (v: string) => void; autoFocus?: boolean }) {
  return (
    <div className="relative lg:flex-1">
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" aria-hidden />
      <input id="find-funds" value={value} onChange={(e) => onChange(e.target.value)} autoFocus={autoFocus} placeholder="Search a fund, company or index" aria-label="Search mutual funds" className="h-11 w-full scroll-mt-28 rounded-xl border border-line bg-surface pl-9 pr-3 text-[15px] outline-none focus:border-future" />
    </div>
  );
}

function Find({ start, book, owned, onCompare }: { start: string; book: FundBook; owned: Set<number>; onCompare: () => void }) {
  const [q, setQ] = useState<FundQuery>({ ...NEW_QUERY, text: start });
  const [ask, setAsk] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const router = useRouter();
  const picked = useCompare((s) => s.codes);
  const slow = useDeferredValue(q);
  const rows = useMemo(() => findFunds(book, slow, owned), [book, slow, owned]);
  const cats = useMemo(() => categoriesIn(book), [book]);
  const set = (p: Partial<FundQuery>) => {
    setQ((x) => ({ ...x, ...p }));
    setLimit(PAGE);
  };
  const filters = [q.risk !== "all", q.maxTer, q.minSize, q.min3, q.min5, q.bench].filter(Boolean).length;
  const asked = ASKS.find((a) => a.id === ask);
  const pickAsk = (id: string) => {
    const a = ASKS.find((x) => x.id === id)!;
    const off = ask === id;
    setAsk(off ? null : id);
    setQ({ ...NEW_QUERY, plan: q.plan, ...(off ? {} : a.q) });
    setLimit(PAGE);
  };
  const groups = [...new Set(cats.map((c) => c.group))] as FundGroup[];
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex flex-col gap-2 lg:flex-row">
        <SearchBox value={q.text} onChange={(text) => set({ text })} autoFocus={!!start} />
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-[1fr_1fr_1fr_auto] lg:w-[41rem]">
          <Select className="max-sm:text-[13px]" aria-label="Kind of fund" value={q.cat} onChange={(e) => set({ cat: e.target.value })}>
            <option value="all">All kinds</option>
            {groups.map((g) => (
              <optgroup key={g} label={GROUP_LABEL[g]}>
                {g !== "other" && g !== "solution" && <option value={`g:${g}`}>All {GROUP_LABEL[g].toLowerCase()} funds</option>}
                {cats.filter((c) => c.group === g).map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
              </optgroup>
            ))}
          </Select>
          <Select className="max-sm:text-[13px]" aria-label="Yours or not" value={q.own} onChange={(e) => set({ own: e.target.value as FundQuery["own"] })}>
            <option value="all">Yours and others</option>
            <option value="yes">Funds you own</option>
            <option value="no">Funds you don&apos;t own</option>
          </Select>
          <Select className="max-sm:text-[13px]" aria-label="Sort by" value={q.sort} onChange={(e) => set({ sort: e.target.value as FundSort })}>
            {(Object.keys(SORT_LABEL) as FundSort[]).map((s) => <option key={s} value={s}>{SORT_LABEL[s]}</option>)}
          </Select>
          <Button className="h-11" aria-expanded={more} icon={<SlidersHorizontal className="h-4 w-4" />} onClick={() => setMore(!more)}>Filters{filters ? ` (${filters})` : ""}</Button>
        </div>
      </div>
      {more && (
        <div className="grid grid-cols-2 gap-2 rounded-2xl border border-line bg-surface p-3 sm:grid-cols-3 xl:grid-cols-7">
          <Pick label="Plan" value={q.plan} onChange={(v) => set({ plan: v as Plan })} options={[["direct", "Direct"], ["regular", "Regular"]]} />
          <Pick label="Risk label" value={q.risk} onChange={(v) => set({ risk: v })} options={[["all", "Any"], ...["Low", "Low to Moderate", "Moderate", "Moderately High", "High", "Very High"].map((r) => [r, r] as [string, string])]} />
          <Pick label="Yearly cost" value={String(q.maxTer)} onChange={(v) => set({ maxTer: +v })} options={[["0", "Any"], ["0.25", "Up to 0.25%"], ["0.5", "Up to 0.5%"], ["1", "Up to 1%"], ["1.5", "Up to 1.5%"]]} />
          <Pick label="Fund size" value={String(q.minSize)} onChange={(v) => set({ minSize: +v })} options={[["0", "Any"], ["500", "₹500 cr or more"], ["5000", "₹5,000 cr or more"], ["20000", "₹20,000 cr or more"]]} />
          <Pick label="3-year return" value={String(q.min3)} onChange={(v) => set({ min3: +v })} options={[["0", "Any"], ["8", "8% or more"], ["12", "12% or more"], ["15", "15% or more"], ["20", "20% or more"]]} />
          <Pick label="5-year return" value={String(q.min5)} onChange={(v) => set({ min5: +v })} options={[["0", "Any"], ["8", "8% or more"], ["12", "12% or more"], ["15", "15% or more"], ["20", "20% or more"]]} />
          <Pick label="Benchmark" value={String(q.bench)} onChange={(v) => set({ bench: +v as FundQuery["bench"] })} options={[["0", "Any"], ["1", "Beat it (3Y and 5Y)"], ["-1", "Behind it (3Y and 5Y)"]]} />
        </div>
      )}
      <div className="no-scrollbar -mx-4 flex gap-1.5 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:px-0" aria-label="Quick questions">
        {ASKS.map((a) => (
          <button key={a.id} type="button" aria-pressed={ask === a.id} onClick={() => pickAsk(a.id)} className={cn("h-9 shrink-0 rounded-full px-3 text-[12.5px] font-medium", ask === a.id ? "bg-inverse text-on-inverse" : "bg-surface-3/70 text-ink-2 hover:text-ink")}>
            {a.label}
          </button>
        ))}
      </div>
      {asked && <p className="text-[12.5px] text-ink-2">{asked.note}</p>}
      <p className="text-[12px] text-ink-3" aria-live="polite">
        {rows.length.toLocaleString("en-IN")} fund{rows.length === 1 ? "" : "s"} · {q.plan === "direct" ? "Direct" : "Regular"} plans · {SORT_LABEL[q.sort].toLowerCase()}
        {owned.size > 0 && q.own !== "no" && ", yours on top"}
      </p>

      {rows.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line-strong p-5 text-center text-[13.5px] text-ink-2">
          No fund matches. {q.own === "yes" && !owned.size ? "None of your funds has been matched yet: open yours and add its scheme code." : "Try a shorter name or fewer filters."}
          <div className="mt-3"><Button size="sm" onClick={() => { setQ(NEW_QUERY); setAsk(null); }}>Clear search and filters</Button></div>
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-line bg-surface">
          <div className={cn("hidden items-center gap-3 border-b border-line px-3 py-2 text-[11.5px] font-medium text-ink-3 lg:grid", COLS)}>
            <span>Fund</span>
            <span className="text-right">1Y</span>
            <span className="text-right">3Y a year</span>
            <span className="text-right">5Y a year</span>
            <span className="text-right">Cost</span>
            <span>Our view</span>
            <span />
          </div>
          <ul className="divide-y divide-line">
            {rows.slice(0, limit).map((f) => {
              const own = owned.has(f.c);
              const r = returnsOf(f, q.plan);
              const v = book.view(f, q.plan);
              return (
                <li key={f.c} className={cn("flex items-center gap-2 px-3 py-2 lg:grid lg:gap-3", COLS, own && "bg-brand-soft/60")}>
                  <button type="button" onClick={() => router.push(fundHref(f, q.plan))} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                    <EntityIcon kind="fund" name={f.n} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className="line-clamp-2 text-[14px] font-medium leading-snug lg:line-clamp-1">{f.n}</span>
                        {own && <OwnTag short />}
                      </span>
                      <span className="block truncate text-[12px] text-ink-3">{fundCategory(f.k).label}{f.r ? ` · ${f.r} risk` : ""}<span className="hidden sm:inline"> · {crore(f.au)}</span></span>
                      <span className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 lg:hidden">
                        <VerdictTag verdict={v.verdict} />
                        <span className="num text-[12px] text-ink-2">3Y <b className={signTone(r[1])}>{pct(r[1])}</b></span>
                        <span className="num text-[12px] text-ink-2">Cost {pct(terOf(f, q.plan), 2)}</span>
                      </span>
                    </span>
                  </button>
                  {[r[0], r[1], r[2]].map((x, i) => <span key={i} className={cn("num hidden text-right text-[13.5px] font-medium lg:block", signTone(x))}>{pct(x)}</span>)}
                  <span className="num hidden text-right text-[13.5px] lg:block">{pct(terOf(f, q.plan), 2)}</span>
                  <span className="hidden lg:block"><VerdictTag verdict={v.verdict} /></span>
                  <CompareButton code={f.c} />
                </li>
              );
            })}
          </ul>
          {rows.length > limit && (
            <div className="border-t border-line p-2 text-center">
              <Button size="sm" variant="ghost" onClick={() => setLimit(limit + PAGE)}>Show {Math.min(PAGE, rows.length - limit)} more</Button>
            </div>
          )}
        </div>
      )}
      <FundSource book={book} />
      <p className="text-[12px] text-ink-3">&quot;Our view&quot; follows fixed rules on past figures. It is not advice.</p>
      {picked.length > 0 && (
        <div className="sticky bottom-20 z-10 flex justify-center lg:bottom-4">
          <Button variant="primary" icon={<Scale className="h-4 w-4" />} onClick={onCompare}>Compare {picked.length} fund{picked.length === 1 ? "" : "s"}</Button>
        </div>
      )}
    </div>
  );
}

function Pick({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][] }) {
  return (
    <label className="flex min-w-0 flex-col gap-1 text-[12px] text-ink-3">
      {label}
      <Select className="max-sm:text-[13px]" value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map(([id, l]) => <option key={id} value={id}>{l}</option>)}
      </Select>
    </label>
  );
}

// ---------------------------------------------------------------------------
// Compare
// ---------------------------------------------------------------------------

function Compare({ book, owned, onFind }: { book: FundBook; owned: Set<number>; onFind: () => void }) {
  const codes = useCompare((s) => s.codes);
  const [plan, setPlan] = useState<Plan>("direct");
  const router = useRouter();
  const funds = codes.map((c) => book.find(c)).filter((f): f is FundRow => !!f);
  if (!funds.length)
    return (
      <div className="rounded-2xl border border-dashed border-line-strong p-6 text-center text-[13.5px] text-ink-2">
        Pick up to five funds with the Compare button, and they line up here side by side.
        <div className="mt-3"><Button size="sm" onClick={onFind}>Find funds</Button></div>
      </div>
    );
  const gap = (f: FundRow, i: number) => {
    const r = returnsOf(f, plan)[i];
    return r == null || f.rb[i] == null ? null : Math.round((r - f.rb[i]!) * 100) / 100;
  };
  type Row = { label: string; get: (f: FundRow) => number | null; show?: (n: number) => string; better?: "high" | "low" };
  const rows: Row[] = [
    { label: "1-year return", get: (f) => returnsOf(f, plan)[0], better: "high" },
    { label: "3-year return (a year)", get: (f) => returnsOf(f, plan)[1], better: "high" },
    { label: "5-year return (a year)", get: (f) => returnsOf(f, plan)[2], better: "high" },
    { label: "Against benchmark, 3 years", get: (f) => gap(f, 1), show: (n) => pct(n, 1, true), better: "high" },
    { label: "Against benchmark, 5 years", get: (f) => gap(f, 2), show: (n) => pct(n, 1, true), better: "high" },
    { label: "Yearly cost", get: (f) => terOf(f, plan), show: (n) => pct(n, 2), better: "low" },
    { label: "Fund size", get: (f) => f.au, show: crore },
    { label: "Sharpe ratio", get: (f) => f.m?.sharpe ?? null, show: (n) => n.toFixed(2), better: "high" },
    { label: "Sortino ratio", get: (f) => f.m?.sortino ?? null, show: (n) => n.toFixed(2), better: "high" },
    { label: "Ups and downs (std. deviation)", get: (f) => f.m?.vol ?? null, better: "low" },
    { label: "Biggest fall in 5 years", get: (f) => f.m?.fall?.pct ?? null, better: "high" },
    { label: "Beat the middle fund of its kind", get: (f) => (f.bt == null ? null : f.bt * 100), show: (n) => `${Math.round(n)}% of the time`, better: "high" },
    ...(funds.some((f) => f.ms) ? ([
      { label: "In large companies", get: (f) => f.ms?.large ?? null },
      { label: "In mid-size companies", get: (f) => f.ms?.mid ?? null },
      { label: "In small companies", get: (f) => f.ms?.small ?? null },
    ] as Row[]) : []),
  ];
  const mixed = new Set(funds.map((f) => f.k)).size > 1;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Segmented<Plan> size="sm" value={plan} onChange={setPlan} options={[{ id: "direct", label: "Direct" }, { id: "regular", label: "Regular" }]} />
        <Button size="sm" icon={<Plus className="h-4 w-4" />} onClick={onFind}>Add a fund</Button>
      </div>
      {mixed && <p className="text-[12.5px] text-ink-2">These are different kinds of fund, so a higher return may only mean more risk.</p>}
      <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
        <table className="w-full border-collapse text-[13px]">
          <thead>
            <tr className="align-top">
              <th scope="col" className="sticky left-0 z-[1] w-32 min-w-32 bg-surface p-3 text-left text-[12px] font-medium text-ink-3 sm:w-52">Best and weakest are marked</th>
              {funds.map((f) => (
                <th key={f.c} scope="col" className="min-w-36 border-l border-line p-3 text-left font-normal">
                  <button type="button" onClick={() => router.push(fundHref(f, plan))} className="text-left text-[13.5px] font-semibold leading-snug hover:underline">{f.n}</button>
                  <span className="mt-1.5 flex flex-wrap items-center gap-1">
                    {owned.has(f.c) && <OwnTag short />}
                    <VerdictTag verdict={book.view(f, plan).verdict} />
                  </span>
                  <span className="mt-1 block text-[12px] text-ink-3">{fundCategory(f.k).label}{f.r ? ` · ${f.r} risk` : ""}</span>
                  <button type="button" onClick={() => toggleCompare(f.c)} className="mt-1 text-[12px] text-ink-3 underline hover:text-ink">Remove</button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const vals = funds.map(r.get);
              const marks = r.better ? extremes(vals, r.better) : vals.map(() => null);
              return (
                <tr key={r.label} className="border-t border-line">
                  <th scope="row" className="sticky left-0 z-[1] bg-surface p-3 text-left font-normal text-ink-2">{r.label}</th>
                  {vals.map((v, i) => (
                    <td key={funds[i].c} className="num border-l border-line p-3 font-medium">
                      {v == null ? "–" : (r.show ?? ((n: number) => pct(n)))(v)}
                      {marks[i] === "best" && <span className="ml-1.5 inline-flex items-center gap-0.5 text-[11.5px] font-semibold text-ok"><Check className="h-3 w-3" aria-hidden />Best</span>}
                      {marks[i] === "weak" && <span className="ml-1.5 inline-flex items-center gap-0.5 text-[11.5px] font-semibold text-warn"><Ban className="h-3 w-3" aria-hidden />Weakest</span>}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <SamePlan book={book} funds={funds} plan={plan} />
      <p className="text-[12px] text-ink-3">A dash means the figure isn&apos;t published, or the fund is too young. Fund managers&apos; names and full holdings aren&apos;t in AMFI&apos;s data, so tenure and overlap can&apos;t be compared here.</p>
      <FundSource book={book} />
    </div>
  );
}

const YEARS = [1, 3, 5, 10];

/** The same SIP or lump sum in each fund, on real past NAVs. */
function SamePlan({ book, funds, plan }: { book: FundBook; funds: FundRow[]; plan: Plan }) {
  const { ctx } = useFinance();
  const [kind, setKind] = useState<"sip" | "lump">("sip");
  const [amount, setAmount] = useState<number | null>(5000);
  const [years, setYears] = useState(3);
  const codes = funds.map((f) => (plan === "direct" ? f.dc : f.rc) ?? f.c);
  const live = useManyNavs(codes);
  const saved = useManyWeekly(codes, book.list);
  const { data, failed, retry } = live;
  const rows = funds.map((f, i) => {
    const pts = data?.[codes[i]] ?? saved.data?.[codes[i]];
    const got = pts && amount ? pastValue(pts, kind, amount, years * 12) : null;
    return { f, got, state: got ? "ok" : !data && !(pts && years <= 3) ? "loading" : !pts ? "failed" : "young" };
  });
  return (
    <section className="rounded-2xl border border-line bg-surface p-3 sm:p-4">
      <h3 className="text-[15px] font-semibold">If you had put the same money in each</h3>
      <p className="text-[12.5px] text-ink-3">What really happened, from past NAVs. The next few years can be very different.</p>
      <div className="mt-3 grid grid-cols-2 gap-2 items-start sm:grid-cols-[1fr_12rem_10rem]">
        <Segmented className="col-span-2 justify-self-start sm:col-span-1" value={kind} onChange={setKind} options={[{ id: "sip", label: "Monthly SIP" }, { id: "lump", label: "One time" }]} />
        <AmountInput value={amount} onChange={setAmount} ariaLabel={kind === "sip" ? "Monthly amount" : "Amount"} />
        <Select value={years} onChange={(e) => setYears(+e.target.value)} aria-label="For how long">{YEARS.map((y) => <option key={y} value={y}>Last {y} year{y === 1 ? "" : "s"}</option>)}</Select>
      </div>
      <ul className="mt-2 divide-y divide-line">
        {rows.map(({ f, got, state }) => {
          const rate = got && (kind === "sip" ? xirr(got.flows) : (Math.pow(got.value / got.invested, 1 / years) - 1) * 100);
          return (
            <li key={f.c} className="flex items-center justify-between gap-3 py-2.5 text-[13.5px]">
              <span className="min-w-0 font-medium leading-snug">{f.n}</span>
              {got ? (
                <span className="num shrink-0 text-right">
                  <span className="block font-semibold">{formatMoney(got.value, ctx)}</span>
                  <span className={cn("block text-[12px]", signTone(got.value - got.invested))}>{formatMoney(got.value - got.invested, ctx, { sign: true })}{rate != null ? ` · ${pct(rate)} a year` : ""}</span>
                </span>
              ) : (
                <span className="shrink-0 text-[12.5px] text-ink-3">{state === "loading" ? "Loading NAVs…" : state === "failed" ? "NAVs didn't load" : !amount ? "Enter an amount" : `Younger than ${years} year${years === 1 ? "" : "s"}`}</span>
              )}
            </li>
          );
        })}
      </ul>
      {rows.some((r) => r.got) && <p className="num pt-1 text-[12.5px] text-ink-2">Money put in: {formatMoney(rows.find((r) => r.got)!.got!.invested, ctx)}</p>}
      {(failed || (data && Object.values(data).some((x) => !x))) && <Button size="sm" onClick={retry}>Try again</Button>}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Calculator
// ---------------------------------------------------------------------------

export function SipCalculator() {
  const { ctx } = useFinance();
  const [kind, setKind] = useState<"sip" | "lump">("sip");
  const [amount, setAmount] = useState<number | null>(5000);
  const [years, setYears] = useState("10");
  const [rate, setRate] = useState("10");
  const y = Math.min(50, Number(years) || 0);
  const r = Math.max(-50, Math.min(50, Number(rate) || 0));
  const months = Math.round(y * 12);
  const put = kind === "sip" ? (amount ?? 0) * months : (amount ?? 0);
  const at = (x: number) => (kind === "sip" ? sipValue(amount ?? 0, months, x) : lumpValue(amount ?? 0, months, x));
  const end = at(r);
  const m = (n: number) => formatMoney(n, ctx);
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <section className="rounded-2xl border border-line bg-surface p-4">
        <Segmented value={kind} onChange={setKind} options={[{ id: "sip", label: "Monthly SIP" }, { id: "lump", label: "One time" }]} />
        <div className="mt-3 grid grid-cols-2 gap-3">
          <Field label={kind === "sip" ? "Each month" : "Amount"} className="col-span-2"><AmountInput value={amount} onChange={setAmount} /></Field>
          <Field label="For how many years"><NumberInput value={years} min={0} max={50} onChange={(e) => setYears(e.target.value)} /></Field>
          <Field label="Return you expect, % a year"><NumberInput value={rate} min={-50} max={50} step="0.5" onChange={(e) => setRate(e.target.value)} /></Field>
        </div>
      </section>
      <section className="rounded-2xl border border-dotted border-future bg-surface p-4" aria-live="polite">
        <p className="text-[12.5px] font-semibold text-future-ink">Made-up projection, not a past or promised return</p>
        <p className="num mt-2 text-[28px] font-semibold leading-tight"><span className="projected">{m(end)}</span></p>
        <p className="text-[12.5px] text-ink-3">after {y} year{y === 1 ? "" : "s"}, if it earned {pct(r)} every year</p>
        <dl className="num mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 text-[13.5px]">
          <dt className="text-ink-2">You put in</dt><dd className="text-right font-medium">{m(put)}</dd>
          <dt className="text-ink-2">Estimated gain</dt><dd className="text-right font-medium"><span className="projected">{formatMoney(end - put, ctx, { sign: true })}</span></dd>
          <dt className="text-ink-2">If it earns {pct(r - 4)}</dt><dd className="text-right font-medium"><span className="projected">{m(at(r - 4))}</span></dd>
          <dt className="text-ink-2">If it earns {pct(r + 2)}</dt><dd className="text-right font-medium"><span className="projected">{m(at(r + 2))}</span></dd>
        </dl>
        <p className="mt-3 text-[12px] text-ink-3">Before tax and exit load. Real returns jump around from year to year.</p>
      </section>
    </div>
  );
}
