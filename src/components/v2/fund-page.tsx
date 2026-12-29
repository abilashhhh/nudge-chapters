"use client";

/** One mutual fund: do you own it, what the figures say, its past, its costs. */
import { ChevronRight, CircleAlert, CircleCheck, ExternalLink, Plus, Search } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { cn } from "@/lib/cn";
import { formatDate, formatMonth } from "@/lib/dates";
import { useFinance } from "@/lib/finance";
import { returnsOf, terOf, type FundBook, type FundRow, type Plan } from "@/lib/funds/analysis";
import { readCompare, useFundDetails, useFunds, useNavs, useOwnedFunds, weeklyPoints } from "@/lib/funds/data";
import { changeOver, evenSplits, fundPast, monthsBefore } from "@/lib/funds/metrics";
import { fundCategory, planOf } from "@/lib/funds/names";
import { formatMoney } from "@/lib/money";
import type { Investment } from "@/lib/types";
import { useUI } from "@/lib/ui";
import { Money } from "../money";
import { Button } from "../ui/button";
import { EmptyState, KV, Progress, Segmented, Skeleton } from "../ui/misc";
import { EntityIcon } from "./entity-icon";
import { CompareButton, FundSource, FundsUnavailable, OwnTag, VerdictTag, crore, pct, signTone } from "./fund-explorer";
import { V2PageHeader } from "./ui";

const nav = (n: number | null | undefined) => (n == null ? "–" : `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`);

function Box({ title, sub, children, className }: { title: string; sub?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn("min-w-0 rounded-2xl border border-line bg-surface p-4", className)}>
      <h2 className="text-[15px] font-semibold">{title}</h2>
      {sub && <p className="mt-0.5 text-[12.5px] text-ink-3">{sub}</p>}
      <div className="mt-2">{children}</div>
    </section>
  );
}

export function FundPageScreen() {
  const params = useSearchParams();
  const { book, busy, failed } = useFunds();
  const { ds } = useFinance();
  const owned = useOwnedFunds(book, ds.investments, ds.profile.preferences.livePrices?.codes);
  useEffect(readCompare, []);
  const f = book?.find(params.get("id")) ?? null;
  if (!book) return (<><V2PageHeader title="Mutual fund" /><FundsUnavailable busy={busy || !failed} /></>);
  if (!f)
    return (
      <>
        <V2PageHeader title="Mutual fund" />
        <EmptyState icon={Search} title="Fund not found" body="It may have been closed or merged into another fund." action={<Link href="/trading?tab=funds" className="underline">Back to mutual funds</Link>} />
      </>
    );
  const plan: Plan = f.dc == null ? "regular" : f.rc == null ? "direct" : params.get("plan") === "regular" ? "regular" : "direct";
  return <FundView key={f.c} book={book} f={f} plan={plan} mine={owned.get(f.c) ?? []} />;
}

