import { describe, expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";

import { act, render } from "../../../../test/render";
import { ForkLabelBadge, ForkLabelEditor, ForkLabels, openForkLabelEditor } from "./ForkLabels";
import { FORK_LABELS_STORAGE_KEY, readForkLabels, setForkLabel } from "./forkLabelsStore";

const KEY = "env-test:thread-1";
const shot = (name: string) =>
  import.meta.env.VITE_FORK_LABELS_SCREENSHOT ? page.screenshot({ path: name }) : undefined;

function storedLabels(): Disposable {
  return { [Symbol.dispose]: () => localStorage.removeItem(FORK_LABELS_STORAGE_KEY) };
}

describe("ForkLabels", () => {
  it("sets, shows, edits and clears a label through the editor and the badge", async () => {
    using _labels = storedLabels();
    await using screen = await render(
      <div className="flex w-72 items-center gap-1.5 bg-sidebar p-3 text-sm">
        <span className="truncate">Customer invoice thread</span>
        <ForkLabelBadge threadKey={KEY} />
        <ForkLabelEditor />
      </div>,
    );
    expect(screen.container.querySelector("[data-testid=fork-label-badge]")).toBeNull();

    await act(() => openForkLabelEditor(KEY));
    await expect.element(page.getByRole("radio", { name: "Waiting on customer" })).toBeVisible();
    await page.getByRole("radio", { name: "Waiting on customer" }).click();
    await page.getByRole("button", { name: "Today" }).click();
    await shot("fork-label-editor.png");
    await page.getByRole("button", { name: "Save" }).click();

    expect(readForkLabels()[KEY]).toMatchObject({ status: "waiting-customer" });
    expect(readForkLabels()[KEY]?.due).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    await expect
      .poll(() =>
        screen.container
          .querySelector("[data-testid=fork-label-badge]")
          ?.getAttribute("aria-label"),
      )
      .toBe("Waiting on customer · Today");
    await shot("fork-label-badge.png");

    await act(() => openForkLabelEditor(KEY));
    await page.getByRole("radio", { name: "Custom label" }).click();
    await page.getByRole("textbox", { name: "Custom label" }).fill("QA review");
    await page.getByRole("button", { name: "No date" }).click();
    await page.getByRole("button", { name: "Save" }).click();
    expect(readForkLabels()[KEY]).toEqual({ status: "QA review" });

    await act(() => openForkLabelEditor(KEY));
    await page.getByRole("button", { name: "Clear label" }).click();
    expect(readForkLabels()[KEY]).toBeUndefined();
    await expect
      .poll(() => screen.container.querySelector("[data-testid=fork-label-badge]"))
      .toBeNull();
  });

  it("renders the dashboard filters and an empty state", async () => {
    using _labels = storedLabels();
    await act(() => setForkLabel(KEY, { status: "urgent" }));
    await using screen = await render(
      <div className="h-80 w-[640px] bg-background">
        <ForkLabels />
      </div>,
    );
    await expect
      .element(screen.getByText("No labeled threads. Right-click a thread to set a status."))
      .toBeVisible();
    await screen.getByRole("button", { name: "Overdue" }).click();
    await expect.element(screen.getByText("No labeled threads match these filters.")).toBeVisible();
    await shot("fork-labels-dashboard.png");
  });
});
