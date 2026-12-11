// THE NOTIFIER, END TO END — real Postgres, the real screens and functions,
// the real workflow (this app's workflow.js, its own databases), a real HTTP
// sender, and a local server answering as Slack's Web API and
// hooks.slack.com do (never the real Slack).
//
//   a design saved (@xeplr/factory's designs) → a Slack bot and a webhook saved
//   (Settings → Connections) → a notification and its lines saved through the
//   forms (their beforeSave functions run) → a sender POSTs to the
//   notification's address (@xeplr/workflow-api) with its API key and secret →
//   the notifier's one workflow runs notify → each line's sender (slack) posts
//   the filled design (Slack blocks or plain text) where the line says; the
//   Calls list (the workflow's runs), "Send again" and the refusals behave.
//
// Its own databases, xeplr_slack_notifier_test_<pid>(_workflow, _jobs), made
// and dropped here. The login is the app's (development.env); skipped when
// Postgres is not there.
//
//   node --test test/

var { test, before, after } = require('node:test');
var assert = require('node:assert/strict');
var path = require('node:path');
var http = require('node:http');

require('dotenv').config({ path: path.join(__dirname, '..', 'development.env'), quiet: true });
var DB = 'xeplr_slack_notifier_test_' + process.pid;
process.env.DB_API = DB;
process.env.DB_WORKFLOW = DB + '_workflow';
process.env.DB_JOBS = DB + '_jobs';
process.env.AUTH_ACTIVATION_URL = 'http://notifier.example:19160/activate';

var knex, slackServer, slackBase, appServer, appBase, skip = null;
var posts = [];
var slackSays = null; // when set: what chat.postMessage answers
var ADMIN = { id: 'test-admin', roles: ['Super Admin'] };
var ACCESS = { roles: ['Super Admin'], apis: [] };

