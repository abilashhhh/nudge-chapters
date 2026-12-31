// Fund NAVs from AMFI (the official source) and mfapi.in (a free copy of it that can run days behind).
// Pure parts only, so they can be tested from the app's test suite.

/** [YYYY-MM-DD, NAV] */
export type Nav = [string, number];

const clean = (rows: Nav[]) => rows.filter(([d, v]) => /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(v) && v > 0);

export const amfiUrl = (code: string, from: string, to: string) =>
  `https://www.amfiindia.com/api/nav-history?query_type=historical_period&from_date=${from}&to_date=${to}&sd_id=${encodeURIComponent(code)}`;

// deno-lint-ignore no-explicit-any
export function amfiNavs(j: any): Nav[] {
  const groups = Array.isArray(j?.data?.nav_groups) ? j.data.nav_groups : [];
  // deno-lint-ignore no-explicit-any
  return clean(groups.flatMap((g: any) => (g?.historical_records ?? []).map((r: any): Nav => [String(r?.date).slice(0, 10), Number(r?.nav)])));
}

/** mfapi.in dates are dd-mm-yyyy. */
// deno-lint-ignore no-explicit-any
export function mfapiNavs(j: any): Nav[] {
  // deno-lint-ignore no-explicit-any
  return clean((Array.isArray(j?.data) ? j.data : []).map((r: any): Nav => [String(r?.date).split("-").reverse().join("-"), Number(r?.nav)]));
}

/** One row per day, oldest first. On a day both have, `official` wins. */
export function mergeNavs(official: Nav[], copy: Nav[]): Nav[] {
  return [...new Map([...copy, ...official])].sort((a, b) => (a[0] < b[0] ? -1 : 1));
}
