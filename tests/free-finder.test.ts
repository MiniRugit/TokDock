import assert from "node:assert/strict";
import { test } from "node:test";
import { findFreeModels, FREE_AI_CATALOG } from "../src/lib/free-finder/catalog";

test("Free AI Finder catalog has verified zero-cost entries and filters cleanly", () => {
  assert.ok(FREE_AI_CATALOG.length >= 6);
  assert.ok(FREE_AI_CATALOG.every((m) => m.zeroCostVerified));

  const localOnly = findFreeModels({ localOnly: true });
  assert.ok(localOnly.length >= 1);
  assert.ok(localOnly.every((m) => m.localOnly && m.commercialUseAllowed));

  const vision = findFreeModels({ requiresVision: true });
  assert.ok(vision.length >= 1);
  assert.ok(vision.every((m) => m.capabilities.vision));

  const reasoning = findFreeModels({ task: "reasoning", requiresReasoning: true });
  assert.ok(reasoning.length >= 2);
});
