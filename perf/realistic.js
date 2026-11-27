import { acquireTokens, authenticationJourney, commonThresholds, platformJourney, summaryStats, tenantJourney } from "./lib.js";

export const options = {
  scenarios: {
    tenant_traffic: { executor: "ramping-vus", startVUs: 1, stages: [
      { duration: "15s", target: 5 }, { duration: "30s", target: 15 },
      { duration: "30s", target: 25 }, { duration: "15s", target: 0 },
    ], exec: "tenant", gracefulRampDown: "5s" },
    platform_traffic: { executor: "constant-vus", vus: 1, duration: "90s", exec: "platform" },
    authentication_traffic: { executor: "constant-arrival-rate", rate: 1, timeUnit: "5s", duration: "90s", preAllocatedVUs: 2, maxVUs: 4, exec: "authentication" },
  },
  thresholds: {
    ...commonThresholds,
    http_req_duration: ["p(95)<750", "p(99)<1500"],
    "http_req_duration{endpoint:dashboard}": ["p(95)<750"],
    "http_req_duration{endpoint:auth_login}": ["p(95)<1200"],
  },
  summaryTrendStats: summaryStats,
};
export function setup() { return acquireTokens(); }
export function tenant(data) { tenantJourney(data); }
export function platform(data) { platformJourney(data); }
export function authentication() { authenticationJourney(); }
