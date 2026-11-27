-- Demo defaults apply only on the first insert. Preserve later plan edits.
INSERT INTO plan_features(plan_id,feature_key,enabled)
SELECT p.id,f.key,(p.name='Team' OR f.key IN ('tasks','notes','members'))
FROM plans p CROSS JOIN features f WHERE p.name IN ('Basic','Team') AND f.key<>'projects'
ON CONFLICT DO NOTHING;

INSERT INTO tasks(id,tenant_id,title)
SELECT CASE slug WHEN 'atlas' THEN '10000000-1111-4111-8111-000000000001' ELSE '10000000-1111-4111-8111-000000000002' END::uuid,
 id, CASE slug WHEN 'atlas' THEN 'Review the onboarding checklist' ELSE 'Confirm the renewal contact' END
FROM tenants WHERE slug IN ('atlas','birch') ON CONFLICT DO NOTHING;
INSERT INTO notes(id,tenant_id,author_id,body)
SELECT CASE t.slug WHEN 'atlas' THEN '20000000-1111-4111-8111-000000000001' ELSE '20000000-1111-4111-8111-000000000002' END::uuid,
 t.id,u.id,CASE t.slug WHEN 'atlas' THEN 'Use the onboarding checklist for the next client kickoff.' ELSE 'Renewal details are ready for the next team meeting.' END
FROM tenants t JOIN users u ON u.tenant_id=t.id AND u.email IN ('admin@atlas.example','admin@birch.example')
ON CONFLICT DO NOTHING;
INSERT INTO milestones(id,tenant_id,title,due_date)
SELECT '30000000-1111-4111-8111-000000000001',id,'Client kickoff',current_date+7 FROM tenants WHERE slug='atlas'
ON CONFLICT DO NOTHING;
INSERT INTO bookmarks(id,tenant_id,title,url)
SELECT '40000000-1111-4111-8111-000000000001',id,'PostgreSQL reference','https://www.postgresql.org/docs/' FROM tenants WHERE slug='atlas'
ON CONFLICT DO NOTHING;