function FundView({ book, f, plan, mine }: { book: FundBook; f: FundRow; plan: Plan; mine: Investment[] }) {
  const router = useRouter();
  const v = book.view(f, plan);
  const code = (plan === "direct" ? f.dc : f.rc) ?? f.c;
  const c = fundCategory(f.k);
  const index = book.tracksIndex(f);
  const navs = useFundNavs(book, f, code);
  const price = f.nv[plan === "direct" ? 0 : 1] ?? f.nv[0] ?? f.nv[1];
  const setPlan = (p: Plan) => router.replace(`/trading/fund?id=${f.c}${p === "regular" ? "&plan=regular" : ""}`, { scroll: false });
  const add = () => useUI.getState().openEditor("investment", undefined, { type: "mutual_fund", name: `${f.n}${f.dc && f.rc ? (plan === "direct" ? " Direct Growth" : " Regular Growth") : ""}`, identifier: String(code), current_price: price ?? undefined });
  return (
    <>
      <V2PageHeader
        title="Mutual fund"
        shortTitle="Fund"
        actions={<CompareButton code={f.c} full />}
      />
      <div className="flex flex-col gap-3">
        <section className="rounded-2xl border border-line bg-surface p-4">
          <div className="flex items-start gap-3">
            <EntityIcon kind="fund" name={f.n} />
            <div className="min-w-0 flex-1">
              <h1 className="text-[18px] font-semibold leading-snug lg:text-[20px]">{f.n}</h1>
              <p className="mb-2 text-[12.5px] text-ink-3">{f.a} · {c.label}{f.r ? ` · ${f.r} risk` : ""}</p>
              {f.dc && f.rc ? <Segmented<Plan> size="sm" value={plan} onChange={setPlan} options={[{ id: "direct", label: "Direct" }, { id: "regular", label: "Regular" }]} /> : null}
            </div>
            <div className="num shrink-0 text-right">
              <p className="text-[17px] font-semibold">{nav(price)}</p>
              <p className="text-[12px] text-ink-3">NAV, {formatDate(f.d, "short")}</p>
            </div>
          </div>
          <Mine f={f} mine={mine} onAdd={add} />
        </section>

        <div className="grid gap-3 lg:grid-cols-2 lg:items-start">
          <div className="flex min-w-0 flex-col gap-3">
          <section className="min-w-0 rounded-2xl border border-line bg-surface p-4">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[15px] font-semibold">Our view</h2>
              <VerdictTag verdict={v.verdict} />
              {v.points != null && <span className="num text-[12.5px] text-ink-3">{v.points} out of 100</span>}
            </div>
            <p className="mt-1.5 text-[13.5px] text-ink-2">{v.why}</p>
            <p className="mt-1.5 text-[13px] text-ink-2"><b className="font-semibold text-ink">Usually suits:</b> {v.horizon}.</p>
            <details className="mt-2 text-[13px]">
              <summary className="cursor-pointer select-none font-medium text-ink-2">How this was worked out</summary>
              <ul className="mt-2 flex flex-col gap-2.5">
                {v.checks.map((k) => (
                  <li key={k.id}>
                    <p className="flex justify-between gap-2"><span className="font-medium">{k.label}</span><span className="num text-ink-3">{k.score == null ? "Not scored" : `${Math.round(k.score * 100)} of 100`}, weight {k.weight}</span></p>
                    {k.score != null && <Progress value={k.score} tone={k.score < 0.33 ? "warn" : "brand"} label={k.label} />}
                    <p className="text-[12.5px] text-ink-3">{k.says}.</p>
                  </li>
                ))}
              </ul>
            </details>
            <p className="mt-2 text-[12px] text-ink-3">Fixed rules applied to past figures. Not advice for you, and no promise about the future.</p>
          </section>
          <section className="grid min-w-0 gap-3 rounded-2xl border border-line bg-surface p-4 sm:grid-cols-2">
            <Points title="Pros" list={v.pros} good />
            <Points title="Cons" list={v.cons} />
          </section>
          <NavChart navs={navs} />
          <Risk book={book} f={f} plan={plan} index={index} />
          </div>
          <div className="flex min-w-0 flex-col gap-3">
            <Returns book={book} f={f} plan={plan} index={index} navs={navs} />
            <Facts book={book} f={f} plan={plan} code={code} />
          </div>
        </div>
        <FundSource book={book} />
      </div>
    </>
  );
}

