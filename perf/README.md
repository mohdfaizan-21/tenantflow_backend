# Local k6 performance suite

This suite is local-only. It creates five dedicated workspaces on a dedicated plan, ten tenant accounts, one Super Admin and bounded read data. It never uses or changes demo tenants or demo plan settings. Test passwords and raw results are ignored by Git.

## Safety and preparation

Start the locally built API on `http://127.0.0.1:4000`. Fixture commands reject non-loopback database hosts and require explicit confirmation:

```powershell
$env:PERF_ALLOW_LOCAL = "1"
npm run perf:setup
```

The fixture contains 200 projects, 200 tasks, 200 notes, 50 milestones and 50 bookmarks per workspace.

## Profiles

```powershell
npm run perf:baseline
npm run perf:realistic
npm run perf:stress
npm run perf:soak
```

- **Baseline:** one tenant VU, then one platform VU, followed by five measured logins.
- **Realistic:** ramps tenant traffic from 1 to 25 VUs while one platform operator and low-rate logins run.
- **Stress:** controlled read-only ramp to 75 tenant VUs plus two platform VUs. Error thresholds abort a failing run.
- **Soak:** 10 tenant VUs, one platform VU and one login per minute for 10 minutes. Override with `SOAK_VUS` or `SOAK_DURATION`.

Every tenant journey calls `/me`, role-appropriate dashboard/activity endpoints and two rotating module lists. Platform journeys call `/me`, `/plans` and `/tenants`. Requests are tagged by endpoint. No module record is created, modified or deleted during a load profile.

Remove only the dedicated fixtures when finished:

```powershell
$env:PERF_ALLOW_LOCAL = "1"
npm run perf:cleanup
```
