# xeplr-slack-notifier

An xeplr app: `api/` (Node, @xeplr/base-apis, sign-in by @xeplr/auth) and `ui/` (React + Vite, @xeplr/ui-account).
Forms are **screens** made with @xeplr/ui-factory and served by @xeplr/factory. Home is three tiles (Slack, designs, notifications). The Tasks sample's pages are gone; its screens, functions, table and rows stay on the server (prod data — never drop them).

Read `api/node_modules/@xeplr/ui-factory/AUTHORING.md` for what screens, functions, front-end hooks and models mean. This file says where they go in **this** app.

**Before changing any screen or button, read the "Screens and buttons — the rules" section of `ui/node_modules/@xeplr/ui-factory/README.md` and follow it.** In short: a screen is a document; a button is a registered function and its parameters; a page written by hand is web only, listed in `ui/pages.json` with the reason — and before writing one, say so and ask whether to add the missing control to the factory instead.

**UI work goes to the `ui-builder` agent** (`.claude/agents/ui-builder.md`): hand it the request in the person's words. It reads these rules first, builds only from screens, and comes back with a question instead of drawing anything by hand.

**The guard** (`.claude/settings.json`, run by Claude Code before every file written) stops and asks the person when a change draws UI by hand: a page or component in `ui/src` or `mobile/src` without `@xeplr/ui-factory`, raw controls (`<input>`, `<button>`, `<table>`, `XeplrTable`…; `TextInput`, `Pressable`… on the phone), a new stylesheet, or a new `webOnly` entry in `ui/pages.json`. That question is the rule working — explain what the factory lacks and let the person decide; never get around it. The logic is `xeplr-factory guard` in `@xeplr/ui-factory`, so updating that package updates the guard.

**`BUILDING.md` is the whole map for people:** every step of building this app, which ones are clicks in Configure UI and which need a function in `api/`, every function event and where the designer picks it. Keep it true when you change what the app can do.

## The notifier — where it lives

Built from libraries; this app holds only configuration. A sender POSTs JSON to `/api/workflow/public/hooks/<hookId>` (`@xeplr/workflow-api`) → the engine asks `lib/notifier.js` `hookSource` what the id is (a notification: its API key and the secret's hash — or, made before keys, its old `secret` — on/off, its enabled lines of every kind — Slack, email, API call — each line's WHOLE design document, text or Slack, and its `sender`) → the engine checks `X-Api-Key` + `X-Api-Secret` → the notifier's one workflow runs `notify` (`@xeplr/actions`: each line's only-when, the design filled by its kind, handed to the line's registered sender — `slack` (bot or webhook), `email` (the app's own SMTP), `api` (a saved API connection)) → the run is the call. User docs: README "How it works".

