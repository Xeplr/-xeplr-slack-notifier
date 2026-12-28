// EVERY ROUTE IS IN THE CATALOG, AND SOMEBODY BESIDES SUPER ADMIN HOLDS IT.
// The sign-in service runs AUTH_ROUTES=closed: a route with no `apis` row, or
// a row no role is mapped to, is refused to everyone (403 NOT_IN_CATALOG /
// NOT_MAPPED). So this reads the REAL routers (app.js `mounts()`, listed with
// @xeplr/auth's catalogCheck) and the REAL migrations (every directory of
// XEPLR_AUTH_MIGRATIONS, applied to a throwaway database) — never a hand-kept
// list — and fails on any gap.
//
//   1. each router serves exactly what its catalog says (no database)
//   2. the catalog the migrations build, plus the rows auth adds at startup
//      for each mounted catalog (@xeplr/auth registerCatalog: a route's
//      `label` row's roles, else the roles holding its group, plus Super
//      Admin), leaves findGaps' four lists empty — system-scope rows (App
//      settings) excepted, as findGaps does. Needs the auth login of
//      development.env; skipped without it (CI has none).
//
//   node --test test/

var { test, before, after } = require('node:test');
var assert = require('node:assert/strict');
var fs = require('node:fs');
var path = require('node:path');
var express = require('express');
var check = require('@xeplr/auth').catalogCheck;

check.recordRoutes(express);   // BEFORE any router is built

require('dotenv').config({ path: path.join(__dirname, '..', 'development.env'), quiet: true });
var API = path.join(__dirname, '..');
var withPrefix = require('@xeplr/base-apis/lib/catalog').withPrefix;
var app = require('../app');

// What setup writes into XEPLR_AUTH_MIGRATIONS (apiRoleMappings.test.js
// checks it lists every mounted library's files), as directories.
var AUTH_DIRS = /XEPLR_AUTH_MIGRATIONS:[\s\S]*?return '([^']+)'/.exec(fs.readFileSync(path.join(API, 'setup.schema.js'), 'utf8'))[1]
  .split(',').map(function(d) { return path.join(API, d); });

// A route written as a regular expression is listed as its source; its
// catalog line is the wildcard auth matches it by (factory's file download).
var FILES = '^\\/factory\\/files\\/(.+)$';
function mapPath(p) {
  return p.endsWith('/' + FILES) ? p.slice(0, -FILES.length) + 'factory/files/*' : p;
}
function served(router, at) {
  var a = express();
  a.use(at || '/', router);
  var listed = check.listRoutes(a, { mapPath: mapPath });
  assert.deepEqual(listed.unknown || [], [], 'every router was built after recordRoutes');
  return listed.routes;
}
function names(routes) {
  return routes.map(function(r) { return r.method.toUpperCase() + ' ' + r.path; }).sort();
}

// The screens' router needs factory's stores: init() on a knex for the local
// Postgres — lazy, listing routes sends no query — destroyed after.
var knex = require('knex')({ client: 'pg', connection: { host: 'localhost', database: 'postgres' }, pool: { min: 0, max: 1 } });
after(function() { return knex.destroy(); });

var mounts;
before(async function() {
  await require('@xeplr/factory').init({ knex: knex });
  var cfg = require('../setup.schema.js').config(API);
  mounts = app.mounts({ setup: Object.assign({}, cfg, { env: {} }) });
});

test('every router is mounted with a catalog', function() {
  assert.deepEqual(Object.keys(mounts), ['/api/workflow', '/', '/api/app-settings', '/api/connections', '/api']);
  Object.keys(mounts).forEach(function(at) {
    var c = mounts[at].catalog;
    assert.ok(c && c.source && Array.isArray(c.groups) && Array.isArray(c.routes), at + ' has a catalog');
  });
});

// routes/flows.js hands over to workflow-api's router once bin/www has built
// it (on its own database): what it serves then is workflow-api's catalog,
// which that package's own test checks against its router.
test('/api/workflow registers @xeplr/workflow-api\'s own catalog', function() {
  assert.equal(mounts['/api/workflow'].catalog, require('@xeplr/workflow-api').catalog);
  assert.deepEqual(served(mounts['/api/workflow'].router), [], 'flows.js serves nothing of its own');
});

['/', '/api/app-settings', '/api/connections', '/api'].forEach(function(at) {
  test(at + ': its catalog is exactly what its router serves', function() {
    var catalog = mounts[at].catalog;
    assert.deepEqual(names(catalog.routes), names(served(mounts[at].router)));
  });
});

