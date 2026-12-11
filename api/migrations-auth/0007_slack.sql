-- 0007_slack.sql
-- THE NOTIFIER: its menu items, the designer's routes (routes/slack.js) and
-- the public address senders post to (routes/hooks.js).
--
--   slack:view    View Slack designs       GET /api/slack/designs/:id, /calls, /channels
--   slack:design  Save Slack designs       POST /api/slack/designs, PUT /api/slack/designs/:id
--                 Send a Slack test        POST /api/slack/test
--   slack:hooks   Post to a notification   POST /api/hooks/:hookId — PUBLIC: senders
--                                          cannot sign in; the hook id is the key
--
-- Notifications, lines, the designs list and calls are screens: their
-- records, rows and buttons go through @xeplr/factory's own rows (factory:*).
--
-- Roles: Super Admin, CompanyAdmin and Admin everything; Editor and Creator
-- view and design; Viewer views. Roles an app does not have are skipped.
--
-- Menu names are the KEYS in ui/src/App.jsx's drawerItems — EXACTLY.
-- Insert-if-absent throughout: safe to run again.

INSERT INTO "apis" (id, name, "apiGroup", "isPublic", "isActive", "mtId1", "recordCreatedDate", "recordModifiedDate")
SELECT encode(gen_random_bytes(12), 'hex'), v.name, v."group", v.public, true, '*', now(), now()
FROM (VALUES
  ('View Slack designs', 'slack:view', false),
  ('Save Slack designs', 'slack:design', false),
  ('Send a Slack test', 'slack:design', false),
  ('Post to a notification', 'slack:hooks', true)
) AS v(name, "group", public)
WHERE NOT EXISTS (SELECT 1 FROM "apis" a WHERE a.name = v.name AND a."apiGroup" = v."group");

WITH grants(role, "group") AS (VALUES
  ('Super Admin', 'slack:view'), ('Super Admin', 'slack:design'),
  ('CompanyAdmin', 'slack:view'), ('CompanyAdmin', 'slack:design'),
  ('Admin', 'slack:view'), ('Admin', 'slack:design'),
  ('Editor', 'slack:view'), ('Editor', 'slack:design'),
  ('Creator', 'slack:view'), ('Creator', 'slack:design'),
  ('Viewer', 'slack:view')
)
INSERT INTO "apisRolesMapping" (id, "roleId", "apiId", "isActive", "mtId1", "recordCreatedDate", "recordModifiedDate")
SELECT encode(gen_random_bytes(12), 'hex'), r.id, a.id, true, '*', now(), now()
FROM grants g
JOIN "roles" r ON r.name = g.role
JOIN "apis" a ON a."apiGroup" = g."group"
WHERE NOT EXISTS (SELECT 1 FROM "apisRolesMapping" m WHERE m."roleId" = r.id AND m."apiId" = a.id);

INSERT INTO "menus" (id, name, "menuGroup", "isPublic", "isActive", "mtId1", "recordCreatedDate", "recordModifiedDate")
SELECT encode(gen_random_bytes(12), 'hex'), v.name, 'slack:view', false, true, '*', now(), now()
FROM (VALUES ('Notifications'), ('Designs'), ('Calls')) AS v(name)
WHERE NOT EXISTS (SELECT 1 FROM "menus" m WHERE m.name = v.name);

INSERT INTO "menuRolesMapping" (id, "menuId", "roleId", "isActive", "mtId1", "recordCreatedDate", "recordModifiedDate")
SELECT encode(gen_random_bytes(12), 'hex'), m.id, r.id, true, '*', now(), now()
FROM "roles" r JOIN "menus" m ON m.name IN ('Notifications', 'Designs', 'Calls')
WHERE r.name IN ('Super Admin', 'CompanyAdmin', 'Admin', 'Editor', 'Creator', 'Viewer')
  AND NOT EXISTS (SELECT 1 FROM "menuRolesMapping" x WHERE x."roleId" = r.id AND x."menuId" = m.id);

