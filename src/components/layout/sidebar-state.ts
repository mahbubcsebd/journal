"use client";

import { useSyncExternalStore } from "react";

export type SidebarMode = "open" | "collapsed";

const KEY = "jr_sidebar";
const listeners = new Set<() => void>();
const DEFAULT_MODE: SidebarMode = "collapsed";
let memory: SidebarMode = DEFAULT_MODE;

function read(): SidebarMode {
  try {
    const v = localStorage.getItem(KEY);
    return v === "open" ? "open" : DEFAULT_MODE; // old "closed" value falls back to the rail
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

/** Desktop sidebar state, remembered per device. Defaults to the icon rail. */
export function useSidebarMode(): SidebarMode {
  return useSyncExternalStore(subscribe, read, () => DEFAULT_MODE);
}
