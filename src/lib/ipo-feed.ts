"use client";

/** The live IPO list, kept on this device between visits so the screen never starts blank. */
import { create } from "zustand";
import { getSupabase } from "./data/supabase";
import type { IpoFeed } from "./ipo";
import { useStore } from "./store";

const KEY = "nudge:ipos";
/** Ask again after this long (the server has its own, longer, limit on calls to the source). */
const GAP_MS = 5 * 60_000;

interface FeedState {
  feed: IpoFeed | null;
  busy: boolean;
  /** Why the last try from this device failed. */
  failed: string | null;
  askedAt: number;
}

export const useIpoFeed = create<FeedState>(() => ({ feed: null, busy: false, failed: null, askedAt: 0 }));

function saved(): IpoFeed | null {
  try {
    const f = JSON.parse(localStorage.getItem(KEY) ?? "null") as IpoFeed | null;
    return f && Array.isArray(f.ipos) && f.days ? f : null;
  } catch {
    return null;
  }
}

/** Live lists need a signed-in account: the lookup runs on the server. */
export const liveIposAvailable = () => useStore.getState().repo?.kind === "supabase";

export async function refreshIpos(force = false): Promise<void> {
  const st = useIpoFeed.getState();
  if (!st.feed) {
    const copy = saved();
    if (copy) useIpoFeed.setState({ feed: copy });
  }
  if (!liveIposAvailable() || st.busy || (!force && Date.now() - st.askedAt < GAP_MS)) return;
  useIpoFeed.setState({ busy: true });
  try {
    const { data, error } = await getSupabase().functions.invoke<IpoFeed>("ipo-feed", { body: {} });
    if (error || !data || !Array.isArray(data.ipos)) throw error ?? new Error("No list");
    // Not connected yet: keep whatever copy we have rather than blanking it.
    useIpoFeed.setState((s) => ({ feed: data.configured || !s.feed ? data : s.feed, failed: null }));
    if (data.configured)
      try {
        localStorage.setItem(KEY, JSON.stringify(data));
      } catch {
        /* private mode or full */
      }
  } catch {
    useIpoFeed.setState({ failed: "Couldn't reach the live list just now." });
  } finally {
    useIpoFeed.setState({ busy: false, askedAt: Date.now() });
  }
}
