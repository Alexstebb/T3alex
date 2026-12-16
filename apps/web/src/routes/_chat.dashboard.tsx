import { createFileRoute } from "@tanstack/react-router";

// Local fork: the personal dashboard.
import { ForkDashboardPage } from "../components/fork/home/ForkDashboardPage";

export const Route = createFileRoute("/_chat/dashboard")({
  component: ForkDashboardPage,
});
