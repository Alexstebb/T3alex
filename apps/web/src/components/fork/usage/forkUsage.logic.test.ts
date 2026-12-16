import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerProviderUsageWindow,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  autoSwitchAllowed,
  DEFAULT_FORK_USAGE_PREFS,
  providerHeadroom,
  providerWarnings,
  suggestAlternative,
  type AutoSwitchThread,
} from "./forkUsage.logic";

const now = Date.parse("2026-12-16T12:00:00.000Z");

function window(usedPercent: number, overrides: Partial<ServerProviderUsageWindow> = {}) {
  return {
    id: "five_hour",
    kind: "session",
    label: "Session",
    usedPercent,
    resetsAt: "2026-12-16T14:00:00.000Z",
    ...overrides,
  } satisfies ServerProviderUsageWindow;
}

function provider(
  id: string,
  driver: string,
  windows: ServerProviderUsageWindow[] | null,
  overrides: Partial<ServerProvider> = {},
): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(id),
    driver: ProviderDriverKind.make(driver),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated", email: `${id}@example.com` },
    checkedAt: "2026-12-16T11:00:00.000Z",
    models: [],
    slashCommands: [],
    skills: [],
    ...(windows === null
      ? {}
      : { usageLimits: { checkedAt: "2026-12-16T11:00:00.000Z", windows } }),
    ...overrides,
  };
}

const idle: AutoSwitchThread = {
  working: false,
  queuedOrStarting: false,
  waitingOnUser: false,
  supportsProviderHandoff: true,
  hasExplicitPick: false,
};

describe("providerHeadroom", () => {
  it("uses the tightest live window and flags it at the warning level", () => {
    const claude = provider("claude", "claudeAgent", [
      window(40),
      window(85, { id: "seven_day", kind: "weekly", label: "Weekly" }),
    ]);
    expect(providerHeadroom(claude, now, 20)).toMatchObject({ status: "low", remaining: 15 });
    expect(providerHeadroom(claude, now, 10)).toMatchObject({ status: "ok", remaining: 15 });
  });

  it("ignores windows whose reset has passed and reports no data as unknown", () => {
    const stale = provider("claude", "claudeAgent", [
      window(100, { resetsAt: "2026-12-16T11:00:00.000Z" }),
    ]);
    expect(providerHeadroom(stale, now, 20).status).toBe("unknown");
    expect(providerHeadroom(provider("cursor", "cursor", null), now, 20).status).toBe("unknown");
  });

  it("marks a spent window as exhausted", () => {
    expect(providerHeadroom(provider("codex", "codex", [window(100)]), now, 20).status).toBe(
      "exhausted",
    );
  });
});

describe("suggestAlternative", () => {
  const current = provider("claude", "claudeAgent", [window(95)]);

  it("prefers measured headroom, then unknown, and never an exhausted or signed-out one", () => {
    const providers = [
      current,
      provider("spent", "codex", [window(100)]),
      provider("unknown", "opencode", null),
      provider("roomy", "codex", [window(30)]),
      provider("signedOut", "cursor", [window(0)], { auth: { status: "unauthenticated" } }),
    ];
    expect(suggestAlternative(providers, current, now, 20)?.provider.instanceId).toBe("roomy");
    expect(
      suggestAlternative(
        providers.filter((entry) => entry.instanceId !== "roomy"),
        current,
        now,
        20,
      )?.provider.instanceId,
    ).toBe("unknown");
  });

  it("skips another instance on the same account, which shares the quota", () => {
    const twin = provider("claude-2", "claudeAgent", [window(10)], {
      auth: { status: "authenticated", email: "CLAUDE@example.com" },
    });
    expect(suggestAlternative([current, twin], current, now, 20)).toBeNull();
  });
});

describe("providerWarnings", () => {
  it("lists only usable providers that are low or exhausted", () => {
    const providers = [
      provider("low", "claudeAgent", [window(90)]),
      provider("ok", "codex", [window(10)]),
      provider("disabled", "codex", [window(100)], { enabled: false }),
    ];
    expect(providerWarnings(providers, now, 20).map((w) => w.provider.instanceId)).toEqual(["low"]);
  });
});

describe("autoSwitchAllowed", () => {
  const current = provider("claude", "claudeAgent", [window(95)]);
  const alternative = suggestAlternative(
    [current, provider("codex", "codex", [window(10)])],
    current,
    now,
    20,
  );
  const low = providerHeadroom(current, now, 20);
  const on = { ...DEFAULT_FORK_USAGE_PREFS, autoSwitch: true };

  it("is off by default", () => {
    expect(DEFAULT_FORK_USAGE_PREFS.autoSwitch).toBe(false);
    expect(autoSwitchAllowed(DEFAULT_FORK_USAGE_PREFS, low, idle, alternative)).toBe(false);
  });

  it("prepares only an idle chat that supports handoff and has no pick of its own", () => {
    expect(autoSwitchAllowed(on, low, idle, alternative)).toBe(true);
    for (const blocked of [
      { working: true },
      { queuedOrStarting: true },
      { waitingOnUser: true },
      { supportsProviderHandoff: false },
      { hasExplicitPick: true },
    ]) {
      expect(autoSwitchAllowed(on, low, { ...idle, ...blocked }, alternative)).toBe(false);
    }
    expect(autoSwitchAllowed(on, low, idle, null)).toBe(false);
    expect(autoSwitchAllowed(on, providerHeadroom(current, now, 1), idle, alternative)).toBe(false);
  });
});
