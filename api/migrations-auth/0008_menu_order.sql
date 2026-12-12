-- The side rail's order: Home, then Notifications, Designs and Calls, then Flows.
--
-- Without an order the rail was alphabetical, which put Home fourth. Only rows
-- nobody has ordered are set (sortOrder IS NULL), so an order chosen in
-- Configure UI → Menu is never overwritten. Forms added to the menu later have
-- none and come after these, in their own group (ui/src/App.jsx).

UPDATE "menus" SET "sortOrder" = 10 WHERE name = 'Home'          AND "sortOrder" IS NULL;
UPDATE "menus" SET "sortOrder" = 20 WHERE name = 'Notifications' AND "sortOrder" IS NULL;
UPDATE "menus" SET "sortOrder" = 30 WHERE name = 'Designs'       AND "sortOrder" IS NULL;
UPDATE "menus" SET "sortOrder" = 40 WHERE name = 'Calls'         AND "sortOrder" IS NULL;
UPDATE "menus" SET "sortOrder" = 90 WHERE name = 'Flows'         AND "sortOrder" IS NULL;
