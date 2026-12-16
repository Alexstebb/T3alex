import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { formatModelSlugName } from "@t3tools/shared/model";
import { T, useGT } from "gt-react";
import { CalendarClockIcon, CircleDashedIcon, CompassIcon } from "lucide-react";
import type { ReactNode } from "react";

import { isElectron } from "../../../env";
import { useClientSettings } from "../../../hooks/useSettings";
import { useProject } from "../../../state/entities";
import { formatShortTimestamp } from "../../../timestampFormat";
import { useScheduledWorkspaceTasks } from "../../scheduled/useScheduledWorkspaceTasks";
import { SectionLampToneIcon } from "../../sidebar/SidebarSectionLamp";
import { Input } from "../../ui/input";
import { SidebarInset } from "../../ui/sidebar";
import { Toggle, ToggleGroup } from "../../ui/toggle-group";
import { WorkspacePageContainer } from "../../WorkspacePageContainer";
import { WorkspacePageHeader } from "../../WorkspacePageHeader";
import { ForkCleanup } from "../cleanup/ForkCleanup";
import { ForkLabels } from "../labels/ForkLabels";
import { ForkUsage } from "../usage/ForkUsage";
import {
  DEFAULT_SENTRALBORD_PREFIX,
  groupHomeDashboard,
  type NeedsYouEntry,
} from "./forkHome.logic";
import { DASHBOARD_TABS, useDashboardTab, useSentralbordPrefix } from "./forkHomeSettings";
import { useNeedsYouLamp } from "./ForkNeedsYouSection";
import { useHomeThreadInput, useOpenHomeThread } from "./useForkHome";

function DashboardSection(props: {
  title: ReactNode;
  count: number;
  empty: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="flex min-w-0 flex-col gap-2 rounded-xl border bg-card p-3">
      <header className="flex items-center gap-2 px-1">
        <h2 className="min-w-0 flex-1 truncate text-sm font-medium">{props.title}</h2>
        {props.action}
        <span className="text-xs tabular-nums text-muted-foreground">{props.count}</span>
      </header>
      {props.count === 0 ? (
        <p className="px-1 pb-1 text-sm text-muted-foreground">{props.empty}</p>
      ) : (
        <ul className="flex flex-col gap-px">{props.children}</ul>
      )}
    </section>
  );
}

function ThreadLine(props: {
  thread: EnvironmentThreadShell;
  icon: ReactNode;
  detail?: ReactNode;
}) {
  const openThread = useOpenHomeThread();
  const project = useProject(scopeProjectRef(props.thread.environmentId, props.thread.projectId));
  return (
    <li>
      <button
        type="button"
        onClick={() => openThread(props.thread)}
        className="flex h-8 w-full min-w-0 cursor-pointer items-center gap-2.5 rounded-md px-2 text-left text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        {props.icon}
        <span className="min-w-0 flex-1 truncate">{props.thread.title}</span>
        {props.detail ? (
          <span className="shrink-0 text-xs text-muted-foreground">{props.detail}</span>
        ) : null}
        {project ? (
          <span className="max-w-[30%] shrink truncate text-xs text-muted-foreground">
            {project.title}
          </span>
        ) : null}
      </button>
    </li>
  );
}

function elapsedMinutes(thread: EnvironmentThreadShell, now: number) {
  const started = Date.parse(thread.latestRun?.startedAt ?? thread.updatedAt);
  return Number.isNaN(started) ? null : Math.max(0, Math.round((now - started) / 60_000));
}

function WaitingList(props: {
  entries: readonly NeedsYouEntry[];
  title: ReactNode;
  empty: ReactNode;
}) {
  const gt = useGT();
  const lamp = useNeedsYouLamp(props.entries);
  return (
    <DashboardSection
      title={props.title}
      count={props.entries.length}
      empty={props.empty}
      action={
        lamp?.onMarkAllRead ? (
          <button
            type="button"
            className="cursor-pointer text-xs text-muted-foreground hover:text-foreground"
            onClick={lamp.onMarkAllRead}
          >
            {gt`Mark all as read`}
          </button>
        ) : null
      }
    >
      {props.entries.map((entry) => (
        <ThreadLine
          key={entry.key}
          thread={entry.thread}
          icon={<SectionLampToneIcon tone={entry.tone} />}
        />
      ))}
    </DashboardSection>
  );
}

