import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, RunId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadFixture } from "../../../test-fixtures";
import {
  DAY_MS,
  collectParentThreadKeys,
  evaluateCleanupCandidate,
  selectCleanupCandidates,
  type CleanupContext,
  type CleanupThread,
} from "./cleanupEligibility";
import {
  AUTO_ARCHIVE_BATCH_LIMIT,
  DEFAULT_CLEANUP_SETTINGS,
  selectAutoArchiveTargets,
  setAutoRuleEnabled,
} from "./cleanupSettings";

const environmentId = EnvironmentId.make("local");
const NOW = Date.parse("2026-12-16T12:00:00.000Z");
const daysAgo = (days: number) => new Date(NOW - days * DAY_MS).toISOString();

function finishedChat(id: string, overrides: Partial<CleanupThread> = {}): CleanupThread {
  const base = makeThreadFixture({ environmentId, id: ThreadId.make(id) });
  const quietSince = daysAgo(40);
  return {
    ...base,
    title: id,
    createdAt: daysAgo(45),
    updatedAt: quietSince,
    latestUserMessageAt: daysAgo(41),
    lastVisitedAt: daysAgo(39),
    latestRun: {
      runId: RunId.make(`${id}-run`),
      status: "completed",
      requestedAt: daysAgo(41),
      startedAt: daysAgo(41),
      completedAt: quietSince,
      assistantMessageId: null,
    },
    runtime: null,
    ...overrides,
  } as CleanupThread;
}

const keyOf = (id: string) => scopedThreadKey(scopeThreadRef(environmentId, ThreadId.make(id)));

function context(overrides: Partial<CleanupContext> = {}): CleanupContext {
  return {
    nowMs: NOW,
    minIdleMs: 7 * DAY_MS,
    activeThreadKey: null,
    readyEnvironmentIds: new Set([environmentId]),
    scheduledThreadKeys: new Set(),
    followUpThreadKeys: new Set(),
    groupedThreadKeys: new Set(),
    parentThreadKeys: new Set(),
    localLastVisitedAt: () => undefined,
    ...overrides,
  };
}

describe("evaluateCleanupCandidate", () => {
  it("offers a read, finished one-off chat that has been quiet long enough", () => {
    expect(evaluateCleanupCandidate(finishedChat("a"), context())).toMatchObject({
      eligible: true,
    });
  });

  it.each([
    ["pinned", { pinnedAt: daysAgo(50) }],
    ["unread", { lastVisitedAt: null }],
    ["unread", { lastVisitedAt: daysAgo(42) }],
    ["needsYou", { hasPendingApprovals: true }],
    ["needsYou", { hasPendingUserInput: true }],
    ["running", { runtime: { status: "running", activeRunId: RunId.make("r") } }],
    ["linked", { delegatedFrom: { environmentId, threadId: ThreadId.make("p") } }],
    ["linked", { linkOrigin: { sessionId: "s", label: "agent" } }],
    ["grouped", { group: { id: "g", name: "Group" } }],
    ["snoozed", { snoozedUntil: daysAgo(-1) }],
    ["keptActive", { settledOverride: "active" }],
    ["notFinished", { latestRun: null }],
    ["archived", { archivedAt: daysAgo(1) }],
  ] as const)("protects %s chats", (reason, overrides) => {
    expect(
      evaluateCleanupCandidate(finishedChat("a", overrides as Partial<CleanupThread>), context()),
    ).toEqual({ eligible: false, reason });
  });

  it("protects chats named by context: open, follow-up, scheduled, sections, parents", () => {
    const thread = finishedChat("a");
    const key = keyOf("a");
    const set = new Set([key]);
    expect(evaluateCleanupCandidate(thread, context({ activeThreadKey: key }))).toEqual({
      eligible: false,
      reason: "active",
    });
    for (const [field, reason] of [
      ["followUpThreadKeys", "followUp"],
      ["scheduledThreadKeys", "scheduled"],
      ["groupedThreadKeys", "grouped"],
      ["parentThreadKeys", "linked"],
    ] as const) {
      expect(evaluateCleanupCandidate(thread, context({ [field]: set }))).toEqual({
        eligible: false,
        reason,
      });
    }
  });

  it("treats an environment without complete data as uncertain", () => {
    expect(
      evaluateCleanupCandidate(finishedChat("a"), context({ readyEnvironmentIds: new Set() })),
    ).toEqual({ eligible: false, reason: "uncertain" });
  });

  it("waits until the chat has been quiet for the chosen time", () => {
    expect(
      evaluateCleanupCandidate(finishedChat("a"), context({ minIdleMs: 60 * DAY_MS })),
    ).toEqual({ eligible: false, reason: "tooRecent" });
  });
});

