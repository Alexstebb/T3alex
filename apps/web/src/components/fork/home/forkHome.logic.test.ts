import { threadKey } from "@t3tools/client-runtime/state/entities";
import { EnvironmentId, ProjectId, RunId, ScheduledTaskId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { SectionLampTone } from "../../sidebar/sidebarSectionLamp.logic";
import {
  celebrationRemainingMs,
  collectNeedsYou,
  collectWorking,
  groupHomeDashboard,
  homeSignalAttributes,
  homeThreadKey,
  latestLongRunCompletion,
  resolveSentralbord,
  scheduledToday,
  type HomeThread,
} from "./forkHome.logic";

const environmentId = EnvironmentId.make("local");
const NOW = Date.parse("2026-12-16T12:00:00.000Z");

type TestThread = HomeThread & { readonly tone: SectionLampTone | null };

function thread(id: string, overrides: Partial<TestThread> = {}): TestThread {
  const threadId = ThreadId.make(id);
  return {
    environmentId,
    id: threadId,
    projectId: ProjectId.make("project"),
    title: id,
    archivedAt: null,
    createdAt: "2026-12-16T08:00:00.000Z",
    updatedAt: "2026-12-16T10:00:00.000Z",
    snoozedUntil: null,
    pinnedAt: null,
    latestRun: null,
    lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
    tone: null,
    ...overrides,
  };
}

function input(
  threads: readonly TestThread[],
  extra: { delegated?: string[]; runs?: string[] } = {},
) {
  return {
    threads,
    delegatedUnderParent: new Set(extra.delegated ?? []),
    scheduledRunThreadKeys: new Set(extra.runs ?? []),
    toneOf: (candidate: TestThread) => candidate.tone,
    now: NOW,
  };
}

const keyOf = (id: string) => homeThreadKey(thread(id));
const ids = (entries: readonly { readonly thread: TestThread }[]) =>
  entries.map((entry) => entry.thread.title);

describe("collectNeedsYou", () => {
  it("collects every waiting state and leaves out working and quiet chats", () => {
    const entries = collectNeedsYou(
      input([
        thread("quiet"),
        thread("working", { tone: "working" }),
        thread("question", { tone: "input" }),
        thread("done", { tone: "done" }),
        thread("guest", { tone: "request" }),
        thread("limit", { tone: "limited" }),
        thread("failure", { tone: "failed" }),
        thread("approve", { tone: "approval" }),
      ]),
    );
    expect(entries.map((entry) => [entry.thread.title, entry.tone])).toEqual([
      ["approve", "approval"],
      ["question", "input"],
      ["guest", "request"],
      ["limit", "limited"],
      ["failure", "failed"],
      ["done", "done"],
    ]);
  });

  it("puts the newest first within a tone", () => {
    const entries = collectNeedsYou(
      input([
        thread("older", { tone: "input", updatedAt: "2026-12-16T09:00:00.000Z" }),
        thread("newer", { tone: "input", updatedAt: "2026-12-16T11:00:00.000Z" }),
      ]),
    );
    expect(ids(entries)).toEqual(["newer", "older"]);
  });

  it("drops a chat once it is handled or read", () => {
    const waiting = thread("chat", { tone: "done" });
    expect(ids(collectNeedsYou(input([waiting])))).toEqual(["chat"]);
    expect(collectNeedsYou(input([{ ...waiting, tone: null }]))).toEqual([]);
  });

  it("skips archived, snoozed, subagent and delegated chats", () => {
    const parent = ThreadId.make("parent");
    const entries = collectNeedsYou(
      input(
        [
          thread("archived", { tone: "input", archivedAt: "2026-12-16T09:00:00.000Z" }),
          thread("snoozed", { tone: "input", snoozedUntil: "2026-12-16T13:00:00.000Z" }),
          thread("woke", { tone: "input", snoozedUntil: "2026-12-16T11:00:00.000Z" }),
          thread("subagent", {
            tone: "input",
            lineage: {
              rootThreadId: parent,
              parentThreadId: parent,
              relationshipToParent: "subagent",
            },
          }),
          thread("delegated", { tone: "failed" }),
        ],
        // The parent set uses entity keys, not scoped keys.
        { delegated: [threadKey({ environmentId, threadId: ThreadId.make("delegated") })] },
      ),
    );
    expect(ids(entries)).toEqual(["woke"]);
  });

  it("leaves a scheduled run's unread reply to the Scheduled group, but not its questions", () => {
    const entries = collectNeedsYou(
      input(
        [
          thread("run-done", { tone: "done" }),
          thread("run-question", { tone: "input" }),
          thread("run-pinned", { tone: "done", pinnedAt: "2026-12-16T09:00:00.000Z" }),
        ],
        { runs: [keyOf("run-done"), keyOf("run-question"), keyOf("run-pinned")] },
      ),
    );
    expect(ids(entries)).toEqual(["run-question", "run-pinned"]);
  });
});

describe("collectWorking", () => {
  it("lists working chats, longest running first", () => {
    const run = (startedAt: string) => ({
      runId: RunId.make("run"),
      status: "running" as const,
      requestedAt: startedAt,
      startedAt,
      completedAt: null,
      assistantMessageId: null,
    });
    const working = collectWorking(
      input([
        thread("recent", { tone: "working", latestRun: run("2026-12-16T11:50:00.000Z") }),
        thread("idle"),
        thread("long", { tone: "working", latestRun: run("2026-12-16T11:00:00.000Z") }),
      ]),
    );
    expect(working.map((candidate) => candidate.title)).toEqual(["long", "recent"]);
  });
});

describe("scheduledToday", () => {
  const row = (id: string, nextRunAt: string | null, enabled = true) => ({
    environmentId,
    task: { id: ScheduledTaskId.make(id), title: id, enabled, nextRunAt },
  });

  it("keeps enabled tasks that run later today, soonest first", () => {
    const at = (day: number, hours: number, minutes = 0) =>
      new Date(2026, 11, day, hours, minutes).toISOString();
    const noon = Date.parse(at(16, 12));
    const rows = [
      row("later", at(16, 18)),
      row("soon", at(16, 12, 10)),
      row("paused", at(16, 13), false),
      row("unscheduled", null),
      row("tomorrow", at(17, 8)),
      row("earlier", at(16, 7)),
    ];
    expect(scheduledToday(rows, noon).map(({ task }) => task.title)).toEqual(["soon", "later"]);
  });
});

describe("groupHomeDashboard", () => {
  it("splits waiting chats into needs you and done-unread", () => {
    const dashboard = groupHomeDashboard({
      ...input([
        thread("question", { tone: "input" }),
        thread("reply", { tone: "done" }),
        thread("busy", { tone: "working" }),
        thread("broken", { tone: "failed" }),
      ]),
      scheduledRows: [],
    });
    expect(ids(dashboard.needsYou)).toEqual(["question", "broken"]);
    expect(ids(dashboard.doneUnread)).toEqual(["reply"]);
    expect(dashboard.working.map((candidate) => candidate.title)).toEqual(["busy"]);
    expect(dashboard.scheduledToday).toEqual([]);
  });
});

describe("resolveSentralbord", () => {
  const PREFIX = "🧭 Sentralbordet";

  it("picks the newest unarchived chat with the prefix", () => {
    const resolved = resolveSentralbord(
      [
        thread("yesterday", {
          title: "🧭 Sentralbordet – 15.12",
          createdAt: "2026-12-15T06:00:00.000Z",
          archivedAt: "2026-12-16T06:00:00.000Z",
        }),
        thread("older", {
          title: "🧭 Sentralbordet – 14.12",
          createdAt: "2026-12-14T06:00:00.000Z",
        }),
        thread("today", {
          title: "🧭 Sentralbordet – 16.12",
          createdAt: "2026-12-16T06:00:00.000Z",
        }),
        thread("other", {
          title: "Om Sentralbordet",
          createdAt: "2026-12-16T09:00:00.000Z",
        }),
      ],
      PREFIX,
    );
    expect(resolved?.id).toBe(ThreadId.make("today"));
  });

  it("returns null when there is none or the prefix is blank", () => {
    expect(resolveSentralbord([thread("chat")], PREFIX)).toBeNull();
    expect(resolveSentralbord([thread("chat", { title: "🧭 Sentralbordet" })], "  ")).toBeNull();
  });
});

describe("cat signals", () => {
  it("maps state to html attributes", () => {
    expect(homeSignalAttributes({ needsYouCount: 2, workingCount: 0, usageWarning: true })).toEqual(
      {
        "data-fork-needs-you": "2",
        "data-fork-all-idle": "",
        "data-fork-working": null,
        "data-fork-usage-warning": "",
      },
    );
    expect(
      homeSignalAttributes({ needsYouCount: 0, workingCount: 3, usageWarning: false }),
    ).toEqual({
      "data-fork-needs-you": null,
      "data-fork-all-idle": null,
      "data-fork-working": "3",
      "data-fork-usage-warning": null,
    });
  });

  it("celebrates only the newest long, completed run, and only briefly", () => {
    const run = (status: "completed" | "failed", minutes: number, completedAt: string) => ({
      runId: RunId.make("run"),
      status,
      requestedAt: null,
      startedAt: new Date(Date.parse(completedAt) - minutes * 60_000).toISOString(),
      completedAt,
      assistantMessageId: null,
    });
    const threads = [
      thread("short", { latestRun: run("completed", 1, "2026-12-16T11:59:59.000Z") }),
      thread("failed", { latestRun: run("failed", 30, "2026-12-16T11:59:58.000Z") }),
      thread("long", { latestRun: run("completed", 20, "2026-12-16T11:59:55.000Z") }),
      thread("old", { latestRun: run("completed", 20, "2026-12-16T09:00:00.000Z") }),
    ];
    const completedAt = latestLongRunCompletion(input(threads));
    expect(completedAt).toBe(Date.parse("2026-12-16T11:59:55.000Z"));
    expect(celebrationRemainingMs(completedAt, NOW, 8_000)).toBe(3_000);
    expect(celebrationRemainingMs(completedAt, NOW + 10_000, 8_000)).toBe(0);
    expect(celebrationRemainingMs(null, NOW, 8_000)).toBe(0);
  });
});
