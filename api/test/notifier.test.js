// THE NOTIFIER, END TO END — real Postgres, the real screens and functions,
// a real HTTP sender, and a local server answering as Slack's Web API (never
// the real Slack).
//
//   a design saved → a Slack bot saved (Settings → Connections) → a
//   notification and its lines saved through the forms (their beforeSave
//   functions run) → a sender POSTs to the notification's address → Slack
//   gets the filled message in the line's channel; the call is logged; the
//   Calls list, "Send again" and the refusals behave.
//
// Its own database, xeplr_slack_notifier_test_<pid>, made and dropped here.
// The login is the app's (development.env); skipped when Postgres is not there.
//
//   node --test test/

var { test, before, after } = require('node:test');
var assert = require('node:assert/strict');
var path = require('node:path');
var http = require('node:http');

require('dotenv').config({ path: path.join(__dirname, '..', 'development.env'), quiet: true });
var DB = 'xeplr_slack_notifier_test_' + process.pid;
process.env.DB_API = DB;
process.env.AUTH_ACTIVATION_URL = 'http://notifier.example:19160/activate';

var knex, slackServer, appServer, appBase, skip = null;
var posts = [];
var slackSays = null; // when set: what chat.postMessage answers
var ADMIN = { id: 'test-admin', roles: ['Super Admin'] };
var ACCESS = { roles: ['Super Admin'], apis: [] };

