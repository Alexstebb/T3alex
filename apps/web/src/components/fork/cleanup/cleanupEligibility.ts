import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { threadRuntimeCanArchive } from "@t3tools/client-runtime/state/models";
import { resolveThreadListRowStatus } from "@t3tools/client-runtime/state/thread-status";
import { isListedThreadLineage } from "@t3tools/contracts";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";

import { sectionLampToneOfVisitedThread } from "../../sidebar/sidebarSectionLamp.logic";

export const DAY_MS = 24 * 60 * 60 * 1000;

/** Why a chat stays put. The first reason that applies is the one reported. */
export const CLEANUP_PROTECTION_REASONS = [
  "archived",
  "uncertain",
  "active",
  "running",
  "limitStopped",
  "backgroundLeftover",
  "needsYou",
  "unread",
  "pinned",
  "followUp",
  "scheduled",
  "linked",
  "grouped",
  "snoozed",
  "keptActive",
  "notFinished",
  "tooRecent",
] as const;

export type CleanupProtectionReason = (typeof CLEANUP_PROTECTION_REASONS)[number];

/** Protections the manual cleanup can waive when the user opts in. */
export type CleanupWaiver = "unread" | "grouped";

export type CleanupVerdict =
  | {
      readonly eligible: true;
      readonly lastActivityMs: number;
      /** The opted-in waivers this chat needed; empty when it qualifies on its own. */
      readonly waived: ReadonlyArray<CleanupWaiver>;
    }
  | { readonly eligible: false; readonly reason: CleanupProtectionReason };

export interface CleanupContext {
  readonly nowMs: number;
  /** Chats must have been quiet at least this long. */
  readonly minIdleMs: number;
  readonly activeThreadKey: string | null;
  /** Environments whose shells, scheduled tasks and run lookups all loaded. */
  readonly readyEnvironmentIds: ReadonlySet<string>;
  /** Thread keys scheduled tasks post to or started. */
  readonly scheduledThreadKeys: ReadonlySet<string>;
  /** Thread keys with a follow-up label. */
  readonly followUpThreadKeys: ReadonlySet<string>;
  /** Thread keys placed in or pulled into a sidebar section by the user. */
  readonly groupedThreadKeys: ReadonlySet<string>;
  /** Thread keys that other chats point to as parent, or that delegated work. */
  readonly parentThreadKeys: ReadonlySet<string>;
  readonly localLastVisitedAt: (threadKey: string) => string | undefined;
  /** Manual cleanup only; the automatic rules never pass it. */
  readonly waive?: { readonly unread?: boolean; readonly grouped?: boolean };
}

export type CleanupThread = Pick<
  EnvironmentThreadShell,
  | "environmentId"
  | "id"
  | "title"
  | "projectId"
  | "lineage"
  | "forkedFrom"
  | "linkOrigin"
  | "delegatedFrom"
  | "handoff"
  | "workflowRun"
  | "latestRun"
  | "runtime"
  | "hasPendingApprovals"
  | "hasPendingUserInput"
  | "pendingSubagentRequest"
  | "pendingGuestMessageCount"
  | "pendingBackgroundTasks"
  | "runningSubagentCount"
  | "blockedOnThreadWait"
  | "connectionPhase"
  | "remoteWorking"
  | "hasActionableProposedPlan"
  | "latestUserMessageAt"
  | "createdAt"
  | "updatedAt"
  | "archivedAt"
  | "deletedAt"
  | "settledOverride"
  | "snoozedUntil"
  | "pinnedAt"
  | "autoSettleDisabledAt"
  | "group"
  | "lastVisitedAt"
  | "limitRecovery"
  | "titleRegeneration"
  | "issues"
  | "pullRequests"
  | "linkedPullRequest"
> & {
  readonly source?: EnvironmentThreadShell["source"] | undefined;
};

export function cleanupThreadKey(thread: Pick<CleanupThread, "environmentId" | "id">): string {
  return scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
}

function parseMs(value: string | null | undefined): number | null {
  if (value == null) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

/** The most recent sign of life: a reply, a message, or any change to the chat. */
function lastActivityMs(thread: CleanupThread): number | null {
  const times = [
    parseMs(thread.updatedAt),
    parseMs(thread.latestRun?.completedAt),
    parseMs(thread.latestUserMessageAt),
  ];
  const known = times.filter((time): time is number => time !== null);
  return known.length === 0 ? null : Math.max(...known);
}

function hasRelations(thread: CleanupThread): boolean {
  return (
    !isListedThreadLineage(thread.lineage) ||
    thread.lineage.parentThreadId !== null ||
    thread.forkedFrom !== null ||
    thread.linkOrigin != null ||
    thread.delegatedFrom != null ||
    thread.handoff != null ||
    thread.workflowRun != null ||
    (thread.issues?.length ?? 0) > 0 ||
    thread.pullRequests.length > 0 ||
    thread.linkedPullRequest != null
  );
}

function needsUser(thread: CleanupThread): boolean {
  return (
    thread.hasPendingApprovals ||
    thread.hasPendingUserInput ||
    thread.pendingSubagentRequest != null ||
    (thread.pendingGuestMessageCount ?? 0) > 0 ||
    thread.hasActionableProposedPlan ||
    thread.source?.pendingRuntimeRequest != null ||
    thread.pendingBackgroundTasks.some((task) => task.needsUserAction === true)
  );
}

/**
 * Why a chat counts as busy. Real work in progress comes first; a usage-limit stop and
 * leftover background commands are reported apart, since a restart can leave them behind.
 */
function busyReason(
  thread: CleanupThread,
): "running" | "limitStopped" | "backgroundLeftover" | null {
  if (
    !threadRuntimeCanArchive(thread.runtime) ||
    thread.runtime?.activeRunId != null ||
    thread.blockedOnThreadWait === true ||
    thread.remoteWorking === true ||
    (thread.runningSubagentCount ?? 0) > 0 ||
    thread.titleRegeneration != null ||
    backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks)
  ) {
    return "running";
  }
  if (thread.limitRecovery != null) return "limitStopped";
  if (thread.pendingBackgroundTasks.length > 0) return "backgroundLeftover";
  return null;
}

