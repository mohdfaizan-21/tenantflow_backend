CREATE TABLE plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE CHECK (name = btrim(name) AND length(name) BETWEEN 1 AND 60)
);
CREATE TABLE features (key text PRIMARY KEY, label text NOT NULL);
CREATE TABLE plan_features (
  plan_id uuid NOT NULL REFERENCES plans(id),
  feature_key text NOT NULL REFERENCES features(key),
  enabled boolean NOT NULL,
  PRIMARY KEY (plan_id, feature_key)
);
CREATE TABLE tenants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  plan_id uuid NOT NULL REFERENCES plans(id)
);
CREATE INDEX tenants_plan ON tenants(plan_id);
CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE CHECK (email = lower(btrim(email))),
  password_hash text NOT NULL,
  role text NOT NULL,
  tenant_id uuid REFERENCES tenants(id),
  CHECK ((role = 'super_admin' AND tenant_id IS NULL) OR
         (role IN ('tenant_admin','tenant_user') AND tenant_id IS NOT NULL))
);
CREATE INDEX users_tenant ON users(tenant_id);
CREATE TABLE projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  title text NOT NULL CHECK (title = btrim(title) AND length(title) BETWEEN 1 AND 120),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX projects_tenant_created ON projects(tenant_id, created_at DESC, id DESC);
INSERT INTO features(key,label) VALUES ('projects','Projects');
