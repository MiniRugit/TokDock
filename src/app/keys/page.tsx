import type { Metadata } from "next";
import { KeysClient } from "./keys-client";

export const metadata: Metadata = {
  title: "API Keys · TokDock",
  description:
    "Local-first, encrypted API key management with provider validation and honest capability reporting.",
};

export default function KeysPage() {
  return <KeysClient />;
}
