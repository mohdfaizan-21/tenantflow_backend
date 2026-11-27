-- Workspaces created before this migration have no recorded creation time.
ALTER TABLE tenants ADD COLUMN created_at timestamptz;
ALTER TABLE tenants ALTER COLUMN created_at SET DEFAULT now();