describe("selectCleanupCandidates", () => {
  it("lists eligible chats oldest first and counts the protected ones by reason", () => {
    const older = finishedChat("older", {
      updatedAt: daysAgo(80),
      latestUserMessageAt: daysAgo(81),
      latestRun: { ...finishedChat("x").latestRun!, completedAt: daysAgo(80) },
      lastVisitedAt: daysAgo(79),
    });
    const result = selectCleanupCandidates(
      [finishedChat("newer"), older, finishedChat("pinned", { pinnedAt: daysAgo(1) })],
      context(),
    );
    expect(result.eligible.map(({ key }) => key)).toEqual([keyOf("older"), keyOf("newer")]);
    expect(result.protectedCounts).toEqual({ pinned: 1 });
  });

  it("finds parents through lineage and run forks", () => {
    const child = finishedChat("child", {
      lineage: {
        rootThreadId: ThreadId.make("root"),
        parentThreadId: ThreadId.make("root"),
        relationshipToParent: "fork",
      },
    });
    expect(collectParentThreadKeys([child])).toEqual(new Set([keyOf("root")]));
  });
});

describe("selectAutoArchiveTargets", () => {
  const { minIdleMs: _unused, ...base } = context();

  it("does nothing while both rules are off (the default)", () => {
    expect(selectAutoArchiveTargets([finishedChat("a")], base, DEFAULT_CLEANUP_SETTINGS)).toEqual(
      [],
    );
  });

  it("never reaches back to chats that went quiet before the rule was switched on", () => {
    const settings = setAutoRuleEnabled(
      DEFAULT_CLEANUP_SETTINGS,
      "oldChats",
      true,
      new Date(NOW - 35 * DAY_MS).toISOString(),
    );
    // Quiet for 40 days, i.e. since before the opt-in 35 days ago.
    expect(selectAutoArchiveTargets([finishedChat("a")], base, settings)).toEqual([]);

    const quietAfterOptIn = finishedChat("b", {
      updatedAt: daysAgo(31),
      latestUserMessageAt: daysAgo(32),
      latestRun: { ...finishedChat("x").latestRun!, completedAt: daysAgo(31) },
      lastVisitedAt: daysAgo(30),
    });
    expect(
      selectAutoArchiveTargets([quietAfterOptIn], base, settings).map(({ rule }) => rule),
    ).toEqual(["oldChats"]);
  });

  it("gives chats created after opting in a lifetime, with protections intact", () => {
    const settings = setAutoRuleEnabled(
      DEFAULT_CLEANUP_SETTINGS,
      "newChatLifetime",
      true,
      daysAgo(60),
    );
    expect(
      selectAutoArchiveTargets([finishedChat("a")], base, settings).map(({ rule }) => rule),
    ).toEqual(["newChatLifetime"]);
    expect(
      selectAutoArchiveTargets([finishedChat("a", { pinnedAt: daysAgo(1) })], base, settings),
    ).toEqual([]);
    expect(
      selectAutoArchiveTargets([finishedChat("a", { createdAt: daysAgo(61) })], base, {
        ...settings,
      }),
    ).toEqual([]);
  });

  it("caps each pass", () => {
    const settings = setAutoRuleEnabled(
      DEFAULT_CLEANUP_SETTINGS,
      "newChatLifetime",
      true,
      daysAgo(60),
    );
    const many = Array.from({ length: AUTO_ARCHIVE_BATCH_LIMIT + 5 }, (_, i) =>
      finishedChat(`t${i}`),
    );
    expect(selectAutoArchiveTargets(many, base, settings)).toHaveLength(AUTO_ARCHIVE_BATCH_LIMIT);
  });
});
