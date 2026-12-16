import * as Schema from "effect/Schema";
import { useSyncExternalStore } from "react";
import { create } from "zustand";

import { subscribeLocalStorageKey, writeLocalStorageValue } from "~/hooks/useLocalStorage";
import {
  normalizeForkLabel,
  withForkLabel,
  type ForkLabel,
  type ForkLabelMap,
} from "./forkLabels.logic";

/** Browser-local, like other per-device sidebar state; keyed by scoped thread key. */
export const FORK_LABELS_STORAGE_KEY = "t3code:fork-thread-labels:v1";

const ForkLabelSchema = Schema.Struct({
  status: Schema.String,
  due: Schema.optionalKey(Schema.String),
});
const ForkLabelMapSchema = Schema.Record(Schema.String, ForkLabelSchema);
const decodeLabels = Schema.decodeUnknownSync(ForkLabelMapSchema);

const EMPTY: ForkLabelMap = Object.freeze({});
let cachedRaw: string | null = null;
let cachedLabels: ForkLabelMap = EMPTY;

function readRaw(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(FORK_LABELS_STORAGE_KEY);
  } catch {
    return null;
  }
}

/** Parsed once per stored string, so every reader gets the same object until a write. */
export function readForkLabels(): ForkLabelMap {
  const raw = readRaw();
  if (raw === cachedRaw) return cachedLabels;
  cachedRaw = raw;
  let parsed: ForkLabelMap = EMPTY;
  if (raw !== null) {
    try {
      const decoded = decodeLabels(JSON.parse(raw));
      const valid: Record<string, ForkLabel> = {};
      for (const [key, value] of Object.entries(decoded)) {
        const label = normalizeForkLabel(value);
        if (label) valid[key] = label;
      }
      parsed = Object.freeze(valid);
    } catch (error) {
      console.error("[fork-labels] Ignoring unreadable stored labels.", error);
    }
  }
  cachedLabels = parsed;
  return parsed;
}

function subscribe(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  return subscribeLocalStorageKey(FORK_LABELS_STORAGE_KEY, onChange);
}

function writeForkLabels(update: (labels: ForkLabelMap) => ForkLabelMap): void {
  const current = readForkLabels();
  const next = update(current);
  if (next === current) return;
  // A null value removes the key, so clearing the last label leaves nothing behind.
  writeLocalStorageValue(
    FORK_LABELS_STORAGE_KEY,
    (Object.keys(next).length === 0 ? null : next) as ForkLabelMap,
    EMPTY,
    ForkLabelMapSchema,
  );
}

export function setForkLabel(
  threadKey: string,
  input: { readonly status: string; readonly due?: string | null | undefined } | null,
): void {
  const label = input === null ? null : normalizeForkLabel(input);
  writeForkLabels((labels) => withForkLabel(labels, threadKey, label));
}

export function clearForkLabel(threadKey: string): void {
  setForkLabel(threadKey, null);
}

export function removeForkLabels(threadKeys: ReadonlyArray<string>): void {
  if (threadKeys.length === 0) return;
  writeForkLabels((labels) =>
    threadKeys.reduce((next, key) => withForkLabel(next, key, null), labels),
  );
}

/** Every stored label by scoped thread key. The object is stable until labels change. */
export function useForkLabels(): ForkLabelMap {
  return useSyncExternalStore(subscribe, readForkLabels, readForkLabels);
}

/** One thread's label as primitives, so a row re-renders only when its own label changes. */
export function useForkLabelFields(threadKey: string): {
  readonly status: string | null;
  readonly due: string | null;
} {
  const status = useSyncExternalStore(
    subscribe,
    () => readForkLabels()[threadKey]?.status ?? null,
    () => null,
  );
  const due = useSyncExternalStore(
    subscribe,
    () => readForkLabels()[threadKey]?.due ?? null,
    () => null,
  );
  return { status, due };
}

export const useForkLabelEditorRequest = create<{ threadKey: string | null }>(() => ({
  threadKey: null,
}));

export function openForkLabelEditor(threadKey: string): void {
  useForkLabelEditorRequest.setState({ threadKey });
}

export function closeForkLabelEditor(): void {
  useForkLabelEditorRequest.setState({ threadKey: null });
}
