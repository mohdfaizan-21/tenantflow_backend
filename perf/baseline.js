import { acquireTokens, authenticationJourney, commonThresholds, platformJourney, summaryStats, tenantJourney } from "./lib.js";

export const options = {
  scenarios: {
    tenant_baseline: { executor: "constant-vus", vus: 1, duration: "30s", exec: "tenant" },
    platform_baseline: { executor: "constant-vus", vus: 1, duration: "15s", startTime: "30s", exec: "platform" },
    authentication_baseline: { executor: "shared-iterations", vus: 1, iterations: 5, startTime: "47s", exec: "authentication", maxDuration: "30s" },
  },
  thresholds: {
    ...commonThresholds,
    http_req_duration: ["p(95)<500", "p(99)<1000"],
    "http_req_duration{endpoint:dashboard}": ["p(95)<500"],
    "http_req_duration{endpoint:auth_login}": ["p(95)<1000"],
  },
  summaryTrendStats: summaryStats,
};
export function setup() { return acquireTokens(); }
export function tenant(data) { tenantJourney(data); }
export function platform(data) { platformJourney(data); }
export function authentication() { authenticationJourney(); }
