import type { Metadata } from "next";
import { RouterClient } from "./router-client";

export const metadata: Metadata = {
  title: "Smart Model Router · TokDock",
  description:
    "Deterministic, zero-cost advisory router across local, free-tier, subscription, and API models.",
};

export default function RouterPage() {
  return <RouterClient />;
}
