import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { runSqlite, sqlString } from "@/lib/db/sqlite";
import { recordSnapshots } from "@/lib/history/store";
import { ensurePrivateDir, ensurePrivateFile, resolveDataDir, writePrivateFileExclusive } from "@/lib/security/fs";
import { redactSecrets } from "@/lib/security/redact";
import { providerDeadline } from "./deadline";
import { defaultProviderRegistry, type ProviderPlugin } from "./registry";
import type { ProviderId, ProviderSnapshot } from "./types";
import { snapshotFromError } from "./utils";

const POLL_MS = 60_000;
const TIMEOUT_MS = 5_000;
const MAX_BACKOFF_MS = 5 * POLL_MS;

interface Entry {
  snapshots: ProviderSnapshot[];
  failures: number;
  dueAt: number;
}

export interface ProviderCacheSnapshot {
  updatedAt: number | null;
  dataUpdatedAt: number | null;
  snapshots: Partial<Record<ProviderId, ProviderSnapshot[]>>;
}

interface CacheState {
  updatedAt: number | null;
  entries: Partial<Record<ProviderId, Entry>>;
}

const cachedRawFields = [
  "project", "project_name", "vertex_all_hidden", "vertex_total_accounts",
  "vertex_total_projects", "total_input_tokens_30d", "total_output_tokens_30d",
  "estimated_spend_usd_30d", "renews_at", "activated_at", "period_start",
  "period_end", "plan_price_usd",
];
const transientStatuses = new Set(["error", "unavailable", "rate_limited"]);

export class ProviderSnapshotCache {
  constructor(
    private readonly plugins = defaultProviderRegistry.list(),
    private readonly timeoutMs = TIMEOUT_MS,
  ) {}

  private state: CacheState = { updatedAt: null, entries: {} };
  private db?: Promise<string>;
  private initialized?: Promise<void>;
  private refreshing?: Promise<void>;
  private timer?: ReturnType<typeof setTimeout>;
  private queued = new Map<ProviderId | "all", Promise<void>>();
  private running = new Map<ProviderId, Promise<ProviderSnapshot[]>>();
  private listeners = new Set<() => void>();

