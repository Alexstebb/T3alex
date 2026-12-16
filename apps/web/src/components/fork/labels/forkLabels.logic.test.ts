import { describe, expect, it } from "vite-plus/test";

import {
  addLocalDays,
  customForkLabels,
  forkDueState,
  isLocalDate,
  normalizeForkLabel,
  selectForkDashboardRows,
  staleForkLabelKeys,
  withForkLabel,
} from "./forkLabels.logic";

const thread = (key: string, title: string, archived = false) => ({
  key,
  environmentId: key.split(":")[0] ?? "",
  archived,
  title,
});

describe("normalizeForkLabel", () => {
  it("trims custom text, drops empty labels and invalid dates", () => {
    expect(normalizeForkLabel({ status: "  Waiting   on  QA " })).toEqual({
      status: "Waiting on QA",
    });
    expect(normalizeForkLabel({ status: "   " })).toBeNull();
    expect(normalizeForkLabel({ status: "urgent", due: "2026-02-30" })).toEqual({
      status: "urgent",
    });
    expect(normalizeForkLabel({ status: "urgent", due: "2026-12-16" })).toEqual({
      status: "urgent",
      due: "2026-12-16",
    });
  });
});

describe("dates", () => {
  it("validates and shifts local calendar days across month ends", () => {
    expect(isLocalDate("2026-12-31")).toBe(true);
    expect(isLocalDate("2026-13-01")).toBe(false);
    expect(addLocalDays("2026-12-31", 1)).toBe("2027-01-01");
  });

  it("classifies due dates against today", () => {
    const today = "2026-12-16";
    expect(forkDueState(undefined, today)).toBe("none");
    expect(forkDueState("2026-12-15", today)).toBe("overdue");
    expect(forkDueState(today, today)).toBe("today");
    expect(forkDueState("2026-12-23", today)).toBe("soon");
    expect(forkDueState("2026-12-24", today)).toBe("later");
  });
});

describe("withForkLabel", () => {
  it("sets and clears without touching other threads", () => {
    const set = withForkLabel({ "e:b": { status: "urgent" } }, "e:a", { status: "follow-up" });
    expect(set).toEqual({ "e:a": { status: "follow-up" }, "e:b": { status: "urgent" } });
    const cleared = withForkLabel(set, "e:a", null);
    expect(cleared).toEqual({ "e:b": { status: "urgent" } });
    expect(withForkLabel(cleared, "e:missing", null)).toBe(cleared);
  });
});

describe("customForkLabels", () => {
  it("lists custom labels by use, leaving presets out", () => {
    expect(
      customForkLabels({
        "e:a": { status: "QA" },
        "e:b": { status: "Invoice" },
        "e:c": { status: "QA" },
        "e:d": { status: "urgent" },
      }),
    ).toEqual(["QA", "Invoice"]);
  });
});

describe("staleForkLabelKeys", () => {
  it("drops labels of deleted threads but keeps archived and unloaded environments", () => {
    const labels = {
      "env1:gone": { status: "urgent" },
      "env1:archived": { status: "urgent" },
      "env2:offline": { status: "urgent" },
    };
    expect(staleForkLabelKeys(labels, [thread("env1:archived", "A", true)])).toEqual(["env1:gone"]);
  });
});

describe("selectForkDashboardRows", () => {
  const today = "2026-12-16";
  const labels = {
    "e:a": { status: "waiting-customer", due: "2026-12-20" },
    "e:b": { status: "urgent" },
    "e:c": { status: "QA review", due: "2026-12-10" },
    "e:d": { status: "follow-up", due: "2026-12-16" },
    "e:archived": { status: "urgent", due: "2026-12-01" },
  };
  const threads = [
    thread("e:a", "Customer invoice"),
    thread("e:b", "Broken login"),
    thread("e:c", "Release notes"),
    thread("e:d", "Booking setup"),
    thread("e:archived", "Old", true),
    thread("e:unlabeled", "No label"),
  ];
  const keys = (filter: Partial<Parameters<typeof selectForkDashboardRows>[2]>) =>
    selectForkDashboardRows(labels, threads, {
      status: "all",
      due: "any",
      query: "",
      today,
      ...filter,
    }).map((row) => row.key);

  it("sorts by due date, then status, and hides archived threads", () => {
    expect(keys({})).toEqual(["e:c", "e:d", "e:a", "e:b"]);
  });

  it("filters by status, custom, due window and text", () => {
    expect(keys({ status: "urgent" })).toEqual(["e:b"]);
    expect(keys({ status: "custom" })).toEqual(["e:c"]);
    expect(keys({ due: "overdue" })).toEqual(["e:c"]);
    expect(keys({ due: "today" })).toEqual(["e:c", "e:d"]);
    expect(keys({ due: "week" })).toEqual(["e:c", "e:d", "e:a"]);
    expect(keys({ due: "none" })).toEqual(["e:b"]);
    expect(keys({ query: "login" })).toEqual(["e:b"]);
    expect(keys({ query: "qa" })).toEqual(["e:c"]);
  });
});
