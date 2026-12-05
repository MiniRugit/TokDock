import assert from "node:assert/strict";
import { test } from "node:test";
import { formatResetWithDate } from "../src/components/dashboard/provider-card";
import { isPromptLikeProjectName } from "../src/lib/analytics/projects";
import { inferSubscriptionDefaults } from "../src/lib/subscriptions/plan-defaults";
import type { ProviderSnapshot } from "../src/lib/providers/types";

test("formatResetWithDate formats relative countdown with day and time", () => {
  const now = new Date(2026, 11, 7, 11, 15, 0).getTime(); // Mon Dec 7 2026 11:15 local
  const sameDay = new Date(2026, 11, 7, 15, 30, 0).getTime();
  assert.equal(
    formatResetWithDate(new Date(sameDay).toISOString(), now),
    "in 4h 15m (Today 3:30pm)",
  );

  const nextDay = new Date(2026, 11, 8, 8, 5, 0).getTime();
  assert.equal(
    formatResetWithDate(new Date(nextDay).toISOString(), now),
    "in 20h 50m (Tomorrow 8:05am)",
  );

  const fourDays = new Date(2026, 11, 11, 12, 15, 0).getTime(); // Fri 11/12 12:15pm
  assert.equal(
    formatResetWithDate(new Date(fourDays).toISOString(), now),
    "in 4d 1h (Fri 11/12 12:15pm)",
  );
});

test("isPromptLikeProjectName catches Italian/English prompts and long sentence slugs", () => {
  assert.equal(isPromptLikeProjectName("agisci-come-senior-software-architect-security"), true);
  assert.equal(isPromptLikeProjectName("leggi-passaggio-codex-md"), true);
  assert.equal(isPromptLikeProjectName("act-as-a-database-engineer"), true);
  assert.equal(
    isPromptLikeProjectName("build-a-complete-dashboard-for-monitoring-all-local-agents"),
    true,
  );
  assert.equal(isPromptLikeProjectName("TokenScope-Public"), false);
  assert.equal(isPromptLikeProjectName("my-saas-app"), false);
});

test("inferSubscriptionDefaults infers known plan pricing and billing dates", () => {
  const codexSnap: ProviderSnapshot = {
    provider: "codex",
    category: "subscription",
    account: { id: "local", label: "Demo User", plan: "Plus" },
    fetchedAt: "2026-12-06T07:00:00Z",
    status: "ok",
    windows: [
      { id: "monthly", label: "Monthly", kind: "monthly", resetsAt: "2027-01-01T00:00:00Z" },
    ],
    raw: {},
  };
  const codex = inferSubscriptionDefaults(codexSnap);
  assert.equal(codex.pricePaid, 20);
  assert.equal(codex.currency, "USD");
  assert.equal(codex.isFree, false);
  assert.equal(codex.renewsAt, "2027-01-01T00:00:00.000Z");

  const freeSnap: ProviderSnapshot = {
    provider: "opencode",
    category: "subscription",
    account: { id: "zen", label: "OpenCode Zen Free", plan: "Free" },
    fetchedAt: "2026-12-06T07:00:00Z",
    status: "ok",
    windows: [],
    raw: {},
  };
  const free = inferSubscriptionDefaults(freeSnap);
  assert.equal(free.pricePaid, 0);
  assert.equal(free.isFree, true);
});
