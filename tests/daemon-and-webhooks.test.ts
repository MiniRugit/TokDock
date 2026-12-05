import assert from "node:assert/strict";
import test from "node:test";
import { buildLaunchdPlist } from "../scripts/install-launchd";
import { computeNextPollIntervalSec } from "../src/lib/daemon/adaptive";
import {
  NotificationCooldownTracker,
  signWebhookPayload,
} from "../src/lib/notifications/dispatcher";

test("computeNextPollIntervalSec speeds up on change/high usage and backs off when idle", () => {
  assert.equal(
    computeNextPollIntervalSec({
      minIntervalSec: 60,
      maxIntervalSec: 600,
      currentIntervalSec: 300,
      changed: true,
      highUsage: false,
    }),
    60,
  );
  assert.equal(
    computeNextPollIntervalSec({
      minIntervalSec: 60,
      maxIntervalSec: 600,
      currentIntervalSec: 120,
      changed: false,
      highUsage: false,
    }),
    180,
  );
  assert.equal(
    computeNextPollIntervalSec({
      minIntervalSec: 60,
      maxIntervalSec: 600,
      currentIntervalSec: 500,
      changed: false,
      highUsage: false,
    }),
    600,
  );
  assert.equal(
    computeNextPollIntervalSec({
      minIntervalSec: 60,
      maxIntervalSec: 600,
      currentIntervalSec: 60,
      changed: false,
      highUsage: false,
      rateLimitedRetryAfterSec: 240,
    }),
    240,
  );
});

test("signWebhookPayload produces deterministic HMAC-SHA256 signature and cooldown deduplicates", () => {
  const sig1 = signWebhookPayload('{"event":"quota.threshold"}', "secret-key");
  const sig2 = signWebhookPayload('{"event":"quota.threshold"}', "secret-key");
  assert.equal(sig1, sig2);
  assert.ok(sig1.startsWith("sha256="));
  assert.equal(sig1.length, 7 + 64);

  const tracker = new NotificationCooldownTracker();
  const t0 = 1_700_000_000_000;
  assert.equal(tracker.shouldSend("k1", 30, t0), true);
  assert.equal(tracker.shouldSend("k1", 30, t0 + 10 * 60_000), false);
  assert.equal(tracker.shouldSend("k1", 30, t0 + 31 * 60_000), true);
});

test("buildLaunchdPlist renders valid macOS LaunchAgent XML", () => {
  const plist = buildLaunchdPlist("/Users/test/Projects/TokenScope");
  assert.ok(plist.includes("<string>com.tokenscope.daemon</string>"));
  assert.ok(plist.includes("/Users/test/Projects/TokenScope/scripts/daemon.ts"));
});
