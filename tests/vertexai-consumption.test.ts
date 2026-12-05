import assert from "node:assert/strict";
import test from "node:test";
import {
  classifyVertexApiError,
  filterVisibleProjects,
  parseGcloudAuthAccounts,
  parseGcloudConfigurations,
  parseGcloudProjects,
  parseVertexConsumptionSeries,
} from "../src/lib/providers/vertexai";

test("parseVertexConsumptionSeries sums 30-day tokens, invocations, estimated spend, and optional monthly budget", () => {
  const summary = parseVertexConsumptionSeries(
    {
      timeSeries: [
        {
          metric: { labels: { type: "input" } },
          resource: { labels: { model_user_id: "gemini-3.1-flash-lite" } },
          points: [{ value: { int64Value: "1000000" } }],
        },
        {
          metric: { labels: { type: "output" } },
          resource: { labels: { model_user_id: "gemini-3.1-flash-lite" } },
          points: [{ value: { int64Value: "500000" } }],
        },
      ],
    },
    {
      timeSeries: [
        {
          resource: { labels: { model_user_id: "gemini-3.1-flash-lite" } },
          points: [{ value: { int64Value: "42" } }],
        },
      ],
    },
    10,
  );

  assert.equal(summary.totalInputTokens, 1_000_000);
  assert.equal(summary.totalOutputTokens, 500_000);
  assert.equal(summary.totalInvocations, 42);
  // 1M * $0.10 + 0.5M * $0.40 = $0.30
  assert.equal(summary.estimatedSpendUsd, 0.3);
  assert.equal(summary.windows.length, 3);
  assert.equal(summary.windows[0].quality, "reported");
  assert.equal(summary.windows[0].used, 1_500_000);
  assert.equal(summary.windows[1].used, 42);
  assert.equal(summary.windows[2].quality, "estimated");
  assert.equal(summary.windows[2].limit, 10);
  assert.equal(summary.windows[2].remaining, 9.7);
  assert.equal(summary.windows[2].usedPercent, 3);
});

test("parseGcloudAuthAccounts, parseGcloudProjects, and parseGcloudConfigurations discover multiple GCP accounts independently", () => {
  const accounts = parseGcloudAuthAccounts(
    JSON.stringify([
      { account: "a@example.com", status: "ACTIVE" },
      { account: "b@example.com", status: "" },
      { account: "c@example.com", status: "" },
    ]),
  );
  assert.equal(accounts.length, 3);
  assert.equal(accounts[0].active, true);
  assert.equal(accounts[1].active, false);

  const projects = parseGcloudProjects(
    JSON.stringify([
      { projectId: "proj-1", name: "Proj One" },
      { projectId: "proj-2", name: "" },
    ]),
  );
  assert.deepEqual(projects, [
    { id: "proj-1", name: "Proj One" },
    { id: "proj-2", name: undefined },
  ]);

  const cfgMap = parseGcloudConfigurations(
    JSON.stringify([
      { properties: { core: { account: "b@example.com", project: "demo-benchmark-2" } } },
    ]),
  );
  assert.deepEqual(cfgMap.get("b@example.com"), [{ id: "demo-benchmark-2" }]);
});

test("classifyVertexApiError distinguishes api_disabled, permission_denied, and auth_expired", () => {
  const disabled = classifyVertexApiError(
    403,
    JSON.stringify({
      error: {
        message: "Cloud Monitoring API has not been used in project 123 before or it is disabled.",
        details: [{ reason: "SERVICE_DISABLED", metadata: { service: "monitoring.googleapis.com" } }],
      },
    }),
    "proj-a",
    "b@example.com",
  );
  assert.equal(disabled.snapshotStatus, "unavailable");
  assert.equal(disabled.diagnostic.code, "api_disabled");
  assert.match(disabled.message, /monitoring\.googleapis\.com/);

  const perm = classifyVertexApiError(
    403,
    JSON.stringify({
      error: {
        status: "PERMISSION_DENIED",
        message: "Permission monitoring.timeSeries.list denied on resource",
      },
    }),
    "proj-b",
    "c@example.com",
  );
  assert.equal(perm.snapshotStatus, "unavailable");
  assert.equal(perm.diagnostic.code, "permission_denied");
  assert.match(perm.message, /Monitoring Viewer/i);

  const expired = classifyVertexApiError(401, "{}", "proj-c", "a@example.com");
  assert.equal(expired.snapshotStatus, "auth_expired");
  assert.equal(expired.diagnostic.code, "auth_expired");
});

test("filterVisibleProjects excludes hidden projects from polling while keeping accurate hidden count", () => {
  const all = [
    { id: "demo-client-0001", name: "Demo AI" },
    { id: "demo-benchmark-2", name: "Demo Benchmark 2" },
    { id: "demo-benchmark-3", name: "Demo Benchmark 3" },
    { id: "demo-proj-515810", name: "Demo" },
    { id: "demo-bulwark-0001" },
  ];
  const { visible, hiddenCount } = filterVisibleProjects(all, [
    "demo-proj-515810",
    "demo-bulwark-0001",
  ]);
  assert.equal(hiddenCount, 2);
  assert.deepEqual(
    visible.map((p) => p.id),
    ["demo-client-0001", "demo-benchmark-2", "demo-benchmark-3"],
  );
});
