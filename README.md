# Tenant Desk API

An Express 5 and PostgreSQL API for managing subscription entitlements and tenant-owned projects. The three roles are Super Admin, Tenant Admin and Tenant User. The authenticated user determines the tenant scope of every project query.

## Run locally

Use Node.js 22.12 or later and PostgreSQL (verified with Node 24 and PostgreSQL 17). Create an empty database and a login with permission to create tables in it. From this repository:

```sh
npm ci
```

Copy `.env.example` to `.env`. Set DATABASE_URL to the connection string for your empty database, FRONTEND_ORIGIN to your browser origin (local default http://localhost:5173), and JWT_SECRET to a random signing secret of at least 32 bytes. Generate a secret with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. Set four distinct DEMO_*_PASSWORD values of at least 12 characters. Keep the resulting file private.

```sh
npm run build
npm run migrate
npm run seed
npm start
```

The service listens on PORT (default 4000). For development, `npm run dev` watches TypeScript source. Build again after changes before running the compiled migration CLI or production server.

- [Interactive Swagger UI](http://localhost:4000/docs/)
- [OpenAPI JSON](http://localhost:4000/openapi.json)
- [Database health](http://localhost:4000/health)

In Swagger, expand POST /api/v1/auth/login, choose **Try it out**, and enter your demo email/password. Copy the returned token into **Authorize**, then run GET /api/v1/me. Select **Logout** in Authorize to change identities. The JSON contract lives in [openapi.json](openapi.json).

## Database structure

| Relationship | Rule |
| --- | --- |
| users → tenants | Each tenant user/admin belongs to one tenant. A database check requires a null tenant only for the Super Admin. Email is globally unique. |
| tenants → plans | A workspace has one current plan. Changing the assignment preserves its projects. |
| plans ↔ features | plan_features joins a plan to a named feature. Its composite primary key permits one setting per pair. Absent or false entries deny access. |
| projects → tenants | Each project has an owner. Lists use an index on tenant ID, creation time and project ID, matching the filter and stable sort. |
| tasks, notes, milestones, bookmarks → tenants | Every workspace record has a required tenant foreign key and a tenant-first list index. Notes additionally bind their author to the same tenant. |
| activity → tenants/features | Database triggers record tenant-scoped resource changes. The API returns activity only for modules currently enabled on that plan. |

The [migrations](migrations) define the schema. Migration and [seed](src/db/setup.ts) operations use a transaction and advisory lock. A repeated seed updates the four demo password hashes, preserves existing policy choices, and recreates missing fixture projects. Migration 003 records creation dates for new workspaces and preserves unknown dates for older rows.

The Tenant Admin dashboard calls `GET /api/v1/workspace-report` for tenant-scoped totals and recent activity. The API includes metrics for enabled modules only. The Super Admin dashboard uses the plan and workspace listings to report subscription counts and recent workspace additions. `POST /api/v1/tenants` atomically creates a workspace and its first Tenant Admin; a duplicate slug/email or invalid plan rolls back the operation.

## Follow one request

[Authentication](src/auth.ts) verifies a 30-minute HS256 JWT, issuer and audience, then reads the user, tenant, current plan and enabled features from PostgreSQL. Passwords use a versioned salt and Node's asynchronous scrypt. [Project routes](src/projects.ts) check role and entitlement and bind tenant_id on every query. An unauthorized role or disabled feature returns 403. A permitted lookup for a foreign ID returns the same 404 as a missing ID. [Platform routes](src/platform.ts) manage plans and assignments. [Error middleware](src/http.ts) maps failures to a consistent JSON shape.

| Account | Initial access | Password setting |
| --- | --- | --- |
| platform@tenantdesk.example | Super Admin, subscription management | DEMO_PLATFORM_PASSWORD |
| admin@atlas.example | Atlas Studio, Team plan, project CRUD | DEMO_ATLAS_PASSWORD |
| admin@birch.example | Birch Labs, Basic plan, Projects disabled | DEMO_BIRCH_PASSWORD |
| reader@atlas.example | Atlas Studio, Team plan, project reads | DEMO_READER_PASSWORD |

## Verify

Run `npm test` with PostgreSQL available. Optionally set TEST_DATABASE_URL to a dedicated test database. By default the suite uses DATABASE_URL, creates a randomly named schema, runs migrations, seeds and HTTP requests in that schema, then drops that schema. The test login requires CREATE SCHEMA privileges. The suite exercises list and item scope, denied cross-tenant mutations, role checks, same-token plan changes, repeatable setup, input errors and public docs. Its five-workspace flow onboards three tenants, performs all seven module flows for all five and attempts cross-tenant access before cleanup. See [integration tests](test/integration.test.mjs).

For controlled local load testing, use the [k6 performance suite](perf/README.md). It creates and later removes five dedicated workspaces without changing demo tenants. The suite includes baseline, realistic, capped stress and ten-minute soak profiles plus PostgreSQL plan inspection. Never point the fixture command at a shared or hosted database.

## Deploy

For an Express web service, use `npm ci --include=dev && npm run build` as the build command, `npm run migrate` as the release step and `npm start` as the start command. If a host lacks a release command, run the migration before starting the service. Set the environment as above, using the hosted frontend origin without a trailing slash and the managed database connection string with the provider's TLS settings. Run `npm run seed` explicitly to provision demo identities. Health path is /health. Set TRUST_PROXY_HOPS only to the verified hop count for the deployment topology so the login limiter can identify clients correctly.

The baseline checks current entitlements once per request. An operation already authorized may finish while a toggle commits. The login limiter is per API process. Multiple replicas would need a shared limiter and a database connection budget across instances. Tenant scope here is enforced by application SQL. There is no PostgreSQL row-level security policy.

## Workspace modules

| Module | Basic | Team | Tenant user | Tenant admin |
| --- | --- | --- | --- | --- |
| Projects | Locked | Enabled | Read | Create, rename, delete |
| Tasks | Enabled | Enabled | Complete or reopen shared tasks | Also create and delete |
| Notes | Enabled | Enabled | Post, read and delete own notes | Also moderate workspace notes |
| Members | Enabled | Enabled | View workspace emails and roles | View workspace emails and roles |
| Milestones | Locked | Enabled | Read delivery dates | Add and remove milestones |
| Bookmarks | Locked | Enabled | Open saved links | Save and remove HTTP(S) links |
| Activity | Locked | Enabled | Restricted to admins | Read changes to enabled modules |

These are demo defaults. Super Admin can change each flag independently and assign plans. Super Admin uses the platform console. Tenant records remain scoped to the signed-in workspace.
