import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import {
  historyStorePath,
  queryHistory,
  recordSnapshots,
} from "../src/lib/history/store";
import type { ProviderSnapshot } from "../src/lib/providers/types";

const TEST_ROOT = join(process.cwd(), ".tokenscope", "test-artifacts");

test("records usage history, deduplicates 5-min buckets, and enforces 0600 permissions", async () => {
  await mkdir(TEST_ROOT, { recursive: true, mode: 0o700 });
  const dir = await mkdtemp(join(TEST_ROOT, "history-"));
  const prev = process.env.TOKENSCOPE_DATA_DIR;
  process.env.TOKENSCOPE_DATA_DIR = dir;

  try {
    const baseTime = Math.floor(Date.now() / 300_000) * 300_000;
    const snapshot: ProviderSnapshot = {
      provider: "codex",
      category: "subscription",
      account: { id: "codex-1", label: "Codex" },
      fetchedAt: new Date(baseTime).toISOString(),
      status: "ok",
      windows: [
        {
          id: "session-5h",
          label: "5h",
          kind: "session_5h",
          usedPercent: 20,
          remainingPercent: 80,
          unit: "percent",
          quality: "reported",
        },
      ],
      raw: {},
    };

    await recordSnapshots([snapshot], baseTime);
    // Same 5-minute bucket updates instead of duplicating
    await recordSnapshots(
      [
        {
          ...snapshot,
          windows: [{ ...snapshot.windows[0], usedPercent: 35 }],
        },
      ],
      baseTime + 60_000,
    );
    // Next 5-minute bucket appends
    await recordSnapshots(
      [
        {
          ...snapshot,
          windows: [{ ...snapshot.windows[0], usedPercent: 50 }],
        },
      ],
      baseTime + 6 * 60_000,
    );

    const points = await queryHistory({
      provider: "codex",
      days: 7,
      nowMs: baseTime + 6 * 60_000,
    });
    assert.equal(points.length, 2);
    assert.equal(points[0].usedPercent, 35);
    assert.equal(points[1].usedPercent, 50);

    const fileStat = await stat(historyStorePath());
    assert.equal(fileStat.mode & 0o777, 0o600);
  } finally {
    if (prev === undefined) delete process.env.TOKENSCOPE_DATA_DIR;
    else process.env.TOKENSCOPE_DATA_DIR = prev;
    await rm(dir, { recursive: true, force: true });
  }
});
