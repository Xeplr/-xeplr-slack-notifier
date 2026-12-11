# Deploying xeplr-slack-notifier

Three scripts, the same way Xeplr Analytics deploys:

| script | runs | does |
|---|---|---|
| `deploy/bundle.sh` | here, or in CI | tests, builds the UI, zips the UI + the API (code, migrations, lockfile) + the two below into `dist/xeplr-slack-notifier-<time>-<sha>.zip` |
| `activate.sh` | on the server, inside the unpacked zip | keeps ONE settings file across releases, installs, switches the services, health-checks, **rolls back** if the new release does not come up |
| `install.sh` | called by `activate.sh` | `npm ci` from the bundle's lockfile, renders the systemd units |

`.github/workflows/deploy.yml` runs all of it: a push to **develop** deploys
the dev copy; **main** deploys production from the Actions tab (Deploy → Run
workflow). No migrations or settings step anywhere: the API makes its
databases and runs its migrations when it starts, and with a setting missing
it serves its setup page instead of exiting.

## What it needs

**GitHub: two environments, the same names in each.** Settings →
Environments → `production` (main) and `dev` (develop). Each holds its own
values — its own server, folder and ports — and a deploy reads only its own,
so production's never reach dev. A name set on the repository instead
(Settings → Secrets and variables → Actions) counts for both, and an
environment's own value wins over it. An environment can also require a
reviewer before it deploys.

| | name | |
|---|---|---|
| secret | `DEPLOY_HOST` | the server's hostname or IP |
| secret | `DEPLOY_USER` | the login — needs passwordless sudo (systemd units) |
| secret | `DEPLOY_SSH_KEY` | its private key, the whole file |
| secret | `DEPLOY_KNOWN_HOSTS` | optional: `ssh-keyscan <host>`. Without it the host key is trusted on first sight (the run warns) |
| variable | `DEPLOY_PORT` | optional, default `22` |
| variable | `DEPLOY_ROOT` | optional, default `/srv/xeplr-slack-notifier` (production), `/srv/xeplr-slack-notifier-dev` (dev) |
| variable | `APP_URL` | optional: the copy's address (`https://app.example.com`), so the run summary links straight to the setup page |
| variable | `API_PORT`, `AUTH_PORT` | optional: the ports the copy's API and sign-in listen on |

**Ports.** A port variable that is set wins: the deploy writes it into
`<root>/shared/production.env` (and `AUTH_URL` follows `AUTH_PORT`). One that
is not set leaves the file's own value alone, so a port changed on the server
by hand stays. A first deploy with neither takes the generated port —
`19162` / `19161`, 10 above for the dev copy. A value that is
not a port, or the API and sign-in on one port, fails the deploy before
anything is copied. Change nginx to match (`deploy/nginx.conf.example`).

**The server, once:** Node 20+, npm, curl, unzip, PostgreSQL, Redis and nginx.
Copy `deploy/nginx.conf.example` to `/etc/nginx/conf.d/xeplr-slack-notifier.conf`, set
`server_name` and `root` (`<root>/current/ui`), reload nginx, add TLS.

**Not secrets:** the database login, domain, Super Admin and mail account.
The first deploy brings the app up as its **setup page**, and **the run's
summary on GitHub gives its link and one-time code** (set the variable
`APP_URL`, e.g. `https://app.example.com`, for a link you can click; the code
is also in `<root>/shared/SETUP_CODE`, never in a log). The page asks for the
database login, the domain, and the Super Admin's email and password — chosen
there. Saving writes `<root>/shared/production.env`, the services restart into
the app (about 20 seconds), the code stops working, and you sign in with that
email and password. Every later deploy uses the same file. Mistyped the
password? It is in `<root>/shared/production.env` (`AUTH_SUPER_ADMIN_PASSWORD`).

Only someone who can see the repository's Actions runs sees the code, only
until setup is saved, and five wrong tries lock the page for a minute.

## On the server

```
<root>/shared/production.env   the settings, kept across releases (made from
                               api/production.env.example on the first deploy)
<root>/shared/data/ logs/      XEPLR_DATA_DIR and LOG_DIR, unless set elsewhere
<root>/shared/uploads/         UPLOAD_DIR (sign-in's profile pictures) — always
                               an absolute folder here, so a release switch
                               never leaves them behind
<root>/shared/ACTIVE INSTANCE  the release serving; the services' name
<root>/releases/<bundle>/      one per release, the newest 5 kept
<root>/current                 → the release serving (nginx serves current/ui)
```

Services: `xeplr-slack-notifier-api` and `xeplr-slack-notifier-auth` (`xeplr-slack-notifier-dev-*` for the dev
copy). Logs: `xeplr-slack-notifier-logs` (`--help`; `api`, `auth`, `--since 1h`, `--file`).

**A setting never fails a deploy.** First deploy with settings missing →
the setup page, and that is healthy. A release needing a setting the one
serving did not have is switched straight back — the old one keeps serving —
and the run names what to add to `shared/production.env`.

**A failed release rolls back.** If the new one is not healthy within three
minutes, the previous release's units are put back and restarted, and the run
fails, showing the services' last log lines. `shared/production.env` goes
back to what it was before the deploy too, so a port the failed deploy changed
is undone with it.

## A second copy on the same server

The dev copy (`--instance xeplr-slack-notifier-dev`, its own root) gets its own settings
file on its first deploy: database names ending in `_dev`, Redis prefix
`xeplr-slack-notifier-dev:`, and ports 10 above production's (set `API_PORT` /
`AUTH_PORT` in the `dev` environment, or change its `shared/production.env`,
and its nginx site). `activate.sh` refuses to
start a copy whose database names, Redis prefix or ports another app on the
server already uses.

## By hand

```sh
./deploy/bundle.sh                                   # → dist/xeplr-slack-notifier-….zip
scp dist/xeplr-slack-notifier-….zip server:/srv/xeplr-slack-notifier/releases/
ssh server 'cd /srv/xeplr-slack-notifier/releases && unzip -q xeplr-slack-notifier-….zip && xeplr-slack-notifier-…/activate.sh'
```

`activate.sh --api-port <n> --auth-port <n>` sets the ports, the same as the
variables.

## CI

`.github/workflows/ci.yml` runs on every push and pull request: `npm ci`, no
known vulnerability (`npm audit`, any level fails), the pages check, the UI
build and the API's tests. Deploying is `deploy.yml`'s alone.

Rolling back by hand: run an older release's `activate.sh`
(`<root>/releases/<older>/activate.sh`).
