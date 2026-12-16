import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { useParams } from "@tanstack/react-router";
import { AsyncResult } from "effect/reactivity";

import { useNowMinute } from "../../../hooks/useNowMinute";
import { useClientSettingsHydrated } from "../../../hooks/useSettings";
import { environmentAtomList, environmentIdsKey } from "../../../state/environmentAtomList";
import {
  useAllEnvironmentShellsBootstrapped,
  useDelegatedUnderParent,
  useVisibleThreadShells,
} from "../../../state/entities";
import { useEnvironments } from "../../../state/environments";
import { serverEnvironment } from "../../../state/server";
import { resolveThreadRouteRef } from "../../../threadRoutes";
import { useUiStateStore } from "../../../uiStateStore";
import { useForkLabels } from "../labels/ForkLabels";
import { useSidebarSectionIndex } from "../../sidebar/sidebarSections";
import { collectParentThreadKeys, type CleanupContext } from "./cleanupEligibility";

const scheduledTasksAtom = environmentAtomList("fork-cleanup-scheduled-tasks", (environmentId) =>
  serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
);
const scheduledRunThreadsAtom = environmentAtomList(
  "fork-cleanup-scheduled-run-threads",
  (environmentId) => serverEnvironment.scheduledTaskRunThreadsLive({ environmentId, input: {} }),
);

export interface CleanupData {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  /** Without minIdleMs, which each caller picks. */
  readonly context: Omit<CleanupContext, "minIdleMs">;
  /** False while anything the protections depend on is still loading. */
  readonly complete: boolean;
  /** Environments left out because they are offline or their scheduled data did not load. */
  readonly unavailableEnvironmentCount: number;
  /** The sidebar section each sectioned chat shows in, by thread key. */
  readonly sectionNameByThread: ReadonlyMap<string, string>;
}

/** Everything cleanup needs to decide, read live. Mount only where cleanup is in use. */
export function useCleanupData(): CleanupData {
  const threads = useVisibleThreadShells();
  const bootstrapped = useAllEnvironmentShellsBootstrapped();
  const settingsHydrated = useClientSettingsHydrated();
  const delegatedUnderParent = useDelegatedUnderParent();
  const sectionIndex = useSidebarSectionIndex();
  const labels = useForkLabels();
  const localLastVisitedAtById = useUiStateStore((state) => state.threadLastVisitedAtById);
  const nowIso = useNowMinute();
  const routeParams = useParams({ strict: false });
  const activeRef = resolveThreadRouteRef(routeParams);

  const { environments, isReady } = useEnvironments();
  const connected = environments
    .filter((entry) => entry.connection.phase === "connected" && entry.serverConfig !== null)
    .map((entry) => entry.environmentId);
  const idsKey = environmentIdsKey(connected);
  const taskResults = useAtomValue(scheduledTasksAtom(idsKey));
  const runThreadResults = useAtomValue(scheduledRunThreadsAtom(idsKey));

  const readyEnvironmentIds = new Set<string>();
  const scheduledThreadKeys = new Set<string>();
  for (const [index, environmentId] of connected.entries()) {
    const tasks = taskResults[index];
    const runs = runThreadResults[index];
    if (tasks?._tag !== "Success" || runs?._tag !== "Success") continue;
    readyEnvironmentIds.add(environmentId);
    for (const task of AsyncResult.getOrElse(tasks, () => null)?.tasks ?? []) {
      if (task.threadId !== null) {
        scheduledThreadKeys.add(scopedThreadKey(scopeThreadRef(environmentId, task.threadId)));
      }
    }
    for (const { threadId } of AsyncResult.getOrElse(runs, () => null)?.threads ?? []) {
      scheduledThreadKeys.add(scopedThreadKey(scopeThreadRef(environmentId, threadId)));
    }
  }

  const groupedThreadKeys = new Set<string>();
  const sectionNameByThread = new Map<string, string>();
  const sectionNames = new Map(sectionIndex.sections.map((section) => [section.id, section.name]));
  const sectionIdByGroup = sectionIndex.groupSections(threads);
  for (const thread of threads) {
    const sectionId = sectionIndex.forThread(
      thread.environmentId,
      thread.id,
      thread.projectId,
      thread.group?.id,
      sectionIdByGroup,
    );
    if (sectionId !== null) {
      const key = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
      groupedThreadKeys.add(key);
      const name = sectionNames.get(sectionId);
      if (name !== undefined) sectionNameByThread.set(key, name);
    }
  }
  const parentThreadKeys = collectParentThreadKeys(threads);
  for (const key of delegatedUnderParent) parentThreadKeys.add(key);

  const complete = isReady && bootstrapped && settingsHydrated;
  return {
    threads: complete ? threads : [],
    complete,
    unavailableEnvironmentCount: environments.length - readyEnvironmentIds.size,
    sectionNameByThread,
    context: {
      nowMs: Date.parse(`${nowIso}:00Z`),
      activeThreadKey: activeRef === null ? null : scopedThreadKey(activeRef),
      readyEnvironmentIds,
      scheduledThreadKeys,
      followUpThreadKeys: new Set(Object.keys(labels)),
      groupedThreadKeys,
      parentThreadKeys,
      localLastVisitedAt: (key) => localLastVisitedAtById[key],
    },
  };
}
