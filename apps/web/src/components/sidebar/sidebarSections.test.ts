import { EnvironmentId, ProjectId, ThreadId, type ThreadGroup } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadFixture } from "../../test-fixtures";
import type { Thread } from "../../types";
import { arrangeSectionGroupRows, parseSectionDropTarget } from "./sidebarSectionGroups.logic";
import {
  indexSidebarSections,
  linkSidebarSectionProject,
  moveThreadsToSidebarSection,
  setSidebarSectionChatProject,
  sidebarSectionChatProject,
  splitCustomSidebarSections,
  type CustomSidebarSection,
} from "./sidebarSections";

const section = (patch: Partial<CustomSidebarSection> = {}): CustomSidebarSection => ({
  id: "a",
  name: "Kunder",
  collapsed: false,
  threadKeys: [],
  ...patch,
});

const projects = new Map([
  ["claude", { title: "Claude", workspaceRoot: "/docs/Claude", archivedAt: null }],
  ["linked", { title: "Linked", workspaceRoot: "/docs/linked", archivedAt: null }],
  ["old", { title: "Old", workspaceRoot: "/docs/old", archivedAt: "2026-11-23T00:00:00.000Z" }],
]);
const find = (ref: { projectId: string }) => projects.get(ref.projectId) ?? null;

describe("sidebarSectionChatProject", () => {
  it("prefers the linked project, then the chat folder, else none", () => {
    expect(sidebarSectionChatProject(section(), find)).toBeNull();
    expect(
      sidebarSectionChatProject(section({ chatProjectKey: "local:claude" }), find),
    ).toMatchObject({ mode: "chat", available: true, ref: { projectId: "claude" } });
    expect(
      sidebarSectionChatProject(
        section({ projectKey: "local:linked", chatProjectKey: "local:claude" }),
        find,
      ),
    ).toMatchObject({ mode: "link", available: true, ref: { projectId: "linked" } });
  });

  it("reports a deleted or archived project as unavailable", () => {
    expect(sidebarSectionChatProject(section({ projectKey: "local:gone" }), find)).toMatchObject({
      mode: "link",
      available: false,
      project: null,
    });
    expect(sidebarSectionChatProject(section({ chatProjectKey: "local:old" }), find)).toMatchObject(
      { mode: "chat", available: false, project: { workspaceRoot: "/docs/old" } },
    );
  });
});

describe("setSidebarSectionChatProject", () => {
  it("lets several sections share a chat folder and clears one without touching the others", () => {
    const sections = [section(), section({ id: "b", name: "Privat" })];
    const both = setSidebarSectionChatProject(
      setSidebarSectionChatProject(sections, "a", "local:claude"),
      "b",
      "local:claude",
    );
    expect(both.map((item) => item.chatProjectKey)).toEqual(["local:claude", "local:claude"]);
    const cleared = setSidebarSectionChatProject(both, "a", undefined);
    expect("chatProjectKey" in cleared[0]!).toBe(false);
    expect(cleared[1]).toBe(both[1]);
  });

  it("leaves linking one section per project as it was", () => {
    const sections = [section({ chatProjectKey: "local:claude" }), section({ id: "b" })];
    const linked = linkSidebarSectionProject(sections, "a", "local:claude");
    expect(linkSidebarSectionProject(linked, "b", "local:claude")).toBe(linked);
    expect(linked[0]).toMatchObject({ projectKey: "local:claude", chatProjectKey: "local:claude" });
  });
});

