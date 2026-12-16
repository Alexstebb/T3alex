import { useEffect } from "react";

import {
  CELEBRATE_ATTRIBUTE,
  celebrationRemainingMs,
  homeSignalAttributes,
  type HomeSignals,
} from "./forkHome.logic";

const CELEBRATE_MS = 8_000;

function applyRootAttributes(attributes: Record<string, string | null>) {
  const root = document.documentElement;
  for (const [name, value] of Object.entries(attributes)) {
    if (value === null) root.removeAttribute(name);
    else if (root.getAttribute(name) !== value) root.setAttribute(name, value);
  }
}

function clearRootAttributes(attributes: Record<string, string | null>) {
  for (const name of Object.keys(attributes)) document.documentElement.removeAttribute(name);
}

/**
 * State for user-theme CSS (the composer cat) as `data-fork-*` attributes on `<html>`.
 * Renders nothing; mount once.
 */
export function ForkHomeSignals(
  props: HomeSignals & {
    /** When the newest long run completed, from `latestLongRunCompletion`. */
    readonly longRunCompletedAt: number | null;
  },
) {
  const { needsYouCount, workingCount, usageWarning, longRunCompletedAt } = props;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps <html> data attributes in step for user-theme CSS
  useEffect(() => {
    const attributes = homeSignalAttributes({ needsYouCount, workingCount, usageWarning });
    applyRootAttributes(attributes);
    return () => clearRootAttributes(attributes);
  }, [needsYouCount, workingCount, usageWarning]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- sets <html> data-fork-celebrate and the timer that clears it
  useEffect(() => {
    const remaining = celebrationRemainingMs(longRunCompletedAt, Date.now(), CELEBRATE_MS);
    if (remaining === 0) return;
    const root = document.documentElement;
    root.setAttribute(CELEBRATE_ATTRIBUTE, "");
    const timer = window.setTimeout(() => root.removeAttribute(CELEBRATE_ATTRIBUTE), remaining);
    return () => {
      window.clearTimeout(timer);
      root.removeAttribute(CELEBRATE_ATTRIBUTE);
    };
  }, [longRunCompletedAt]);

  return null;
}
