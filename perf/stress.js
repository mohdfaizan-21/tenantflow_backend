import { acquireTokens, commonThresholds, platformJourney, summaryStats, tenantJourney } from "./lib.js";

export const options = {
  scenarios: {
    tenant_stress: { executor: "ramping-vus", startVUs: 1, stages: [
      { duration: "15s", target: 10 }, { duration: "20s", target: 25 },
      { duration: "20s", target: 50 }, { duration: "20s", target: 75 },
      { duration: "15s", target: 0 },
    ], exec: "tenant", gracefulRampDown: "5s" },
    platform_stress: { executor: "constant-vus", vus: 2, duration: "90s", exec: "platform" },
  },
  thresholds: {
    ...commonThresholds,
    http_req_duration: ["p(95)<1500", "p(99)<2500"],
    "http_req_duration{endpoint:dashboard}": ["p(95)<1500"],
  },
  summaryTrendStats: summaryStats,
};
export function setup() { return acquireTokens(); }
export function tenant(data) { tenantJourney(data, 0.25); }
export function platform(data) { platformJourney(data, 0.5); }
