import assert from "node:assert/strict";
import test from "node:test";
import { parseDeepInfraBalanceWindows } from "../src/lib/providers/deepinfra";
import { parseElevenLabsSubscriptionWindows } from "../src/lib/providers/elevenlabs";
import { parseFireworksModelsWindows } from "../src/lib/providers/fireworks";
import { parseOllamaStatus } from "../src/lib/providers/ollama";
import {
  createDefaultProviderRegistry,
  ProviderRegistry,
} from "../src/lib/providers/registry";
import { PROVIDER_IDS } from "../src/lib/providers/types";

test("defaultProviderRegistry registers all 26 PROVIDER_IDS", () => {
  const registry = createDefaultProviderRegistry();
  assert.equal(registry.list().length, PROVIDER_IDS.length);
  for (const id of PROVIDER_IDS) {
    assert.equal(registry.has(id), true, `Missing plugin for ${id}`);
  }
});

test("ProviderRegistry supports custom plugin registration", async () => {
  const registry = new ProviderRegistry();
  registry.register({
    id: "ollama",
    name: "Custom Ollama",
    category: "api_quota",
    supportsMultiAccount: false,
    fetchSnapshots: async () => [],
  });
  assert.equal(registry.get("ollama")?.name, "Custom Ollama");
  assert.deepEqual(await registry.fetch("ollama"), []);
});

test("parses Ollama, ElevenLabs, DeepInfra, and Fireworks payloads", () => {
  const ollama = parseOllamaStatus(
    { models: [{ name: "llama3.2:latest" }, { name: "qwen2.5-coder:7b" }] },
    { models: [{ name: "qwen2.5-coder:7b" }] },
  );
  assert.equal(ollama[0].used, 2);
  assert.ok(ollama[0].note?.includes("1 loaded"));

  const eleven = parseElevenLabsSubscriptionWindows({
    tier: "creator",
    character_count: 25_000,
    character_limit: 100_000,
    next_character_count_reset_unix: 1_800_000_000,
  });
  assert.equal(eleven[0].usedPercent, 25);
  assert.equal(eleven[0].remaining, 75_000);

  const deepinfra = parseDeepInfraBalanceWindows({
    available_balance: "14.25",
  });
  assert.equal(deepinfra[0].remaining, 14.25);

  const fireworks = parseFireworksModelsWindows({
    data: [{ id: "accounts/fireworks/models/llama-v3p3-70b-instruct" }],
  });
  assert.equal(fireworks[0].used, 1);
});
