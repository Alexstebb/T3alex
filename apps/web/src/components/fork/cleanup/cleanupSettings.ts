import * as Schema from "effect/Schema";

import { useLocalStorage, writeLocalStorageValue } from "../../../hooks/useLocalStorage";
import {
  DAY_MS,
  cleanupThreadKey,
  evaluateCleanupCandidate,
  type CleanupContext,
  type CleanupThread,
} from "./cleanupEligibility";

const SETTINGS_KEY = "t3code:fork:cleanup-settings:v1";
const LOG_KEY = "t3code:fork:cleanup-auto-log:v1";

const AutoRule = Schema.Struct({
  enabled: Schema.Boolean,
  days: Schema.Number,
  /** When this rule was last switched on. It only covers chats from after that moment. */
  since: Schema.NullOr(Schema.String),
});
export type AutoRule = typeof AutoRule.Type;

const CleanupSettings = Schema.Struct({
  /** Archive finished chats that went quiet after opting in and stayed quiet `days`. */
  oldChats: AutoRule,
  /** Archive chats created after opting in once they are `days` old and finished. */
  newChatLifetime: AutoRule,
});
export type CleanupSettings = typeof CleanupSettings.Type;

export const DEFAULT_CLEANUP_SETTINGS: CleanupSettings = {
  oldChats: { enabled: false, days: 30, since: null },
  newChatLifetime: { enabled: false, days: 14, since: null },
};

const MIN_RULE_DAYS = 1;
const MAX_RULE_DAYS = 365;

export function clampRuleDays(days: number): number {
  if (!Number.isFinite(days)) return MIN_RULE_DAYS;
  return Math.min(MAX_RULE_DAYS, Math.max(MIN_RULE_DAYS, Math.round(days)));
}

export function useCleanupSettings() {
  return useLocalStorage(SETTINGS_KEY, DEFAULT_CLEANUP_SETTINGS, CleanupSettings);
}

const MANUAL_OPTIONS_KEY = "t3code:fork:cleanup-manual-options:v1";
const ManualCleanupOptions = Schema.Struct({
  /** Offer finished chats whose ending the user has not opened yet. */
  includeUnread: Schema.Boolean,
  /** Offer finished chats that sit in a sidebar section or a native group. */
  includeSectioned: Schema.Boolean,
});
export type ManualCleanupOptions = typeof ManualCleanupOptions.Type;
const DEFAULT_MANUAL_CLEANUP_OPTIONS: ManualCleanupOptions = {
  includeUnread: false,
  includeSectioned: false,
};

/** The manual cleanup's opt-ins, per device. The automatic rules never read them. */
export function useManualCleanupOptions() {
  return useLocalStorage(MANUAL_OPTIONS_KEY, DEFAULT_MANUAL_CLEANUP_OPTIONS, ManualCleanupOptions);
}

export type AutoRuleName = keyof CleanupSettings;

/** Switching a rule on stamps a fresh start, so it never reaches back to older chats. */
export function setAutoRuleEnabled(
  settings: CleanupSettings,
  rule: AutoRuleName,
  enabled: boolean,
  nowIso: string,
): CleanupSettings {
  const current = settings[rule];
  if (current.enabled === enabled) return settings;
  return {
    ...settings,
    [rule]: { ...current, enabled, since: enabled ? nowIso : current.since },
  };
}

export function setAutoRuleDays(
  settings: CleanupSettings,
  rule: AutoRuleName,
  days: number,
): CleanupSettings {
  return { ...settings, [rule]: { ...settings[rule], days: clampRuleDays(days) } };
}

const AutoLogEntry = Schema.Struct({
  threadKey: Schema.String,
  title: Schema.String,
  archivedAt: Schema.String,
  rule: Schema.Literals(["oldChats", "newChatLifetime"]),
});
export type AutoLogEntry = typeof AutoLogEntry.Type;
const AutoLog = Schema.Array(AutoLogEntry);

