var createApp = require('@xeplr/base-apis/express');
var factory = require('@xeplr/factory');
var routes = require('./routes');
var access = require('./routes/access');
var appSettings = require('./routes/appSettings');
var notifier = require('./lib/notifier');
var catalog = require('./routes/catalog');

// Every screen route first checks the caller may use the request's
// data (no tenancy: nothing to check).
var memberGate = access.anyone;

// The gate never asks auth about these (each is public in its catalog too):
// a health check has no token to send, and a sender posting to a
// notification's address (/api/workflow/public/hooks/<hook id>,
// @xeplr/workflow-api) cannot sign in — the engine checks the notification's
// X-Api-Key and X-Api-Secret itself.
var PUBLIC_PATHS = ['/health', '/api/workflow/public/hooks'];

// No `|| 19162` fallback — the port is required in env.required.js, so a
// default could only ever fire in a process that skipped that check.
var port = process.env.XEPLR_SLACK_NOTIFIER_PORT;

module.exports = buildApp;
// bin/www hands the same gate to the flows router it starts (workflow.js).
module.exports.memberGate = memberGate;
module.exports.setupMode = setupMode;
// test/catalog.test.js lists what each router serves against its catalog.
module.exports.mounts = mounts;
module.exports.PUBLIC_PATHS = PUBLIC_PATHS;

/**
 * Core settings missing (bin/www): NO app — the setup page on this port,
 * served by @xeplr/setup through createApp. → { setupMode: true, ready }
 */
function setupMode(setupConfig, invalid) {
  return createApp(port, 'xeplr-slack-notifier_api', { setup: Object.assign({}, setupConfig, { invalid: invalid || [] }) });
}

/**
 * @param {object} [extraRoutes] { '<mountPath>': router }
 * @param {object} [opts]        { setup: setup.schema.js config() + { env } } — bin/www
 */
function buildApp(extraRoutes, opts) {
  opts = opts || {};
  return createApp(port, 'xeplr-slack-notifier_api', {
    // GET /setup/status (before the gate): which features are off for which
    // setting. bin/www already decided this is not setup mode.
    setup: opts.setup,
    // Every route needs a valid token, checked against the auth service at
    // AUTH_URL. This app names no `middleware` of its own — it takes the
    // framework's gate rather than writing one.
    auth: {
      // The only exception, and it earns it: a health check has no token to
      // send. Prefixes, so '/health' also covers '/health/anything'.
      // and a sender posting to a notification's address
      // (/api/workflow/public/hooks/<hook id>, @xeplr/workflow-api): it cannot
      // sign in; the hook id nobody can guess is the key.
      publicPaths: PUBLIC_PATHS
    },
    log: { logDir: process.env.LOG_DIR || './logs' },
    routes: Object.assign({}, extraRoutes || {}, mounts(opts))
  });
}

/**
 * EVERY ROUTER THIS API MOUNTS, each with its catalog — what it serves, by
 * group, registered with the sign-in service at startup. Auth runs
 * AUTH_ROUTES=closed: a route with no catalog row, or a row no role holds, is
 * refused to everyone (403 NOT_IN_CATALOG / NOT_MAPPED). test/catalog.test.js
 * checks each catalog against its REAL router and the REAL migrations-auth.
 *
 * @param {object} [opts] { setup } — as buildApp's
 * @returns { '<mountPath>': { router, catalog } }
 */
function mounts(opts) {
  opts = opts || {};
  return {
    // FLOWS (@xeplr/workflow-api, inside this API — routes/flows.js hands
    // over to the router bin/www builds). Its catalog: the flows, runs and
    // hooks routes; the address senders post to (/public/hooks/…) is public
    // there and in auth.publicPaths. Permissions: its migrations-auth.
    '/api/workflow': { router: require('./routes/flows'), catalog: require('@xeplr/workflow-api').catalog },

    // health (public), the API's status, whoami (routes/catalog.js base).
    '/': { router: routes, catalog: catalog.base },

    // THE APP'S OWN SETTINGS (settings menu → App settings, Super Admin
    // only): the env file seen and changed after setup; the app restarts
    // into the change (routes/appSettings.js, migrations-auth/0006).
    '/api/app-settings': { router: appSettings(opts.setup), catalog: catalog.appSettings },

    // SAVED CONNECTIONS (Settings → Connections, @xeplr/ui-connections):
    // list, add, edit, test, remove. Passwords and keys go in and never come
    // back. Its catalog registers every route with the sign-in service; the
    // permissions are in @xeplr/connections/migrations-auth (admins manage,
    // Editors may see and test).
    '/api/connections': {
      router: [memberGate, require('@xeplr/connections').router({ requireApi: require('@xeplr/base-apis').requireApi })],
      catalog: require('@xeplr/connections').catalog
    },

    // THE SCREENS — every form, one set of routes:
    //   /api/factory/screens/...   designs: load, save draft, publish
    //   /api/factory/records/...   a screen's records: list, one, save, delete
    //   /api/factory/slack/...     the Slack designer's: a design, the calls
    //                              senders made as samples (samples below),
    //                              channels, Send a test (through slack-send)
    //   /api/factory/text/...      the text designer's, the same
    //
    // access: true — each route answers only a caller whose permissions name
    // it ("Save factory record", "Publish factory screen", ...). Granted to
    // Super Admin and CompanyAdmin (everything), Creator (use the screens) and
    // Viewer (read) by node_modules/@xeplr/factory/migrations-auth. Its
    // catalog carries each route's label, so the path rows auth adds get
    // exactly those roles.
    '/api': {
      router: factory.router({
        access: true,
        samples: function() { return notifier.recentCalls(20); },
        auth: {
          view: memberGate,
          write: memberGate,
          // Designing, new forms and publishing change tables: Super Admin
          // only (routes/access.js).
          design: [memberGate, access.superAdminOnly]
        }
      }),
      catalog: factory.catalog
    }
  };
}
