// Turns Upstox's IPO answers into the app's own shape. No network here, so it can be tested (src/lib/ipo.test.ts).

export type MarketStatus = "upcoming" | "open" | "closed" | "listed";
export const STATUSES: MarketStatus[] = ["open", "upcoming", "closed", "listed"];

/** One IPO as the app shows it. null always means "the source didn't say", never zero. */
export interface MarketIpo {
  id: string;
  name: string;
  symbol: string | null;
  isin: string | null;
  status: MarketStatus;
  type: "mainboard" | "sme";
  industry: string | null;
  /** ₹ crore. */
  issueSize: number | null;
  priceMin: number | null;
  priceMax: number | null;
  openDate: string | null;
  closeDate: string | null;
  /** Times subscribed, all categories together. */
  subscription: number | null;
  // From the details call:
  lotSize: number | null;
  /** The fewest shares you may apply for (SME issues need more than one lot). */
  minQty: number | null;
  faceValue: number | null;
  exchange: string | null;
  allotmentDate: string | null;
  refundDate: string | null;
  listingDate: string | null;
  listingPrice: number | null;
  rhpUrl: string | null;
  drhpUrl: string | null;
  registrar: { name: string; website: string | null; email: string | null; phone: string | null } | null;
  /** Grey market premium, ₹ a share, from an unofficial site (gmp.ts), and when that site updated it. */
  gmp?: number | null;
  gmpAt?: string | null;
}

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
/** A positive number, or null (Upstox sends 0 for "not announced yet"). */
const positive = (v: unknown): number | null => {
  const n = v == null || v === "" ? NaN : Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};
const day = (v: unknown): string | null => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);
/** Only real web links: these end up in href. */
const link = (v: unknown): string | null => {
  const s = text(v);
  return s && /^https?:\/\//i.test(s) ? s : null;
};

type Raw = Record<string, any>;

/** Reads a listing row or a details answer. `prev` keeps what an earlier details call told us. */
export function readIpo(raw: Raw, prev?: MarketIpo | null): MarketIpo | null {
  const id = text(raw?.id);
  const name = text(raw?.name);
  const status = raw?.status as MarketStatus;
  if (!id || !name || !STATUSES.includes(status)) return null;
  const t: Raw = raw.timeline ?? {};
  const r: Raw = raw.registrar_info ?? {};
  const has = (k: string) => k in raw;
  const times = raw.total_subscription == null || raw.total_subscription === "" ? NaN : Number(raw.total_subscription);
  return {
    id,
    name: name.replace(/\s+IPO$/i, ""),
    symbol: text(raw.symbol)?.toUpperCase() ?? null,
    isin: text(raw.isin),
    status,
    type: raw.issue_type === "sme" ? "sme" : "mainboard",
    industry: text(raw.industry),
    issueSize: positive(raw.issue_size),
    priceMin: positive(raw.minimum_price),
    priceMax: positive(raw.maximum_price),
    openDate: day(raw.bidding_start_date),
    closeDate: day(raw.bidding_end_date),
    // Before bidding opens a 0 only means "not started".
    subscription: status !== "upcoming" && Number.isFinite(times) && times >= 0 ? times : null,
    lotSize: has("lot_size") ? positive(raw.lot_size) : prev?.lotSize ?? null,
    minQty: has("minimum_quantity") ? positive(raw.minimum_quantity) : prev?.minQty ?? null,
    faceValue: has("face_value") ? positive(raw.face_value) : prev?.faceValue ?? null,
    exchange: has("listing_exchange") ? text(raw.listing_exchange) : prev?.exchange ?? null,
    allotmentDate: raw.timeline ? day(t.allotment_date) : prev?.allotmentDate ?? null,
    refundDate: raw.timeline ? day(t.refund_initiation_date) : prev?.refundDate ?? null,
    listingDate: raw.timeline ? day(t.listing_date) : prev?.listingDate ?? null,
    listingPrice: has("listing_price") ? positive(raw.listing_price) : prev?.listingPrice ?? null,
    rhpUrl: has("rhp_url") ? link(raw.rhp_url) : prev?.rhpUrl ?? null,
    drhpUrl: has("drhp_url") ? link(raw.drhp_url) : prev?.drhpUrl ?? null,
    registrar: raw.registrar_info
      ? text(r.name) ? { name: text(r.name)!, website: link(r.website), email: text(r.email), phone: text(r.contact_number) } : null
      : prev?.registrar ?? null,
    gmp: prev?.gmp ?? null,
    gmpAt: prev?.gmpAt ?? null,
  };
}

export interface StoredIpo {
  id: string;
  data: MarketIpo;
  status: MarketStatus;
  checked_at: string;
  details_at: string | null;
  company?: unknown;
  company_at?: string | null;
}

/** Issues whose company figures to look up next: never-tried ones first, then any older than a day. */
export function needCompany(rows: StoredIpo[], now: number, max = 12): StoredIpo[] {
  const age = (r: StoredIpo) => (r.company_at ? now - Date.parse(r.company_at) : Infinity);
  const recent = (r: StoredIpo) => r.status !== "listed" || now - Date.parse(r.data.closeDate ?? "") < 60 * 24 * 3600_000;
  return rows.filter((r) => r.data.isin && recent(r) && age(r) > 24 * 3600_000).sort((a, b) => (age(a) === age(b) ? 0 : age(b) > age(a) ? 1 : -1)).slice(0, max);
}

const HOUR = 3600_000;

/**
 * Which issues need a details call now, most pressing first. New ones and ones missing from today's lists always
 * do (that's how an issue moves on from "closed" to "listed"); the rest are re-read every few hours.
 */
export function needDetails(rows: StoredIpo[], listed: Set<string>, now: number, max = 25): string[] {
  const rank = { open: 0, upcoming: 1, closed: 2, listed: 3 };
  return rows
    .filter((r) => {
      const age = r.details_at ? now - Date.parse(r.details_at) : Infinity;
      if (age === Infinity) return true;
      if (r.status === "listed") return r.data.listingPrice == null && age > 6 * HOUR && now - Date.parse(r.data.listingDate ?? "") < 30 * 24 * HOUR;
      return listed.has(r.id) ? age > 6 * HOUR : age > HOUR;
    })
    .sort((a, b) => Number(!!a.details_at) - Number(!!b.details_at) || rank[a.status] - rank[b.status])
    .slice(0, max)
    .map((r) => r.id);
}

/** Minutes the last good read stays fresh: short while bidding is on (10 am to 5 pm in India), longer otherwise. */
export function freshFor(now: number): number {
  const h = new Date(now + 5.5 * HOUR).getUTCHours();
  return h >= 9 && h < 18 ? 10 : 60;
}

export const istDay = (now: number) => new Date(now + 5.5 * HOUR).toISOString().slice(0, 10);
