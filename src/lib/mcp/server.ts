import { computeProjectAnalytics } from "@/lib/analytics/projects";
import { evaluateBudgetStatus } from "@/lib/budget/guard";
import { findFreeModels, type FreeTaskCategory } from "@/lib/free-finder/catalog";
import { providerCache } from "@/lib/providers/snapshot-cache";
import type { ProviderId } from "@/lib/providers/types";
import { recommendRoute, type RoutingStrategy } from "@/lib/router/engine";
import { applyPrivacyMask } from "@/lib/settings/privacy";
import { getSettings } from "@/lib/settings/store";
import { computeRoiReport, type RoiRange } from "@/lib/subscriptions/roi";

export interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string };
}

export const MCP_TOOLS = [
  {
    name: "tokenscope_get_usage_summary",
    description:
      "Read-only summary of local token counts, pricing coverage %, and top models/providers (metadata only, zero prompt content).",
    inputSchema: {
      type: "object",
      properties: {
        range: {
          type: "string",
          enum: ["today", "7d", "month", "year", "all"],
        },
      },
    },
  },
  {
    name: "tokenscope_get_roi_report",
    description:
      "Read-only subscription spend, estimated API equivalent, theoretical API delta, and renewal calendar.",
    inputSchema: {
      type: "object",
      properties: {
        range: {
          type: "string",
          enum: ["today", "7d", "month", "year", "all"],
        },
      },
    },
  },
  {
    name: "tokenscope_find_free_models",
    description:
      "Find verified zero-cost AI models (cloud free tiers and local Ollama) with rate limits and commercial terms.",
    inputSchema: {
      type: "object",
      properties: {
        task: {
          type: "string",
          enum: ["coding", "reasoning", "fast_chat", "long_context", "vision"],
        },
        localOnly: { type: "boolean" },
        commercialOnly: { type: "boolean" },
      },
    },
  },
  {
    name: "tokenscope_recommend_model",
    description:
      "Deterministic advisory model recommendation (zero inference calls) respecting Strict Zero Cost guard.",
    inputSchema: {
      type: "object",
      properties: {
        task: {
          type: "string",
          enum: ["coding", "reasoning", "fast_chat", "long_context", "vision"],
        },
        strategy: {
          type: "string",
          enum: [
            "free_first",
            "subscription_first",
            "best_quality",
            "balanced",
            "privacy_first",
          ],
        },
      },
    },
  },
  {
    name: "tokenscope_get_project_analytics",
    description:
      "Sanitized per-project token usage and estimated API equivalent (respects Privacy Mode).",
    inputSchema: {
      type: "object",
      properties: {
        days: { type: "number" },
        publicSafe: { type: "boolean" },
      },
    },
  },
  {
    name: "tokenscope_get_budget_status",
    description:
      "Evaluate Open Source Budget Mode (monthly cap, per-project caps, Strict Zero Cost guard).",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "tokenscope_get_live_quotas",
    description:
      "Read-only live provider/account quota windows, remaining percentages, and reset timestamps (respects Privacy Mode).",
    inputSchema: {
      type: "object",
      properties: {
        provider: { type: "string" },
      },
    },
  },
] as const;

export async function handleMcpRequest(
  req: JsonRpcRequest,
): Promise<JsonRpcResponse | null> {
  if (req.id === undefined) {
    // JSON-RPC notification (no response expected)
    return null;
  }

  if (req.method === "initialize") {
    return {
      jsonrpc: "2.0",
      id: req.id,
      result: {
        protocolVersion: "2024-11-05",
        serverInfo: { name: "tokenscope-mcp", version: "1.0.0-rc.1" },
        capabilities: { tools: {} },
      },
    };
  }

  if (req.method === "tools/list") {
    return {
      jsonrpc: "2.0",
      id: req.id,
      result: { tools: MCP_TOOLS },
    };
  }

  if (req.method === "tools/call") {
    const params = req.params ?? {};
    const name = typeof params.name === "string" ? params.name : "";
    const args =
      params.arguments && typeof params.arguments === "object"
        ? (params.arguments as Record<string, unknown>)
        : {};
    const settings = await getSettings();

    let payload: unknown;
    switch (name) {
      case "tokenscope_get_usage_summary": {
        const range = (typeof args.range === "string" ? args.range : "month") as RoiRange;
        const roi = await computeRoiReport({
          range,
          privacyMode: settings.privacyMode,
        });
        payload = {
          range: roi.range,
          tokenTotals: roi.tokenTotals,
          pricingCoveragePct: roi.summary.pricingCoveragePct,
          tokenCoveragePct: roi.summary.tokenCoveragePct,
          topModels: roi.breakdowns.byModel.slice(0, 10),
          topProviders: roi.breakdowns.byProvider,
        };
        break;
      }
      case "tokenscope_get_roi_report": {
        const range = (typeof args.range === "string" ? args.range : "month") as RoiRange;
        payload = await computeRoiReport({
          range,
          privacyMode: settings.privacyMode,
        });
        break;
      }
      case "tokenscope_find_free_models": {
        payload = findFreeModels({
          task: args.task as FreeTaskCategory | undefined,
          localOnly: Boolean(args.localOnly),
          commercialOnly: Boolean(args.commercialOnly),
        });
        break;
      }
      case "tokenscope_recommend_model": {
        payload = await recommendRoute({
          task: (args.task as FreeTaskCategory) ?? "coding",
          strategy: (args.strategy as RoutingStrategy) ?? "balanced",
        });
        break;
      }
      case "tokenscope_get_project_analytics": {
        const days = typeof args.days === "number" ? args.days : 30;
        const sanitizedPublic =
          Boolean(args.publicSafe) || settings.privacyMode;
        payload = await computeProjectAnalytics({ days, sanitizedPublic });
        break;
      }
      case "tokenscope_get_budget_status": {
        payload = await evaluateBudgetStatus();
        break;
      }
      case "tokenscope_get_live_quotas": {
        const provFilter =
          typeof args.provider === "string" ? args.provider : undefined;
        await providerCache.refresh();
        const { snapshots } = await providerCache.read(false);
        const snaps = (provFilter
          ? snapshots[provFilter as ProviderId] ?? []
          : Object.values(snapshots).flat())
          .filter((s) => s.status !== "not_connected")
          .map((s) => (settings.privacyMode ? applyPrivacyMask(s) : s))
          .map((s) => ({
            provider: s.provider,
            accountLabel: s.account.label,
            status: s.status,
            plan: s.account.plan,
            windows: s.windows.map((w) => ({
              id: w.id,
              label: w.label,
              usedPercent: w.usedPercent,
              remainingPercent: w.remainingPercent,
              resetsAt: w.resetsAt,
            })),
          }));
        payload = { count: snaps.length, quotas: snaps };
        break;
      }
      default:
        return {
          jsonrpc: "2.0",
          id: req.id,
          error: { code: -32601, message: `Unknown MCP tool: ${name}` },
        };
    }

    return {
      jsonrpc: "2.0",
      id: req.id,
      result: {
        content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
      },
    };
  }

  return {
    jsonrpc: "2.0",
    id: req.id,
    error: { code: -32601, message: `Method not found: ${req.method}` },
  };
}
