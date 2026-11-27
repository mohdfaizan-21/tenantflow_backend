import { acquireTokens, authenticationJourney, commonThresholds, platformJourney, summaryStats, tenantJourney } from "./lib.js";

const duration = __ENV.SOAK_DURATION || "10m";
export const options = {
  scenarios: {
    tenant_soak: { executor: "constant-vus", vus: Number(__ENV.SOAK_VUS || 10), duration, exec: "tenant" },
    platform_soak: { executor: "constant-vus", vus: 1, duration, exec: "platform" },
    authentication_soak: { executor: "constant-arrival-rate", rate: 1, timeUnit: "1m", duration, preAllocatedVUs: 1, maxVUs: 2, exec: "authentication" },
  },
  thresholds: {
    ...commonThresholds,
    http_req_duration: ["p(95)<750", "p(99)<1500"],
    "http_req_duration{endpoint:dashboard}": ["p(95)<750"],
  },
  summaryTrendStats: summaryStats,
};
export function setup() { return acquireTokens(); }
export function tenant(data) { tenantJourney(data); }
export function platform(data) { platformJourney(data); }
export function authentication() { authenticationJourney(); }
