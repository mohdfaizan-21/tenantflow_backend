INSERT INTO features(key,label) VALUES
 ('tasks','Tasks'), ('notes','Notes'), ('members','Members'),
 ('milestones','Milestones'), ('bookmarks','Bookmarks'), ('activity','Activity');

CREATE TABLE tasks (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants,
 title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 120),
 done boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE notes (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants,
 author_id uuid NOT NULL, body text NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 1000),
 created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE users ADD UNIQUE (tenant_id,id);
ALTER TABLE notes ADD FOREIGN KEY (tenant_id,author_id) REFERENCES users(tenant_id,id);
CREATE TABLE milestones (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants,
 title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 120), due_date date NOT NULL
);
CREATE TABLE bookmarks (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants,
 title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 120),
 url text NOT NULL CHECK (url ~ '^https?://' AND length(url)<=2048), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE activity (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants,
 module text NOT NULL REFERENCES features(key), action text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tasks_workspace ON tasks(tenant_id,done,created_at DESC,id);
CREATE INDEX notes_workspace ON notes(tenant_id,created_at DESC,id);
CREATE INDEX milestones_workspace ON milestones(tenant_id,due_date,id);
CREATE INDEX bookmarks_workspace ON bookmarks(tenant_id,created_at DESC,id);
CREATE INDEX activity_workspace ON activity(tenant_id,created_at DESC,id);
CREATE FUNCTION record_workspace_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO activity(tenant_id,module,action)
  VALUES (CASE WHEN TG_OP='DELETE' THEN OLD.tenant_id ELSE NEW.tenant_id END,
          TG_TABLE_NAME, CASE TG_OP WHEN 'INSERT' THEN 'created' WHEN 'UPDATE' THEN 'updated' ELSE 'deleted' END);
  RETURN NULL;
END;
$$;
CREATE TRIGGER project_changes AFTER INSERT OR UPDATE OR DELETE ON projects FOR EACH ROW EXECUTE FUNCTION record_workspace_change();
CREATE TRIGGER task_changes AFTER INSERT OR UPDATE OR DELETE ON tasks FOR EACH ROW EXECUTE FUNCTION record_workspace_change();
CREATE TRIGGER note_changes AFTER INSERT OR UPDATE OR DELETE ON notes FOR EACH ROW EXECUTE FUNCTION record_workspace_change();
CREATE TRIGGER milestone_changes AFTER INSERT OR UPDATE OR DELETE ON milestones FOR EACH ROW EXECUTE FUNCTION record_workspace_change();
CREATE TRIGGER bookmark_changes AFTER INSERT OR UPDATE OR DELETE ON bookmarks FOR EACH ROW EXECUTE FUNCTION record_workspace_change();
