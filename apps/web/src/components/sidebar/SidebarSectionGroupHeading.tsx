import type { ThreadGroup } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ChevronDownIcon, EllipsisIcon, PlusIcon } from "lucide-react";

import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import { ThreadGroupIcon } from "../ProjectFavicon";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { sidebarSectionRowId } from "./sidebarSections";
import { sectionGroupDropTarget, sectionGroupRowId } from "./sidebarSectionGroups.logic";
import type { SectionLamp } from "./sidebarSectionLamp.logic";
import { SidebarSectionLamp } from "./SidebarSectionLamp";
import "./sidebarSectionGroups.css";

/**
 * A native thread group's heading inside a permanent section. Dropping chats on it places
 * them in the section and joins them to the group. Actions the connection cannot perform
 * (Thread groups off, read-only or offline machine) arrive undefined and show disabled.
 */
export function SidebarSectionGroupHeading(props: {
  sectionId: string;
  group: ThreadGroup;
  count: number;
  collapsed: boolean;
  lamp: SectionLamp | null;
  isDropTarget: boolean;
  onToggle: () => void;
  onNewChat: (() => void) | undefined;
  onRename: (() => void) | undefined;
  onUngroup: (() => void) | undefined;
  onMoveOut: () => void;
}) {
  const gt = useGT();
  const { group } = props;
  const rowId = sectionGroupRowId(props.sectionId, group.id);
  const newChatLabel = gt`New chat in ${{ group: group.name }}`;
  return (
    <li
      data-sidebar-section-drop={sectionGroupDropTarget(props.sectionId, group.id)}
      data-drop-target={props.isDropTarget || undefined}
      className={cn(
        "group/section-group ms-2 flex list-none items-center gap-1 rounded-(--control-radius) hover:bg-sidebar-row-hover",
        props.isDropTarget && "bg-primary/10 ring-1 ring-inset ring-primary/50",
      )}
    >
      <button
        type="button"
        data-sidebar-row={rowId}
        data-sidebar-parent={sidebarSectionRowId(props.sectionId)}
        aria-expanded={!props.collapsed}
        onClick={props.onToggle}
        className="flex h-7 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-(--control-radius) px-(--sidebar-row-content-inset) text-left text-sidebar-muted-foreground outline-none hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <ThreadGroupIcon icon={group.icon} className="size-3.5 shrink-0" />
        <span dir={textDirection(group.name)} className="min-w-0 truncate text-xs font-medium">
          {group.name}
        </span>
        <span className="shrink-0 text-xs tabular-nums">{props.count}</span>
        <ChevronDownIcon
          aria-hidden
          className={cn("size-3 shrink-0 transition-transform", props.collapsed && "-rotate-90")}
        />
        <span className="flex-1" />
      </button>
      {props.lamp ? <SidebarSectionLamp lamp={props.lamp} /> : null}
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              data-sidebar-action-for={rowId}
              variant="ghost-muted"
              size="icon-xs"
              aria-label={newChatLabel}
              disabled={props.onNewChat === undefined}
              onClick={props.onNewChat}
            />
          }
        >
          <PlusIcon aria-hidden />
        </TooltipTrigger>
        <TooltipPopup>{newChatLabel}</TooltipPopup>
      </Tooltip>
      <Menu>
        <MenuTrigger
          render={
            <Button
              variant="ghost-muted"
              size="icon-xs"
              data-sidebar-action-for={rowId}
              aria-label={gt`Group options for ${{ group: group.name }}`}
            />
          }
        >
          <EllipsisIcon aria-hidden />
        </MenuTrigger>
        <MenuPopup align="end">
          <MenuItem disabled={props.onRename === undefined} onClick={props.onRename}>
            {gt`Edit group`}
          </MenuItem>
          <MenuItem onClick={props.onMoveOut}>{gt`Remove group from section`}</MenuItem>
          <MenuSeparator />
          <MenuItem disabled={props.onUngroup === undefined} onClick={props.onUngroup}>
            {gt`Ungroup threads`}
          </MenuItem>
        </MenuPopup>
      </Menu>
    </li>
  );
}