describe("native groups in permanent sections", () => {
  const environmentId = EnvironmentId.make("local");
  const clients: ThreadGroup = { id: "clients", name: "Clients" };
  const chat = (id: string, project: string, group?: ThreadGroup, patch: Partial<Thread> = {}) =>
    makeThreadFixture({
      environmentId,
      id: ThreadId.make(id),
      projectId: ProjectId.make(project),
      title: id,
      runtime: null,
      latestRun: null,
      ...(group ? { group } : {}),
      ...patch,
    });
  const place = (sections: readonly CustomSidebarSection[], threads: readonly Thread[]) => {
    const index = indexSidebarSections(sections);
    const byGroup = index.groupSections(threads);
    return Object.fromEntries(
      threads.map((thread) => [
        thread.id,
        index.forThread(environmentId, thread.id, thread.projectId, thread.group?.id, byGroup),
      ]),
    );
  };

  it("keeps a group together in the section its members were placed in, across projects", () => {
    const sections = [section({ threadKeys: ["local:placed"] }), section({ id: "b" })];
    expect(
      place(sections, [
        chat("placed", "one", clients),
        chat("joined", "two", clients),
        chat("loose", "two"),
      ]),
    ).toEqual({ placed: "a", joined: "a", loose: null });
  });

  it("keeps grouped chats of a linked project in its section and lets hand placement win", () => {
    const sections = [
      section({ projectKey: "local:linked" }),
      section({ id: "b", threadKeys: ["local:elsewhere"] }),
    ];
    expect(
      place(sections, [
        chat("in-link", "linked", clients),
        chat("other-project", "two", clients),
        chat("elsewhere", "linked", clients),
      ]),
    ).toEqual({ "in-link": "b", "other-project": "b", elsewhere: "b" });
    expect(
      place(sections, [chat("in-link", "linked", clients), chat("other-project", "two", clients)]),
    ).toEqual({ "in-link": "a", "other-project": "a" });
  });

  it("still lets a group reuse a section's UUID", () => {
    expect(place([section()], [chat("agent", "two", { id: "a", name: "Kunder" })])).toEqual({
      agent: "a",
    });
  });

  it("takes a group out of a section it only inherited, and lets it back in by hand", () => {
    const sections = [section({ threadKeys: ["local:placed"] })];
    const threads = [chat("placed", "one", clients), chat("joined", "two", clients)];
    const holding = new Map([
      ["local:placed", "a"],
      ["local:joined", "a"],
    ]);
    const removed = moveThreadsToSidebarSection(
      sections,
      ["local:placed", "local:joined"],
      null,
      holding,
    );
    expect(removed[0]).toMatchObject({
      threadKeys: [],
      excludedThreadKeys: ["local:placed", "local:joined"],
    });
    expect(place(removed, threads)).toEqual({ placed: null, joined: null });
    const back = moveThreadsToSidebarSection(removed, ["local:joined"], "a");
    expect(back[0]).toMatchObject({
      threadKeys: ["local:joined"],
      excludedThreadKeys: ["local:placed"],
    });
    expect(place(back, threads)).toEqual({ placed: null, joined: "a" });
  });

  it("lists a group under one heading in place of its first member, as one row of the limit", () => {
    const threads = [
      chat("first", "one"),
      chat("g1", "one", clients),
      chat("second", "one"),
      chat("g2", "two", clients),
      chat("third", "one"),
    ];
    const arrange = (collapsed: boolean, route: string | null = null) =>
      arrangeSectionGroupRows<Thread>({
        threads,
        keyOf: (thread) => thread.id,
        toneOf: (thread) => (thread.id === "g2" ? "input" : null),
        isPinned: () => false,
        routeThreadKey: route,
        limit: 3,
        isGroupCollapsed: () => collapsed,
      });
    const label = (result: ReturnType<typeof arrange>) =>
      result.rows.map((row) =>
        row.kind === "group" ? `[${row.heading.group.name}]` : String(row.thread.id),
      );
    const open = arrange(false);
    expect(label(open)).toEqual(["[Clients]", "g1", "g2", "first", "second"]);
    expect(open.foldedCount).toBe(1);
    const closed = arrange(true, "g1");
    expect(label(closed)).toEqual(["[Clients]", "g1", "first", "second"]);
    const heading = closed.rows[0];
    expect(heading?.kind === "group" && heading.heading.lamp?.tone).toBe("input");
    expect(closed.threads.map((thread) => thread.id)).toEqual(["g1", "first", "second"]);
  });

  it("renders a placed group's heading in its section instead of the native outline", () => {
    const threads = [chat("placed", "one", clients), chat("joined", "two", clients)];
    const split = splitCustomSidebarSections(
      {
        pinnedThreads: [],
        activeThreads: threads,
        workingThreads: [],
        snoozedThreads: [],
        settledThreads: [],
      },
      indexSidebarSections([section({ threadKeys: ["local:placed"] })]),
      null,
    );
    expect(split.activeThreads).toEqual([]);
    expect(split.customSectionThreads.sectionIdByGroup.get("clients")).toBe("a");
    expect(split.customSectionThreads.groups[0]?.rows.map((row) => row.kind)).toEqual([
      "group",
      "thread",
      "thread",
    ]);
  });

  it("reads a group heading's drop target back", () => {
    expect(parseSectionDropTarget("a#group:clients")).toEqual({
      sectionId: "a",
      groupId: "clients",
    });
    expect(parseSectionDropTarget("section:clear")).toEqual({
      sectionId: "section:clear",
      groupId: null,
    });
  });
});
