-- 0010_api_status.sql
-- EVERY ROUTE IS IN THE CATALOG: the sign-in service runs AUTH_ROUTES=closed,
-- so a route with no apis row, or a row no role holds, is refused to everyone
-- (403 NOT_IN_CATALOG / NOT_MAPPED). app.js mounts every router with its
-- catalog (routes/catalog.js for this app's own); auth adds a row per route
-- with the roles of the row its `label` names. These are those label rows
-- for routes/index.js:
--
--   notifier:account — every role that signs in
--     See API status   GET /         (the API is running)
--     See who I am     GET /whoami   (the caller and their roles, from the gate)
--
-- GET /health is public (auth.publicPaths), so it has no row to hold.
-- Insert-if-absent throughout: safe to run again.

INSERT INTO "apis" (id, name, "apiGroup", "isPublic", "isActive", "mtId1", "recordCreatedDate", "recordModifiedDate")
SELECT encode(gen_random_bytes(12), 'hex'), v.name, v."group", false, true, '*', now(), now()
FROM (VALUES
  ('See API status', 'notifier:account'),
  ('See who I am', 'notifier:account')
) AS v(name, "group")
WHERE NOT EXISTS (SELECT 1 FROM "apis" a WHERE a.name = v.name AND a."apiGroup" = v."group");

INSERT INTO "apisRolesMapping" (id, "roleId", "apiId", "isActive", "mtId1", "recordCreatedDate", "recordModifiedDate")
SELECT encode(gen_random_bytes(12), 'hex'), r.id, a.id, true, '*', now(), now()
FROM "roles" r CROSS JOIN "apis" a
WHERE a."apiGroup" = 'notifier:account'
  AND r.name IN ('Super Admin', 'CompanyAdmin', 'Admin', 'Editor', 'Creator', 'Viewer')
  AND NOT EXISTS (SELECT 1 FROM "apisRolesMapping" m WHERE m."roleId" = r.id AND m."apiId" = a.id);