/**
 * Whether a chat may be archived by cleanup. Every doubt protects the chat: missing data,
 * any relationship to other work, anything the user still has to see or answer.
 */
export function evaluateCleanupCandidate(
  thread: CleanupThread,
  context: CleanupContext,
): CleanupVerdict {
  const key = cleanupThreadKey(thread);
  const reject = (reason: CleanupProtectionReason): CleanupVerdict => ({ eligible: false, reason });

  if (thread.archivedAt !== null || thread.deletedAt !== null) return reject("archived");
  if (!context.readyEnvironmentIds.has(thread.environmentId)) return reject("uncertain");
  if (thread.connectionPhase !== undefined) return reject("uncertain");
  const activity = lastActivityMs(thread);
  if (activity === null || parseMs(thread.createdAt) === null) return reject("uncertain");
  if (key === context.activeThreadKey) return reject("active");
  const busy = busyReason(thread);
  if (busy !== null) return reject(busy);
  if (needsUser(thread)) return reject("needsYou");

  const waived: CleanupWaiver[] = [];
  const visitedAt = context.localLastVisitedAt(key);
  const lastVisited = thread.lastVisitedAt === undefined ? visitedAt : thread.lastVisitedAt;
  const visitedMs = lastVisited == null ? null : parseMs(lastVisited);
  if (lastVisited != null && visitedMs === null) return reject("unread");
  const tone = sectionLampToneOfVisitedThread(thread, visitedAt);
  // Anything but an unseen clean finish (a failure, a limit) stays protected.
  if (tone !== null && tone !== "done") return reject("unread");
  // Never opened, or opened before the last reply: the user has not seen how it ended.
  if (visitedMs === null || visitedMs < activity - 1000 || tone === "done") {
    if (context.waive?.unread !== true) return reject("unread");
    waived.push("unread");
  }

  if (thread.pinnedAt != null) return reject("pinned");
  if (context.followUpThreadKeys.has(key)) return reject("followUp");
  if (context.scheduledThreadKeys.has(key)) return reject("scheduled");
  if (hasRelations(thread) || context.parentThreadKeys.has(key)) return reject("linked");
  if (thread.group != null || context.groupedThreadKeys.has(key)) {
    if (context.waive?.grouped !== true) return reject("grouped");
    waived.push("grouped");
  }
  if (parseMs(thread.snoozedUntil) !== null) return reject("snoozed");
  if (thread.autoSettleDisabledAt != null || thread.settledOverride === "active") {
    return reject("keptActive");
  }

  const run = thread.latestRun;
  if (
    run === null ||
    run.status !== "completed" ||
    parseMs(run.completedAt) === null ||
    resolveThreadListRowStatus(thread) !== "ready"
  ) {
    return reject("notFinished");
  }
  if (context.nowMs - activity < context.minIdleMs) return reject("tooRecent");
  return { eligible: true, lastActivityMs: activity, waived };
}

export interface CleanupCandidate<T extends CleanupThread> {
  readonly thread: T;
  readonly key: string;
  readonly lastActivityMs: number;
  readonly waived: ReadonlyArray<CleanupWaiver>;
}

export interface CleanupSelection<T extends CleanupThread> {
  /** Oldest activity first. */
  readonly eligible: ReadonlyArray<CleanupCandidate<T>>;
  readonly protectedCounts: Readonly<Partial<Record<CleanupProtectionReason, number>>>;
}

export function selectCleanupCandidates<T extends CleanupThread>(
  threads: ReadonlyArray<T>,
  context: CleanupContext,
): CleanupSelection<T> {
  const eligible: CleanupCandidate<T>[] = [];
  const protectedCounts: Partial<Record<CleanupProtectionReason, number>> = {};
  for (const thread of threads) {
    const verdict = evaluateCleanupCandidate(thread, context);
    if (verdict.eligible) {
      eligible.push({
        thread,
        key: cleanupThreadKey(thread),
        lastActivityMs: verdict.lastActivityMs,
        waived: verdict.waived,
      });
    } else if (verdict.reason !== "archived") {
      protectedCounts[verdict.reason] = (protectedCounts[verdict.reason] ?? 0) + 1;
    }
  }
  eligible.sort((a, b) => a.lastActivityMs - b.lastActivityMs);
  return { eligible, protectedCounts };
}

/** Parents of listed chats: forks, subagents and side chats keep their parent. */
export function collectParentThreadKeys(
  threads: ReadonlyArray<Pick<CleanupThread, "environmentId" | "lineage" | "forkedFrom">>,
): Set<string> {
  const parents = new Set<string>();
  for (const thread of threads) {
    const parentId =
      thread.forkedFrom?.type === "run"
        ? thread.forkedFrom.threadId
        : thread.lineage.parentThreadId;
    if (parentId != null)
      parents.add(scopedThreadKey(scopeThreadRef(thread.environmentId, parentId)));
  }
  return parents;
}
