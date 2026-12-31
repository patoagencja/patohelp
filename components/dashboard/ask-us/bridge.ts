"use client";

import { useSyncExternalStore } from "react";

import type { AskTarget } from "@/lib/ask-us/rules";

// The cards' "Zapytaj nas" buttons and the one sheet that answers them live
// far apart in the tree (a KPI tile, a table row, an alert card vs the
// layout). They meet here: the host (AskUsHost, mounted by the layout only
// for a client viewer once migration 0052 has run) registers itself, and the
// buttons render only while it is there - so the demo, agency viewers and a
// database without the table never see a button that can't work.

export interface AskUsHostInfo {
  clientSlug: string;
  /** Questions this client has asked ("Twoje pytania"). */
  count: number;
}

export type AskUsTab = "ask" | "list";

export const ASK_US_EVENT = "pato:ask-us";

export interface AskUsRequest {
  target: AskTarget;
  tab: AskUsTab;
}

let host: AskUsHostInfo | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The host announces itself (and its count); returns the cleanup. */
export function registerAskUsHost(info: AskUsHostInfo): () => void {
  host = info;
  emit();
  return () => {
    if (host === info) {
      host = null;
      emit();
    }
  };
}

/** The host while one is mounted; null on the server and in the first client render. */
export function useAskUsHost(): AskUsHostInfo | null {
  return useSyncExternalStore(subscribe, () => host, () => null);
}

/** Open the sheet for a card (or the page, from the "…" menu). */
export function openAskUs(target: AskTarget, tab: AskUsTab = "ask") {
  window.dispatchEvent(new CustomEvent<AskUsRequest>(ASK_US_EVENT, { detail: { target, tab } }));
}
