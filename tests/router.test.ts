import assert from "node:assert/strict";
import { test } from "node:test";
import type { ProviderSnapshot } from "../src/lib/providers/types";
import { recommendRouteSync } from "../src/lib/router/engine";

test("Smart Model Router enforces privacy_first, strictZeroCost, real providers, and live quota separation", () => {
  const priv = recommendRouteSync({ task: "coding", strategy: "privacy_first" });
  assert.equal(priv.primary.channel, "local");
  assert.equal(priv.candidates.every((c) => c.channel === "local"), true);

  const zero = recommendRouteSync({
    task: "reasoning",
    strategy: "best_quality",
    strictZeroCost: true,
  });
  assert.equal(zero.strategy, "free_first");
  assert.equal(
    zero.candidates.every(
      (c) =>
        c.estimatedInputPerMillionUsd === 0 &&
        c.estimatedOutputPerMillionUsd === 0,
    ),
    true,
  );

  // Never expose "litellm" as serving provider
  const balanced = recommendRouteSync({ task: "coding", strategy: "balanced" });
  assert.equal(
    balanced.candidates.some((c) => c.provider.toLowerCase() === "litellm"),
    false,
  );

  // Depleted codex account must be placed in unconfiguredOrDepleted, not promoted as availableNow
  const depletedSnap: ProviderSnapshot = {
    provider: "codex",
    category: "subscription",
    account: { id: "local", label: "Personal" },
    status: "ok",
    fetchedAt: "2026-12-01T15:00:00.000Z",
    raw: {},
    windows: [
      {
        id: "5h",
        label: "5h",
        kind: "session_5h",
        usedPercent: 100,
        resetsAt: "2026-12-01T18:00:00.000Z",
      },
    ],
  };

  const liveFiltered = recommendRouteSync(
    { task: "coding", strategy: "subscription_first" },
    [],
    [depletedSnap],
  );
  assert.equal(
    liveFiltered.candidates.some((c) => c.providerId === "codex"),
    false,
  );
  assert.equal(
    liveFiltered.unconfiguredOrDepleted.some(
      (c) => c.providerId === "codex" && c.availability === "depleted",
    ),
    true,
  );
});
