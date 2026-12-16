/**
 * Fork: per-thread status labels with an optional follow-up date. Pure logic only, so the store,
 * the sidebar badge and the dashboard agree on presets, due states, filtering and pruning.
 */

export interface ForkLabel {
  /** A preset id from FORK_LABEL_PRESETS, or the text of a custom label. */
  readonly status: string;
  /** Local calendar date, YYYY-MM-DD. */
  readonly due?: string;
}

export type ForkLabelMap = Readonly<Record<string, ForkLabel>>;

export type ForkLabelPresetId =
  | "waiting-customer"
  | "waiting-developer"
  | "follow-up"
  | "ready-to-send"
  | "urgent";

export interface ForkLabelPreset {
  readonly id: ForkLabelPresetId;
  /** Lower sorts first on the dashboard. */
  readonly rank: number;
}

export const FORK_LABEL_PRESETS: ReadonlyArray<ForkLabelPreset> = [
  { id: "urgent", rank: 0 },
  { id: "ready-to-send", rank: 1 },
  { id: "follow-up", rank: 2 },
  { id: "waiting-customer", rank: 3 },
  { id: "waiting-developer", rank: 4 },
];

const PRESET_IDS = new Set<string>(FORK_LABEL_PRESETS.map((preset) => preset.id));
const CUSTOM_RANK = 5;
export const FORK_LABEL_CUSTOM_MAX_LENGTH = 40;

export function isForkLabelPreset(status: string): status is ForkLabelPresetId {
  return PRESET_IDS.has(status);
}

function forkLabelRank(status: string): number {
  return FORK_LABEL_PRESETS.find((preset) => preset.id === status)?.rank ?? CUSTOM_RANK;
}

const LOCAL_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Whether `value` is a real calendar day written as YYYY-MM-DD. */
export function isLocalDate(value: string): boolean {
  const match = LOCAL_DATE_PATTERN.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

export function toLocalDate(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function addLocalDays(localDate: string, days: number): string {
  const match = LOCAL_DATE_PATTERN.exec(localDate);
  if (!match) return localDate;
  return toLocalDate(new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + days));
}

/** Trims and caps a label; returns null for one that would be empty or is not valid. */
export function normalizeForkLabel(input: {
  readonly status: string;
  readonly due?: string | null | undefined;
}): ForkLabel | null {
  const status = input.status.trim().replace(/\s+/g, " ").slice(0, FORK_LABEL_CUSTOM_MAX_LENGTH);
  const due = input.due?.trim();
  const validDue = due && isLocalDate(due) ? due : undefined;
  if (status === "") return null;
  return validDue === undefined ? { status } : { status, due: validDue };
}

/** Returns a new map with the label set, or removed when `label` is null. */
export function withForkLabel(
  labels: ForkLabelMap,
  threadKey: string,
  label: ForkLabel | null,
): ForkLabelMap {
  if (label === null) {
    if (!(threadKey in labels)) return labels;
    const next = { ...labels };
    delete next[threadKey];
    return next;
  }
  return { ...labels, [threadKey]: label };
}

export type ForkDueState = "overdue" | "today" | "soon" | "later" | "none";

/** `soon` covers the next seven days after today. */
export function forkDueState(due: string | undefined, today: string): ForkDueState {
  if (!due) return "none";
  if (due < today) return "overdue";
  if (due === today) return "today";
  return due <= addLocalDays(today, 7) ? "soon" : "later";
}

/** Custom labels already in use, most used first, for quick reuse in the editor. */
export function customForkLabels(labels: ForkLabelMap): ReadonlyArray<string> {
  const counts = new Map<string, number>();
  for (const label of Object.values(labels)) {
    if (isForkLabelPreset(label.status)) continue;
    counts.set(label.status, (counts.get(label.status) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([status]) => status);
}

export interface ForkLabelThread {
  readonly key: string;
  readonly environmentId: string;
  readonly archived: boolean;
}

/**
 * Labels whose thread is gone. Only environments that have loaded threads are judged, so a
 * disconnected environment keeps its labels. Archived threads keep theirs for an unarchive.
 */
export function staleForkLabelKeys(
  labels: ForkLabelMap,
  threads: ReadonlyArray<ForkLabelThread>,
): ReadonlyArray<string> {
  const known = new Set(threads.map((thread) => thread.key));
  const loadedEnvironments = new Set(threads.map((thread) => thread.environmentId));
  return Object.keys(labels).filter((key) => {
    if (known.has(key)) return false;
    const separator = key.indexOf(":");
    return separator > 0 && loadedEnvironments.has(key.slice(0, separator));
  });
}

export type ForkStatusFilter = "all" | ForkLabelPresetId | "custom";
export type ForkDueFilter = "any" | "overdue" | "today" | "week" | "none";

export interface ForkDashboardRow<T> {
  readonly key: string;
  readonly label: ForkLabel;
  readonly dueState: ForkDueState;
  readonly thread: T;
}

/** Labeled, unarchived threads that pass the filters, soonest due first, then by status rank. */
export function selectForkDashboardRows<T extends ForkLabelThread & { readonly title: string }>(
  labels: ForkLabelMap,
  threads: ReadonlyArray<T>,
  filter: {
    readonly status: ForkStatusFilter;
    readonly due: ForkDueFilter;
    readonly query: string;
    readonly today: string;
  },
): ReadonlyArray<ForkDashboardRow<T>> {
  const query = filter.query.trim().toLocaleLowerCase();
  const rows: Array<ForkDashboardRow<T>> = [];
  for (const thread of threads) {
    if (thread.archived) continue;
    const label = labels[thread.key];
    if (!label) continue;
    if (filter.status === "custom" ? isForkLabelPreset(label.status) : false) continue;
    if (filter.status !== "all" && filter.status !== "custom" && label.status !== filter.status)
      continue;
    const dueState = forkDueState(label.due, filter.today);
    if (!matchesDueFilter(dueState, filter.due)) continue;
    if (
      query !== "" &&
      !thread.title.toLocaleLowerCase().includes(query) &&
      !label.status.toLocaleLowerCase().includes(query)
    )
      continue;
    rows.push({ key: thread.key, label, dueState, thread });
  }
  return rows.sort(
    (a, b) =>
      (a.label.due ?? "9999-99-99").localeCompare(b.label.due ?? "9999-99-99") ||
      forkLabelRank(a.label.status) - forkLabelRank(b.label.status) ||
      a.thread.title.localeCompare(b.thread.title),
  );
}

function matchesDueFilter(state: ForkDueState, filter: ForkDueFilter): boolean {
  switch (filter) {
    case "any":
      return true;
    case "overdue":
      return state === "overdue";
    case "today":
      return state === "today" || state === "overdue";
    case "week":
      return state === "overdue" || state === "today" || state === "soon";
    case "none":
      return state === "none";
  }
}