function fakeSlack(req, res) {
  var body = '';
  req.on('data', function(c) { body += c; });
  req.on('end', function() {
    var json = body ? JSON.parse(body) : {};
    if (req.url.indexOf('/services/') === 0) {
      posts.push(Object.assign({ webhook: req.url }, json));
      res.setHeader('content-type', 'text/plain');
      return res.end(json.text === '' ? 'no_text' : 'ok');
    }
    var method = req.url.replace(/^\//, '').replace(/\?.*$/, '');
    res.setHeader('content-type', 'application/json');
    if (req.headers.authorization !== 'Bearer xoxb-1-2-test') return res.end(JSON.stringify({ ok: false, error: 'invalid_auth' }));
    if (method === 'auth.test') return res.end(JSON.stringify({ ok: true, team: 'Acme', user: 'notifier' }));
    if (method === 'conversations.list') {
      return res.end(JSON.stringify({ ok: true, channels: [
        { id: 'C1', name: 'shipments', is_private: false }, { id: 'C2', name: 'ops-alerts', is_private: true }
      ], response_metadata: { next_cursor: '' } }));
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

// The notification's own key and secret (the secret from "New secret").
var keys = null;
function hook(body, headers) {
  return post('/api/workflow/public/hooks/' + notification.hookId, body, headers || (keys ? { 'x-api-key': keys.apiKey, 'x-api-secret': keys.secret } : {}));
}

// A call is answered once its run has started; Slack is posted to after.
async function finished(runId) {
  var Run = require('@xeplr/workflow-engine').db.model('WorkflowRun');
  for (var i = 0; i < 200; i++) {
    var run = await Run.query().findById(runId);
    if (run && (run.status === 'success' || run.status === 'failed')) return run;
    await new Promise(function(r) { setTimeout(r, 50); });
  }
  throw new Error('run ' + runId + ' never finished');
}

var DESIGN = {
  kind: 'xeplr-slack', version: 1, name: 'Shipment update', text: 'Order {{order_id}}: {{current_status}}', color: '#2eb67d',
  blocks: [
    { id: 'b1', type: 'header', props: { text: 'Order {{order_id}}' } },
    { id: 'b2', type: 'text', props: { text: '*{{current_status}}* — {{courier_name}} <script>' } }
  ]
};

var factory, connections, design, notification, lineAll, lineDelivered;

before(async function() {
  var db = require('@xeplr/db');
  try {
    var resolved = await db.resolveConfig('api', process.env.XEPLR_SLACK_NOTIFIER_CONNECTION);
    await db.ensureDatabaseFor(resolved, DB);
  } catch (err) {
    skip = 'no Postgres: ' + err.message;
    return;
  }
  db.registerApplication('xeplr-slack-notifier');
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

  slackServer = http.createServer(fakeSlack);
  await new Promise(function(r) { slackServer.listen(0, '127.0.0.1', r); });
  slackBase = 'http://127.0.0.1:' + slackServer.address().port;
  connections.types.get('slack').endpoint.api = slackBase;
  connections.types.get('slack').endpoint.webhooks = slackBase;

  // The app's own wiring: workflow and its clock in their own databases, the
  // notifier's workflow kept and its addresses known — as bin/www does.
  var express = require('express');
  var workflowRouter = await require('../workflow')(function(req, res, next) { next(); });
  await require('../lib/notifier').start();
  var app = express();
  app.use(express.json());
  app.use('/api/workflow', workflowRouter);
  appServer = http.createServer(app);
  await new Promise(function(r) { appServer.listen(0, '127.0.0.1', r); });
  appBase = 'http://127.0.0.1:' + appServer.address().port;
});

after(async function() {
  if (slackServer) { slackServer.closeAllConnections(); slackServer.close(); }
  if (appServer) { appServer.closeAllConnections(); appServer.close(); }
  if (skip) return;
  try { require('@xeplr/jobs').stopScheduler(); } catch (e) { /* not started */ }
  var conn = (await require('@xeplr/db').resolveConfig('api', process.env.XEPLR_SLACK_NOTIFIER_CONNECTION)).connection;
  try { require('@xeplr/jobs').stop(); } catch (e) { /* not started */ }
  await require('@xeplr/db').destroyAll().catch(function() {});
  var admin = require('knex')({ client: 'pg', connection: Object.assign({}, conn, { database: 'postgres' }) });
  for (var d of [DB, DB + '_workflow', DB + '_jobs']) await admin.raw('DROP DATABASE IF EXISTS ?? WITH (FORCE)', [d]);
  await admin.destroy();
});

test('the one workflow is kept: made and published at start, nothing changed at the next', async function(t) {
  if (skip) return t.skip(skip);
  var engine = require('@xeplr/workflow-engine');
  var w = await engine.db.model('Workflow').unscopedQuery().where({ key: 'slack-notifier', isActive: true }).first();
  assert.equal(w.status, 'published');
  var again = await engine.keepWorkflow(require('../lib/notifier').WORKFLOW);
  assert.equal(again.changed, false);
});

test('a notification gets an address nobody can guess, and keeps it', async function(t) {
  if (skip) return t.skip(skip);
  design = await factory.designs().save('slack', null, DESIGN, ADMIN);
  var records = factory.stores().records;
  notification = await records.save('notification_edit', { values: { name: '  Shiprocket   updates ', enabled: true, secret: '', hookId: 'chosen-by-the-browser' } }, ADMIN, ACCESS);
  assert.equal(notification.name, 'Shiprocket updates');
  assert.match(notification.hookId, /^[A-Za-z0-9_-]{24}$/);
  var again = await records.save('notification_edit', { id: notification.id, values: Object.assign({}, notification, { hookId: 'something-else' }) }, ADMIN, ACCESS);
  assert.equal(again.hookId, notification.hookId);

  var details = await factory.stores().functions.recordDetails('notification_edit', 'address', notification.id, false, ADMIN, ACCESS);
  assert.equal(details.sections[0].rows[0].text, 'http://notifier.example:19160/api/workflow/public/hooks/' + notification.hookId);
});

test('a notification has its own API key; "New secret" shows a secret once and keeps only its hash', async function(t) {
  if (skip) return t.skip(skip);
  var records = factory.stores().records;
  assert.match(notification.apiKey, /^hk_/);
  assert.match(notification.secretHash, /^[0-9a-f]{64}$/);
  // The form cannot choose them.
  var again = await records.save('notification_edit', { id: notification.id, values: Object.assign({}, notification, { apiKey: 'hk_mine', secretHash: 'a'.repeat(64) }) }, ADMIN, ACCESS);
  assert.equal(again.apiKey, notification.apiKey);
  assert.equal(again.secretHash, notification.secretHash);

  var pressed = await factory.stores().functions.press('notification_edit', 'newSecret', { id: notification.id }, ADMIN, ACCESS);
  var secret = pressed.message.split(': ').pop();
  assert.ok(secret.length >= 40, pressed.message);
  var row = await knex('notifications').where({ id: notification.id }).first();
  assert.equal(row.secretHash, require('@xeplr/workflow-engine').hooks.hashSecret(secret));
  assert.ok(!JSON.stringify(row).includes(secret), 'the secret itself is not kept');
  notification = Object.assign({}, notification, row);
  keys = { apiKey: row.apiKey, secret: secret };

  var details = await factory.stores().functions.recordDetails('notification_edit', 'address', notification.id, false, ADMIN, ACCESS);
  assert.equal(details.sections[0].rows[1].text, row.apiKey);
  assert.match(details.sections[0].rows[2].text, /X-Api-Key.*X-Api-Secret/);
});

test('a line finds its channel among the saved Slack connections\' channels, picked or typed', async function(t) {
  if (skip) return t.skip(skip);
  var records = factory.stores().records;
  var fns = factory.stores().functions;
  var line = { notificationId: notification.id, designId: design.id, channel: '#shipments', enabled: true };

  await assert.rejects(records.save('notification_line_edit', { values: line }, ADMIN, ACCESS), /Save a Slack connection first/);
  await connections.add({ label: 'Acme Slack', connectionType: 'slack', values: { postsWith: 'bot', token: 'xoxb-1-2-test' } }, ADMIN.id);
  connections.slackChannels._cache.clear();

  var suggested = await fns.suggest('notification_line_edit', 'channel', 'ops', ADMIN, ACCESS);
  assert.deepEqual(suggested.map(function(s) { return s.value; }), ['#ops-alerts']);
  assert.equal(suggested[0].fill.slackChannelId, 'C2');

  lineAll = await records.save('notification_line_edit', { values: line }, ADMIN, ACCESS);
  assert.equal(lineAll.slackChannelId, 'C1');
  assert.ok(lineAll.slackConnectionId);

  await assert.rejects(records.save('notification_line_edit', { values: Object.assign({}, line, { channel: 'nowhere' }) }, ADMIN, ACCESS), /can post to nowhere/);
  await assert.rejects(records.save('notification_line_edit', { values: Object.assign({}, line, { whenField: 'current_status', whenOp: 'eq', whenValue: '' }) }, ADMIN, ACCESS), /compared with/);

  lineDelivered = await records.save('notification_line_edit', { values: Object.assign({}, line, { channel: 'ops-alerts', whenField: 'current_status', whenOp: 'eq', whenValue: 'DELIVERED' }) }, ADMIN, ACCESS);
  assert.equal(lineDelivered.channel, '#ops-alerts');
  assert.equal(lineDelivered.slackChannelId, 'C2');
});

test('a sender\'s call reaches Slack, filled and escaped, only where "only when" holds', async function(t) {
  if (skip) return t.skip(skip);
  posts.length = 0;
  var r = await hook({ order_id: 'GA1025', current_status: 'IN TRANSIT', courier_name: 'Delhivery' });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  var run = await finished(r.body.dataArray[0].runId);
  assert.equal(run.status, 'success', JSON.stringify(run.error));
  assert.equal(posts.length, 1);
  assert.equal(posts[0].channel, 'C1');
  assert.equal(posts[0].text, 'Order GA1025: IN TRANSIT');
  var blocks = posts[0].attachments[0].blocks;
  assert.equal(posts[0].attachments[0].color, '#2eb67d');
  assert.equal(blocks[0].text.text, 'Order GA1025');
  assert.equal(blocks[1].text.text, '*IN TRANSIT* — Delhivery &lt;script&gt;');

  var list = await factory.stores().functions.rows('call_board', null, {}, ADMIN, ACCESS);
  assert.equal(list.rows[0].notificationName, 'Shiprocket updates');
  assert.equal(list.rows[0].linesText, '#shipments ✓ · #ops-alerts — skipped');
  assert.equal(list.rows[0].statusText, 'Sent');

  posts.length = 0;
  r = await hook({ order_id: 'GA1026', current_status: 'DELIVERED', courier_name: 'Bluedart' });
  run = await finished(r.body.dataArray[0].runId);
  assert.equal(run.status, 'success');
  assert.deepEqual(posts.map(function(p) { return p.channel; }).sort(), ['C1', 'C2']);
});

test('a line through a webhook posts to its address, with no token', async function(t) {
  if (skip) return t.skip(skip);
  var hookConn = await connections.add({ label: 'Ops hook', connectionType: 'slack', values: { postsWith: 'webhook', webhookUrl: 'https://hooks.slack.com/services/T1/B1/xyz' } }, ADMIN.id);
  connections.slackChannels._cache.clear();
  var records = factory.stores().records;
  var line = await records.save('notification_line_edit', { values: { notificationId: notification.id, designId: design.id, channel: 'Ops hook', enabled: true, whenField: 'current_status', whenOp: 'eq', whenValue: 'LOST' } }, ADMIN, ACCESS);
  assert.equal(line.slackConnectionId, hookConn.id);
  assert.equal(line.slackChannelId || '', '');

  posts.length = 0;
  var r = await hook({ order_id: 'GA1030', current_status: 'LOST', courier_name: 'X' });
  var run = await finished(r.body.dataArray[0].runId);
  assert.equal(run.status, 'success', JSON.stringify(run.error));
  assert.equal(posts.length, 2);
  var viaHook = posts.filter(function(p) { return p.webhook; });
  assert.equal(viaHook.length, 1);
  assert.equal(viaHook[0].webhook, '/services/T1/B1/xyz');
  assert.equal(viaHook[0].text, 'Order GA1030: LOST');
  await records.remove('notification_line_edit', line.id, ADMIN, ACCESS);
});

test('Slack refusing a line is on the call, and "Send again" sends it', async function(t) {
  if (skip) return t.skip(skip);
  slackSays = { ok: false, error: 'not_in_channel' };
  var r = await hook({ order_id: 'GA1027', current_status: 'RTO' });
  var run = await finished(r.body.dataArray[0].runId);
  slackSays = null;
  assert.equal(run.status, 'failed');

  var fns = factory.stores().functions;
  var list = await fns.rows('call_board', null, { filter: 'failed' }, ADMIN, ACCESS);
  assert.equal(list.counts.failed, 1);
  assert.equal(list.rows.length, 1);
  assert.equal(list.rows[0].statusText, 'Failed');
  assert.equal(list.rows[0].tone, 'danger');
  assert.match(list.rows[0].linesText, /#shipments ✗ The bot is not in that channel/);

  posts.length = 0;
  var pressed = await fns.press('call_board', 'resendCall', { id: run.id }, ADMIN, ACCESS);
  assert.equal(pressed.message, 'Sent again');
  var again = await finished(pressed.output.runId);
  assert.equal(again.status, 'success');
  assert.equal(posts.length, 1);
  assert.equal(posts[0].text, 'Order GA1027: RTO');

  var found = await fns.rows('call_board', null, { q: 'GA1026' }, ADMIN, ACCESS);
  assert.equal(found.rows.length, 1);
});

test('the wrong key or secret, a turned-off notification, an unknown address and a non-object are refused', async function(t) {
  if (skip) return t.skip(skip);
  var records = factory.stores().records;
  var none = await hook({ a: 1 }, {});
  assert.equal(none.status, 401);
  assert.match(none.body.message, /X-Api-Key and X-Api-Secret/);
  assert.equal((await hook({ a: 1 }, { 'x-api-key': keys.apiKey, 'x-api-secret': 'wrong!' })).status, 401);
  assert.equal((await hook({ a: 1 }, { 'x-api-key': 'hk_wrong', 'x-api-secret': keys.secret })).status, 401);
  var ok = await hook({ a: 1 });
  assert.equal(ok.status, 202);
  await finished(ok.body.dataArray[0].runId);
  assert.equal((await hook('[1,2]')).status, 400);
  assert.equal((await post('/api/workflow/public/hooks/not-a-hook-id-at-all-xyz', { a: 1 })).status, 404);

  notification = await records.save('notification_edit', { id: notification.id, values: Object.assign({}, notification, { enabled: false }) }, ADMIN, ACCESS);
  var off = await hook({ a: 1 });
  assert.equal(off.status, 403);
  assert.match(off.body.message, /turned off/);
});

test('a notification made before keys still takes its old X-Hook-Secret, until it gets a key', async function(t) {
  if (skip) return t.skip(skip);
  await knex('notifications').where({ id: notification.id }).update({ apiKey: null, secretHash: null, secret: 'old-s3cret', enabled: true });
  assert.equal((await hook({ a: 1 }, { 'x-hook-secret': 'wrong' })).status, 403);
  var ok = await hook({ a: 1 }, { 'x-hook-secret': 'old-s3cret' });
  assert.equal(ok.status, 202);
  await finished(ok.body.dataArray[0].runId);
  // Saving it gives it a key; the old secret then no longer opens it.
  var records = factory.stores().records;
  var saved = await records.save('notification_edit', { id: notification.id, values: Object.assign({}, notification, { enabled: true }) }, ADMIN, ACCESS);
  assert.match(saved.apiKey, /^hk_/);
  assert.equal((await hook({ a: 1 }, { 'x-hook-secret': 'old-s3cret' })).status, 401);
});

test('a text design goes by the slack sender, as plain words, escaped for Slack', async function(t) {
  if (skip) return t.skip(skip);
  var text = await factory.designs().save('text', null, { kind: 'xeplr-text', version: 1, name: 'Short note', text: 'Order {{order_id}} is {{current_status}} <b>' }, ADMIN);
  var records = factory.stores().records;
  var line = await records.save('notification_line_edit', { values: { notificationId: notification.id, designId: text.id, sender: 'slack', channel: '#shipments', enabled: true, whenField: 'current_status', whenOp: 'eq', whenValue: 'NOTE' } }, ADMIN, ACCESS);
  var row = await knex('notifications').where({ id: notification.id }).first();
  var pressed = await factory.stores().functions.press('notification_edit', 'newSecret', { id: notification.id }, ADMIN, ACCESS);
  keys = { apiKey: row.apiKey, secret: pressed.message.split(': ').pop() };

  posts.length = 0;
  var r = await hook({ order_id: 'GA2000', current_status: 'NOTE' });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  var run = await finished(r.body.dataArray[0].runId);
  assert.equal(run.status, 'success', JSON.stringify(run.error));
  var plain = posts.filter(function(p) { return !p.attachments; });
  assert.equal(plain.length, 1);
  assert.equal(plain[0].channel, 'C1');
  assert.equal(plain[0].text, 'Order GA2000 is NOTE &lt;b&gt;');

  var listed = await factory.stores().functions.rows('slack_design_board', 'textList', {}, ADMIN, ACCESS);
  assert.deepEqual(listed.rows.map(function(x) { return x.name; }), ['Short note']);
  await records.remove('notification_line_edit', line.id, ADMIN, ACCESS);
});

test('a design a line sends with cannot be deleted; an unused one can', async function(t) {
  if (skip) return t.skip(skip);
  var fns = factory.stores().functions;
  await assert.rejects(fns.press('slack_design_board', 'removeDesign', { id: design.id }, ADMIN, ACCESS), function(e) {
    return e.status === 422 && /^In use by Shiprocket updates → #shipments, Shiprocket updates → #ops-alerts\./.test(e.message);
  });
  var spare = await factory.designs().save('slack', null, Object.assign({}, DESIGN, { name: 'Spare' }), ADMIN);
  await fns.press('slack_design_board', 'removeDesign', { id: spare.id }, ADMIN, ACCESS);
  var listed = await fns.rows('slack_design_board', 'list', {}, ADMIN, ACCESS);
  assert.deepEqual(listed.rows.map(function(r) { return r.name; }), ['Shipment update']);
  assert.equal(listed.rows[0].usedByText, 'Shiprocket updates → #shipments, Shiprocket updates → #ops-alerts');
});
