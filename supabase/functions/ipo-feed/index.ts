// Live IPO list for Markets → IPOs, from Upstox's official IPO and Fundamentals APIs
// (https://upstox.com/developer/api-documentation/get-ipos/ and /fundamentals/), grey market
// premium from a public site (gmp.ts), and phone alerts for IPO dates.
// Reads only: it can't apply for anything, and an Upstox Analytics token has no order rights either.
//
// Called by the app (a signed-in user) and by pg_cron every 30 minutes (migrations/0027). Either way the saved copy
// is returned when it is fresh enough, so many visits don't mean many calls to Upstox.
//
// Needs the secret UPSTOX_ANALYTICS_TOKEN (Supabase → Edge Functions → Secrets). Without it: { configured: false }.
// Deploy with verify_jwt off: the function checks the caller itself, because the scheduler has no user token.
//
// POST {} → { configured, okAt, error, ipos: (MarketIpo & { checkedAt, company?, companyAt? })[], days: { [id]: [day, times][] } }

import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import webpush from "npm:web-push@3.6.7";
import { gmpFor, ipoAlerts, type MyIpo } from "./alerts.ts";
import { readCompany, type CompanyFacts } from "./company.ts";
import { GMP_URL, readGmp } from "./gmp.ts";
import { STATUSES, freshFor, istDay, needCompany, needDetails, readIpo, type MarketIpo, type StoredIpo } from "./core.ts";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const API = "https://api.upstox.com/v2";
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

async function allowed(req: Request): Promise<"cron" | "user" | null> {
  const given = req.headers.get("x-cron-secret");
  if (given) {
    const { data } = await admin.from("app_secrets").select("value").eq("name", "cron_secret").maybeSingle();
    return data?.value && data.value === given ? "cron" : null;
  }
  const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!jwt) return null;
  const { data } = await admin.auth.getUser(jwt);
  return data?.user ? "user" : null;
}

/** `optional`: a company the source doesn't know is an answer (null), not a failure. */
async function upstox(path: string, token: string, optional = false): Promise<any> {
  const r = await fetch(API + path, { headers: { Accept: "application/json", Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) });
  if (r.status === 401 || r.status === 403) throw new Error("Upstox didn't accept the token. It may have expired or been replaced.");
  if (r.status === 429) throw new Error("Upstox is busy. Try again in a few minutes.");
  if (optional && [400, 404, 422].includes(r.status)) return null;
  if (!r.ok) throw new Error(`Upstox answered with error ${r.status}.`);
  return r.json();
}

const must = <T,>({ data, error }: { data: T; error: { message: string } | null }): T => {
  if (error) throw new Error(error.message);
  return data;
};

const loadRows = async () => (must(await admin.from("ipo_market").select("id,data,status,checked_at,details_at,company,company_at")) ?? []) as StoredIpo[];

async function sync(token: string) {
  const now = new Date().toISOString();
  const lists = await Promise.all(STATUSES.map((s) => upstox(`/ipos?status=${s}&page_number=1&records=30`, token)));
  const rows = new Map((await loadRows()).map((r) => [r.id, r]));
  const seen = new Set<string>();
  const changed = new Set<string>();
  const put = (ipo: MarketIpo, details: boolean) => {
    rows.set(ipo.id, { id: ipo.id, data: ipo, status: ipo.status, checked_at: now, details_at: details ? now : rows.get(ipo.id)?.details_at ?? null });
    changed.add(ipo.id);
  };
  for (const l of lists)
    for (const raw of Array.isArray(l?.data) ? l.data : []) {
      const ipo = readIpo(raw, rows.get(raw?.id)?.data);
      if (!ipo || seen.has(ipo.id)) continue;
      seen.add(ipo.id);
      put(ipo, false);
    }

  // Details a few at a time. One that fails is tried again next time; the list itself is still good.
  const queue = needDetails([...rows.values()], seen, Date.now());
  let failed = 0;
  for (let i = 0; i < queue.length; i += 5)
    await Promise.all(
      queue.slice(i, i + 5).map(async (id) => {
        try {
          const ipo = readIpo((await upstox(`/ipos/${encodeURIComponent(id)}`, token))?.data, rows.get(id)?.data);
          if (ipo && ipo.id === id) put(ipo, true);
          else failed++;
        } catch {
          failed++;
        }
      }),
    );

  const save = [...changed].map((id) => {
    const { id: key, data, status, checked_at, details_at } = rows.get(id)!;
    return { id: key, data, status, checked_at, details_at };
  });
  if (save.length) must(await admin.from("ipo_market").upsert(save));
  const day = istDay(Date.now());
  const days = save.filter((r) => r.status === "open" && r.data.subscription != null).map((r) => ({ ipo_id: r.id, day, times: r.data.subscription, read_at: now }));
  if (days.length) must(await admin.from("ipo_subscription_days").upsert(days));
  must(await admin.from("ipo_feed_state").update({ ok_at: now, error: failed ? `Details for ${failed} IPO${failed === 1 ? "" : "s"} couldn't be read this time.` : null }).eq("only_row", true));
}

