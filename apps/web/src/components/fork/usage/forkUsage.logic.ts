import {
  isProviderAvailable,
  type ServerProvider,
  type ServerProviderUsageWindow,
} from "@t3tools/contracts";
import { exhaustedUsageWindow, remainingPercent } from "@t3tools/shared/usageLimits";
import * as Schema from "effect/Schema";

export const FORK_USAGE_PREFS_KEY = "t3code-alex:fork-usage:v1";
export const FORK_USAGE_WARN_LEVELS = [10, 20, 30, 50] as const;

export const ForkUsagePrefsSchema = Schema.Struct({
  warnAtRemaining: Schema.Literals(FORK_USAGE_WARN_LEVELS),
  autoSwitch: Schema.Boolean,
});
export type ForkUsagePrefs = typeof ForkUsagePrefsSchema.Type;

// Opt-in: nothing changes a chat's provider until the user turns the rule on.
export const DEFAULT_FORK_USAGE_PREFS: ForkUsagePrefs = { warnAtRemaining: 20, autoSwitch: false };

export type HeadroomStatus = "exhausted" | "low" | "ok" | "unknown";

export interface ProviderHeadroom {
  readonly status: HeadroomStatus;
  /** The tightest window that applies, or null when the provider reports none. */
  readonly window: ServerProviderUsageWindow | null;
  readonly remaining: number | null;
}

function windowApplies(
  window: ServerProviderUsageWindow,
  model: string | undefined,
  now: number,
): boolean {
  if (model !== undefined && window.modelIds !== undefined && !window.modelIds.includes(model)) {
    return false;
  }
  if (
    model !== undefined &&
    window.providerIds !== undefined &&
    !window.providerIds.includes(model.split("/")[0] ?? "")
  ) {
    return false;
  }
  // A window whose reset has passed is stale until the next probe; it no longer limits.
  const resetsAt = window.resetsAt ? Date.parse(window.resetsAt) : Number.NaN;
  return !Number.isFinite(resetsAt) || resetsAt > now;
}

/** Headroom from the windows the provider itself reports. No windows means no measurement. */
export function providerHeadroom(
  provider: ServerProvider,
  now: number,
  warnAtRemaining: number,
  model?: string,
): ProviderHeadroom {
  const windows = provider.usageLimits?.windows ?? [];
  const hasPlanWindows = windows.some((w) => w.id === "primary" || w.id === "secondary");
  const relevant = windows.filter(
    (window) =>
      windowApplies(window, model, now) &&
      // Codex seat plans spend credits only past their plan windows (see exhaustedUsageWindow).
      !(provider.driver === "codex" && window.id === "individual" && hasPlanWindows),
  );
  const exhausted = exhaustedUsageWindow(provider, now, model);
  if (exhausted) return { status: "exhausted", window: exhausted, remaining: 0 };
  if (relevant.length === 0) return { status: "unknown", window: null, remaining: null };
  const tightest = relevant.reduce((low, window) =>
    remainingPercent(window) < remainingPercent(low) ? window : low,
  );
  const remaining = remainingPercent(tightest);
  return {
    status: remaining <= warnAtRemaining ? "low" : "ok",
    window: tightest,
    remaining,
  };
}

function usable(provider: ServerProvider): boolean {
  return (
    provider.enabled &&
    provider.installed &&
    isProviderAvailable(provider) &&
    provider.auth.status !== "unauthenticated"
  );
}

/** Two instances signed in to the same account draw on one quota, so one cannot relieve the other. */
function sharesQuota(a: ServerProvider, b: ServerProvider): boolean {
  if (a.driver !== b.driver) return false;
  const emailA = a.auth.email?.trim().toLowerCase();
  const emailB = b.auth.email?.trim().toLowerCase();
  if (emailA && emailB) return emailA === emailB;
  const fpA = a.usageLimits?.credentialFingerprint;
  const fpB = b.usageLimits?.credentialFingerprint;
  return fpA !== undefined && fpA === fpB;
}

const STATUS_RANK: Record<HeadroomStatus, number> = { ok: 0, unknown: 1, low: 2, exhausted: 3 };

export interface AlternativeSuggestion {
  readonly provider: ServerProvider;
  readonly headroom: ProviderHeadroom;
}

/**
 * The usable provider in the same environment with the most measured headroom. Providers
 * without limit data rank after measured healthy ones; exhausted ones are never suggested.
 */
export function suggestAlternative(
  providers: readonly ServerProvider[],
  current: ServerProvider,
  now: number,
  warnAtRemaining: number,
): AlternativeSuggestion | null {
  const ranked = providers
    .filter(
      (provider) =>
        provider.instanceId !== current.instanceId &&
        usable(provider) &&
        !sharesQuota(provider, current),
    )
    .map((provider) => ({ provider, headroom: providerHeadroom(provider, now, warnAtRemaining) }))
    .filter((entry) => entry.headroom.status !== "exhausted")
    .toSorted(
      (a, b) =>
        STATUS_RANK[a.headroom.status] - STATUS_RANK[b.headroom.status] ||
        (b.headroom.remaining ?? 0) - (a.headroom.remaining ?? 0),
    );
  return ranked[0] ?? null;
}

export interface ProviderWarning {
  readonly provider: ServerProvider;
  readonly headroom: ProviderHeadroom;
}

export function providerWarnings(
  providers: readonly ServerProvider[],
  now: number,
  warnAtRemaining: number,
): readonly ProviderWarning[] {
  return providers.flatMap((provider) => {
    if (!usable(provider)) return [];
    const headroom = providerHeadroom(provider, now, warnAtRemaining);
    return headroom.status === "low" || headroom.status === "exhausted"
      ? [{ provider, headroom }]
      : [];
  });
}

export interface AutoSwitchThread {
  readonly working: boolean;
  readonly queuedOrStarting: boolean;
  readonly waitingOnUser: boolean;
  readonly supportsProviderHandoff: boolean;
  /** The composer already holds a model the user picked; the rule never overrides it. */
  readonly hasExplicitPick: boolean;
}

/** The rule only prepares the next message of an idle chat. It never sends anything. */
export function autoSwitchAllowed(
  prefs: ForkUsagePrefs,
  headroom: ProviderHeadroom,
  thread: AutoSwitchThread,
  alternative: AlternativeSuggestion | null,
): boolean {
  return (
    prefs.autoSwitch &&
    (headroom.status === "low" || headroom.status === "exhausted") &&
    alternative !== null &&
    thread.supportsProviderHandoff &&
    !thread.working &&
    !thread.queuedOrStarting &&
    !thread.waitingOnUser &&
    !thread.hasExplicitPick
  );
}

/** One prompt per chat, provider and quota window; a new window may warn again. */
export function warningKey(threadKey: string, provider: ServerProvider, h: ProviderHeadroom) {
  return `${threadKey}\0${provider.instanceId}\0${h.window?.id ?? ""}\0${h.window?.resetsAt ?? ""}`;
}
