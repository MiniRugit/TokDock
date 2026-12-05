import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ProviderSnapshotCache } from "../src/lib/providers/snapshot-cache";
import type { ProviderPlugin } from "../src/lib/providers/registry";

test("provider cache shares one refresh, times out a slow provider and keeps a good snapshot", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "tokenscope-provider-cache-"));
  const previous = process.env.TOKENSCOPE_DATA_DIR;
  process.env.TOKENSCOPE_DATA_DIR = dir;
  let calls = 0;
  let fail = false;
  let clockOffset = 0;
  const wallTime = Date.now.bind(Date);
  t.mock.method(Date, "now", () => wallTime() + clockOffset);
  let releaseSlow: (() => void) | undefined;
  const plugins: ProviderPlugin[] = [
    {
      id: "codex", name: "Fixture", category: "subscription", supportsMultiAccount: false,
      fetchSnapshots: async () => {
        calls++;
        if (fail) throw new Error("Synthetic provider failure");
        return [{
          provider: "codex",
          status: "ok",
          account: { id: "fixture", label: "Fixture" },
          fetchedAt: new Date().toISOString(),
          windows: [],
          raw: {},
        }];
      },
    },
    {
      id: "claude", name: "Slow fixture", category: "subscription", supportsMultiAccount: false,
      fetchSnapshots: () => new Promise((resolve) => {
        releaseSlow = () => resolve([]);
      }),
    },
  ];
  try {
    const cache = new ProviderSnapshotCache(plugins, 100);
    const secondInstance = new ProviderSnapshotCache(plugins, 100);
    const initial = await cache.read(false);
    assert.equal(initial.updatedAt, null);
    await Promise.all([cache.refresh(), cache.refresh(), secondInstance.refresh()]);
    assert.equal(calls, 1);
    const first = await cache.read(false);
    assert.equal(first.snapshots.codex?.[0].status, "ok");
    assert.equal(first.snapshots.claude?.[0].status, "error");
    await secondInstance.refresh();
    assert.equal(calls, 1);
    const shared = await secondInstance.read(false);
    assert.equal(shared.updatedAt, first.updatedAt);
    assert.equal(shared.snapshots.codex?.[0].account.id, "fixture");

    fail = true;
    clockOffset = 61_000;
    await cache.refresh();
    assert.equal(calls, 2);
    const stale = await cache.read(false);
    assert.deepEqual(stale.snapshots.codex, first.snapshots.codex);
    assert.equal(stale.dataUpdatedAt, first.dataUpdatedAt);
    await cache.refresh();
    assert.equal(calls, 2);

  } finally {
    releaseSlow?.();
    if (previous === undefined) delete process.env.TOKENSCOPE_DATA_DIR;
    else process.env.TOKENSCOPE_DATA_DIR = previous;
    await rm(dir, { recursive: true, force: true });
  }
});
