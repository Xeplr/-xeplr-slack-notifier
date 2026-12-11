-- 0003_slack.sql
-- THE TWO TABLES THIS APP WRITES BY HAND. Notifications and their lines are
-- forms (screens/notification, screens/notification_line): their tables come
-- from publishing those screens, after this file has run.
--
-- slack_designs — a Slack message design: the document the designer
--   (@xeplr/ui-factory's <SlackBuilder>) makes, kind 'xeplr-slack'. The
--   document is the design itself, like a screen's in factory_screens, so it
--   is one jsonb value; its name is a column because a line's "Design"
--   dropdown reads `id, name` from here.
--
-- notification_calls — every call a sender made to a notification's address,
--   what each line did with it, and Slack's answer. `payload` is what the
--   sender posted, kept as it came (it is the designer's sample source);
--   `lines` is [{ lineId, design, channel, ok, ts?, error?, skipped? }].
--   No foreign key to notifications: that table is made later, by Publish, and
--   a call is kept after its notification is turned off.
--
-- No tenant columns: this app has no companies (app.js: no tenancy).

CREATE TABLE IF NOT EXISTS "slack_designs" (
  "id"                  varchar(25) PRIMARY KEY,
  "name"                varchar(200) NOT NULL,
  "document"            jsonb NOT NULL,
  "isActive"            boolean NOT NULL DEFAULT true,
  "recordCreatedDate"   timestamptz NOT NULL DEFAULT now(),
  "recordModifiedDate"  timestamptz NOT NULL DEFAULT now(),
  "recordCreatedBy"     varchar(25),
  "recordModifiedBy"    varchar(25)
);

CREATE TABLE IF NOT EXISTS "notification_calls" (
  "id"                varchar(25) PRIMARY KEY,
  "notificationId"    varchar(25),
  "notificationName"  varchar(200),
  "hookId"            varchar(64) NOT NULL,
  "receivedAt"        timestamptz NOT NULL DEFAULT now(),
  "finishedAt"        timestamptz,
  -- received → sent | partly | failed | skipped (no line's "only when" held)
  -- | refused (unknown address, turned off, wrong secret, not JSON)
  "status"            varchar(20) NOT NULL DEFAULT 'received',
  "payload"           jsonb,
  "lines"             jsonb NOT NULL DEFAULT '[]'::jsonb,
  "error"             text,
  -- The standard columns, so the Calls screen (screens/call, whose table this
  -- is) reads and presses buttons on it like any form's.
  "isActive"            boolean NOT NULL DEFAULT true,
  "recordCreatedDate"   timestamptz NOT NULL DEFAULT now(),
  "recordModifiedDate"  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "notification_calls_when" ON "notification_calls" ("receivedAt" DESC);
CREATE INDEX IF NOT EXISTS "notification_calls_notification" ON "notification_calls" ("notificationId", "receivedAt" DESC);
