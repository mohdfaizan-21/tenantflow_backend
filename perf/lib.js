import http from "k6/http";
import { check, sleep } from "k6";
import { Rate } from "k6/metrics";

export const state = JSON.parse(open("./.perf-state.json"));
export const businessErrors = new Rate("business_errors");

const jsonHeaders = { "Content-Type": "application/json" };

function verify(response, label) {
  const passed = check(response, {
    [label + " returns 200"]: (result) => result.status === 200,
  });
  businessErrors.add(!passed, { endpoint: label });
  return response;
}

export function login(account, measured = false) {
  const response = http.post(
    state.baseUrl + "/api/v1/auth/login",
    JSON.stringify({ email: account.email, password: account.password }),
    { headers: jsonHeaders, tags: { endpoint: measured ? "auth_login" : "setup_login" } },
  );
  verify(response, measured ? "auth_login" : "setup_login");
  return response.json("token");
}

export function acquireTokens() {
  return {
    platform: login(state.platform),
    accounts: state.accounts.map((account) => ({
      ...account,
      token: login(account),
    })),
  };
}

function get(path, token, endpoint) {
  return verify(
    http.get(state.baseUrl + "/api/v1" + path, {
      headers: { Authorization: "Bearer " + token },
      tags: { endpoint },
    }),
    endpoint,
  );
}

export function tenantJourney(data, thinkTime = 0.75) {
  const account = data.accounts[(__VU + __ITER) % data.accounts.length];
  get("/me", account.token, "session");
  if (account.role === "tenant_admin") {
    get("/workspace-report", account.token, "dashboard");
    get("/activity?limit=25", account.token, "activity_list");
  }
  const modules = ["projects", "tasks", "notes", "members", "milestones", "bookmarks"];
  const first = modules[(__VU + __ITER) % modules.length];
  const second = modules[(__VU + __ITER + 3) % modules.length];
  get("/" + first + "?limit=25", account.token, first + "_list");
  get("/" + second + "?limit=25", account.token, second + "_list");
  sleep(thinkTime);
}

export function platformJourney(data, thinkTime = 1) {
  get("/me", data.platform, "platform_session");
  get("/plans", data.platform, "plans_list");
  get("/tenants", data.platform, "tenants_list");
  sleep(thinkTime);
}

export function authenticationJourney() {
  login(state.accounts[(__VU + __ITER) % state.accounts.length], true);
  sleep(1);
}

export const commonThresholds = {
  http_req_failed: [{ threshold: "rate<0.01", abortOnFail: true, delayAbortEval: "10s" }],
  business_errors: [{ threshold: "rate<0.01", abortOnFail: true, delayAbortEval: "10s" }],
  "http_req_duration{endpoint:session}": ["p(95)<1000"],
  "http_req_duration{endpoint:dashboard}": ["p(95)<1000"],
  "http_req_duration{endpoint:activity_list}": ["p(95)<1000"],
  "http_req_duration{endpoint:projects_list}": ["p(95)<1000"],
  "http_req_duration{endpoint:tasks_list}": ["p(95)<1000"],
  "http_req_duration{endpoint:notes_list}": ["p(95)<1000"],
  "http_req_duration{endpoint:members_list}": ["p(95)<1000"],
  "http_req_duration{endpoint:milestones_list}": ["p(95)<1000"],
  "http_req_duration{endpoint:bookmarks_list}": ["p(95)<1000"],
  "http_req_duration{endpoint:platform_session}": ["p(95)<1000"],
  "http_req_duration{endpoint:plans_list}": ["p(95)<1000"],
  "http_req_duration{endpoint:tenants_list}": ["p(95)<1000"],
};

export const summaryStats = ["avg", "med", "p(90)", "p(95)", "p(99)", "max"];
