import type { Metadata } from "next";
import { SubscriptionsClient } from "./subscriptions-client";

export const metadata: Metadata = {
  title: "Subscriptions & Costs · TokDock",
  description:
    "Track AI subscriptions, real spend, theoretical API equivalent, data coverage, and upcoming renewals.",
};

export default function SubscriptionsPage() {
  return <SubscriptionsClient />;
}
