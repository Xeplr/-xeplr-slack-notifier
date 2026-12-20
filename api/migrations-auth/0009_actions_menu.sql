-- 0009_actions_menu.sql
-- "Actions" — the rail item for the Actions page (ui/src/pages/CallActions.jsx):
-- actions saved in the app ("Save to a database") that a notification runs on
-- its calls.
--
-- No new routes: the page is screens (call_action_edit / _list, and
-- call_action_column_*), so its records, options and buttons go through
-- @xeplr/factory's own routes (factory:*), already granted.
--
-- The menu name is the KEY in ui/src/App.jsx's drawerItems — EXACTLY.
-- Roles as the notifier's other items (0007_slack.sql). Placed after Calls
-- (0008_menu_order.sql), only where nobody has ordered it yet.
-- Insert-if-absent throughout: safe to run again.

INSERT INTO "menus" (id, name, "menuGroup", "isPublic", "isActive", "mtId1", "recordCreatedDate", "recordModifiedDate")
SELECT encode(gen_random_bytes(12), 'hex'), 'Actions', 'slack:view', false, true, '*', now(), now()
WHERE NOT EXISTS (SELECT 1 FROM "menus" m WHERE m.name = 'Actions');

INSERT INTO "menuRolesMapping" (id, "menuId", "roleId", "isActive", "mtId1", "recordCreatedDate", "recordModifiedDate")
SELECT encode(gen_random_bytes(12), 'hex'), m.id, r.id, true, '*', now(), now()
FROM "roles" r JOIN "menus" m ON m.name = 'Actions'
WHERE r.name IN ('Super Admin', 'CompanyAdmin', 'Admin', 'Editor', 'Creator', 'Viewer')
  AND NOT EXISTS (SELECT 1 FROM "menuRolesMapping" x WHERE x."roleId" = r.id AND x."menuId" = m.id);

UPDATE "menus" SET "sortOrder" = 50 WHERE name = 'Actions' AND "sortOrder" IS NULL;