- `api/lib/notifier.js` — `WORKFLOW` (key `slack-notifier`, one step `notify`, `data '{trigger.body}'`, `lines '{trigger.data.lines}'`), `start()` (`keepWorkflow` + `registerHookSource` + lines with no `sender` set to `slack`, called by `bin/www` after workflow starts), `hookSource` (`linesOf`: every table in `LINE_TABLES` — `notification_lines` → `lineOf`, `notification_emails` → `emailOf`, `notification_api_calls` → `callOf` — in the order made; `designOf` tries each kind in `KINDS`), `newKeys`/`newSecret` (engine `hooks` helpers: key, secret, SHA-256 hash), `hookAddress`, `recentCalls` (runs' bodies → designer samples), `usedBy` (lines of every kind using a design), `when` (Asia/Kolkata).
- `api/functions/slack.js` — names the screens' functions: own `notificationBeforeSave` (hook id and API key minted once, never from the form; keeps `secretHash`), `newNotificationSecret` (button: new secret shown once in the message, only its hash stored), `notificationAddress` (address, API key, header names), `notificationLineBeforeSave` (channel typed → `@xeplr/connections` `slackChannels.pick`), `payloadPaths` (over `postedPaths()`), `notificationEmailBeforeSave` (addresses or `{{values}}`, a text design), `emailRecipients` (suggest: addresses used before, `{{values}}` holding an address, added after a comma), `notificationCallBeforeSave` (connection typed → `connectionChoices.pick`, path, what to send), `whenOf` (one *only when* rule for all three); libraries' `slackChannels` (suggest, fills `slackChannelId`/`slackConnectionId`), `apiConnections` (`@xeplr/connections` `connectionChoices`, fills `apiConnectionId`), `textDesignList`/`removeTextDesign` and `designList`/`removeDesign` (`@xeplr/factory` `designFunctions({ kind: 'text' })` / `({ kind: 'slack' })`), `callList`/`resendCall` (`@xeplr/workflow-api` `runsList`; `row` writes `linesText`).
- `api/app.js` — `factory.router({ access, samples })` also serves the text and Slack designers (`/api/factory/text/…`, `/api/factory/slack/…`; `samples` = `notifier.recentCalls`); `publicPaths` has `/api/workflow/public/hooks`.
- `api/bin/www` — factory's migrations make `factory_designs` (the designs) before screens publish; `notifier.start()` after workflow; lists the `slack` connection type (off in `@xeplr/connections` unless listed).
- `api/screens/home` — `home_board` (tiles). `api/screens/notification`, `notification_line`, `notification_email`, `notification_api_call` — forms (the notification holds three sub-tables: `lines`, `emails`, `calls`, each `belongsTo: notificationId`) (the line's `designId` and `channel` carry `addNew`; New secret's buttons are `place: footer`); `slack_design` (board over `factory_designs`: node `textList` = text designs, node `list` = Slack designs), `call` (board with no table: rows are runs).
- `api/migrations-auth/0007_slack.sql` — the three menus (and the old designer rows, stale but harmless). `0008_menu_order.sql` — the rail's order (Home, Notifications, Designs, Calls, Flows), only where `sortOrder` IS NULL; the groups (Notifier, Automation) are `drawerItems`' `group` in `ui/src/App.jsx`. The designer's apis rows: `@xeplr/factory/migrations-auth` (0007), in `XEPLR_AUTH_MIGRATIONS` (`setup.schema.js`, `production.env.example`).
- UI: `Home.jsx` (screen `home_board`: tiles with counts from the connections/factory routes, "＋ New" actions, `next`); `src/creators.jsx` (`lineCreators`: the line form's "＋ New" — `textDesign`/`slackDesign` open the designers in a popup, `slackConnection` is `@xeplr/ui-connections` `NewConnectionPage`; a webhook is picked by its label, a bot gives nothing back so the person types a channel); `Notifications.jsx` / `EditNotification.jsx`, `Designs.jsx`, `Calls.jsx` (screens); `DesignEditor.jsx` (web only, `kind` prop: `TextDesignerPage` over `api/text.js` = `createTextApi` at `/designs/text/:id`, `SlackDesignerPage` over `api/slack.js` = `createSlackApi` at `/designs/:id`; `Designs.jsx` picks by the list's `node.id`).

To change… a block or a format → `@xeplr/ui-factory` `slack.js` / `text.js`; how a line is sent → `@xeplr/actions` `notify` and its sender (`notify-slack`; a new sender = `registerSender`, then a line form + its table in `LINE_TABLES`); what a call is sent with → `lib/notifier.js` `hookSource`; a Calls column → `runsList`'s `row` in `functions/slack.js` + the screen; a form → its screen JSON, then publish (Configure UI → Forms).

Traps:
- Published screens live in the DB. Editing a `.screen.json` reaches it on restart only if nobody published or drafted that screen in Configure UI since (`@xeplr/factory` `publishScreens`); otherwise publish it there.
- A line's link field (`notificationId`) is filled by the sub-table (`params` + `{params.notificationId}`); keep both or the popup asks for it.
- Never post to the real Slack from a test: `test/notifier.test.js` points the `slack` type's `endpoint.api`/`endpoint.webhooks` at a local server.
- Never add send, hook or calls-log code here: it belongs in the library that owns it (see the README's table).
- Refused calls (wrong key or secret, turned off) are answered with their reason but not listed: no run starts.
- `notification_calls` is the FIRST build's calls log (`migrations/0003_slack.sql`), kept unused in old databases: never name a form or table that. The API-call lines are `notification_api_call` (`notification_api_calls`).
- "Send again" on a partly-failed call starts a new run that sends EVERY line again, the ones that went included.

Test: `cd api && npm test` — `notifier.test.js` (own DBs `xeplr_slack_notifier_test_<pid>` + `_workflow` + `_jobs`, dropped after; the app's real `workflow.js`; a local stand-in for Slack's API and webhooks, and for another system's API (`/ext/`); a real local SMTP server for the emails; the real hook route over HTTP) and `apiRoleMappings.test.js` (every mounted library's permission files listed).

## Create a new UI

A new UI is a **form**: a list, and an add / edit form it opens — on a page of its own (like Notifications) or in a popup — saved in its own table. Use the singular for `<form>` (`farming_department`), the plural for the page (`FarmingDepartments`).

Create every file below — the front-end hooks and the model run the defaults (`super`) until the request needs more, and the server functions file registers nothing until it does.

1. **The spec** — `api/screens/<form>/<form>.entity.json`: the name and the fields in reading order. Copy `api/screens/task/task.entity.json` (the old Tasks sample, kept because it uses every field type); the format is "The entity spec" in AUTHORING.md. A dropdown on another form's table needs that form to exist first. **Use the ready-made fields** for email, phone, website, LinkedIn, age, date of birth, gender, country, amount, percentage, yes/no and postal code — `"type": "email"` and so on ("Choosing controls" in AUTHORING.md): they bring the keyboard, format check and options with them, so don't write those by hand.
2. **Screens + server files** — from `api/`:
   ```sh
   npx xeplr-factory screens screens/<form>/<form>.entity.json -o screens/<form> --no-pages
   npx xeplr-factory validate screens/<form>/<form>-edit.screen.json
   npx xeplr-factory validate screens/<form>/<form>-list.screen.json
   ```
   Writes `<form>-list.screen.json`, `<form>-edit.screen.json`, `<form>.functions.js` (server functions, none registered yet), `<form>.model.js` (server model).
3. **Register them** in `api/screens/index.js`: both screens in `documents` (edit before list), `require('./<form>/<form>.model')` in `models`; and in `api/functions/index.js`, `require('../screens/<form>/<form>.functions')`.
4. **The form's page, with the front-end hooks** — `ui/src/pages/Edit<Form>.jsx`: copy `EditNotification.jsx`; rename `NotificationHooks` → `<Form>Hooks`, `notificationHooks` → `<form>Hooks`, `'notification_edit'` → `'<form>_edit'`; drop `creators` unless the form has "＋ New" ways of its own. Keep every method calling `super`.
5. **The list's page** — `ui/src/pages/<Forms>.jsx`: copy `Notifications.jsx`; load `'<form>_list'`, import `<form>Hooks` from `./Edit<Form>.jsx`.
6. **Route and side-rail item** — `ui/src/App.jsx`: import the list page, add `<Route path="/<forms>" element={<Forms />} />` next to `/notifications`, and a `drawerItems` entry `{ key: '<Forms>', icon, path: '/<forms>', clickHandler }` — by **key**, with an **icon** (a collapsed rail shows icons only) and the **path** (so the rail marks it as the current page). Never write the label in code.
7. **The menu row** — `api/migrations-auth/000N_<forms>_menu.sql` (next free number): copy `0002_tasks_menu.sql`, its `name` being the **key** spelled exactly as in `drawerItems` — an unknown key is dropped silently. Set `label` only if it should read differently; people can rename it later in Configure UI → Menu. Then, in `api/`: `npm run migrate:auth`, and restart the sign-in service.
8. **Restart the API.** It publishes screens that were never published — creating the table — and logs `[api] published screens: <form>_edit, <form>_list`. A shipped screen nobody has published or drafted since is updated from its file on restart (`updated screens:`); one a person changed is kept; a destructive change is refused and logged (`refused`).
9. **Check** — open the page, New, fill in the form and press **Save**; it goes back to the list and the row is in the table.

Then change only what the request asks for:

| the request says… | change |
|---|---|
| a field, label, rule, dropdown, layout, colour | the screen JSON → validate → publish in Configure UI → Forms (or, never published yet, restart the API) |
| a button that does something to a record — set a status, confirm, approve | a **Buttons** control in the screen JSON naming a server function (`event: 'button'`, with an `inputSchema` — `options` for the values allowed) and its `params`; the function in `<form>.functions.js`. Several buttons that differ only by a value are ONE function |
| a list whose rows are worked out, a search box, filter chips with counts, KPI cards, a date range | a list with `rowsFrom` naming a server function (`event: 'listRows'`) that returns `{ rows, counts, kpis }` — it writes the text the list shows |
| a hover box on a list cell | the column's `details` naming a `rowDetails` function |
| what is known about a record (its products, contact, delivery) | a `details` control whose `detailsFrom` names a `recordDetails` function |
| comments and history on a record | a `feed` control whose `entriesFrom` names a `feedEntries` function |
| suggestions as someone types | an `autocomplete` field whose `suggestFrom` names a `suggest` function |
| a checklist inside a button's popup | an `ask.fields` entry of `type: "checklist"` whose `optionsFrom` names a `buttonOptions` function |
| hide / filter rows on screen, fill in a value before saving, check something before Next moves on | front-end hooks — `ui/src/pages/Edit<Form>.jsx` (`get`, `save`, `delete`, `step`). Browser only: say so if it matters on a phone |
| must / only if / check against / email when / only managers see | a server function — registered in `api/screens/<form>/<form>.functions.js` with its `event`, then named in `<form>-edit.screen.json`'s `events` (or picked in the form designer → Server rules). Register before naming: a screen naming an unregistered function is refused at publish |
| store as / convert / comma-separated ↔ array / work out X from Y | server model — `api/screens/<form>/<form>.model.js` |
| a query in your own server code | `factory.table('<forms table>')` — this company, active rows, the model applied |

**Without code:** Super Admin can also make a form in **Configure UI → Forms** (settings menu, top right): New form (label + key) → design → Publish → Add to menu. It gets no page, functions or model files; add them with the steps above when it needs them.

### The controls a field can be

`text` (default), `textarea`, `number`, `date`, `datetime`, `checkbox`, `dropdown`, `radio`, `multiselect`, `file`, plus `stepper` and `label`. A screen can also hold controls that are not fields — `autocomplete`, `list`, `buttons`, `details`, `feed`, `table`, `subform`, `tiles` — see "Controls" in the ui-factory README. The old Tasks spec uses every field type — read `api/screens/task/task.entity.json` for how each is written. Three are worth knowing about:

- **`multiselect`** — several ids in ONE text column, comma separated, and an array in your code. An option's id may not contain a comma.
- **`file`** — the column holds the **path**, never the file. Say which extensions (`"accept": ".pdf,.docx"`) and how large (`"maxSize": 10`, in MB); the API enforces both, by extension, and keeps the file in the company's own folder under `XEPLR_DATA_DIR` (`screens/<table>/`). Uploading needs `multer` in `api/` (already in package.json).
- **`stepper`** — a journey across the top. Every other field says which step it is on (`"step": "Planning"`), and one without a `step` shows on every step. `step(ctx)` in the front-end hooks runs before each move: return `false` to stay, a step's key to go there, `ctx.disable(['planning'])` to rule steps out (struck through on the bar, passed over by Next and Back) and `ctx.enable()` to bring them back.

**A list opens its form on a page or in a popup** — `"openIn": "page"` in the entity spec, or Configure UI → Forms → the list. A page needs `onOpenRecord` on the list's page (where to navigate) and `onDone` on the form's page (where Save and Cancel go back to): `Notifications.jsx` and `EditNotification.jsx` show both, with routes `/notifications/new` and `/notifications/:id` in `App.jsx`.

**Flows** — forms one after another, run by `@xeplr/workflow-api` INSIDE this API (bin/www starts it, workflow.js) in a database of its own (`DB_WORKFLOW`). Design them in Configure UI → Flows, never in code: a flow is data, reached through `/api/workflow/flows`, and walked at `/journey/<key>`. After a step, a flow goes to a screen, lets one of the app's `decide` functions choose, or finishes. Workflow follows this app's tenancy — it never creates companies or workspaces of its own. Its clock is `@xeplr/jobs`, started in the same place, in a database of its own (`DB_JOBS`): a flow's timed work — a Wait box running out, a reminder, a scheduled start — is a job; never add a timer of your own.

**Functions** — the code around a form's records lives in `api/functions/`, registered with `@xeplr/actions` under the event it is for, and is picked BY NAME: the screen's own events (`beforeLoad`, `beforeSave`, `afterSave`, `beforeDelete`, `onError`) in its `events` or the form designer's **Server rules** (nothing selected); a flow step's `decide`; and its controls' — `button` (a button's `action`), `buttonOptions` (a popup checklist's `optionsFrom`), `listRows` (a list's `rowsFrom`), `rowDetails` (a column's `details`), `recordDetails` (`detailsFrom`), `feedEntries` (`entriesFrom`), `suggest` (`suggestFrom`). There are no SERVER hook files — the browser's front-end hooks are the page's (`Edit<Form>.jsx`). A screen naming a function nobody registered is refused at publish. The full table, with what each gets and returns and where the designer picks it, is in `BUILDING.md`.

**Keys and labels.** A form's key names its screens and table and never changes once published; its label is the screens' name. A menu item's key (`menus.name`) is what `drawerItems` matches; its label is what the rail shows, renamed in Configure UI → Menu. Code only ever uses keys.

### The prompt

> Create a new UI for **farming departments**. One record is a farming department with: **Name** (required), **Region** (dropdown: North, South, East, West), **Area in acres** (number, at least 0), **Started on** (date), **Certifications** (choose several: Organic, Fair trade, Rainforest), **Inspection at** (date and time), **Licence** (file: .pdf or .jpg), **Notes** (long text). Show Name, Region and Area in the list. Follow "Create a new UI" in CLAUDE.md.

Replace the bold parts. Add behaviour in the same message if you want it — "a Mark active button on each row", "Region is required when Area is over 100", "store tags as an array".

## Rules

- **Records live in real tables, one column per field — never JSON.** A screen's design is the only JSON, in the `factory_screens` table.
- **Never rename a field that is already a column** — it would drop the column and its data. Add a new field instead.
- A published screen's design lives in the **database**. An edited `.screen.json` reaches it on restart only while nobody has changed that screen in Configure UI; otherwise publish the change there.
- Every data address is under `/api` (a page and a data path must never collide). New routes go in `api/routes/index.js`, and `ui/vite.config.js` must proxy their prefix.
- Designing and publishing are **Super Admin only** (`api/routes/access.js`); every other route checks the permission catalog.
- **Saved connections are `@xeplr/connections`' (Settings → Connections), never a table or env var of this app's.** A step or job takes a `connectionInfoId`; `resolveConnection` (in `workflow.js`) gives it the login. A new kind of system is a connection TYPE added with `require('@xeplr/connections').configure({ add: [type] })` in `bin/www` — its fields draw the form with no UI code.
- **Settings never fail a deploy** (`api/setup.schema.js`, `@xeplr/setup`). A new required setting goes in `api/env.required.js` AND gets its description in `setup.schema.js` (`generated`, `derived`, `where: 'database'|'path'`, `secret`, or a feature list when the app can run without it) — never a `process.env.X || 'default'`. Core missing → the API serves `/setup`; **App settings** (`/settings/app`, `api/routes/appSettings.js`) changes them later, Super Admin only, audited in `settings_audit` (names only). Never print or log a secret, the setup code or the first password.
- **Deploying is `deploy/`** (`deploy/README.md`): `bundle.sh` zips the built UI + the API's git-tracked files + its lockfile; on the server `activate.sh` keeps one `<root>/shared/production.env` across releases, installs (`install.sh`: `npm ci`, renders `deploy/*.service`), switches `<instance>-api` / `-auth`, health-checks (`/setup/status`, `/auth/api/me` → 401) and rolls back. `.github/workflows/deploy.yml`: develop → dev copy, main → production by button; the deploy job runs in GitHub environment `production` or `dev`, each with the same names (`DEPLOY_HOST`/`DEPLOY_USER`/`DEPLOY_SSH_KEY`, `DEPLOY_ROOT`, `APP_URL`, `API_PORT`/`AUTH_PORT`) and its own values; ports → `activate.sh --api-port/--auth-port` → `shared/production.env` (unset: the file's own; first deploy: the generated port, +10 for dev). `UPLOAD_DIR` is always `<root>/shared/uploads`. `.github/workflows/ci.yml`: audit, pages check, UI build, API tests. Settings are never a deploy step: the API migrates and makes its databases on boot, and asks on `/setup`. A file the API must keep across releases goes under `XEPLR_DATA_DIR`, never in `api/`. Keep `api/package-lock.json` committed — the server installs from it.
- Every new API route: its `apis` row (name + group) and role mappings in a new `api/migrations-auth/000N_*.sql`, same change. Super Admin alone only for `scope 'system'` rows (like `0006_app_settings.sql`).
- The browser is not a security boundary: anything that must hold goes in a server function, named in the screen's events.
- Hooks and models are **methods** calling `super` — never arrow-function properties.
- `authFetch` returns the parsed body, not a Response.
- **Every page works on a phone.** Forms and lists from the designer stack themselves below 640px; a page written by hand puts its phone rules in the `@media (max-width: 640px)` block at the bottom of `ui/src/index.css` — inputs 16px or larger, buttons 44px tall, tables scrolling inside their own box, no fixed width wider than the screen. Do not design a second, phone-only screen.
- **Every page is in `ui/pages.json`:** under `documents` when it is drawn from screens, under `webOnly` with the reason when it is written by hand. The pre-commit hook (`.githooks/pre-commit`, installed by `npm install` in `ui/`) runs `xeplr-factory pages ui --check`: a listed web-only page is a warning; a route not listed, a listed page no route has any more, or a web-only page with no reason fails the commit. Configure UI → Menu tags web-only items "Web only", so nobody is surprised that a page is missing from a phone app.
- **Every file the app keeps is under `XEPLR_DATA_DIR`**, in the company's own folder — never a folder of your own choosing, never a relative path.
- Sign-up needs email and `AUTH_REGISTER_ROLES` (the role a new account gets, in `api/development.env`); without either, registration is refused on purpose — never work around it by activating accounts or granting roles in SQL. An admin can activate an account from the User Roles screen.
