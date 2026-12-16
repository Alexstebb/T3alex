import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  filterVisibleThreadListThreads,
  type VisibleThreadListThread,
} from "@t3tools/client-runtime/state/thread-list";
import type { EnvironmentId, ScheduledTask } from "@t3tools/contracts";

import { SECTION_LAMP_TONES, type SectionLampTone } from "../../sidebar/sidebarSectionLamp.logic";

/** Fork home: "Needs you", the dashboard groups, the Sentralbord resolver and the cat's signals. */

export const DEFAULT_SENTRALBORD_PREFIX = "🧭 Sentralbordet";

/** A run this long counts as "long" when it finishes, for the cat's celebration. */
const LONG_RUN_MS = 5 * 60_000;

type NeedsYouTone = Exclude<SectionLampTone, "working">;

export interface NeedsYouEntry<T extends HomeThread = EnvironmentThreadShell> {
  readonly key: string;
  readonly tone: NeedsYouTone;
  readonly thread: T;
}

export type HomeThread = VisibleThreadListThread &
  Pick<
    EnvironmentThreadShell,
    "title" | "createdAt" | "updatedAt" | "snoozedUntil" | "pinnedAt" | "latestRun"
  >;

export interface HomeThreadInput<T extends HomeThread> {
  readonly threads: readonly T[];
  /** Delegated tasks the sidebar nests under their parent instead of listing. */
  readonly delegatedUnderParent: ReadonlySet<string>;
  /** Chats of scheduled runs the Scheduled group stands in for. */
  readonly scheduledRunThreadKeys: ReadonlySet<string>;
  readonly toneOf: (thread: T) => SectionLampTone | null;
  readonly now: number;
}

export function homeThreadKey(thread: Pick<HomeThread, "environmentId" | "id">) {
  return scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
}

function isSnoozed(thread: Pick<HomeThread, "snoozedUntil">, now: number) {
  if (thread.snoozedUntil == null) return false;
  const until = Date.parse(thread.snoozedUntil);
  return !Number.isNaN(until) && until > now;
}

function toneRank(tone: SectionLampTone) {
  return SECTION_LAMP_TONES.indexOf(tone);
}

function timeOf(value: string | null | undefined) {
  const parsed = Date.parse(value ?? "");
  return Number.isNaN(parsed) ? 0 : parsed;
}

/**
 * Every chat that waits for the user, most urgent tone first, newest first within a tone.
 * Same rows the sidebar lists; a scheduled run's unread reply stays with the Scheduled group.
 */
export function collectNeedsYou<T extends HomeThread>(
  input: HomeThreadInput<T>,
): NeedsYouEntry<T>[] {
  const listed = filterVisibleThreadListThreads(input.threads, {
    delegatedUnderParent: input.delegatedUnderParent,
  });
  const entries: NeedsYouEntry<T>[] = [];
  for (const thread of listed) {
    if (isSnoozed(thread, input.now)) continue;
    const tone = input.toneOf(thread);
    if (tone === null || tone === "working") continue;
    const key = homeThreadKey(thread);
    if (tone === "done" && input.scheduledRunThreadKeys.has(key) && thread.pinnedAt == null) {
      continue;
    }
    entries.push({ key, tone, thread });
  }
  return entries.toSorted(
    (a, b) =>
      toneRank(a.tone) - toneRank(b.tone) ||
      timeOf(b.thread.updatedAt) - timeOf(a.thread.updatedAt),
  );
}

/** Listed chats at work right now, longest running first. */
export function collectWorking<T extends HomeThread>(input: HomeThreadInput<T>): T[] {
  return filterVisibleThreadListThreads(input.threads, {
    delegatedUnderParent: input.delegatedUnderParent,
  })
    .filter((thread) => input.toneOf(thread) === "working")
    .toSorted(
      (a, b) =>
        timeOf(a.latestRun?.startedAt ?? a.updatedAt) -
        timeOf(b.latestRun?.startedAt ?? b.updatedAt),
    );
}

interface ScheduledHomeRow {
  readonly environmentId: EnvironmentId;
  readonly task: Pick<ScheduledTask, "id" | "title" | "enabled" | "nextRunAt">;
}

