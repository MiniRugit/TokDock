import type { Metadata } from "next";
import { FreeAiClient } from "./free-ai-client";

export const metadata: Metadata = {
  title: "Free AI Finder · TokDock",
  description:
    "Discover verified zero-cost AI models, rate limits, commercial terms, and technical capabilities.",
};

export default function FreeAiPage() {
  return <FreeAiClient />;
}
