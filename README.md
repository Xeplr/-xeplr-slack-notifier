# xeplr-slack-notifier

**Turn any webhook into a Slack message you designed.** Shiprocket says a
parcel moved, a form tool says somebody signed up, a shop says an order was
paid: each sender gets **one address** of its own, and what it posts becomes a
Slack message laid out the way you drew it — in the channel you chose, only
when you said so. The same call can also send **emails** and be **handed on
to another system's API**: one call, as many actions as you like.

Open source (MIT). An xeplr application, created by [`@xeplr/cli`](https://www.npmjs.com/package/@xeplr/cli).

## How it works

```
a sender POSTs JSON ─▶ /api/workflow/public/hooks/<hook id> ─▶ the notification ─▶ each of its lines:
                       (one per notification)                                       only when …?  ─▶ a Slack channel, an email, or another system's API
```

The app is mostly configuration. Each part is an open-source xeplr library:

| part | library |
|---|---|
| the address, and the run each call starts (the notifier's one workflow, kept by the app at start) | `@xeplr/workflow-engine`, `@xeplr/workflow-api` |
| sending: the design filled with the call, each line's *only when*, handed to the line's sender (Slack: a bot or a webhook; email; another system's API) | `@xeplr/actions` `notify` + its `slack`, `email` and `api` senders |
| the designers (text, Slack) | `@xeplr/ui-factory` |
| where designs are kept and the designers' routes | `@xeplr/factory` (`factory_designs`, `/api/factory/text/…`, `/api/factory/slack/…`) |
| the Slack connections and their channels, the API connections | `@xeplr/connections` |

The app itself holds the forms (`api/screens/`), the menus, and
`api/lib/notifier.js`, which turns a notification into the run's data.

| | what it is | where |
|---|---|---|
| **Design** | a **text message** — plain words with `{{values}}`, for any sender (Slack today) — or a **Slack message**, drawn in Slack's own blocks (heading, text, fields, *each item* of a list, a *table* of a list — item and price, say — picture, buttons, divider, small print) against a **sample** of what the sender posts. `{{order_id}}` puts a value in; `{{amount\|money}}`, `\|date`, `\|upper`… format it. The preview is the message Slack would get for the sample. | rail → **Designs** |
| **Notification** | one kind of call — "Shiprocket shipment updates". Saving it gives it an address nobody can guess (`/api/workflow/public/hooks/<24 characters>`) and its own **API key**. **New secret** makes the secret that goes with it — shown once, copy it then; only its hash is kept, and a new one replaces the old at once. Every call sends both, in `X-Api-Key` and `X-Api-Secret`. (A notification made before keys keeps taking its old `X-Hook-Secret` until it is saved or given a new secret.) Turn it off to refuse its calls. | rail → **Notifications** |
| **Line** | one design, **sent by** one sender (Slack today), to one channel, on a notification. Several lines send the same call to several channels, each in its own layout. **Only when** — a value in the call, a test, a value (`current_status` *is* `DELIVERED`) — leave it blank to send every call. | a notification → **Lines** |
| **Email** | a text design sent as an email, through this app's own mail service (the same one as sign-in mails: `SMTP_*`). **Send to**: addresses, or a value from the call (`{{customer.email}}`) — pick it from the list; **Subject** with `{{values}}`. Its own *only when*. | a notification → **Emails** |
| **API call** | the call handed on to another system: a saved **API connection** (Settings → Connections → API: its address and sign-in), **POST / PUT / PATCH**, a **path** after that address (`/orders/{{order_id}}/events`), and **what to send**: the call as it came (no design needed), a text design's words, or both. An answer that is not 2xx is on **Calls** with its status. Its own *only when*. | a notification → **API calls** |
| **Action** | an **action** runs on the call. Most are made in the app on the **Actions** page — today **Save to a database**: a saved database connection, one of its tables, each call adds a row or updates the row with the same key, and which value of the call goes in each column (`awb`, `scans.0.where`, or *When the call came*). Or an action a developer wrote for calls (`api/functions/calls.js`), handed the whole call to decide what to do. The line picks one by name. What it did marks the line ✓ on **Calls**; a refusal marks it ✗ with its reason, and the other lines still run. Its own *only when*. | **Actions** (the rail) to make one; a notification → **Actions** to run it |
| **Call** | every call a sender made — a run of the notifier's workflow: what was posted, what each line did, and Slack's answer. **Send again** on any of them (a new run, through the lines as they are now). A refused call (wrong key or secret, turned off) is answered with its reason but not listed. A designer's **Use a call a sender made…** takes a real one as the sample. | rail → **Calls** |
| **Slack connection** | how it posts, saved in **Settings → Connections → Slack**, sealed like every login there: a **bot** (its *Bot User OAuth Token*, `xoxb-…`) posts into any channel it is in; an **incoming webhook** posts into the one channel it was made for. Several are fine (several workspaces): a line's channel says which. | settings → **Connections** |

### Set it up

**Home** lists **your notifications** — as many as you make — each with what
its lines do ("Slack → #ops · Shipment update · Action → Save orders"), its
last call and how many came today, and what needs looking at (no lines yet, a
design or action deleted, the last call failed); a row opens it. Under it,
**the steps of making one**: where it goes (connections), what it says
(designs), what to save (actions, if calls should be kept), the notification,
and trying it. Each step says what you already have — shared by every
notification — and has "＋ New" ways to make one; the first with nothing yet
is marked as the next to do.

You never have to leave a form to make what it needs. In a line, the
**Design** dropdown has **＋ New text design** and **＋ New Slack design**,
which open the designer in a popup. **Post to** has **＋ New webhook** and
**＋ New bot**, which open the Slack connection form. An action line's
**Action** dropdown lists the actions that take this notification's calls and
has **＋ New action**, which opens the Actions form for this notification. What
you save there is picked in the line.

1. **Make a Slack app** at api.slack.com/apps → *From scratch*. Under **OAuth & Permissions** give the bot `chat:write`, `chat:write.public`, `channels:read` and `groups:read`, then **Install to Workspace** and copy the *Bot User OAuth Token*.
2. **Settings → Connections → New → Slack**: paste the token; **Test** says which workspace and bot it is. (Or choose *Incoming webhook* and paste its address: it posts into its one channel, no app permissions needed.)
3. **Designs → + New** (a text message, or a Slack one): paste what the sender posts as the sample (or wait for its first call and pick it under *Use a call a sender made…*), add blocks, **Save**, **Send a test** to a channel.
4. **Notifications → + New**: a name, **Save**. Open it: *Where senders post* has the address and the API key; press **New secret** (beside Save) and copy the secret it shows.
5. On the notification, **Lines → + New**: the design, who sends it, where it posts (**Post to**: type part of a channel's or webhook's name and pick it), and *only when* if it should not go every time.
6. To save calls to a database — once the notification has had its first call (Calls keeps it): on the notification, **Actions → + New**, then **＋ New action** in the **Action** dropdown (or **Actions** in the rail → **+ New**, choosing **Takes calls from**). A name, the **Database connection** (saved in Settings → Connections), the **Table** (the connection's tables, offered once it is chosen), **Each call** adds a row or updates the row with the same **Key column**; Save. Then the columns: **Fill columns from the table** adds each column whose name the call holds, **+ New** adds the rest. A column's **Value** is words that may hold `{{values}}`, as in a design: `{{awb}}`, `{{first_name}} {{last_name}}` joined, a fixed `CheckOutDrop` for every row, or `cust-{{$newId}}`. **＋ Insert a value** lists only what this notification's latest call holds, plus *When the call came* (`{{$received}}`) and *A new unique id* (`{{$newId}}`: for an id the table does not make itself, as an app's own code often does; written only when a row is added, never in the key an update finds its row by). One `{{value}}` alone is written as it is (a number stays a number); words around it make text. Columns saved before words became their one value, as words. **An order and its items:** set **One row for each item in** to a list the call holds (e.g. `lines`) and the action adds a row for each item — the item's values are offered as `{{item.sku}}`, beside the call's own (`{{order_id}}`); all of a call's rows are written together or not at all, and it only adds rows. **One id shared by the call:** *＋ Insert a value* offers *One new id for the whole call* for each action of the notification (`{{$newId.orders}}`, named by its table): the same id in every action of that call — put it in the order's id column and in each item's order column. The next call gets a new one. **Try it with the last call** shows the row that call would make, writing nothing. Every message says which call it used. **No call yet?** The form says so; paste an example of what the other system sends into **Example call** (its documentation usually shows one) — it stands in until a real call comes, and is never mixed with other notifications' calls. A call that came before the columns were set is on Calls: **Send again** once they are. The table must exist: the action writes only its columns.
7. Also, or instead: **Emails → + New** (a text design, who it goes to, a subject) **API calls → + New** (an API connection, the path, what to send) and **Actions → + New** (pick an action in the **Action** dropdown, or **＋ New action** to make one there). Every line of every kind runs on each call, each only when it holds.
8. Give the sender the address, the key and the secret. Each call is on **Calls**, with what each line did.

A private channel needs the bot invited first (`/invite @your-bot`); a public one does not.

### For senders

```sh
curl -X POST https://<your app>/api/workflow/public/hooks/<hook id> \
  -H 'Content-Type: application/json' \
  -H 'X-Api-Key: <the notification API key>' \
  -H 'X-Api-Secret: <the secret New secret showed>' \
  -d '{ "order_id": "GA1025", "current_status": "DELIVERED" }'
```

| answer | means |
|---|---|
| `202 { dataArray: [{ received: true, runId }] }` | taken; Slack is posted to right after (the sender is never kept waiting for Slack) |
| `404` | no notification has this address |
| `401` | the API key or the secret is missing or wrong (the answer does not say which) |
| `403` | the notification is turned off |
| `400` | the body is not a JSON object, or an id in the address is not allowed |

**Saying which app, company or channel a call is for.** One notifier can serve
many apps, companies or channels: the address carries up to four ids,
**mtId1–mtId4**, as parts of its path or in its query (both work, together
too):

```sh
…/public/hooks/<hook id>/acme/store-7          # mtId1 = acme, mtId2 = store-7
…/public/hooks/<hook id>?mtId1=acme&mtId2=store-7
```

The query's names may be in any letter case: `?mtid1=` is `mtId1`.

They sit beside the call's own values under those names: `{{mtId1}}` in a
design, *only when mtId2 is store-7*, an email's subject, an API call's path, an
action's column (*＋ Insert a value* lists them, "from the address"). The
address wins over a field of the same name in the JSON. An API call line that
sends the call *as received* sends the JSON alone. They are values for you to
use, not who the call belongs to: the call still runs as the notification's
own, and anyone with its key and secret may send any. Each is letters, digits
and `_ . : @ -`, at most 100; more than four parts is a 404. Send again keeps
them.

Slack's "slow down" is waited out as Slack asks (up to 30 s), and a Slack that
does not answer is tried again after 1, 2 and 4 seconds. Whatever still fails
is on **Calls**, with Slack's reason in plain words.

### What it keeps

| table | made by | holds |
|---|---|---|
| `notifications`, `notification_lines`, `notification_emails`, `notification_api_calls`, `notification_actions` | publishing their forms (`api/screens/`) | one row per notification and per line (Slack, email, API call, action), a column per field |
| `factory_designs` | `@xeplr/factory`'s migrations (at start) | a design: its kind (`slack`), its name, and the design document (the designer's, kind `xeplr-slack`) |
| `workflow_runs`, `workflow_step_runs` | `@xeplr/workflow-engine`, in `DB_WORKFLOW` | every call: the payload as it came, the lines it was sent with, what each did, the status |
| `connection_info` | `@xeplr/connections` | the Slack bots' tokens and webhook addresses, and the API connections' sign-ins, encrypted with `ENCRYPTION_KEY` |

No new settings: the app runs on what every xeplr app has. The address shown
for a notification uses the app's own address — the one sign-up emails link to
(`AUTH_ACTIVATION_URL`).

```
xeplr-slack-notifier/
├─ api/        the API and the sign-in service          → api/README.md
├─ ui/         the React app                           → ui/README.md
├─ mobile/     the same app on a phone, drawn natively  → mobile/README.md
├─ BUILDING.md every step of building the app: what is a click, what needs a function
├─ CLAUDE.md   how to change this app — for Claude, and a good read for people
└─ .claude/    Claude Code's ui-builder agent and the guard that asks you before UI is drawn by hand
```

## Start it

Needs **PostgreSQL** and **Redis** running.

```bash
cd api && npm run start-auth     # sign-in           http://localhost:19161
cd api && npm run start-api      # the API           http://localhost:19162
cd ui  && npm run dev            # the app           http://localhost:19160
```

Open http://localhost:19160 and sign in as `admin@xeplr-slack-notifier.local`.

Flows (`@xeplr/workflow-api`) run **inside the API**, in a database of their
own that the API creates on first start — nothing else to start. Their clock,
`@xeplr/jobs` (schedules, Wait boxes running out, reminders), starts with them,
in a database of its own (`DB_JOBS`), also created on first start.

## Where each address goes

The browser only ever calls **paths** on the app's own address — never a port.
What serves each path is decided in ONE place per environment: Vite's dev proxy
locally (`ui/vite.config.js`, from `ui/.env`), nginx in production.

| path | served by | local (`ui/.env`) | production (nginx) |
|---|---|---|---|
| `/auth/api/…` | the sign-in service | `AUTH_URL` | `127.0.0.1:<AUTH_PORT>` |
| `/api/workflow/…` | flows — `@xeplr/workflow-api`, inside the API | `API_URL` | `127.0.0.1:<XEPLR_SLACK_NOTIFIER_PORT>` |
| `/api/workflow/public/hooks/…` | where senders post — **public**, no sign-in (`publicPaths` in `api/app.js`) | `API_URL` | `127.0.0.1:<XEPLR_SLACK_NOTIFIER_PORT>` |
| `/api/…`, `/health`, `/whoami` | the API | `API_URL` | `127.0.0.1:<XEPLR_SLACK_NOTIFIER_PORT>` |

### Production

**Deploying is `deploy/`** — the same three scripts as Xeplr Analytics:
`deploy/bundle.sh` builds a zip, its `activate.sh` installs it on the server
beside the earlier releases, switches the services, health-checks and rolls
back if it does not come up. `.github/workflows/deploy.yml` runs both: a push
to `develop` deploys the dev copy, `main` deploys production from the Actions
tab. Each copy is a GitHub environment (`production`, `dev`) holding the same
names with its own values: the secrets `DEPLOY_HOST`, `DEPLOY_USER`,
`DEPLOY_SSH_KEY`, and the variables `DEPLOY_ROOT`, `APP_URL`, `API_PORT`,
`AUTH_PORT`. The ports are written into the server's env file; unset, the file keeps its own, and a first deploy takes
`19162` / `19161`. The whole list, the server's layout and doing
it by hand are in **[`deploy/README.md`](deploy/README.md)**.
`.github/workflows/ci.yml` checks every push: no known vulnerability, the
pages check, the UI build, the API's tests.

**Settings never fail a deploy** (`@xeplr/setup`, `api/setup.schema.js`).
The two services run from the units in `deploy/` (`api.service`,
`auth.service` — `Restart=always`, `NODE_ENV=production`). With no
`api/production.env` yet — or one missing something only a person knows —
the API does not exit: it serves **the setup page** on its own port
(`https://<domain>/setup`, or `http://127.0.0.1:19162/setup`), behind a
one-time code written to `api/SETUP_CODE` (deployed by `deploy.yml`, the
run's summary shows it; it is never in a log). The page asks for the database
server and password, the database names, the data folder, the domain, and
the Super Admin's email and password — chosen there, so you sign in with
them straight after; everything else is generated or worked out — the
encryption key, the sign-in secret, the encrypted logins, the email links.
Saving writes `api/production.env`, the
services restart into it, and the API makes its databases. The sign-in
service waits meanwhile instead of crash-looping. The API's port
(`XEPLR_SLACK_NOTIFIER_PORT`) must be in the file (or the unit's environment) for the
page to be reachable: copy `api/production.env.example` as a start.
Deployed by `activate.sh`, the settings live in `<root>/shared/production.env`
(made from that example on the first deploy, with the data, log and upload
folders beside it), the setup code in `<root>/shared/SETUP_CODE`, and both outlive
every release.

Mail (`SMTP_*`) is a feature: missing, the app runs and only the Super Admin
can get in; `GET /setup/status` says what it needs.

**After setup**, the Super Admin changes settings on **App settings** (the
settings menu, top right; `@xeplr/ui-setup`). Generated values are never
changeable there; secrets show only *set*; every live check (the database
login) must pass; every change is recorded in `settings_audit` (names only,
never values); then both services restart into it.

nginx serves the built UI and routes the paths (`deploy/nginx.conf.example`
is the whole site, ready to copy):

```nginx
server {
  server_name app.example.com;
  root /srv/xeplr-slack-notifier/current/ui;

  location /auth/api/     { proxy_pass http://127.0.0.1:19161; }
  location /api/          { proxy_pass http://127.0.0.1:19162; }
  location = /health      { proxy_pass http://127.0.0.1:19162; }
  location = /whoami      { proxy_pass http://127.0.0.1:19162; }
  location /setup         { proxy_pass http://127.0.0.1:19162; }   # setup page + /setup/status
  location /              { try_files $uri /index.html; }   # the React app's own pages
}
```

Every one of these checks the same sign-in token, so one login covers them all.

## What is in it

- **Sign-in** — login, register, password reset, profile, and the admin screens for users, roles and permissions (`@xeplr/auth`, `@xeplr/ui-account`).
- **The notifier** — Notifications, Designs and Calls in the side rail (above). The forms are screens; the designers are `@xeplr/ui-factory`'s (`TextDesignerPage`, `SlackDesignerPage`); the Calls and Designs lists are function-fed lists named in `api/functions/slack.js` (the libraries' `runsList` and `designFunctions`); sending is the notifier's one workflow (`api/lib/notifier.js`), its step `notify`.
- **Home** — a screen (`home_board`): the list "Your notifications" (`api/functions/home.js` `homeNotifications`, a row opens the notification) and the five steps as tiles filled in by `ui/src/pages/Home.jsx`.
- **App settings** — in the settings menu, for Super Admin: every setting the install runs with (its env file), changed in place; the app restarts into the change, and every change is recorded (`@xeplr/setup`, `@xeplr/ui-setup`). Before the first setup the API serves a setup page instead — see Production.
- **Connections** — in the settings menu, for admins: the systems this app reads from and writes to — a Google Sheet (upload the Google key file; it says which address to share each sheet with), a Shopify store, a database, another system's API, an S3 bucket. "Add a connection" asks *what* first, then only that type's fields; passwords and keys are stored encrypted and never shown again. A flow step or a job names a saved connection and gets its login only while it runs (`@xeplr/connections`, `@xeplr/ui-connections`).
- **Theme** — in the settings menu, for everyone: Dark, Medium, Forest, Ocean, Light, Bright, Sand or Slate, each person's own choice, remembered on that browser (`@xeplr/ui-account`). This app's own styles (`ui/src/index.css`) read the theme's `--xeplr-*` colours, never fixed ones.
- **Configure UI** — in the settings menu, for Super Admin: every form (make one, design it, publish it, add it to the side rail), every flow (screens one after another — each screen's events, and where it goes next) and the side rail itself (rename, reorder, hide).
- **Flows** — in the side rail: the journeys people can start, run by `@xeplr/workflow-api` inside the API.
- **A phone app** — `mobile/` (Expo): every form added to the menu, its list, add / edit, its buttons and the journeys, drawn natively from what the server holds — no screen code, nothing to change when a form is added (see `mobile/README.md`).
- **Functions** — `api/functions/`: your code, registered by event and picked by name in a screen's events or a flow step (see "Functions" below).

## Create a new UI

**[`BUILDING.md`](BUILDING.md) is the step-by-step guide** — masters, forms,
the menu, roles and flows by clicking; buttons, worked-out lists, rules and
emails as a function you write in `api/functions/` and then pick from a
dropdown in the designer; and what still needs a page written by hand.

- **Without code** — Configure UI → Forms → New form → design → Publish → Add to menu.
- **With Claude** — open Claude in this folder and give it (change the name and the fields):

  > Create a new UI for farming departments. One record is a farming department with: Name (required), Region (dropdown: North, South, East, West), Area in acres (number, at least 0), Started on (date), Notes (long text). Show Name, Region and Area in the list. Follow "Create a new UI" in CLAUDE.md.

## Flows

Your forms, one after another. Design one in **Configure UI → Flows**: pick the screens, and for each one say what runs around its records (its **events**) and where the journey goes once it is saved — a screen, a **function that decides**, or the end. Publish it, and people start it from **Flows** in the side rail (or at `/journey/<key>`). The run id joins the address once it starts, so a journey can be reloaded, left, or handed to someone else and opened on the step it is on.

Flows are run by **`@xeplr/workflow-api`**, **inside this API** — `bin/www` starts it after the screens. Nothing else to start:

| | |
|---|---|
| **Database** | its own, `DB_WORKFLOW` (`xeplr_slack_notifier_workflow`), beside this app's — a sub-product embedded in an app keeps its tables apart. Created and migrated the first time the API starts. Each screen still saves into its own table in `DB_API`. |
| **Tenancy** | none, like the rest of this app — flows belong to the whole app. Workflow never creates companies or workspaces of its own. |
| **Permissions** | each route checks the caller's (`List flows`, `Start flow run`, `Publish flow`…), granted by `@xeplr/workflow-api`'s `migrations-auth`, which `XEPLR_AUTH_MIGRATIONS` loads. |
| **Its clock** | `@xeplr/jobs`, started with it, in a database of its own, `DB_JOBS` (`xeplr_slack_notifier_jobs`), created and migrated on first start. Workflow runs no timer: a flow on a schedule is a job, and everything that falls due with time — a Wait box running out, a reminder or an escalation, a run whose process died — is one system job, every minute. There are no jobs screens in this app; the jobs only run. |

## Functions — your code, picked by name

Code around a form's records — a check on save, an email after, a list narrowed to the user's own — is a **function** in `api/functions/`, registered with `@xeplr/actions` under the **event** it is for. A screen names it in its `events`; a flow step names a `decide` function to choose where to go next. The designer shows each event only the functions written for it, with what they are handed and return; the code stays in `api/functions/` and runs on the server.

| event | runs | return |
|---|---|---|
| `beforeLoad` | before records are read | nothing, or a narrower `ctx.query` |
| `beforeSave` | before a record is written | the values to save; `ctx.reject(message, { field })` refuses |
| `afterSave` | once it is saved | (ignored) |
| `beforeDelete` | before a delete | nothing; `ctx.reject` refuses |
| `onError` | when load / save / delete failed | (ignored) |
| `decide` | a flow step is done | the next step's key |

A screen's **controls** name functions too, each picked from a dropdown in the designer:

| event | named by | return |
|---|---|---|
| `button` | a button's **Runs** (Actions → Buttons) | `{ message }` |
| `buttonOptions` | a checklist in a button's popup | the entries to tick |
| `listRows` | a list's **Rows from** | `{ rows, counts, kpis }` |
| `rowDetails` | a list column's **Hover box from** | the hover box's lines |
| `recordDetails` | a Details control's **Details from** | `{ sections }` |
| `feedEntries` | a Comments & history control's **Entries from** | the comments and events |
| `suggest` | an Autocomplete field's **Suggestions from** | the suggestions |

Every step of building the app — which are clicks, which need a function, and a recipe for each — is in **`BUILDING.md`**.

`api/functions/index.js` also registers `tidyTaskTitle` and `byPriority`, left from the Tasks sample: the Tasks pages are gone, but its table and rows are kept. A screen that names a function nobody registered is refused when it is published, by name.

## Rules this app follows

| Rule | Why |
|---|---|
| Records live in **real tables**, one column per field — never JSON. | Reports stay plain SQL. |
| A **key** and a **label**, everywhere: code uses keys (form keys, menu keys); people read labels, renamed in Configure UI. | Renaming what people see never breaks code. |
| **`REDIS_PREFIX`** in `api/development.env` is required and unique to this app. | Apps sharing a Redis would otherwise serve each other's sessions and permissions. |
| Designing and publishing forms is **Super Admin only**. | Publishing changes database tables. |
| **App settings** is **Super Admin only** (a `system`-scope API); generated values (`ENCRYPTION_KEY`, `AUTH_JWT_SECRET`) are never changeable, secrets never shown, every change audited by name. | It changes the whole install, for every company on it. A new key would make every stored login unreadable. |
| A missing setting **never stops the deploy**: core missing → the setup page; a feature's (mail) → that feature off. | Nobody hand-writes the env file; nothing crash-loops. |
| Rules that must hold go in **server functions** (`api/functions/`), named in a screen's events; the browser only shapes what people see and send. | The browser is not a security boundary. |
| Every data address is under **`/api`**. | A page and a data path must never collide. |
| A screen is a **document**; a button is a **registered function and its parameters**; a page written by hand is **web only**, listed in `ui/pages.json` with the reason. | What is a document can be drawn anywhere — a phone app too. The pre-commit hook and Configure UI → Menu say which pages are not. |
| Claude builds UI only from screens: UI work goes to the **`ui-builder` agent**, and the **guard** (`.claude/settings.json`) asks you before Claude writes a page by hand, raw controls, a stylesheet or a web-only page. The pre-commit refuses a route nobody listed in `ui/pages.json`. | A rule written down is forgotten in a long task; a check on every write is not. |
| Every file the app keeps is under **`XEPLR_DATA_DIR`**, a folder per company. | One place to back up, and no company reads another's files. |

The full list, and where each piece lives, is in `CLAUDE.md`.
