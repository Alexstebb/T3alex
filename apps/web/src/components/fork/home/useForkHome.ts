import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { useNavigate } from "@tanstack/react-router";

import { useNowMinute } from "../../../hooks/useNowMinute";
import { useDelegatedUnderParent, useQuietThreadShells } from "../../../state/entities";
import { buildThreadRouteParams } from "../../../threadRoutes";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useUiStateStore } from "../../../uiStateStore";
import { useScheduledListedRunThreadKeys } from "../../scheduled/useScheduledRunThreads";
import { sectionLampToneOfVisitedThread } from "../../sidebar/sidebarSectionLamp.logic";
import { useSidebarMobile } from "../../ui/sidebar";
import {
  collectNeedsYou,
  homeThreadKey,
  resolveSentralbord,
  type HomeThreadInput,
} from "./forkHome.logic";
import { useSentralbordPrefix } from "./forkHomeSettings";

/** The sidebar's own inputs to the home logic: listed threads, visits and scheduled runs. */
export function useHomeThreadInput(): HomeThreadInput<EnvironmentThreadShell> {
  const threads = useQuietThreadShells();
  const delegatedUnderParent = useDelegatedUnderParent();
  const scheduledRunThreadKeys = useScheduledListedRunThreadKeys();
  const localLastVisitedAtById = useUiStateStore((state) => state.threadLastVisitedAtById);
  // Re-evaluates snoozes each minute, like the sidebar's shelves.
  const now = Date.parse(`${useNowMinute()}:00Z`);
  return {
    threads,
    delegatedUnderParent,
    scheduledRunThreadKeys,
    toneOf: (thread) =>
      sectionLampToneOfVisitedThread(thread, localLastVisitedAtById[homeThreadKey(thread)]),
    now,
  };
}

export function useNeedsYou() {
  return collectNeedsYou(useHomeThreadInput());
}

/** Today's Sentralbord chat without its state; cheap enough for the command palette. */
export function useSentralbordThread() {
  const [prefix] = useSentralbordPrefix();
  return resolveSentralbord(useQuietThreadShells(), prefix);
}

/** Today's Sentralbord chat and the state it is in, or null when there is none. */
export function useSentralbord() {
  const input = useHomeThreadInput();
  const [prefix] = useSentralbordPrefix();
  const thread = resolveSentralbord(input.threads, prefix);
  return thread === null ? null : { thread, tone: input.toneOf(thread) };
}

/** Opens a chat the way sidebar rows do, closing the mobile sidebar first. */
export function useOpenHomeThread() {
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  return (thread: Pick<EnvironmentThreadShell, "environmentId" | "id">) => {
    if (isMobile) setOpenMobile(false);
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id)),
    });
  };
}