function SentralbordPrefixField() {
  const gt = useGT();
  const [prefix, setPrefix] = useSentralbordPrefix();
  return (
    <label className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      <CompassIcon aria-hidden className="size-3.5" />
      <span>{gt`Sentralbord chats start with`}</span>
      <Input
        size="sm"
        className="w-48"
        value={prefix}
        placeholder={DEFAULT_SENTRALBORD_PREFIX}
        onChange={(event) => setPrefix(event.currentTarget.value)}
        onBlur={() => {
          if (prefix.trim().length === 0) setPrefix(DEFAULT_SENTRALBORD_PREFIX);
        }}
      />
    </label>
  );
}

function Overview() {
  const gt = useGT();
  const input = useHomeThreadInput();
  const { rows } = useScheduledWorkspaceTasks();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const dashboard = groupHomeDashboard({ ...input, scheduledRows: rows });
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <WaitingList
        title={<T>Needs you</T>}
        entries={dashboard.needsYou}
        empty={<T>Nothing waits for you.</T>}
      />
      <DashboardSection
        title={<T>Working now</T>}
        count={dashboard.working.length}
        empty={<T>No chat is working.</T>}
      >
        {dashboard.working.map((thread) => {
          const minutes = elapsedMinutes(thread, input.now);
          return (
            <ThreadLine
              key={`${thread.environmentId}:${thread.id}`}
              thread={thread}
              icon={
                <CircleDashedIcon aria-hidden className="size-3.5 shrink-0 text-info-foreground" />
              }
              detail={
                <>
                  {formatModelSlugName(thread.modelSelection.model)}
                  {minutes === null ? null : ` · ${gt`${{ minutes }} min`}`}
                </>
              }
            />
          );
        })}
      </DashboardSection>
      <WaitingList
        title={<T>Done and unread</T>}
        entries={dashboard.doneUnread}
        empty={<T>All caught up.</T>}
      />
      <DashboardSection
        title={<T>Scheduled today</T>}
        count={dashboard.scheduledToday.length}
        empty={<T>Nothing more is scheduled today.</T>}
      >
        {dashboard.scheduledToday.map(({ environmentId, task }) => (
          <li
            key={`${environmentId}:${task.id}`}
            className="flex h-8 min-w-0 items-center gap-2.5 px-2 text-sm"
          >
            <CalendarClockIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate">{task.title}</span>
            <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
              {task.nextRunAt ? formatShortTimestamp(task.nextRunAt, timestampFormat) : null}
            </span>
          </li>
        ))}
      </DashboardSection>
      <div className="md:col-span-2">
        <SentralbordPrefixField />
      </div>
    </div>
  );
}

/** Local fork: the personal dashboard, with tabs for the fork's other panels. */
export function ForkDashboardPage() {
  const gt = useGT();
  const [tab, setTab] = useDashboardTab();
  const labels = {
    overview: gt`Overview`,
    cleanup: gt`Cleanup`,
    usage: gt({ context: "dashboard tab" })`Usage`,
    labels: gt`Labels`,
  } as const;
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <WorkspacePageHeader electron={isElectron}>
        <h1 className="min-w-0 flex-1 truncate text-sm font-medium">
          <T>Dashboard</T>
        </h1>
        <ToggleGroup
          aria-label={gt`Dashboard view`}
          className="[-webkit-app-region:no-drag]"
          variant="segmented"
          value={[tab]}
          onValueChange={(next) => {
            const value = DASHBOARD_TABS.find((candidate) => candidate === next[0]);
            if (value) setTab(value);
          }}
        >
          {DASHBOARD_TABS.map((value) => (
            <Toggle key={value} value={value}>
              {labels[value]}
            </Toggle>
          ))}
        </ToggleGroup>
      </WorkspacePageHeader>
      <div className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto">
        <WorkspacePageContainer width="wide" className="gap-4">
          {tab === "overview" ? (
            <Overview />
          ) : tab === "cleanup" ? (
            <ForkCleanup />
          ) : tab === "usage" ? (
            <ForkUsage />
          ) : (
            <ForkLabels />
          )}
        </WorkspacePageContainer>
      </div>
    </SidebarInset>
  );
}
