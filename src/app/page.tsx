import type { Metadata } from "next";
import { DashboardClient } from "./dashboard-client";

export const metadata: Metadata = {
  title: "TokDock · AI quota dashboard",
  description:
    "Local-first AI quota and API key dashboard for OpenCode, Codex, Claude, OpenRouter, Cursor, Grok, and Antigravity.",
};

export default function Home() {
  return <DashboardClient />;
}