function Mine({ f, mine, onAdd }: { f: FundRow; mine: Investment[]; onAdd: () => void }) {
  const { positions } = useFinance();
  if (!mine.length)
    return (
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface-2 px-3 py-2">
        <span className="text-[13px] text-ink-2">You don&apos;t own this fund.</span>
        <Button size="sm" icon={<Plus className="h-4 w-4" />} onClick={onAdd}>I own this, add it</Button>
      </div>
    );
  return (
    <ul className="mt-3 flex flex-col gap-2" aria-label={`Your holdings of ${f.n}`}>
      {mine.map((i) => {
        const p = positions.investments.get(i.id);
        if (!p) return null;
        return (
          <li key={i.id}>
            <Link href={`/my-money/holding?id=${i.id}`} className="flex items-center gap-3 rounded-xl bg-brand-soft px-3 py-2.5">
              <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
                <OwnTag />
                {p.units != null && <span className="num text-ink-2">{p.units.toLocaleString("en-IN", { maximumFractionDigits: 3 })} units</span>}
                <span className="num text-ink-2">Worth <b className="text-ink"><Money value={p.value} /></b></span>
                <span className="num text-ink-2">{p.gain >= 0 ? "Profit" : "Loss"} <Money value={p.gain} sign tone="pl" /> ({pct(p.gainPct, 1, true)})</span>
                {i.sip_active && i.sip_amount > 0 && <span className="num text-ink-2">SIP <Money value={i.sip_amount} /></span>}
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-ink-3" aria-hidden />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function Points({ title, list, good }: { title: string; list: string[]; good?: boolean }) {
  const Icon = good ? CircleCheck : CircleAlert;
  return (
    <div className="min-w-0">
      <h2 className="text-[15px] font-semibold">{title}</h2>
      {list.length ? (
        <ul className="mt-2 flex flex-col gap-2">
          {list.map((t) => (
            <li key={t} className="flex gap-2 text-[13px] leading-snug text-ink-2">
              <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", good ? "text-ok" : "text-warn")} aria-hidden />
              <span className="min-w-0">{t}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-[13px] text-ink-3">{good ? "Nothing in its figures stands out as better than similar funds." : "Nothing in its figures stands out as worse than similar funds."}</p>
      )}
    </div>
  );
}

const RANGES = [{ id: "12", label: "1Y" }, { id: "36", label: "3Y" }, { id: "60", label: "5Y" }, { id: "0", label: "All" }];
const tick = { fill: "var(--ink-3)", fontSize: 11.5 };

type FundNavs = ReturnType<typeof useFundNavs>;

/** Our weekly copy (of the main plan) shows at once; the live daily NAVs take over when they arrive. */
function useFundNavs(book: FundBook, f: FundRow, code: number) {
  const { data, failed, retry } = useNavs(code);
  const own = useFundDetails(f.c, book.list.shards);
  const pts = useMemo(() => {
    const raw = data ?? (code === f.c ? weeklyPoints(own.data, book.list.weeks) : null);
    return raw && evenSplits(raw);
  }, [data, own.data, code, f.c, book]);
  return { data, pts, failed, retry };
}

function NavChart({ navs: { data, pts, failed, retry } }: { navs: FundNavs }) {
  const [range, setRange] = useState("36");
  const shown = pts && range !== "0" ? pts.filter(([d]) => d >= monthsBefore(pts.at(-1)![0], +range)) : pts;
  const step = shown ? Math.max(1, Math.ceil(shown.length / 320)) : 1;
  const line = shown?.filter((_, i) => i % step === 0 || i === shown.length - 1).map(([date, v]) => ({ date, v }));
  return (
    <Box title="NAV over time" sub={data ? `Daily NAVs since ${formatDate(data[0][0], "medium")}, read live from mfapi.in` : pts ? `Weekly NAVs from our saved copy${failed ? ". The live daily ones didn't load" : ", daily ones are loading"}` : "Read live from mfapi.in"}>
      <Segmented size="sm" value={range} onChange={setRange} options={RANGES} />
      <div className="mt-2 h-56">
        {line ? (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={line} margin={{ top: 6, right: 4, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="fundfill" x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0%" stopColor="var(--chart-actual)" stopOpacity={0.28} />
                  <stop offset="100%" stopColor="var(--chart-actual)" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
              <XAxis dataKey="date" tickFormatter={(d) => formatMonth(String(d).slice(0, 7))} tick={tick} tickLine={false} axisLine={{ stroke: "var(--line)" }} minTickGap={48} />
              <YAxis tick={tick} tickLine={false} axisLine={false} width={48} domain={["auto", "auto"]} tickFormatter={(v) => (v >= 1000 ? `${(v / 1000).toFixed(1)}k` : v >= 100 ? String(Math.round(v)) : Number(v).toFixed(1))} />
              <Tooltip content={({ active, payload }) => (active && payload?.[0] ? (
                <div className="rounded-xl border border-line bg-surface px-3 py-2 text-[12.5px] shadow-panel"><p className="text-ink-3">{formatDate(String(payload[0].payload.date), "long")}</p><p className="num font-semibold">{nav(Number(payload[0].value))}</p></div>
              ) : null)} />
              <Area type="monotone" dataKey="v" stroke="var(--chart-actual)" strokeWidth={2} fill="url(#fundfill)" isAnimationActive={false} />
            </AreaChart>
          </ResponsiveContainer>
        ) : failed ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-[13.5px] text-ink-2">The NAV history didn&apos;t load.<Button size="sm" onClick={retry}>Try again</Button></div>
        ) : (
          <Skeleton className="h-full" />
        )}
      </div>
    </Box>
  );
}

function Returns({ book, f, plan, index, navs: { data, pts } }: { book: FundBook; f: FundRow; plan: Plan; index: boolean; navs: FundNavs }) {
  const st = book.categoryStats(f.k, plan);
  const c = fundCategory(f.k);
  const mine = returnsOf(f, plan);
  const short = [1, 3, 6].map((n) => (pts ? changeOver(pts, n) : null));
  const past = useMemo(() => (data ? fundPast(evenSplits(data)) : null), [data]);
  const rows: { label: string; me: number | null; bench?: number | null; cat?: number | null }[] = [
    { label: "1 month", me: short[0] },
    { label: "3 months", me: short[1] },
    { label: "6 months", me: short[2] },
    { label: "1 year", me: mine[0], bench: f.rb[0], cat: st.y1 },
    { label: "3 years, a year", me: mine[1], bench: f.rb[1], cat: st.y3 },
    { label: "5 years, a year", me: mine[2], bench: f.rb[2], cat: st.y5 },
    { label: "10 years, a year", me: mine[3], bench: f.rb[3] },
  ];
  return (
    <Box title="Past returns" sub={index ? "Next to the index it follows" : `Next to its benchmark and the average ${c.label} fund`}>
      <table className="num w-full text-[13px]">
        <thead>
          <tr className="text-[11.5px] text-ink-3">
            <th className="pb-1 text-left font-medium">Over</th>
            <th className="pb-1 text-right font-medium">This fund</th>
            <th className="pb-1 text-right font-medium">{index ? "Index" : "Benchmark"}</th>
            {c.peers && <th className="pb-1 text-right font-medium">Average</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label} className="border-t border-line">
              <td className="py-1.5 text-ink-2">{r.label}</td>
              <td className={cn("py-1.5 text-right font-semibold", signTone(r.me))}>{pct(r.me)}</td>
              <td className="py-1.5 text-right">{pct(r.bench)}</td>
              {c.peers && <td className="py-1.5 text-right">{pct(r.cat)}</td>}
            </tr>
          ))}
          <tr className="border-t border-line">
            <td className="py-1.5 text-ink-2">{past ? `Since ${formatMonth(past.since.slice(0, 7))}${past.young ? "" : ", a year"}` : "Since it began"}</td>
            <td className={cn("py-1.5 text-right font-semibold", signTone(past?.all))}>{pct(past?.all)}</td>
            <td className="py-1.5 text-right">–</td>
            {c.peers && <td className="py-1.5 text-right">–</td>}
          </tr>
        </tbody>
      </table>
      <p className="mt-2 text-[12px] text-ink-3">{f.b ? `Benchmark: ${f.b}. ` : ""}Up to 6 months is the total change; from 3 years on it is the return a year.</p>
      {past?.roll1 && (
        <div className="mt-3 border-t border-line pt-2">
          <p className="text-[13px] font-semibold">If you had started in any month</p>
          <p className="text-[12.5px] text-ink-2">Any one year (last four years checked): {pct(past.roll1.avg)} on average, worst {pct(past.roll1.min)}, best {pct(past.roll1.max)}. It lost money {Math.round(past.roll1.lossShare * 100)}% of the time.</p>
          {past.roll3 && <p className="mt-1 text-[12.5px] text-ink-2">Any three years: {pct(past.roll3.avg)} a year on average, worst {pct(past.roll3.min)}, best {pct(past.roll3.max)}.</p>}
        </div>
      )}
    </Box>
  );
}

function Risk({ book, f, plan, index }: { book: FundBook; f: FundRow; plan: Plan; index: boolean }) {
  const st = book.categoryStats(f.k, plan);
  const c = fundCategory(f.k);
  const m = f.m;
  const vs = (n: number | null, show: (n: number) => string) => (c.peers && n != null ? <span className="ml-1 text-[12px] font-normal text-ink-3">(middle {show(n)})</span> : null);
  const idx = plan === "direct" ? 0 : 1;
  return (
    <Box title="Risk and steadiness" sub={m?.riskYears ? `From ${m.riskYears >= 3 ? "three years" : `${m.riskYears.toFixed(1)} years`} of weekly NAVs${f.dc && plan === "regular" ? " of the Direct plan" : ""}` : "Too young for risk figures"}>
      <KV k="Ups and downs a year (std. deviation)" v={<>{pct(m?.vol)}{vs(st.vol, (n) => pct(n))}</>} />
      <KV k="Return for risk (Sharpe ratio)" v={<>{m?.sharpe?.toFixed(2) ?? "–"}{vs(st.sharpe, (n) => n.toFixed(2))}</>} />
      <KV k="Same, counting only falls (Sortino)" v={m?.sortino?.toFixed(2) ?? "–"} />
      <KV k="Biggest fall in five years" v={m?.fall ? <>{pct(m.fall.pct)}<span className="block text-[12px] font-normal text-ink-3">{formatDate(m.fall.from, "medium")} to {formatDate(m.fall.to, "medium")}</span></> : "–"} />
      {f.bt != null && <KV k={`Beat the middle ${c.label} fund`} v={`${Math.round(f.bt * 100)}% of the time`} />}
      {index && <KV k="Tracking error (lower is better)" v={pct(f.te?.[idx] ?? f.te?.[0] ?? f.te?.[1], 2)} />}
      {index && <KV k="Gap from its index, 1 and 3 years" v={`${pct(f.td?.[0] == null ? null : Math.abs(f.td[0]), 2)} and ${pct(f.td?.[1] == null ? null : Math.abs(f.td[1]), 2)}`} />}
      {book.list.riskFree != null && <p className="mt-2 text-[12px] text-ink-3">Sharpe and Sortino count what it earned above {pct(book.list.riskFree)} a year, which is what overnight funds returned over three years.</p>}
    </Box>
  );
}

function Facts({ book, f, plan, code }: { book: FundBook; f: FundRow; plan: Plan; code: number }) {
  const { data, failed, retry } = useFundDetails(f.c, book.list.shards);
  const { ctx } = useFinance();
  const info = data?.info ?? null;
  const min = info?.min && /^\d+(\.\d+)?$/.test(info.min.trim()) ? formatMoney(Number(info.min), ctx) : info?.min;
  const wait = data === null && !failed ? "Loading…" : "Not published";
  const ms = f.ms;
  return (
    <Box title="Facts and costs">
      <KV k="Yearly cost (expense ratio)" v={<>{pct(terOf(f, plan), 2)}{f.ter[0] != null && f.ter[1] != null && f.dc && f.rc && <span className="block text-[12px] font-normal text-ink-3">Direct {pct(f.ter[0], 2)}, Regular {pct(f.ter[1], 2)}</span>}</>} />
      <KV k="Fund size" v={<>{crore(f.au)}{f.ag != null && <span className="block text-[12px] font-normal text-ink-3">{f.ag >= 0 ? "Grew" : "Shrank"} {pct(Math.abs(f.ag), 0)} in a year (quarterly averages)</span>}</>} />
      <KV k="Started" v={info?.launch ? formatDate(info.launch, "medium") : wait} />
      {info?.load && info.load.length > 40 ? (
        <div className="py-1.5"><p className="text-[14px] text-ink-2">Exit load</p><p className="whitespace-pre-line text-[13px]">{info.load.replace(/([a-z])\.(?=[A-Z0-9])/g, "$1.\n")}</p></div>
      ) : (
        <KV k="Exit load" v={info?.load ?? wait} />
      )}
      <KV k="Smallest one-time investment" v={<span className="whitespace-pre-line text-[13px]">{min ?? wait}</span>} />
      {ms && (ms.large != null || ms.small != null) && <KV k="Company sizes" v={<span className="text-[13px]">Large {pct(ms.large)}, mid {pct(ms.mid)}, small {pct(ms.small)}, cash {pct(ms.cash)}</span>} />}
      {ms?.turn != null && <KV k="Portfolio turnover in a year" v={pct(ms.turn * 100, 0)} />}
      {ms?.pe != null && <KV k="P/E of its shares" v={<>{ms.pe.toFixed(1)}{ms.bpe != null && <span className="ml-1 text-[12px] font-normal text-ink-3">(benchmark {ms.bpe.toFixed(1)})</span>}</>} />}
      <KV k="Fund manager, minimum SIP, holdings" v={<span className="text-[13px] font-normal text-ink-3">Not in AMFI&apos;s data{info?.site && <a href={info.site} target="_blank" rel="noreferrer" className="ml-1 inline-flex items-center gap-1 text-ink underline">see {f.a}<ExternalLink className="h-3 w-3" aria-hidden /></a>}</span>} />
      {info?.objective && <p className="mt-2 text-[13px] text-ink-2"><b className="font-semibold text-ink">What it aims for:</b> {info.objective}</p>}
      {data && data.plans.length > 1 && (
        <details className="mt-2 text-[13px]">
          <summary className="cursor-pointer select-none font-medium text-ink-2">All plans ({data.plans.length})</summary>
          <ul className="mt-1 divide-y divide-line">
            {data.plans.map(([id, name, n, day]) => {
              const p = planOf(name);
              return (
                <li key={id} className="flex items-baseline justify-between gap-3 py-1.5">
                  <span className={cn("min-w-0", id === code && "font-semibold")}>{name}<span className="block text-[12px] font-normal text-ink-3">Code {id}{p.option === "idcw" ? " · pays money out (IDCW), so its NAV drops each time" : ""}</span></span>
                  <span className="num shrink-0 text-right">{nav(n)}<span className="block text-[12px] text-ink-3">{formatDate(day, "short")}</span></span>
                </li>
              );
            })}
          </ul>
        </details>
      )}
      {failed && <Button size="sm" onClick={retry}>Try again</Button>}
      {info && <p className="mt-2 text-[12px] text-ink-3">Exit load and minimum are AMFI&apos;s record, read {formatDate(info.on, "medium")}. Check the fund&apos;s own site before you invest.</p>}
    </Box>
  );
}
