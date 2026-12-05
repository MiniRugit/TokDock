import type { Metadata } from "next";
import { SettingsClient } from "./settings-client";

export const metadata: Metadata = {
  title: "Settings & Security · TokDock",
  description:
    "Manage macOS Keychain storage, Mac Touch ID passkeys, and quota notifications.",
};

export default function SettingsPage() {
  return <SettingsClient />;
}
