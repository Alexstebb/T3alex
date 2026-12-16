import * as Schema from "effect/Schema";

import { useLocalStorage } from "../../../hooks/useLocalStorage";
import { DEFAULT_SENTRALBORD_PREFIX } from "./forkHome.logic";

// Per-device conveniences, like the Scheduled group's collapse state.
const SENTRALBORD_PREFIX_KEY = "t3code:fork-home:sentralbord-prefix";
const NEEDS_YOU_COLLAPSED_KEY = "t3code:fork-home:needs-you-collapsed";
const DASHBOARD_TAB_KEY = "t3code:fork-home:dashboard-tab";

export const DASHBOARD_TABS = ["overview", "cleanup", "usage", "labels"] as const;
export type DashboardTab = (typeof DASHBOARD_TABS)[number];
const DashboardTabSchema = Schema.Literals(DASHBOARD_TABS);

/** The title prefix that marks today's Sentralbord chat. */
export function useSentralbordPrefix() {
  return useLocalStorage(SENTRALBORD_PREFIX_KEY, DEFAULT_SENTRALBORD_PREFIX, Schema.String);
}

/** Starts open; folding it is remembered per device. */
export function useNeedsYouCollapsed() {
  return useLocalStorage(NEEDS_YOU_COLLAPSED_KEY, false, Schema.Boolean);
}

export function useDashboardTab() {
  return useLocalStorage<DashboardTab, DashboardTab>(
    DASHBOARD_TAB_KEY,
    "overview",
    DashboardTabSchema,
  );
}
