import type { ContextMenuItem } from "@t3tools/contracts";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { closeForkLabelEditor, useForkLabelEditorRequest } from "../labels/forkLabelsStore";
import { forkThreadMenu, SET_STATUS_MENU_ID, withSetStatusItem } from "./forkThreadMenu";

const items: ContextMenuItem<"archive" | "settle" | "rename" | "delete">[] = [
  { id: "archive", label: "Archive" },
  { id: "settle", label: "Settle" },
  { id: "rename", label: "Rename", separatorBefore: true },
  { id: "delete", label: "Delete", separatorBefore: true },
];

describe("forkThreadMenu", () => {
  beforeEach(() => closeForkLabelEditor());

  it("adds Set status at the end of the first group", () => {
    expect(withSetStatusItem(items, "Set status…").map((item) => item.id)).toEqual([
      "archive",
      "settle",
      SET_STATUS_MENU_ID,
      "rename",
      "delete",
    ]);
    expect(withSetStatusItem([items[0]!], "Set status…").map((item) => item.id)).toEqual([
      "archive",
      SET_STATUS_MENU_ID,
    ]);
  });

  it("opens the status editor for the chat and passes other picks through", async () => {
    const menu = (pick: string | null) =>
      forkThreadMenu({ show: async () => pick as never }, "local:thread-1", "Set status…");
    await expect(menu(SET_STATUS_MENU_ID).show(items)).resolves.toBeNull();
    expect(useForkLabelEditorRequest.getState().threadKey).toBe("local:thread-1");
    closeForkLabelEditor();
    await expect(menu("archive").show(items)).resolves.toBe("archive");
    await expect(menu(null).show(items)).resolves.toBeNull();
    expect(useForkLabelEditorRequest.getState().threadKey).toBeNull();
  });
});
