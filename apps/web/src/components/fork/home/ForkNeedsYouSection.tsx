import { scopedThreadKey, scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { T } from "gt-react";
import { BellDotIcon, ChevronDownIcon } from "lucide-react";
import { useId } from "react";

import { useThreadRouteRef } from "../../../hooks/useThreadRouteTarget";
import { cn } from "../../../lib/utils";
import { useProject } from "../../../state/entities";
import { SidebarSectionLamp, SectionLampToneIcon } from "../../sidebar/SidebarSectionLamp";
import {
  isReadClearableTone,
  resolveSectionLamp,
  resumableLimitedThreads,
  resumeAtResetTarget,
  type SectionLampCounts,
} from "../../sidebar/sidebarSectionLamp.logic";
import { useMarkThreadsRead } from "../../sidebar/useMarkThreadsRead";
import { useResumeAtReset } from "../../sidebar/useResumeAtReset";
import type { NeedsYouEntry } from "./forkHome.logic";
import { useNeedsYouCollapsed } from "./forkHomeSettings";
import { useOpenHomeThread } from "./useForkHome";

type Entry = NeedsYouEntry<EnvironmentThreadShell>;

/** The lamp, its popover entries and its bulk actions for a list of waiting chats. */
export function useNeedsYouLamp(entries: readonly Entry[]) {
  const openThread = useOpenHomeThread();
  const markThreadsRead = useMarkThreadsRead();
  const resumeAtReset = useResumeAtReset();
  const counts: Partial<Record<Entry["tone"], number>> = {};
  for (const entry of entries) counts[entry.tone] = (counts[entry.tone] ?? 0) + 1;
  const lamp = resolveSectionLamp(counts as SectionLampCounts);
  if (lamp === null) return null;
  const threads = entries.map((entry) => entry.thread);
  const resumable = resumableLimitedThreads(
    threads,
    (thread) => entries.find((entry) => entry.thread === thread)?.tone ?? null,
  );
  const unread = entries.filter((entry) => isReadClearableTone(entry.tone)).map((e) => e.thread);
  return {
    lamp,
    entries: entries.map((entry) => {
      const resume = resumable.includes(entry.thread) ? resumeAtResetTarget(entry.thread) : null;
      return {
        key: entry.key,
        tone: entry.tone,
        title: entry.thread.title,
        onOpen: () => openThread(entry.thread),
        resume:
          resume === null
            ? undefined
            : { resetAt: resume.resetAt, run: () => resumeAtReset([entry.thread]) },
      };
    }),
    onMarkAllRead: unread.length > 0 ? () => markThreadsRead(unread) : undefined,
    onResumeAll: resumable.length > 1 ? () => resumeAtReset(resumable) : undefined,
  };
}

function NeedsYouRow({ entry, active }: { entry: Entry; active: boolean }) {
  const openThread = useOpenHomeThread();
  const project = useProject(scopeProjectRef(entry.thread.environmentId, entry.thread.projectId));
  return (
    <li>
      <button
        type="button"
        aria-current={active ? "page" : undefined}
        onClick={() => openThread(entry.thread)}
        className={cn(
          "flex h-7 w-full min-w-0 cursor-pointer items-center gap-2.5 rounded-(--control-radius) px-(--sidebar-row-content-inset) text-left text-sm text-sidebar-foreground outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          active && "bg-sidebar-row-active",
        )}
      >
        <SectionLampToneIcon tone={entry.tone} />
        <span className="min-w-0 flex-1 truncate">{entry.thread.title}</span>
        {project ? (
          <span className="max-w-[40%] shrink truncate text-xs text-sidebar-muted-foreground">
            {project.title}
          </span>
        ) : null}
      </button>
    </li>
  );
}

/**
 * "Needs you" at the top of the sidebar: every chat that waits for the user, across
 * projects and sections. Hidden while nothing waits.
 */
export function ForkNeedsYouSection({ entries }: { entries: readonly Entry[] }) {
  const contentId = useId();
  const [collapsed, setCollapsed] = useNeedsYouCollapsed();
  const lamp = useNeedsYouLamp(entries);
  const routeRef = useThreadRouteRef();
  const routeKey = routeRef === null ? null : scopedThreadKey(routeRef);
  if (lamp === null) return null;
  return (
    <section className="mb-2" data-fork-needs-you-section>
      <div className="flex items-center gap-1 rounded-(--control-radius) hover:bg-sidebar-row-hover">
        <button
          type="button"
          aria-expanded={!collapsed}
          aria-controls={contentId}
          onClick={() => setCollapsed((current) => !current)}
          className="flex h-8 min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-(--control-radius) px-(--sidebar-row-content-inset) text-left text-sidebar-foreground outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <BellDotIcon aria-hidden className="size-3.5 shrink-0 text-sidebar-muted-foreground" />
          <span className="min-w-0 flex-1 truncate text-sm font-medium">
            <T>Needs you</T>
          </span>
          <ChevronDownIcon
            aria-hidden
            className={cn(
              "size-3 shrink-0 text-sidebar-muted-foreground transition-transform",
              collapsed && "-rotate-90",
            )}
          />
        </button>
        <span className="mr-1 flex">
          <SidebarSectionLamp
            lamp={lamp.lamp}
            entries={lamp.entries}
            onMarkAllRead={lamp.onMarkAllRead}
            onResumeAll={lamp.onResumeAll}
          />
        </span>
      </div>
      {collapsed ? null : (
        <ul id={contentId} className="flex flex-col gap-px">
          {entries.map((entry) => (
            <NeedsYouRow key={entry.key} entry={entry} active={entry.key === routeKey} />
          ))}
        </ul>
      )}
    </section>
  );
}
