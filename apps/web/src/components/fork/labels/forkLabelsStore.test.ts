import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  clearForkLabel,
  FORK_LABELS_STORAGE_KEY,
  openForkLabelEditor,
  readForkLabels,
  removeForkLabels,
  setForkLabel,
  useForkLabelEditorRequest,
} from "./forkLabelsStore";

function memoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    clear: () => store.clear(),
    getItem: (key) => store.get(key) ?? null,
    key: (index) => [...store.keys()][index] ?? null,
    get length() {
      return store.size;
    },
    removeItem: (key) => void store.delete(key),
    setItem: (key, value) => void store.set(key, value),
  };
}

describe("forkLabelsStore", () => {
  let storage: Storage;
  beforeEach(() => {
    storage = memoryStorage();
    vi.stubGlobal("window", Object.assign(new EventTarget(), { localStorage: storage }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("persists, keeps a stable snapshot, and removes the key when the last label clears", () => {
    setForkLabel("env:a", { status: "ready-to-send", due: "2026-12-18" });
    const first = readForkLabels();
    expect(first).toEqual({ "env:a": { status: "ready-to-send", due: "2026-12-18" } });
    expect(readForkLabels()).toBe(first);

    setForkLabel("env:a", { status: "urgent", due: null });
    expect(readForkLabels()).toEqual({ "env:a": { status: "urgent" } });

    clearForkLabel("env:a");
    expect(readForkLabels()).toEqual({});
    expect(storage.getItem(FORK_LABELS_STORAGE_KEY)).toBeNull();
  });

  it("ignores corrupt storage and drops invalid entries", () => {
    storage.setItem(FORK_LABELS_STORAGE_KEY, "{not json");
    expect(readForkLabels()).toEqual({});
    storage.setItem(
      FORK_LABELS_STORAGE_KEY,
      JSON.stringify({ "env:a": { status: " " }, "env:b": { status: "QA", due: "bad" } }),
    );
    expect(readForkLabels()).toEqual({ "env:b": { status: "QA" } });
  });

  it("notifies subscribers and removes several labels at once", () => {
    const onChange = vi.fn();
    window.addEventListener("t3code:local_storage_change", onChange);
    setForkLabel("env:a", { status: "urgent" });
    setForkLabel("env:b", { status: "follow-up" });
    setForkLabel("env:c", { status: "follow-up" });
    removeForkLabels(["env:a", "env:b"]);
    expect(readForkLabels()).toEqual({ "env:c": { status: "follow-up" } });
    expect(onChange).toHaveBeenCalledTimes(4);
  });

  it("opens the editor for a thread", () => {
    openForkLabelEditor("env:a");
    expect(useForkLabelEditorRequest.getState().threadKey).toBe("env:a");
  });
});
