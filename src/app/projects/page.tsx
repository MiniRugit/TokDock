import type { Metadata } from "next";
import { ProjectsClient } from "./projects-client";

export const metadata: Metadata = {
  title: "Project Analytics · TokDock",
  description:
    "Per-project AI token consumption, Git branch attribution, and sanitized public exports.",
};

export default function ProjectsPage() {
  return <ProjectsClient />;
}
