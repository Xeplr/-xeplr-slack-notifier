// WHAT THIS APP'S OWN ROUTERS SERVE, by group — registered with the sign-in
// service at startup (app.js mounts each router with its catalog; auth adds a
// row per route, with the roles of the row its `label` names). The libraries'
// routers carry their own catalogs (@xeplr/factory, @xeplr/workflow-api,
// @xeplr/connections). test/catalog.test.js checks each catalog against the
// REAL router and the REAL migrations-auth, and auth runs AUTH_ROUTES=closed:
// a route left out of here is refused to everyone (403 NOT_IN_CATALOG).
//
//   base         routes/index.js — health (public), the API's status, whoami:
//                every signed-in role (migrations-auth/0010_api_status.sql)
//   appSettings  routes/appSettings.js — Super Admin only, scope 'system'
//                (migrations-auth/0006_app_settings.sql)
var appSettings = require('./appSettings');

var base = {
  source: 'xeplr-slack-notifier',
  groups: ['notifier:account'],
  routes: [
    { method: 'GET', path: '/health', public: true },
    { method: 'GET', path: '/', group: 'notifier:account', label: 'See API status' },
    { method: 'GET', path: '/whoami', group: 'notifier:account', label: 'See who I am' }
  ]
};

var settings = {
  source: 'xeplr-slack-notifier app settings',
  groups: ['settings:app'],
  routes: [
    { method: 'GET', path: '/', group: 'settings:app', label: appSettings.API.view },
    { method: 'POST', path: '/check', group: 'settings:app', label: appSettings.API.check },
    { method: 'POST', path: '/', group: 'settings:app', label: appSettings.API.save }
  ]
};

module.exports = { base: base, appSettings: settings };
