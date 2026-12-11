// EVERY ROUTE OF THIS APP'S OWN HAS ITS ACCESS ROW, IN THE SAME CHANGE.
//
// The catalog routes/slack.js gives base-apis names each route's `apis` row
// and group; the rows and their role grants are inserted by
// migrations-auth/*.sql. This reads both and fails when a route's row is
// missing, sits in another group, or is granted to Super Admin alone — the
// case nobody notices until somebody's screen stops working. The public hook
// address has its row too, marked public.
//
//   node --test test/

var { test } = require('node:test');
var assert = require('node:assert/strict');
var fs = require('node:fs');
var path = require('node:path');

var dir = path.join(__dirname, '..', 'migrations-auth');
var sql = fs.readdirSync(dir).filter(function(f) { return f.endsWith('.sql'); }).sort()
  .map(function(f) { return fs.readFileSync(path.join(dir, f), 'utf8'); }).join('\n');

// ('Name', 'group'[, public]) rows of the apis inserts, and (role, group) grants.
var rows = {};
(sql.match(/\('([^']+)',\s*'([a-z]+:[a-z]+)'(?:,\s*(true|false))?\)/g) || []).forEach(function(m) {
  var p = /\('([^']+)',\s*'([a-z]+:[a-z]+)'(?:,\s*(true|false))?\)/.exec(m);
  (rows[p[1]] = rows[p[1]] || []).push({ group: p[2], isPublic: p[3] === 'true' });
});
function rolesFor(group) {
  var out = new Set();
  var re = /\('([A-Za-z ]+)',\s*'([a-z]+:[a-z]+)'\)/g, m;
  while ((m = re.exec(sql))) if (m[2] === group && !/[a-z]{2,} [a-z]/.test(m[1]) && /^[A-Z]/.test(m[1])) out.add(m[1]);
  return out;
}

var catalog = require('../routes/slack').catalog;

test('every route of /api/slack has its apis row, in its group', function() {
  catalog.routes.forEach(function(r) {
    var found = (rows[r.label] || []).filter(function(x) { return x.group === r.group; });
    assert.ok(found.length, r.method + ' ' + r.path + ': no apis row "' + r.label + '" in ' + r.group);
  });
});

test('every group is granted to a role besides Super Admin', function() {
  catalog.groups.forEach(function(g) {
    var roles = rolesFor(g);
    roles.delete('Super Admin');
    assert.ok(roles.size, g + ' is granted to Super Admin alone (or to nobody)');
  });
});

test('the address senders post to has its row, public', function() {
  var hook = rows['Post to a notification'] || [];
  assert.ok(hook.some(function(x) { return x.isPublic && x.group === 'slack:hooks'; }));
});

test('the rail\'s three items have their menu rows', function() {
  catalog.menus.forEach(function(m) {
    assert.match(sql, new RegExp("\\('" + m.name + "'\\)"), 'no menu row for ' + m.name);
  });
});
