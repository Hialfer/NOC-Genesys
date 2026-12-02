import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { calculateGlobalContainmentTotals } from "../src/services/genesys-flow-containment-service.js";
import { getSnapshot, recordCall } from "../src/services/api-telemetry.js";

test("API success percentage counts only successful HTTP responses", () => {
  const organizationId = `telemetry-test-${randomUUID()}`;
  recordCall(organizationId, 10, 200);
  recordCall(organizationId, 10, 403);
  recordCall(organizationId, 10, 429);
  recordCall(organizationId, 10, 504, true);

  const snapshot = getSnapshot(organizationId);

  assert.equal(snapshot.successPercent, 25);
  assert.equal(snapshot.errors429, 1);
  assert.equal(snapshot.errors5xx, 1);
  assert.equal(snapshot.timeoutCount, 1);
});

test("global flow containment combines each flow's configured calculation", () => {
  const result = calculateGlobalContainmentTotals([
    {
      mode: "flow_outcomes",
      totalEntries: 10,
      effectiveContainment: 6,
      botAbandonment: 1
    },
    {
      mode: "disconnect_vs_exit",
      totalEntries: 20,
      effectiveContainment: 0,
      botAbandonment: 10
    }
  ]);

  assert.equal(result.mode, "mixed");
  assert.equal(result.hasConfiguredOutcomes, true);
  assert.equal(result.totalEntries, 30);
  assert.equal(result.containmentCount, 16);
  assert.equal(result.netContainmentPercent, 53.3);
});

test("flow containment reports no percentage when no entries exist", () => {
  const result = calculateGlobalContainmentTotals([]);

  assert.equal(result.totalEntries, 0);
  assert.equal(result.containmentCount, 0);
  assert.equal(result.netContainmentPercent, null);
});
