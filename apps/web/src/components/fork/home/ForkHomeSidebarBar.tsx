import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { CompassIcon, LayoutDashboardIcon } from "lucide-react";
import type { ReactNode } from "react";

import { useThreadRouteRef } from "../../../hooks/useThreadRouteTarget";
import { cn } from "../../../lib/utils";
import { SectionLampToneIcon } from "../../sidebar/SidebarSectionLamp";
import { useSidebarMobile } from "../../ui/sidebar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../ui/tooltip";
import { homeThreadKey } from "./forkHome.logic";
import { useSentralbordPrefix } from "./forkHomeSettings";
import { FORK_DASHBOARD_PATH } from "./forkHomeRoutes";
import { useOpenHomeThread, useSentralbord } from "./useForkHome";

const BAR_BUTTON =
  "flex h-7 min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-md px-1.5 text-left text-sm text-sidebar-muted-foreground outline-none hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-default disabled:opacity-50 disabled:hover:bg-transparent disabled:hover:text-sidebar-muted-foreground";

function BarButton(props: {
  label: string;
  tooltip: ReactNode;
  icon: ReactNode;
  active: boolean;
  disabled?: boolean;
  onClick: () => void;
  /** A small badge on the icon, so it never takes room from the label. */
  badge?: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          // A disabled button fires no pointer events, so the tooltip hangs on a wrapper.
          <span className="flex min-w-0 flex-1" />
        }
      >
        <button
          type="button"
          aria-current={props.active ? "page" : undefined}
          disabled={props.disabled}
          onClick={props.onClick}
          className={cn(
            BAR_BUTTON,
            props.active && "bg-sidebar-row-active text-sidebar-foreground",
          )}
        >
          <span className="relative flex shrink-0">
            {props.icon}
            {props.badge ? (
              <span className="absolute -end-1.5 -top-1.5 flex">{props.badge}</span>
            ) : null}
          </span>
          <span className="min-w-0 flex-1 truncate">{props.label}</span>
        </button>
      </TooltipTrigger>
      <TooltipPopup>{props.tooltip}</TooltipPopup>
    </Tooltip>
  );
}

/** Today's Sentralbord chat, always one click away; disabled while the morning task has not run. */
function SentralbordButton() {
  const gt = useGT();
  const sentralbord = useSentralbord();
  const [prefix] = useSentralbordPrefix();
  const openThread = useOpenHomeThread();
  const routeRef = useThreadRouteRef();
  const active =
    sentralbord !== null &&
    routeRef !== null &&
    scopedThreadKey(routeRef) === homeThreadKey(sentralbord.thread);
  const tone = sentralbord?.tone ?? null;
  const waiting = tone !== null && tone !== "working";
  return (
    <BarButton
      label={gt`Sentralbord`}
      tooltip={
        sentralbord === null
          ? gt`No chat starting with "${{ prefix }}" yet`
          : waiting
            ? gt`${{ title: sentralbord.thread.title }}: waiting for you`
            : sentralbord.thread.title
      }
      icon={<CompassIcon aria-hidden className="size-3.5 shrink-0" />}
      active={active}
      disabled={sentralbord === null}
      onClick={() => sentralbord && openThread(sentralbord.thread)}
      badge={
        tone === null ? null : (
          <span data-fork-sentralbord-tone={tone} className="flex rounded-full bg-sidebar">
            <SectionLampToneIcon tone={tone} className="size-2.5" />
          </span>
        )
      }
    />
  );
}

function DashboardButton({ needsYouCount }: { needsYouCount: number }) {
  const gt = useGT();
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const active = useLocation({
    select: (location) => location.pathname.replace(/\/$/, "") === FORK_DASHBOARD_PATH,
  });
  return (
    <BarButton
      label={gt`Dashboard`}
      tooltip={gt`Open your dashboard`}
      icon={<LayoutDashboardIcon aria-hidden className="size-3.5 shrink-0" />}
      active={active}
      onClick={() => {
        if (isMobile) setOpenMobile(false);
        void navigate({ to: FORK_DASHBOARD_PATH });
      }}
      badge={
        needsYouCount > 0 ? (
          <span
            data-fork-dashboard-count
            className="min-w-3.5 rounded-full bg-primary px-1 text-center text-3xs leading-3.5 font-medium tabular-nums text-primary-foreground"
          >
            {needsYouCount > 99 ? "99+" : needsYouCount}
          </span>
        ) : null
      }
    />
  );
}

/** The fork's permanent row under the sidebar search: Sentralbord and Dashboard. */
export function ForkHomeSidebarBar({ needsYouCount }: { needsYouCount: number }) {
  return (
    <div className="mt-1 flex items-center gap-1" data-fork-home-bar>
      <SentralbordButton />
      <DashboardButton needsYouCount={needsYouCount} />
    </div>
  );
}
