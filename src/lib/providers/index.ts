import { defaultProviderRegistry } from "./registry";
import type { ProviderId, ProviderSnapshot } from "./types";

export type {
  ProviderAccount,
  ProviderCategory,
  ProviderId,
  ProviderSnapshot,
  SnapshotStatus,
  UsageConfidence,
  UsageQuality,
  UsageRange,
  UsageWindow,
  UsageWindowKind,
  UsageWindowUnit,
} from "./types";
export { ProviderError } from "./types";
export {
  createDefaultProviderRegistry,
  defaultProviderRegistry,
  ProviderRegistry,
  type ProviderPlugin,
} from "./registry";

export type ProviderSnapshotFetcher = () => Promise<ProviderSnapshot[]>;

export const providerSnapshotFetchers: Record<
  ProviderId,
  ProviderSnapshotFetcher
> = Object.fromEntries(
  defaultProviderRegistry
    .list()
    .map((plugin) => [plugin.id, plugin.fetchSnapshots]),
) as Record<ProviderId, ProviderSnapshotFetcher>;
