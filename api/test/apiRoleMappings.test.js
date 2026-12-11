// EVERY ROUTE THIS APP SERVES HAS ITS ACCESS ROWS — and they are the
// libraries': the screens and the Slack designer's routes are
// @xeplr/factory's, the address senders post to is @xeplr/workflow-api's,
// the saved connections are @xeplr/connections'. Each library tests its
// own rows and role grants; what this app must do is LIST each library's
// permission files for the sign-in service (XEPLR_AUTH_MIGRATIONS), and keep
// its own menu rows. This fails when a mounted library is left out — the
// case nobody notices until somebody's screen stops working.
//
//   node --test test/

var { test } = require('node:test');
var assert = require('node:assert/strict');
var fs = require('node:fs');
var path = require('node:path');

// What setup writes into the env file: setup.schema.js derives it.
var derived = /XEPLR_AUTH_MIGRATIONS:[\s\S]*?return '([^']+)'/.exec(fs.readFileSync(path.join(__dirname, '..', 'setup.schema.js'), 'utf8'));
var listed = derived[1].split(',');
var example = fs.readFileSync(path.join(__dirname, '..', 'production.env.example'), 'utf8');

test('the permission files of every library this app mounts are listed, and exist', function() {
  ['@xeplr/factory', '@xeplr/workflow-api', '@xeplr/connections'].forEach(function(lib) {
    var dir = './node_modules/' + lib + '/migrations-auth';
    assert.ok(listed.indexOf(dir) !== -1, lib + ' is not in XEPLR_AUTH_MIGRATIONS');
    assert.ok(fs.existsSync(path.join(__dirname, '..', dir)), dir + ' does not exist');
  });
  assert.equal(listed[listed.length - 1], './migrations-auth', 'this app\'s own come last');
  assert.ok(example.indexOf('XEPLR_AUTH_MIGRATIONS=' + listed.join(',')) !== -1, 'production.env.example says the same');
});

test('the Slack designer\'s routes have their rows in @xeplr/factory\'s files', function() {
  var catalog = require('@xeplr/factory').catalog;
  var dir = path.join(__dirname, '..', 'node_modules/@xeplr/factory/migrations-auth');
  var sql = fs.readdirSync(dir).map(function(f) { return fs.readFileSync(path.join(dir, f), 'utf8'); }).join('\n');
  var designer = catalog.routes.filter(function(r) { return r.path.indexOf('/factory/slack/') === 0; });
  assert.ok(designer.length >= 7, 'the factory in node_modules serves the Slack designer (3.5 or later)');
  designer.forEach(function(r) {
    assert.ok(sql.indexOf("('" + r.label + "', '" + r.group + "')") !== -1, r.method + ' ' + r.path + ': no row "' + r.label + '" in ' + r.group);
  });
});

test('the rail\'s three items have their menu rows', function() {
  var sql = fs.readFileSync(path.join(__dirname, '..', 'migrations-auth', '0007_slack.sql'), 'utf8');
  ['Notifications', 'Designs', 'Calls'].forEach(function(name) {
    assert.match(sql, new RegExp("\\('" + name + "'\\)"), 'no menu row for ' + name);
  });
});
