"use client";

import { create } from "zustand";

const KEY = "nudge:sidebar";

/**
 * Desktop sidebar: full width, or a narrow strip of icons. The look comes from data-sidebar="rail" on <html>, which
 * layout.tsx also sets before first paint so a collapsed sidebar never flashes open. Remembered on this device only.
 */
export const useSidebar = create<{ collapsed: boolean; toggle(): void }>((set, get) => ({
  collapsed: typeof document !== "undefined" && document.documentElement.dataset.sidebar === "rail",
  toggle: () => {
    const collapsed = !get().collapsed;
    if (collapsed) document.documentElement.dataset.sidebar = "rail";
    else delete document.documentElement.dataset.sidebar;
    try {
      localStorage.setItem(KEY, collapsed ? "rail" : "full");
    } catch {
      /* ignore */
    }
    set({ collapsed });
  },
}));
