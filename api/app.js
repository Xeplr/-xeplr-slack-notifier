var createApp = require('@xeplr/base-apis/express');
var factory = require('@xeplr/factory');
var routes = require('./routes');
var access = require('./routes/access');
var appSettings = require('./routes/appSettings');
var slack = require('@xeplr/slack');
var notifier = require('./lib/notifier');

// Every screen route first checks the caller may use the request's
// data (no tenancy: nothing to check).
var memberGate = access.anyone;

// No `|| 19162` fallback — the port is required in env.required.js, so a
// default could only ever fire in a process that skipped that check.
var port = process.env.XEPLR_SLACK_NOTIFIER_PORT;

module.exports = buildApp;
// bin/www hands the same gate to the flows router it starts (workflow.js).
module.exports.memberGate = memberGate;
module.exports.setupMode = setupMode;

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
      publicPaths: ['/health', '/api/workflow/public/hooks']
    },
    log: { logDir: process.env.LOG_DIR || './logs' },
    routes: Object.assign({}, extraRoutes || {}, {
      '/': routes,

      // THE SLACK DESIGNER'S ROUTES (@xeplr/slack): a design, the calls
      // senders made as samples (lib/notifier recentCalls), channels, Send a
      // test (through slack-send). Each checks its apis row
      // (@xeplr/slack/migrations-auth, in XEPLR_AUTH_MIGRATIONS); the menus
      // are this app's (migrations-auth/0007_slack.sql).
      '/api/slack': {
        router: [memberGate, slack.router({
          requireApi: require('@xeplr/base-apis').requireApi,
          samples: function() { return notifier.recentCalls(20); }
        })],
        catalog: Object.assign({}, slack.catalog, {
          menus: [
            { name: 'Notifications', group: 'slack:view' },
            { name: 'Designs', group: 'slack:view' },
            { name: 'Calls', group: 'slack:view' }
          ]
        })
      },

      // THE APP'S OWN SETTINGS (settings menu → App settings, Super Admin
      // only): the env file seen and changed after setup; the app restarts
      // into the change (routes/appSettings.js, migrations-auth/0006).
      '/api/app-settings': appSettings(opts.setup),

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
      //
      // access: true — each route answers only a caller whose permissions name
      // it ("Save factory record", "Publish factory screen", ...). Granted to
      // Super Admin and CompanyAdmin (everything), Creator (use the screens) and
      // Viewer (read) by node_modules/@xeplr/factory/migrations-auth.
      '/api': factory.router({
        access: true,
        auth: {
          view: memberGate,
          write: memberGate,
          // Designing, new forms and publishing change tables: Super Admin
          // only (routes/access.js).
          design: [memberGate, access.superAdminOnly]
        }
      })
    })
  });
}
