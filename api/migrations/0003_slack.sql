-- 0003_slack.sql — RETIRED, kept so a database that ran it stays in step.
--
-- It made two tables by hand. Neither is this app's any more:
--   slack_designs        made by @xeplr/slack (init(), bin/www), which takes
--                        over a table this file made and keeps its rows
--   notification_calls   gone: a call is a run of the notifier's workflow
--                        (@xeplr/workflow-engine, its own database), listed
--                        on the Calls page by @xeplr/workflow-api's runsList
-- A database that ran the old version keeps notification_calls, unused.
SELECT 1;