const AUTO_LOG_LIMIT = 100;
const EMPTY_LOG: ReadonlyArray<AutoLogEntry> = [];

export function useAutoArchiveLog() {
  return useLocalStorage(LOG_KEY, EMPTY_LOG, AutoLog);
}

export function appendAutoArchiveLog(entries: ReadonlyArray<AutoLogEntry>) {
  if (entries.length === 0) return;
  writeLocalStorageValue(
    LOG_KEY,
    (current) => [...entries, ...current].slice(0, AUTO_LOG_LIMIT),
    EMPTY_LOG,
    AutoLog,
  );
}

export function removeFromAutoArchiveLog(threadKeys: ReadonlySet<string>) {
  writeLocalStorageValue(
    LOG_KEY,
    (current) => current.filter((entry) => !threadKeys.has(entry.threadKey)),
    EMPTY_LOG,
    AutoLog,
  );
}

/** At most this many chats per automatic pass, so a surprise is small and easy to undo. */
export const AUTO_ARCHIVE_BATCH_LIMIT = 10;
/** A lifetime rule still waits this long after the last reply before archiving. */
const LIFETIME_MIN_IDLE_MS = 6 * 60 * 60 * 1000;

export interface AutoArchiveTarget<T extends CleanupThread> {
  readonly thread: T;
  readonly key: string;
  readonly rule: AutoRuleName;
}

/**
 * The chats an automatic pass may archive. Both rules only look at chats from after the
 * rule was switched on, and every manual-cleanup protection still applies.
 */
export function selectAutoArchiveTargets<T extends CleanupThread>(
  threads: ReadonlyArray<T>,
  baseContext: Omit<CleanupContext, "minIdleMs">,
  settings: CleanupSettings,
): AutoArchiveTarget<T>[] {
  const targets: AutoArchiveTarget<T>[] = [];
  const oldSince = ruleSinceMs(settings.oldChats);
  const lifetimeSince = ruleSinceMs(settings.newChatLifetime);
  if (oldSince === null && lifetimeSince === null) return targets;
  // The manual panel's opt-ins never reach the automatic rules.
  const strict = { ...baseContext, waive: {} };

  for (const thread of threads) {
    const rule = matchingRule(thread, strict, settings, oldSince, lifetimeSince);
    if (rule !== null) targets.push({ thread, key: cleanupThreadKey(thread), rule });
    if (targets.length >= AUTO_ARCHIVE_BATCH_LIMIT) break;
  }
  return targets;
}

function ruleSinceMs(rule: AutoRule): number | null {
  if (!rule.enabled || rule.since === null) return null;
  const ms = Date.parse(rule.since);
  return Number.isNaN(ms) ? null : ms;
}

function matchingRule(
  thread: CleanupThread,
  baseContext: Omit<CleanupContext, "minIdleMs">,
  settings: CleanupSettings,
  oldSince: number | null,
  lifetimeSince: number | null,
): AutoRuleName | null {
  if (oldSince !== null) {
    const verdict = evaluateCleanupCandidate(thread, {
      ...baseContext,
      minIdleMs: clampRuleDays(settings.oldChats.days) * DAY_MS,
    });
    if (verdict.eligible && verdict.lastActivityMs >= oldSince) return "oldChats";
  }
  if (lifetimeSince !== null) {
    const createdMs = Date.parse(thread.createdAt);
    const lifetimeMs = clampRuleDays(settings.newChatLifetime.days) * DAY_MS;
    if (
      !Number.isNaN(createdMs) &&
      createdMs >= lifetimeSince &&
      baseContext.nowMs - createdMs >= lifetimeMs &&
      evaluateCleanupCandidate(thread, { ...baseContext, minIdleMs: LIFETIME_MIN_IDLE_MS }).eligible
    ) {
      return "newChatLifetime";
    }
  }
  return null;
}
