"use client";

import { useSyncExternalStore } from "react";

export type SidebarMode = "open" | "collapsed" | "closed";

const KEY = "jr_sidebar";
const listeners = new Set<() => void>();
let memory: SidebarMode = "open";

function read(): SidebarMode {
  try {
    const v = localStorage.getItem(KEY);
    return v === "collapsed" || v === "closed" ? v : "open";
  } catch {
    return memory; // storage blocked: keep the choice for this visit only
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

export function setSidebarMode(mode: SidebarMode) {
  memory = mode;
  try {
    localStorage.setItem(KEY, mode);
  } catch {
    // storage blocked: `memory` already holds the choice
  }
  listeners.forEach((l) => l());
}

/** Desktop sidebar state, remembered per device. The server always renders it open. */
export function useSidebarMode(): SidebarMode {
  return useSyncExternalStore(subscribe, read, () => "open");
}