  private database(): Promise<string> {
    this.db ??= (async () => {
      const dir = resolveDataDir();
      const path = join(dir, "provider-cache.sqlite");
      await ensurePrivateDir(dir);
      await writePrivateFileExclusive(path, "").catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "EEXIST") throw error;
      });
      await ensurePrivateFile(path);
      await runSqlite(path, `CREATE TABLE IF NOT EXISTS provider_cache (
        id INTEGER PRIMARY KEY CHECK (id = 1), payload TEXT,
        lease TEXT, expires_at INTEGER NOT NULL DEFAULT 0
      ); INSERT OR IGNORE INTO provider_cache(id) VALUES (1);`);
      return path;
    })().catch((error: unknown) => {
      this.db = undefined;
      throw error;
    });
    return this.db;
  }

  private async restore(path: string) {
    const raw = await runSqlite(path, "SELECT payload FROM provider_cache WHERE id = 1;", true);
    const payload = (JSON.parse(raw) as { payload: string | null }[])[0]?.payload;
    if (!payload) return;
    const disk = JSON.parse(payload) as CacheState;
    if (disk.updatedAt !== this.state.updatedAt) {
      this.state = disk;
      this.notify();
    }
  }

  private notify() {
    for (const listener of this.listeners) listener();
  }

  view(): ProviderCacheSnapshot {
    const snapshots: ProviderCacheSnapshot["snapshots"] = {};
    for (const [id, entry] of Object.entries(this.state.entries)) {
      snapshots[id as ProviderId] = entry.snapshots;
    }
    let availableAt = 0;
    let checkedAt = 0;
    for (const snapshot of Object.values(snapshots).flat()) {
      if (transientStatuses.has(snapshot.status)) continue;
      const fetchedAt = Date.parse(snapshot.fetchedAt) || 0;
      checkedAt = Math.max(checkedAt, fetchedAt);
      if (snapshot.status === "ok") availableAt = Math.max(availableAt, fetchedAt);
    }
    return {
      updatedAt: this.state.updatedAt,
      dataUpdatedAt: availableAt || checkedAt || null,
      snapshots,
    };
  }

  async read(startPolling = true): Promise<ProviderCacheSnapshot> {
    this.initialized ??= this.database().then((path) => this.restore(path)).catch(() => {
      this.initialized = undefined;
    });
    await this.initialized;
    if (startPolling && !this.timer) this.schedule(0);
    return this.view();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private schedule(delay: number) {
    this.timer = setTimeout(() => {
      void this.refresh().finally(() => this.schedule(POLL_MS));
    }, delay);
    this.timer.unref();
  }

  refresh(provider?: ProviderId | "all"): Promise<void> {
    // A user-triggered refresh arriving mid-round gets its own chance after the current round.
    if (this.refreshing) {
      if (!provider) return this.refreshing;
      const queued = this.queued.get(provider);
      if (queued) return queued;
      const next = this.refreshing.then(() => {
        this.queued.delete(provider);
        return this.refresh(provider);
      });
      this.queued.set(provider, next);
      return next;
    }
    const current = this.runRound(provider).catch(() => undefined).finally(() => {
      this.refreshing = undefined;
    });
    this.refreshing = current;
    return current;
  }

  private async runRound(requested?: ProviderId | "all") {
    const path = await this.database();
    const lease = randomUUID();
    const now = Date.now();
    const acquired = await runSqlite(path, `UPDATE provider_cache
      SET lease = ${sqlString(lease)}, expires_at = ${now + 45_000}
      WHERE id = 1 AND expires_at <= ${now} RETURNING id;`);
    if (!acquired.trim()) {
      // Another local process owns this round. Observe its result without starting probes.
      const current = this.state.updatedAt;
      for (let attempt = 0; attempt < 8 && current === this.state.updatedAt; attempt++) {
        await this.restore(path);
        if (current === this.state.updatedAt) await delay(750);
      }
      return;
    }
    try {
      await this.restore(path);
      const due = this.plugins.filter((plugin) => {
        if (requested && requested !== "all" && requested !== plugin.id) return false;
        const entry = this.state.entries[plugin.id];
        if (!entry || entry.dueAt <= now) return true;
        // A newly connected account can be retried immediately, with a short floor on manual refresh.
        const lastAttempt = entry.dueAt - this.backoff(entry.failures);
        return Boolean(requested && now - lastAttempt >= 5_000);
      });
      if (!due.length) return;
      const entries = { ...this.state.entries };
      const recorded: ProviderSnapshot[] = [];
      await Promise.all(due.map(async (plugin) => {
        const previous = entries[plugin.id];
        const fetched = await this.fetch(plugin);
        const failed = fetched.length === 0 || fetched.every((item) => transientStatuses.has(item.status));
        const failures = failed ? (previous?.failures ?? 0) + 1 : 0;
        entries[plugin.id] = {
          // A transient failure never invalidates the last good data.
          snapshots: failed && previous?.snapshots.some((item) => item.status === "ok")
            ? previous.snapshots
            : fetched,
          failures,
          dueAt: now + this.backoff(failures),
        };
        if (!failed) recorded.push(...fetched);
      }));
      const updatedAt = Date.now();
      const next = { updatedAt, entries };
      const saved = await runSqlite(path, `UPDATE provider_cache
        SET payload = ${sqlString(JSON.stringify(next))}
        WHERE id = 1 AND lease = ${sqlString(lease)} RETURNING id;`);
      if (saved.trim()) {
        this.state = next;
        this.notify();
        void recordSnapshots(recorded, updatedAt).catch(() => undefined);
      }
    } finally {
      await runSqlite(path, `UPDATE provider_cache SET lease = NULL, expires_at = 0
        WHERE id = 1 AND lease = ${sqlString(lease)};`);
    }
  }

  private backoff(failures: number) {
    return Math.min(MAX_BACKOFF_MS, POLL_MS * 2 ** Math.min(failures, 3));
  }

  private async fetch(plugin: ProviderPlugin): Promise<ProviderSnapshot[]> {
    const failed = (message: string) => [snapshotFromError(plugin.id, new Error(message))];
    if (this.running.has(plugin.id)) return failed("Provider refresh is still finishing");
    const controller = new AbortController();
    const work = Promise.resolve().then(() => providerDeadline.run(
      controller.signal, () => plugin.fetchSnapshots(),
    )).then(
      (snapshots) => snapshots.map((snapshot) => ({
        ...snapshot,
        message: snapshot.message ? redactSecrets(snapshot.message) : undefined,
        raw: Object.fromEntries(
          Object.entries(snapshot.raw).filter(([field]) => cachedRawFields.includes(field)),
        ),
      })),
      () => failed("Provider refresh failed"),
    ).finally(() => this.running.delete(plugin.id));
    this.running.set(plugin.id, work);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        work,
        new Promise<ProviderSnapshot[]>((resolve) => {
          timer = setTimeout(() => {
            resolve(failed("Provider refresh timed out"));
            controller.abort();
          }, this.timeoutMs);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
}

const singleton = globalThis as typeof globalThis & { tokenScopeProviderCache?: ProviderSnapshotCache };
export const providerCache = singleton.tokenScopeProviderCache ??= new ProviderSnapshotCache();