test('the public routes are exactly app.js\'s publicPaths', function() {
  var pub = [];
  Object.keys(mounts).forEach(function(at) {
    withPrefix(at, mounts[at].catalog).routes.forEach(function(r) { if (r.public) pub.push(r.method + ' ' + r.path); });
  });
  // /public/resume/:key is public in workflow-api's catalog but behind this
  // app's gate (not in publicPaths): a signed-in caller resumes a flow.
  assert.deepEqual(pub.sort(), [
    'GET /health',
    'POST /api/workflow/public/hooks/:hookId',
    'POST /api/workflow/public/hooks/:hookId/*parts',
    'POST /api/workflow/public/resume/:key'
  ]);
  app.PUBLIC_PATHS.forEach(function(p) {
    assert.ok(pub.some(function(n) { return n.split(' ')[1].indexOf(p) === 0; }), p + ' is public in a catalog');
  });
});

/** Every route the API answers, prefixed — workflow-api's as its catalog says (see above). */
function allRoutes() {
  var routes = [];
  Object.keys(mounts).forEach(function(at) {
    if (at === '/api/workflow') {
      withPrefix(at, mounts[at].catalog).routes.forEach(function(r) { routes.push({ method: r.method, path: r.path }); });
      return;
    }
    served(mounts[at].router, at).forEach(function(r) { routes.push(r); });
  });
  return routes;
}

/**
 * The rows auth adds at startup for every mounted catalog, the way
 * @xeplr/auth registerCatalog writes them: insert only; roles = the `label`
 * row's, else every role holding the group, plus Super Admin; system scope
 * from the group or the label row.
 */
function registered(catalog) {
  var byName = {};
  catalog.forEach(function(row) { byName[row.name] = row; });
  var out = catalog.slice();
  Object.keys(mounts).forEach(function(at) {
    withPrefix(at, mounts[at].catalog).routes.forEach(function(r) {
      var name = r.method + ' ' + r.path;
      if (byName[name]) return;
      var groupRows = catalog.filter(function(row) { return row.group === r.group; });
      var label = r.label && byName[r.label];
      var source = label ? [label] : groupRows;
      var roles = new Set([check.SUPER_ADMIN]);
      source.forEach(function(row) { row.roles.forEach(function(role) { roles.add(role); }); });
      var system = groupRows.some(function(row) { return row.scope === 'system'; }) || (label && label.scope === 'system');
      var row = { name: name, group: r.group || null, isPublic: r.public === true, scope: system ? 'system' : null, roles: r.public ? [] : Array.from(roles) };
      byName[name] = row;
      out.push(row);
    });
  });
  return out;
}

// The migrations' catalog, built once (a throwaway database on the auth
// login, dropped by buildCatalog).
var migrated = null;
before(async function() {
  if (!process.env.AUTH_DB_CONNECTION_INFO_ENCRYPTED) return;
  try {
    await require('@xeplr/db').resolveConfig('auth', process.env.AUTH_DB_CONNECTION_INFO_ENCRYPTED);
  } catch (err) { return; }
  migrated = await check.buildCatalog({ connectionName: 'auth', dirs: AUTH_DIRS });
});

test('findGaps over the real routes and the real migrations: none', function(t) {
  if (!migrated) { t.skip('no auth login (development.env)'); return; }
  var catalog = registered(migrated);
  var routes = allRoutes();
  assert.ok(routes.length > 100, routes.length + ' routes listed');
  var gaps = check.findGaps({ routes: routes, catalog: catalog, publicPaths: app.PUBLIC_PATHS });
  assert.deepEqual(gaps, { notInCatalog: [], unmapped: [], superAdminOnly: [], noGroup: [] });
});

// Every label a catalog names is an apis row, in the route's group — else the
// row auth adds falls back to the group's holders, silently.
test('every label names an apis row of the migrations, in the route\'s group', function(t) {
  if (!migrated) { t.skip('no auth login (development.env)'); return; }
  var rows = {};
  migrated.forEach(function(r) { rows[r.name] = r; });
  Object.keys(mounts).forEach(function(at) {
    mounts[at].catalog.routes.forEach(function(r) {
      if (!r.label) return;
      var name = at + ' ' + r.method + ' ' + r.path;
      assert.ok(rows[r.label], name + ': label "' + r.label + '" is no apis row');
      assert.equal(rows[r.label].group, r.group, name + ': label "' + r.label + '" is in ' + rows[r.label].group);
    });
  });
});