function fakeSlack(req, res) {
  var body = '';
  req.on('data', function(c) { body += c; });
  req.on('end', function() {
    var method = req.url.replace(/^\//, '');
    var json = body ? JSON.parse(body) : {};
    res.setHeader('content-type', 'application/json');
    if (req.headers.authorization !== 'Bearer xoxb-1-2-test') return res.end(JSON.stringify({ ok: false, error: 'invalid_auth' }));
    if (method === 'auth.test') return res.end(JSON.stringify({ ok: true, team: 'Acme', user: 'notifier' }));
    if (method === 'conversations.list') {
      return res.end(JSON.stringify({ ok: true, channels: [
        { id: 'C1', name: 'shipments', is_private: false }, { id: 'C2', name: 'ops-alerts', is_private: true }
      ] }));
    }
    if (method === 'chat.postMessage') {
      if (slackSays) return res.end(JSON.stringify(slackSays));
      posts.push(json);
      return res.end(JSON.stringify({ ok: true, channel: json.channel, ts: '1700000000.' + posts.length }));
    }
    res.end(JSON.stringify({ ok: false, error: 'unknown_method' }));
  });
}

function post(pathname, body, headers) {
  return fetch(appBase + pathname, { method: 'POST', headers: Object.assign({ 'content-type': 'application/json' }, headers || {}), body: typeof body === 'string' ? body : JSON.stringify(body) })
    .then(async function(r) { return { status: r.status, body: await r.json() }; });
}

// A call's lines go to Slack after the answer: wait for its row to finish.
async function finished(callId) {
  for (var i = 0; i < 100; i++) {
    var row = await knex('notification_calls').where({ id: callId }).first();
    if (row && row.finishedAt) return row;
    await new Promise(function(r) { setTimeout(r, 50); });
  }
  throw new Error('call ' + callId + ' never finished');
}

var DESIGN = {
  kind: 'xeplr-slack', version: 1, id: 'draft', name: 'Shipment update', text: 'Order {{order_id}}: {{current_status}}', color: '#2eb67d',
  blocks: [
    { id: 'b1', type: 'header', props: { text: 'Order {{order_id}}' } },
    { id: 'b2', type: 'text', props: { text: '*{{current_status}}* — {{courier_name}} <script>' } }
  ]
};

var factory, notifier, connections, design, notification, lineAll, lineDelivered;

before(async function() {
  var db = require('@xeplr/db');
  try {
    var resolved = await db.resolveConfig('api', process.env.XEPLR_SLACK_NOTIFIER_CONNECTION);
    await db.ensureDatabaseFor(resolved, DB);
  } catch (err) {
    skip = 'no Postgres: ' + err.message;
    return;
  }
  factory = require('@xeplr/factory');
  connections = require('@xeplr/connections');
  await db.sqlMigrator.up({
    db: DB, dir: factory.migrationsDir,
    extDir: [connections.migrationsDir, path.join(__dirname, '..', 'migrations')], connectionName: 'api'
  });
  knex = await require('../db/setup');
  connections.configure({ types: ['slack'] });
  require('../functions');
  var screens = require('../screens');
  await factory.init({ knex: knex, models: screens.models });
  await factory.publishScreens(screens.documents);
  notifier = require('../lib/notifier');

  slackServer = http.createServer(fakeSlack);
  await new Promise(function(r) { slackServer.listen(0, '127.0.0.1', r); });
  connections.types.get('slack').endpoint.api = 'http://127.0.0.1:' + slackServer.address().port;

  // The sender's side: the real hook route, on its own port.
  var express = require('express');
  var app = express();
  app.use(express.json());
  app.use('/api/hooks', require('../routes/hooks'));
  appServer = http.createServer(app);
  await new Promise(function(r) { appServer.listen(0, '127.0.0.1', r); });
  appBase = 'http://127.0.0.1:' + appServer.address().port;
});

after(async function() {
  if (slackServer) slackServer.close();
  if (appServer) appServer.close();
  if (knex) await knex.destroy();
  if (skip) return;
  var admin = require('knex')({ client: 'pg', connection: Object.assign({}, (await require('@xeplr/db').resolveConfig('api', process.env.XEPLR_SLACK_NOTIFIER_CONNECTION)).connection, { database: 'postgres' }) });
  await admin.raw('DROP DATABASE IF EXISTS ' + DB + ' WITH (FORCE)');
  await admin.destroy();
});

test('a design is saved, and one Slack would refuse is not', async function(t) {
  if (skip) return t.skip(skip);
  design = await notifier.saveDesign(null, DESIGN, ADMIN);
  assert.equal(design.name, 'Shipment update');
  assert.equal(design.document.id, design.id);
  await assert.rejects(notifier.saveDesign(null, Object.assign({}, DESIGN, { blocks: [{ id: 'x', type: 'header', props: { text: '' } }] })), function(e) { return e.status === 400; });
  await assert.rejects(notifier.saveDesign(null, { kind: 'xeplr-email' }), /not a Slack message design/);
});

test('a notification gets an address nobody can guess, and keeps it', async function(t) {
  if (skip) return t.skip(skip);
  var records = factory.stores().records;
  notification = await records.save('notification_edit', { values: { name: '  Shiprocket   updates ', enabled: true, secret: '', hookId: 'chosen-by-the-browser' } }, ADMIN, ACCESS);
  assert.equal(notification.name, 'Shiprocket updates');
  assert.match(notification.hookId, /^[A-Za-z0-9_-]{24}$/);
  var again = await records.save('notification_edit', { id: notification.id, values: Object.assign({}, notification, { hookId: 'something-else' }) }, ADMIN, ACCESS);
  assert.equal(again.hookId, notification.hookId);

  var details = await factory.stores().functions.recordDetails('notification_edit', 'address', notification.id, false, ADMIN, ACCESS);
  assert.equal(details.sections[0].rows[0].text, 'http://notifier.example:19160/api/hooks/' + notification.hookId);
});

test('a line finds its channel among the bots\' channels, picked or typed', async function(t) {
  if (skip) return t.skip(skip);
  var records = factory.stores().records;
  var fns = factory.stores().functions;
  var line = { notificationId: notification.id, designId: design.id, channel: '#shipments', enabled: true };

  await assert.rejects(records.save('notification_line_edit', { values: line }, ADMIN, ACCESS), /Save a Slack bot first/);
  await connections.add({ label: 'Acme Slack', connectionType: 'slack', values: { token: 'xoxb-1-2-test' } }, ADMIN.id);

  var suggested = await fns.suggest('notification_line_edit', 'channel', 'ops', ADMIN, ACCESS);
  assert.deepEqual(suggested.map(function(s) { return s.value; }), ['#ops-alerts']);
  assert.equal(suggested[0].fill.channelId, 'C2');

  lineAll = await records.save('notification_line_edit', { values: line }, ADMIN, ACCESS);
  assert.equal(lineAll.channelId, 'C1');
  assert.ok(lineAll.connectionId);

  await assert.rejects(records.save('notification_line_edit', { values: Object.assign({}, line, { channel: 'nowhere' }) }, ADMIN, ACCESS), /can see #nowhere/);
  await assert.rejects(records.save('notification_line_edit', { values: Object.assign({}, line, { whenField: 'current_status', whenOp: 'eq', whenValue: '' }) }, ADMIN, ACCESS), /compared with/);

  lineDelivered = await records.save('notification_line_edit', { values: Object.assign({}, line, { channel: 'ops-alerts', whenField: 'current_status', whenOp: 'eq', whenValue: 'DELIVERED' }) }, ADMIN, ACCESS);
  assert.equal(lineDelivered.channel, '#ops-alerts');
  assert.equal(lineDelivered.channelId, 'C2');
});

test('a sender\'s call reaches Slack, filled and escaped, only where "only when" holds', async function(t) {
  if (skip) return t.skip(skip);
  posts.length = 0;
  var r = await post('/api/hooks/' + notification.hookId, { order_id: 'GA1025', current_status: 'IN TRANSIT', courier_name: 'Delhivery' });
  assert.equal(r.status, 202);
  var call = await finished(r.body.call);
  assert.equal(call.status, 'sent');
  assert.equal(posts.length, 1);
  assert.equal(posts[0].channel, 'C1');
  assert.equal(posts[0].text, 'Order GA1025: IN TRANSIT');
  var blocks = posts[0].attachments[0].blocks;
  assert.equal(posts[0].attachments[0].color, '#2eb67d');
  assert.equal(blocks[0].text.text, 'Order GA1025');
  assert.equal(blocks[1].text.text, '*IN TRANSIT* — Delhivery &lt;script&gt;');
  var skipped = call.lines.filter(function(l) { return l.skipped; });
  assert.equal(skipped.length, 1);

  posts.length = 0;
  r = await post('/api/hooks/' + notification.hookId, { order_id: 'GA1026', current_status: 'DELIVERED', courier_name: 'Bluedart' });
  call = await finished(r.body.call);
  assert.equal(call.status, 'sent');
  assert.deepEqual(posts.map(function(p) { return p.channel; }).sort(), ['C1', 'C2']);
});

test('Slack refusing a line is written on the call, and "Send again" sends it', async function(t) {
  if (skip) return t.skip(skip);
  slackSays = { ok: false, error: 'not_in_channel' };
  var r = await post('/api/hooks/' + notification.hookId, { order_id: 'GA1027', current_status: 'RTO' });
  var call = await finished(r.body.call);
  slackSays = null;
  assert.equal(call.status, 'failed');
  assert.match(call.error, /#shipments: The bot is not in that channel/);

  posts.length = 0;
  var pressed = await factory.stores().functions.press('call_board', 'resendCall', { id: call.id }, ADMIN, ACCESS);
  assert.match(JSON.stringify(pressed), /Sent/);
  assert.equal(posts.length, 1);
  assert.equal(posts[0].text, 'Order GA1027: RTO');

  var list = await factory.stores().functions.rows('call_board', null, { filter: 'failed' }, ADMIN, ACCESS);
  assert.equal(list.counts.failed, 1);
  assert.equal(list.rows.length, 1);
  assert.equal(list.rows[0].statusText, 'Failed');
  var all = await factory.stores().functions.rows('call_board', null, { q: 'GA1026' }, ADMIN, ACCESS);
  assert.equal(all.rows.length, 1);
});

test('the wrong secret, a turned-off notification, an unknown address and a non-object are refused', async function(t) {
  if (skip) return t.skip(skip);
  var records = factory.stores().records;
  await records.save('notification_edit', { id: notification.id, values: Object.assign({}, notification, { secret: 's3cret' }) }, ADMIN, ACCESS);
  assert.equal((await post('/api/hooks/' + notification.hookId, { a: 1 })).status, 403);
  assert.equal((await post('/api/hooks/' + notification.hookId, { a: 1 }, { 'x-notifier-secret': 'wrong!' })).status, 403);
  var ok = await post('/api/hooks/' + notification.hookId, { a: 1 }, { 'x-notifier-secret': 's3cret' });
  assert.equal(ok.status, 202);
  await finished(ok.body.call);
  assert.equal((await post('/api/hooks/' + notification.hookId, '[1,2]', { 'x-notifier-secret': 's3cret' })).status, 400);
  assert.equal((await post('/api/hooks/not-a-hook-id-at-all-xyz', { a: 1 })).status, 404);

  await records.save('notification_edit', { id: notification.id, values: Object.assign({}, notification, { secret: 's3cret', enabled: false }) }, ADMIN, ACCESS);
  var off = await post('/api/hooks/' + notification.hookId, { a: 1 }, { 'x-notifier-secret': 's3cret' });
  assert.equal(off.status, 403);
  assert.match(off.body.message, /turned off/);
  var refused = await knex('notification_calls').where({ status: 'refused' }).count('* as n').first();
  assert.equal(Number(refused.n), 4);
});

test('a design a line sends with cannot be deleted; an unused one can', async function(t) {
  if (skip) return t.skip(skip);
  var fns = factory.stores().functions;
  await assert.rejects(fns.press('slack_design_board', 'removeDesign', { id: design.id }, ADMIN, ACCESS), function(e) {
    return e.status === 422 && e.message === '2 lines of 1 notification send with this design. Choose another design on them first.';
  });
  var spare = await notifier.saveDesign(null, Object.assign({}, DESIGN, { name: 'Spare' }), ADMIN);
  await fns.press('slack_design_board', 'removeDesign', { id: spare.id }, ADMIN, ACCESS);
  var listed = await fns.rows('slack_design_board', null, {}, ADMIN, ACCESS);
  assert.deepEqual(listed.rows.map(function(r) { return r.name; }), ['Shipment update']);
  assert.equal(listed.rows[0].usedByText, '2 lines');
});