/** Grey market premium for IPOs that haven't listed. Only the scheduler reads it: one page, every half hour. */
async function syncGmp() {
  const r = await fetch(GMP_URL, { headers: { Accept: "text/html" }, signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(`GMP page answered with error ${r.status}`);
  const sheet = readGmp(await r.text(), Date.now());
  const save = (await loadRows()).flatMap((row) => {
    const hit = row.status === "listed" ? null : gmpFor(row.data, sheet);
    return hit ? [{ id: row.id, data: { ...row.data, gmp: hit.gmp, gmpAt: sheet.at }, status: row.status, checked_at: row.checked_at, details_at: row.details_at }] : [];
  });
  if (save.length) must(await admin.from("ipo_market").upsert(save));
}

/** Sales, profit, cash flow and ratios, a few companies per run. Only the scheduler does this, so nobody waits for it. */
async function syncCompanies(token: string) {
  const f = async (isin: string, path: string) => (await upstox(`/fundamentals/${encodeURIComponent(isin)}/${path}`, token, true))?.data ?? null;
  const queue = needCompany(await loadRows(), Date.now());
  for (let i = 0; i < queue.length; i += 3)
    await Promise.all(
      queue.slice(i, i + 3).map(async (r) => {
        try {
          const isin = r.data.isin!;
          const read = async (basis: "consolidated" | "standalone") => {
            const [income, balance, cash] = await Promise.all([f(isin, `income-statement?type=${basis}&time_period=yearly`), f(isin, `balance-sheet?type=${basis}`), f(isin, `cash-flow?type=${basis}`)]);
            return { basis, income, balance, cash };
          };
          let books = await read("consolidated");
          if (!books.income?.income_statement?.length) books = await read("standalone");
          const [profile, holdings, ratios] = await Promise.all([f(isin, "profile"), f(isin, "share-holdings"), f(isin, "key-ratios")]);
          const company: CompanyFacts | null = readCompany({ ...books, profile, holdings, ratios });
          must(await admin.from("ipo_market").update({ company, company_at: new Date().toISOString() }).eq("id", r.id));
        } catch (e) {
          console.error("company", r.id, e instanceof Error ? e.message : e);
        }
      }),
    );
}

/** Phone alerts for people who turned them on (Markets → IPOs). Each alert goes out once. */
async function sendPushes() {
  const hour = new Date(Date.now() + 5.5 * 3600_000).getUTCHours();
  if (hour < 9 || hour >= 20) return;
  const people = must(await admin.from("profiles").select("id,preferences").eq("preferences->ipoAlerts->>push", "true")) ?? [];
  if (!people.length) return;
  const ipos = (await loadRows()).map((r) => r.data);
  const secrets = Object.fromEntries((must(await admin.from("app_secrets").select("name,value").like("name", "vapid_%")) ?? []).map((r) => [r.name, r.value]));
  webpush.setVapidDetails(secrets.vapid_subject, secrets.vapid_public, secrets.vapid_private);
  for (const p of people) {
    const mine = (must(await admin.from("ipo_applications").select("name,symbol,status").eq("user_id", p.id)) ?? []) as MyIpo[];
    const all = ipoAlerts(ipos, mine, istDay(Date.now()), !!p.preferences?.ipoAlerts?.sme);
    if (!all.length) continue;
    const sent = new Set((must(await admin.from("ipo_pushes").select("key").eq("user_id", p.id).in("key", all.map((a) => a.key))) ?? []).map((r) => r.key));
    const fresh = all.filter((a) => !sent.has(a.key));
    if (!fresh.length) continue;
    const subs = must(await admin.from("push_subscriptions").select("id,endpoint,p256dh,auth").eq("user_id", p.id)) ?? [];
    if (!subs.length) continue;
    // Marked first, so a slow run can't send it twice.
    must(await admin.from("ipo_pushes").insert(fresh.map((a) => ({ user_id: p.id, key: a.key }))));
    // One message, however many dates there are that day.
    const one = fresh.length === 1;
    const payload = JSON.stringify({
      kind: "note", tag: "ipo", url: "./trading/?tab=ipos",
      title: one ? fresh[0].title : `${fresh.length} IPO dates to know about`,
      body: one ? fresh[0].body : fresh.slice(0, 4).map((a) => a.title).join("\n") + (fresh.length > 4 ? `\nand ${fresh.length - 4} more` : ""),
    });
    for (const s of subs)
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 6 * 3600 });
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) await admin.from("push_subscriptions").delete().eq("id", s.id);
      }
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  try {
    const who = await allowed(req);
    if (!who) return json({ error: "Sign in to see live IPOs." }, 401);
    const token = Deno.env.get("UPSTOX_ANALYTICS_TOKEN")?.trim();
    if (!token) return json({ configured: false, okAt: null, error: null, ipos: [], days: {} });

    const state = must(await admin.from("ipo_feed_state").select("started_at,ok_at,error").eq("only_row", true).maybeSingle());
    const age = (t?: string | null) => (t ? Date.now() - Date.parse(t) : Infinity);
    // Fresh enough, or someone else's sync began within the last minute: hand back the saved copy.
    if (age(state?.ok_at) > freshFor(Date.now()) * 60_000 && age(state?.started_at) > 60_000) {
      must(await admin.from("ipo_feed_state").update({ started_at: new Date().toISOString() }).eq("only_row", true));
      try {
        await sync(token);
      } catch (e) {
        const error = e instanceof Error ? e.message : "Couldn't read the IPO list.";
        await admin.from("ipo_feed_state").update({ error }).eq("only_row", true);
      }
    }
    if (who === "cron") {
      // Each on its own: a problem with one mustn't stop the others.
      for (const job of [syncGmp, () => syncCompanies(token), sendPushes])
        await job().catch((e) => console.error(e));
      return json({ ok: true });
    }

    const since = istDay(Date.now() - 45 * 864e5);
    const [after, rows, hist] = await Promise.all([
      admin.from("ipo_feed_state").select("ok_at,error").eq("only_row", true).maybeSingle().then(must),
      loadRows(),
      admin.from("ipo_subscription_days").select("ipo_id,day,times").gte("day", since).order("day").then(must),
    ]);
    // Older ones stay saved, but the screen only needs what's coming, open or closed in the last two months.
    const from = istDay(Date.now() - 60 * 864e5);
    const recent = rows.filter((r) => (r.status !== "listed" && r.status !== "closed") || (r.data.closeDate ?? "9999") >= from);
    const days: Record<string, [string, number][]> = {};
    for (const h of hist ?? []) (days[h.ipo_id] ??= []).push([h.day, Number(h.times)]);
    return json({ configured: true, okAt: after?.ok_at ?? null, error: after?.error ?? null, ipos: recent.map((r) => ({ ...r.data, checkedAt: r.checked_at, ...(r.company_at ? { company: r.company ?? null, companyAt: r.company_at } : {}) })), days });
  } catch (e) {
    console.error(e);
    return json({ error: "The IPO list isn't available right now." }, 500);
  }
});
