import type { ContextMenuItem, ContextMenuSource, LocalApi } from "@t3tools/contracts";

import { openForkLabelEditor } from "../labels/ForkLabels";

export const SET_STATUS_MENU_ID = "fork:set-status" as const;

/** Places "Set status…" after the first group of items (status actions), or last. */
export function withSetStatusItem<T extends string>(
  items: readonly ContextMenuItem<T>[],
  label: string,
): ContextMenuItem<T | typeof SET_STATUS_MENU_ID>[] {
  const nextGroup = items.findIndex((item, index) => index > 0 && item.separatorBefore === true);
  const at = nextGroup === -1 ? items.length : nextGroup;
  return [...items.slice(0, at), { id: SET_STATUS_MENU_ID, label }, ...items.slice(at)];
}

/**
 * Local fork: wraps a thread context menu so it offers "Set status…" for one chat and
 * handles that pick itself, resolving null as a dismissed menu does.
 */
export function forkThreadMenu(
  contextMenu: Pick<LocalApi["contextMenu"], "show">,
  threadKey: string,
  label: string,
): Pick<LocalApi["contextMenu"], "show"> {
  return {
    show: async <T extends string>(
      items: readonly ContextMenuItem<T>[],
      position?: { x: number; y: number },
      source?: ContextMenuSource,
    ): Promise<T | null> => {
      const clicked = await contextMenu.show<T | typeof SET_STATUS_MENU_ID>(
        withSetStatusItem(items, label),
        position,
        source,
      );
      if (clicked !== SET_STATUS_MENU_ID) return clicked;
      openForkLabelEditor(threadKey);
      return null;
    },
  };
}