function sameLocalDay(a: Date, b: Date) {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/** Enabled tasks whose next run is later today (local time), soonest first. */
export function scheduledToday<R extends ScheduledHomeRow>(rows: readonly R[], now: number): R[] {
  const today = new Date(now);
  return rows
    .filter(({ task }) => {
      if (!task.enabled || task.nextRunAt === null) return false;
      const at = Date.parse(task.nextRunAt);
      return !Number.isNaN(at) && at >= now && sameLocalDay(new Date(at), today);
    })
    .toSorted((a, b) => timeOf(a.task.nextRunAt) - timeOf(b.task.nextRunAt));
}

interface HomeDashboard<T extends HomeThread, R extends ScheduledHomeRow> {
  readonly working: readonly T[];
  /** Questions, approvals, guest requests, failures and usage limits. */
  readonly needsYou: readonly NeedsYouEntry<T>[];
  /** Finished runs with a reply the user has not read. */
  readonly doneUnread: readonly NeedsYouEntry<T>[];
  readonly scheduledToday: readonly R[];
}

export function groupHomeDashboard<T extends HomeThread, R extends ScheduledHomeRow>(
  input: HomeThreadInput<T> & { readonly scheduledRows: readonly R[] },
): HomeDashboard<T, R> {
  const waiting = collectNeedsYou(input);
  return {
    working: collectWorking(input),
    needsYou: waiting.filter((entry) => entry.tone !== "done"),
    doneUnread: waiting.filter((entry) => entry.tone === "done"),
    scheduledToday: scheduledToday(input.scheduledRows, input.now),
  };
}

/** Today's Sentralbord: the newest unarchived chat whose title starts with the prefix. */
export function resolveSentralbord<
  T extends Pick<HomeThread, "title" | "archivedAt" | "createdAt">,
>(threads: readonly T[], prefix: string): T | null {
  const wanted = prefix.trim();
  if (wanted.length === 0) return null;
  let newest: T | null = null;
  for (const thread of threads) {
    if (thread.archivedAt !== null) continue;
    if (!thread.title.trimStart().startsWith(wanted)) continue;
    if (newest === null || timeOf(thread.createdAt) > timeOf(newest.createdAt)) newest = thread;
  }
  return newest;
}

/**
 * When the newest long run among the listed chats completed (ms), or null. Interrupted,
 * cancelled and failed runs are no reason to celebrate.
 */
export function latestLongRunCompletion<T extends HomeThread>(
  input: Pick<HomeThreadInput<T>, "threads" | "delegatedUnderParent">,
  minMs: number = LONG_RUN_MS,
): number | null {
  let latest: number | null = null;
  for (const thread of filterVisibleThreadListThreads(input.threads, {
    delegatedUnderParent: input.delegatedUnderParent,
  })) {
    const run = thread.latestRun;
    if (run?.status !== "completed") continue;
    const completedAt = timeOf(run.completedAt);
    const startedAt = timeOf(run.startedAt);
    if (completedAt === 0 || startedAt === 0 || completedAt - startedAt < minMs) continue;
    if (latest === null || completedAt > latest) latest = completedAt;
  }
  return latest;
}

export interface HomeSignals {
  readonly needsYouCount: number;
  readonly workingCount: number;
  readonly usageWarning: boolean;
}

/** Set on `<html>` for a few seconds after a long run completes. */
export const CELEBRATE_ATTRIBUTE = "data-fork-celebrate";

/** How long `data-fork-celebrate` stays after a run completed at `completedAt`; 0 when over. */
export function celebrationRemainingMs(completedAt: number | null, now: number, windowMs: number) {
  if (completedAt === null) return 0;
  const remaining = completedAt + windowMs - now;
  return remaining > 0 && remaining <= windowMs ? remaining : 0;
}

/** `data-fork-*` attributes for `<html>`, which user-theme CSS (the cat) can read; null removes. */
export function homeSignalAttributes(signals: HomeSignals): Record<string, string | null> {
  return {
    "data-fork-needs-you": signals.needsYouCount > 0 ? String(signals.needsYouCount) : null,
    "data-fork-all-idle": signals.workingCount === 0 ? "" : null,
    "data-fork-working": signals.workingCount > 0 ? String(signals.workingCount) : null,
    "data-fork-usage-warning": signals.usageWarning ? "" : null,
  };
}
