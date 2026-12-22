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
var handed = []; // what the other system's API was sent (/ext/…)
var mails = []; // what the local SMTP server took
var slackSays = null; // when set: what chat.postMessage answers
var ADMIN = { id: 'test-admin', roles: ['Super Admin'] };
var ACCESS = { roles: ['Super Admin'], apis: [] };

function fakeSlack(req, res) {
  var body = '';
  req.on('data', function(c) { body += c; });
  req.on('end', function() {
    var json = body ? JSON.parse(body) : {};
    if (req.url.indexOf('/ext/') === 0) {
      handed.push({ method: req.method, path: req.url, auth: req.headers.authorization || null, body: json });
      res.setHeader('content-type', 'application/json');
      if (req.headers.authorization !== 'Bearer ext-token') { res.statusCode = 401; return res.end('{"error":"who are you"}'); }
      res.statusCode = 201;
      return res.end('{"ok":true}');
    }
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

// A real SMTP server on this machine: the email lines' mail lands here.
function smtpServer() {
  return new Promise(function(resolve) {
    var srv = require('node:net').createServer(function(socket) {
      var inData = false, buf = '';
      socket.write('220 test ESMTP\r\n');
      socket.on('data', function(chunk) {
        buf += String(chunk);
        var i;
        while ((i = buf.indexOf('\r\n')) !== -1) {
          var line = buf.slice(0, i); buf = buf.slice(i + 2);
          if (inData) { if (line === '.') { inData = false; socket.write('250 queued\r\n'); } else mails[mails.length - 1] += line + '\n'; continue; }
          if (/^(EHLO|HELO)/i.test(line)) socket.write('250-test\r\n250 OK\r\n');
          else if (/^DATA/i.test(line)) { inData = true; mails.push(''); socket.write('354 go on\r\n'); }
          else if (/^QUIT/i.test(line)) { socket.write('221 bye\r\n'); socket.end(); }
          else socket.write('250 OK\r\n');
        }
      });
    });
    srv.listen(0, '127.0.0.1', function() { resolve(srv); });
  });
}
var smtp = null;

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
  connections.configure({ types: ['slack', 'api', 'database'] });
  smtp = await smtpServer();
  require('@xeplr/utils/lib/email').configureEmail({ provider: 'smtp', smtp: { host: '127.0.0.1', port: smtp.address().port, secure: false, ignoreTLS: true, from: 'notifier@example.com' } });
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
  if (smtp) smtp.close();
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
  assert.equal(details.sections[0].rows[2].text, row.apiKey);
  assert.match(details.sections[0].rows[3].text, /X-Api-Key.*X-Api-Secret/);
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

test('the address carries up to four ids (mtId1–mtId4), in its path or query: designs and only-when read them, the call keeps them', async function(t) {
  if (skip) return t.skip(skip);
  var text = await factory.designs().save('text', null, { kind: 'xeplr-text', version: 1, name: 'For a store', text: '{{mtId1}} / {{mtId2}}: order {{order_id}}' }, ADMIN);
  var records = factory.stores().records;
  var line = await records.save('notification_line_edit', { values: { notificationId: notification.id, designId: text.id, sender: 'slack', channel: '#shipments', enabled: true, whenField: 'mtId2', whenOp: 'eq', whenValue: 'store-7' } }, ADMIN, ACCESS);
  var headers = { 'x-api-key': keys.apiKey, 'x-api-secret': keys.secret };
  var at = '/api/workflow/public/hooks/' + notification.hookId;

  posts.length = 0;
  var r = await post(at + '/acme?mtId2=store-7', { order_id: 'GA3000', current_status: 'IDS' }, headers);
  assert.equal(r.status, 202, JSON.stringify(r.body));
  var run = await finished(r.body.dataArray[0].runId);
  assert.equal(run.status, 'success', JSON.stringify(run.error));
  var plain = posts.filter(function(p) { return !p.attachments; });
  assert.deepEqual(plain.map(function(p) { return p.text; }), ['acme / store-7: order GA3000']);

  posts.length = 0;
  r = await post(at + '/acme/store-8', { order_id: 'GA3001', current_status: 'IDS' }, headers);
  run = await finished(r.body.dataArray[0].runId);
  assert.equal(posts.filter(function(p) { return !p.attachments; }).length, 0, 'only when mtId2 is store-7');

  var last = await require('../lib/notifier').lastCallOf(notification.id);
  assert.deepEqual([last.payload.order_id, last.payload.mtId1, last.payload.mtId2], ['GA3001', 'acme', 'store-8'], 'an action\'s values hold the address\'s ids');
  var samples = await require('../lib/notifier').recentCalls(1);
  assert.equal(samples[0].payload.mtId1, 'acme', 'and so do the designer\'s samples');
  assert.equal((await post(at + '/a%20b', { a: 1 }, headers)).status, 400);
  var details = await factory.stores().functions.recordDetails('notification_edit', 'address', notification.id, false, ADMIN, ACCESS);
  assert.match(details.sections[0].rows[1].text, /\/<mtId1>\/<mtId2>\/… or \?mtId1=…&mtId2=…/);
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

test('one call, several actions: Slack, an email and another system\'s API, each only when it holds', async function(t) {
  if (skip) return t.skip(skip);
  var records = factory.stores().records;
  var fns = factory.stores().functions;
  var words = await factory.designs().save('text', null, { kind: 'xeplr-text', version: 1, name: 'Customer note', text: 'Order {{order_id}} is {{current_status}}.' }, ADMIN);
  var when = { whenField: 'current_status', whenOp: 'eq', whenValue: 'OUT FOR DELIVERY' };

  // An email line: addresses or {{values}}, each once; a text design only.
  var email = { notificationId: notification.id, designId: words.id, sendTo: '{{customer.email}}, ops@acme.com; ops@acme.com', subject: 'Order {{order_id}}', enabled: true };
  await assert.rejects(records.save('notification_email_edit', { values: Object.assign({}, email, { sendTo: 'ops@, {{customer.email}}' }) }, ADMIN, ACCESS), /Not an email address: ops@/);
  await assert.rejects(records.save('notification_email_edit', { values: Object.assign({}, email, { subject: '  ' }) }, ADMIN, ACCESS), /Give it a subject/);
  await assert.rejects(records.save('notification_email_edit', { values: Object.assign({}, email, { designId: design.id }) }, ADMIN, ACCESS), /Choose a text design/);
  var emailLine = await records.save('notification_email_edit', { values: Object.assign({}, email, when) }, ADMIN, ACCESS);
  assert.equal(emailLine.sendTo, '{{customer.email}}, ops@acme.com');
  var offered = await fns.suggest('notification_email_edit', 'sendTo', 'ops@acme.com, ', ADMIN, ACCESS);
  assert.ok(offered.some(function(o) { return o.value === 'ops@acme.com, ops@acme.com' && o.sub === 'Used in another email'; }), JSON.stringify(offered));

  // An API call line: a saved API connection picked by its name.
  var call = { notificationId: notification.id, connection: 'Orders API', method: 'POST', path: 'orders/{{order_id}}/events', sendWhat: 'received', enabled: true };
  await assert.rejects(records.save('notification_api_call_edit', { values: call }, ADMIN, ACCESS), /Save an API connection first/);
  await connections.add({ label: 'Orders API', connectionType: 'api', values: { baseUrl: slackBase + '/ext', 'auth.type': 'bearer', 'auth.token': 'ext-token' } }, ADMIN.id);
  var apis = await fns.suggest('notification_api_call_edit', 'connection', 'orders', ADMIN, ACCESS);
  assert.deepEqual(apis.map(function(a) { return a.value; }), ['Orders API']);
  assert.ok(apis[0].fill.apiConnectionId);
  assert.ok(!JSON.stringify(apis).includes('ext-token'), 'no login in a suggestion');
  await assert.rejects(records.save('notification_api_call_edit', { values: Object.assign({}, call, { connection: 'Nobody' }) }, ADMIN, ACCESS), /No saved API connection is called "Nobody"/);
  await assert.rejects(records.save('notification_api_call_edit', { values: Object.assign({}, call, { sendWhat: 'message' }) }, ADMIN, ACCESS), /Choose the design whose words are sent/);
  await assert.rejects(records.save('notification_api_call_edit', { values: Object.assign({}, call, { path: 'https://elsewhere.example/x' }) }, ADMIN, ACCESS), /Only the part after/);
  var callLine = await records.save('notification_api_call_edit', { values: Object.assign({}, call, when) }, ADMIN, ACCESS);
  assert.equal(callLine.apiConnectionId, apis[0].fill.apiConnectionId);
  assert.equal(callLine.path, '/orders/{{order_id}}/events');

  posts.length = 0; handed.length = 0; mails.length = 0;
  var r = await hook({ order_id: 'GA3000', current_status: 'OUT FOR DELIVERY', courier_name: 'Delhivery', customer: { email: 'asha@example.com' } });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  var run = await finished(r.body.dataArray[0].runId);
  assert.equal(run.status, 'success', JSON.stringify(run.error));

  assert.deepEqual(posts.map(function(p) { return p.channel; }), ['C1'], 'the Slack line with no "only when"');
  assert.equal(mails.length, 1);
  assert.match(mails[0], /^To: asha@example\.com, ops@acme\.com$/m);
  assert.match(mails[0], /^Subject: Order GA3000$/m);
  assert.match(mails[0], /Order GA3000 is OUT FOR DELIVERY\./);
  assert.equal(handed.length, 1);
  assert.deepEqual([handed[0].method, handed[0].path, handed[0].auth], ['POST', '/ext/orders/GA3000/events', 'Bearer ext-token']);
  assert.equal(handed[0].body.customer.email, 'asha@example.com', 'the call, as it came');

  var list = await fns.rows('call_board', null, { q: 'GA3000' }, ADMIN, ACCESS);
  assert.equal(list.rows[0].linesText, '#shipments ✓ · #ops-alerts — skipped · Email: {{customer.email}}, ops@acme.com ✓ · Orders API: POST /orders/{{order_id}}/events ✓');

  // Another status: neither the email nor the call.
  handed.length = 0; mails.length = 0;
  r = await hook({ order_id: 'GA3001', current_status: 'IN TRANSIT' });
  assert.equal((await finished(r.body.dataArray[0].runId)).status, 'success');
  assert.deepEqual([handed.length, mails.length], [0, 0]);

  // The design is in use by both lines, so it cannot be deleted.
  await assert.rejects(fns.press('slack_design_board', 'removeTextDesign', { id: words.id }, ADMIN, ACCESS), function(e) {
    return e.status === 422 && /email \{\{customer\.email\}\}, ops@acme\.com/.test(e.message);
  });
});

test('an action line: the whole call goes to an action of this app\'s, which writes it to a database table', async function(t) {
  if (skip) return t.skip(skip);
  var records = factory.stores().records;
  var fns = factory.stores().functions;
  var line = { notificationId: notification.id, action: 'Save shipment updates', enabled: true };

  // No actions yet: the form says where one is made.
  await assert.rejects(records.save('notification_action_edit', { values: line }, ADMIN, ACCESS), /There are no actions yet: choose ＋ New action to make one/);

  // The app's action decides: here, one row per call in a table of its own.
  await knex.schema.createTable('shipment_events_test', function(tb) { tb.increments('id'); tb.string('awb'); tb.string('status'); tb.jsonb('scans'); });
  t.after(function() { return knex.schema.dropTableIfExists('shipment_events_test'); });
  var { register } = require('@xeplr/actions');
  register({ name: 'save-shipment-event', label: 'Save shipment updates', event: 'call', description: 'Keeps each courier update.',
    execute: async function(ctx) {
      if (!ctx.data.awb) throw new Error('The call has no AWB');
      var q = knex('shipment_events_test').insert({ awb: ctx.data.awb, status: ctx.data.current_status, scans: JSON.stringify(ctx.data.scans || []) }).returning('id');
      if (ctx.signal) ctx.signal.addEventListener('abort', function() { q.cancel && q.cancel(); }, { once: true });
      var ids = await q.timeout(10000, { cancel: true });
      return { saved: ids.length };
    } });

  // The Action dropdown lists every action at once; a form published before it still sends the name typed.
  var choices = await fns.fieldOptions('notification_action_edit', 'actionName', ADMIN, ACCESS);
  assert.deepEqual(choices, [{ id: 'save-shipment-event', name: 'Save shipment updates — Keeps each courier update.' }]);
  await assert.rejects(records.save('notification_action_edit', { values: Object.assign({}, line, { action: 'Nobody' }) }, ADMIN, ACCESS), /Choose one of the actions/);
  await assert.rejects(records.save('notification_action_edit', { values: { notificationId: notification.id, actionName: 'saved:999', enabled: true } }, ADMIN, ACCESS), /Choose one of the actions/);
  var saved = await records.save('notification_action_edit', { values: Object.assign({}, line, { action: ' save shipment updates ', whenField: 'current_status', whenOp: 'neq', whenValue: 'IN TRANSIT' }) }, ADMIN, ACCESS);
  assert.deepEqual([saved.action, saved.actionName], ['Save shipment updates', 'save-shipment-event']);

  var body = { order_id: 'GA4000', awb: 'AWB-77', current_status: 'DELIVERED', scans: [{ at: '2026-12-20T10:00:00Z', where: 'Pune' }] };
  var r = await hook(body);
  assert.equal(r.status, 202, JSON.stringify(r.body));
  var run = await finished(r.body.dataArray[0].runId);
  assert.equal(run.status, 'success', JSON.stringify(run.error));
  assert.deepEqual(await knex('shipment_events_test').select('awb', 'status', 'scans'), [{ awb: 'AWB-77', status: 'DELIVERED', scans: body.scans }]);
  var list = await fns.rows('call_board', null, { q: 'GA4000' }, ADMIN, ACCESS);
  assert.match(list.rows[0].linesText, /Action: Save shipment updates ✓/);

  // Only when: an IN TRANSIT call is not written. The action refusing fails its line only.
  r = await hook({ order_id: 'GA4001', awb: 'AWB-78', current_status: 'IN TRANSIT' });
  assert.equal((await finished(r.body.dataArray[0].runId)).status, 'success');
  r = await hook({ order_id: 'GA4002', current_status: 'DELIVERED' });
  run = await finished(r.body.dataArray[0].runId);
  assert.equal(run.status, 'failed');
  list = await fns.rows('call_board', null, { q: 'GA4002' }, ADMIN, ACCESS);
  assert.equal(list.rows[0].statusText, 'Partly sent', 'the other lines still went');
  assert.match(list.rows[0].linesText, /Action: Save shipment updates ✗ The call has no AWB/);
  assert.equal(await knex('shipment_events_test').count('* as n').first().then(function(x) { return Number(x.n); }), 1);
});

test('the Actions page: "Save to a database" made in the app — connection, table, columns — and a notification runs it', async function(t) {
  if (skip) return t.skip(skip);
  var records = factory.stores().records;
  var fns = factory.stores().functions;
  var login = await require('@xeplr/db').resolveConfig('api', process.env.XEPLR_SLACK_NOTIFIER_CONNECTION);
  await knex.schema.createTable('courier_updates_test', function(tb) {
    tb.increments('id'); tb.string('awb'); tb.string('status'); tb.string('city'); tb.timestamp('received_at', { useTz: true });
  });
  t.after(function() { return knex.schema.dropTableIfExists('courier_updates_test'); });
  var ops = await connections.add({ label: 'Ops DB', connectionType: 'database',
    values: { dbType: 'postgres', host: login.host || 'localhost', port: Number(login.port) || 5432, user: login.user, password: login.password || '', database: DB } }, ADMIN.id);

  // The form's choices: the saved database connections; that one's tables; a table's columns.
  var conns = await fns.fieldOptions('call_action_edit', 'connectionInfoId', ADMIN, ACCESS);
  assert.deepEqual(conns.map(function(c) { return c.name; }), ['Ops DB']);
  assert.equal(conns[0].id, ops.id);
  var tables = await fns.fieldOptions('call_action_edit', 'tableName', ADMIN, ACCESS, { values: JSON.stringify({ connectionInfoId: ops.id, name: 'not given on' }) });
  assert.ok(tables.some(function(x) { return x.id === 'courier_updates_test'; }), JSON.stringify(tables));
  assert.ok(!tables.some(function(x) { return /^__xeplr/.test(x.id); }));
  var cols = await fns.fieldOptions('call_action_edit', 'keyColumn', ADMIN, ACCESS, { values: { connectionInfoId: ops.id, tableName: 'courier_updates_test' } });
  assert.deepEqual(cols.map(function(c) { return c.id; }), ['id', 'awb', 'status', 'city', 'received_at']);
  await assert.rejects(fns.fieldOptions('call_action_edit', 'tableName', ADMIN, ACCESS, { values: { connectionInfoId: 'nobody' } }), /Choose one of the saved database connections/);

  // An action belongs to a notification and takes ITS calls: one comes first.
  // (The line before this test's — its table is gone — is turned off.)
  await knex('notification_actions').where({ actionName: 'save-shipment-event' }).update({ enabled: false });
  var first = await hook({ order_id: 'GA4999', awb: 'AWB-499', current_status: 'BOOKED', scans: [{ where: 'Pune' }] });
  await finished(first.body.dataArray[0].runId);

  // Saved: its notification, the connection a saved one, a real table, a key when each call updates, an example that is JSON.
  var action = { name: '  Save   courier updates ', kind: 'database', notificationId: notification.id, connectionInfoId: ops.id, tableName: 'courier_updates_test', eachCall: 'update' };
  await assert.rejects(records.save('call_action_edit', { values: Object.assign({}, action, { notificationId: null }) }, ADMIN, ACCESS), /Choose the notification whose calls it saves/);
  await assert.rejects(records.save('call_action_edit', { values: Object.assign({}, action, { connectionInfoId: 'nobody' }) }, ADMIN, ACCESS), /Choose one of the saved database connections/);
  await assert.rejects(records.save('call_action_edit', { values: Object.assign({}, action, { tableName: 'nobody_here' }) }, ADMIN, ACCESS), /There is no table "nobody_here" in that database/);
  await assert.rejects(records.save('call_action_edit', { values: action }, ADMIN, ACCESS), /Choose the key column/);
  await assert.rejects(records.save('call_action_edit', { values: Object.assign({}, action, { keyColumn: 'colour' }) }, ADMIN, ACCESS), /no column "colour"/);
  await assert.rejects(records.save('call_action_edit', { values: Object.assign({}, action, { keyColumn: 'awb', sample: '{ not json' }) }, ADMIN, ACCESS), /The example call must be JSON/);
  await assert.rejects(records.save('call_action_edit', { values: Object.assign({}, action, { keyColumn: 'awb', sample: '[1, 2]' }) }, ADMIN, ACCESS), /The example call must be JSON — an object/);
  var saved = await records.save('call_action_edit', { values: Object.assign({}, action, { keyColumn: 'awb' }) }, ADMIN, ACCESS);
  assert.equal(saved.name, 'Save courier updates');
  assert.equal(Number((await knex('call_action_columns').where({ callActionId: String(saved.id) }).count('* as n').first()).n), 0, 'saving fills in no columns by itself');

  // Its columns: from ITS notification's latest call, saying which; never one twice; the rest named.
  var filled = await fns.press('call_action_edit', 'fillColumns', { id: saved.id }, ADMIN, ACCESS);
  assert.match(filled.message, /^From Shiprocket updates's call at .+: added 1: awb ← {{awb}}\. Fill in by hand, or leave out: id, status, city, received_at\.$/);
  var again = await fns.press('call_action_edit', 'fillColumns', { id: saved.id }, ADMIN, ACCESS);
  assert.match(again.message, /: no other column's name is in it\. Fill in by hand, or leave out: id, status, city, received_at\.$/, 'a column given is not added twice');
  var colOptions = await fns.fieldOptions('call_action_column_edit', 'columnName', ADMIN, ACCESS, { values: { callActionId: saved.id } });
  assert.deepEqual(colOptions.map(function(c) { return c.id; }), ['id', 'awb', 'status', 'city', 'received_at']);
  var values = await fns.fieldOptions('call_action_column_edit', 'value', ADMIN, ACCESS, { values: { callActionId: saved.id } });
  assert.deepEqual(values.slice(0, 3).map(function(v) { return v.id; }), ['$received', '$newId', '$newId.courier_updates_test']);
  assert.ok(values.some(function(v) { return v.id === 'scans.0.where' && v.name === 'scans.0.where — e.g. Pune'; }), JSON.stringify(values));
  assert.deepEqual(values.slice(3).map(function(v) { return v.id; }).sort(), ['awb', 'current_status', 'order_id', 'scans.0.where'], 'only what its own call holds');
  await assert.rejects(records.save('call_action_column_edit', { values: { callActionId: saved.id, columnName: 'awb', value: 'AWB-{{$newId}}' } }, ADMIN, ACCESS), /The key column cannot take a new id/);
  // A column's value is words with {{values}}: joined, fixed, or one value.
  var column = function(c, w) { return { values: { callActionId: saved.id, columnName: c, value: w } }; };
  await assert.rejects(records.save('call_action_column_edit', column('AWB', '{{awb}}'), ADMIN, ACCESS), /The column "AWB" is already given/);
  await assert.rejects(records.save('call_action_column_edit', column('status', '  '), ADMIN, ACCESS), /Say what goes in it/);
  var status = await records.save('call_action_column_edit', column('status', '{{current_status}} at {{scans.0.where}}'), ADMIN, ACCESS);
  assert.deepEqual([status.value, status.valueFrom], ['{{current_status}} at {{scans.0.where}}', '']);
  await records.save('call_action_column_edit', column('city', 'CheckOutDrop'), ADMIN, ACCESS);
  // A form from before words sends the one value alone.
  var received = await records.save('call_action_column_edit', { values: { callActionId: saved.id, columnName: 'received_at', valueFrom: 'When the call came' } }, ADMIN, ACCESS);
  assert.deepEqual([received.value, received.valueFrom], ['{{$received}}', '$received']);

  // Try it: the row its call would make, saying which call; nothing written.
  var tried = await fns.press('call_action_edit', 'tryLastCall', { id: saved.id }, ADMIN, ACCESS);
  assert.match(tried.message, /^With Shiprocket updates's call at .+: awb = AWB-499 · status = BOOKED at Pune · city = CheckOutDrop · received_at = .+\. Nothing was written\.$/);
  assert.equal(Number((await knex('courier_updates_test').count('* as n').first()).n), 0);

  // No call yet: it says so, and an example pasted on the action stands in — never another notification's calls.
  var quiet = await records.save('notification_edit', { values: { name: 'Quiet one', enabled: true } }, ADMIN, ACCESS);
  var other = await records.save('call_action_edit', { values: { name: 'Quiet saver', kind: 'database', notificationId: quiet.id, connectionInfoId: ops.id, tableName: 'courier_updates_test', eachCall: 'add' } }, ADMIN, ACCESS);
  var none = await fns.press('call_action_edit', 'fillColumns', { id: other.id }, ADMIN, ACCESS);
  assert.equal(none.message, 'No call yet: "Quiet one" has not received one. Give the other system its address and let it send one (Calls keeps it), or paste an example call on the action.');
  assert.match((await fns.press('call_action_edit', 'tryLastCall', { id: other.id }, ADMIN, ACCESS)).message, /^Add the columns first/);
  var bare = await fns.fieldOptions('call_action_column_edit', 'value', ADMIN, ACCESS, { values: { callActionId: other.id } });
  assert.deepEqual(bare.map(function(v) { return v.id; }), ['$received', '$newId', '$newId.courier_updates_test'], 'nothing from other notifications\' calls');
  await records.save('call_action_edit', { id: other.id, values: Object.assign({}, other, { sample: '{ "awb": "AWB-X", "city": "Goa" }' }) }, ADMIN, ACCESS);
  var pasted = await fns.press('call_action_edit', 'fillColumns', { id: other.id }, ADMIN, ACCESS);
  assert.match(pasted.message, /^From the example call pasted on the action: added 2: awb ← {{awb}}, city ← {{city}}\./);
  assert.match((await fns.press('call_action_edit', 'tryLastCall', { id: other.id }, ADMIN, ACCESS)).message, /^With the example call pasted on the action: awb = AWB-X · city = Goa\. Nothing was written\.$/);

  // A notification's action line offers only the actions that take ITS calls.
  var choices = await fns.fieldOptions('notification_action_edit', 'actionName', ADMIN, ACCESS, { values: { notificationId: notification.id } });
  assert.deepEqual(choices.map(function(c) { return [c.id, c.name]; }), [['saved:' + saved.id, 'Save courier updates — Save to a database · courier_updates_test'], ['save-shipment-event', 'Save shipment updates — Keeps each courier update.']]);
  var quietChoices = await fns.fieldOptions('notification_action_edit', 'actionName', ADMIN, ACCESS, { values: { notificationId: quiet.id } });
  assert.deepEqual(quietChoices.map(function(c) { return c.id; }), ['saved:' + other.id, 'save-shipment-event']);
  await assert.rejects(records.save('notification_action_edit', { values: { notificationId: quiet.id, actionName: 'saved:' + saved.id, enabled: true } }, ADMIN, ACCESS), /Choose one of the actions/);
  await records.remove('call_action_edit', other.id, ADMIN, ACCESS);
  await records.remove('notification_edit', quiet.id, ADMIN, ACCESS);
  var line = await records.save('notification_action_edit', { values: { notificationId: notification.id, actionName: 'saved:' + saved.id, enabled: true } }, ADMIN, ACCESS);
  assert.deepEqual([line.action, line.actionName], ['Save courier updates', 'saved:' + saved.id]);

  var r = await hook({ order_id: 'GA5000', awb: 'AWB-500', current_status: 'BOOKED', scans: [{ where: 'Pune' }] });
  var run = await finished(r.body.dataArray[0].runId);
  assert.equal(run.status, 'success', JSON.stringify(run.error));
  r = await hook({ order_id: 'GA5000', awb: 'AWB-500', current_status: 'DELIVERED', scans: [{ where: 'Mumbai' }] });
  assert.equal((await finished(r.body.dataArray[0].runId)).status, 'success');
  var rows = await knex('courier_updates_test').select('awb', 'status', 'city', 'received_at');
  assert.deepEqual(rows.map(function(x) { return [x.awb, x.status, x.city]; }), [['AWB-500', 'DELIVERED at Mumbai', 'CheckOutDrop']], 'one row, updated by its awb');
  assert.ok(Math.abs(new Date(rows[0].received_at).getTime() - Date.now()) < 120000, 'when the call came');
  var list = await fns.rows('call_board', null, { q: 'GA5000' }, ADMIN, ACCESS);
  assert.match(list.rows[0].linesText, /Action: Save courier updates ✓/);

  // An action made before actions belonged to a notification gets, at start, the one whose line runs it.
  // And a column saved before words gets its one value as words.
  await knex('call_actions').where({ id: saved.id }).update({ notificationId: null });
  await knex('call_action_columns').where({ id: received.id }).update({ value: null });
  await require('../lib/notifier').start();
  assert.equal(String((await knex('call_actions').where({ id: saved.id }).first()).notificationId), String(notification.id));
  assert.equal((await knex('call_action_columns').where({ id: received.id }).first()).value, '{{$received}}');

  // While a notification runs it, it cannot be deleted.
  await assert.rejects(records.remove('call_action_edit', saved.id, ADMIN, ACCESS), /Runs on "Shiprocket updates" — take it off the notification first/);
});

test('Home: each notification with what its lines do, its last call, and what needs looking at', async function(t) {
  if (skip) return t.skip(skip);
  var records = factory.stores().records;
  var fns = factory.stores().functions;
  var empty = await records.save('notification_edit', { values: { name: 'Nothing yet', enabled: true } }, ADMIN, ACCESS);
  var off = await records.save('notification_edit', { values: { name: 'Switched off', enabled: false } }, ADMIN, ACCESS);
  var home = await fns.rows('home_board', 'notifications', {}, ADMIN, ACCESS);
  var by = {};
  home.rows.forEach(function(r) { by[r.name] = r; });

  var ship = by['Shiprocket updates'];
  assert.ok(ship, JSON.stringify(home.rows.map(function(r) { return r.name; })));
  assert.match(ship.linesText, /Slack → #shipments/);
  assert.match(ship.linesText, /Email → /);
  assert.match(ship.linesText, /Action → Save courier updates/);
  assert.match(ship.linesText, /Action → Save shipment updates \(off\)/, 'a line turned off says so');
  assert.match(ship.lastText, /\d+ today$/, 'its last call, and how many came today');
  assert.deepEqual([ship.statusText, ship.tone, ship.link], ['Working', 'success', '/notifications/' + notification.id]);
  assert.equal(home.rows[0].name, 'Shiprocket updates', 'the one called last comes first');

  assert.deepEqual([by['Nothing yet'].statusText, by['Nothing yet'].tone, by['Nothing yet'].lastText], ['No lines yet', 'warning', 'No calls yet']);
  assert.equal(by['Nothing yet'].linesText, 'No lines yet: open it and add one');
  assert.deepEqual([by['Switched off'].statusText, by['Switched off'].tone], ['Off', 'muted']);

  // A line whose design is gone is named; searching narrows the list.
  var line = await records.save('notification_line_edit', { values: { notificationId: empty.id, designId: 'gone-design', channel: '#ops', sender: 'slack', enabled: true } }, ADMIN, ACCESS).catch(function(e) { return { failed: e.message }; });
  if (!line.failed) {
    var again = await fns.rows('home_board', 'notifications', { q: 'nothing' }, ADMIN, ACCESS);
    assert.deepEqual(again.rows.map(function(r) { return r.name; }), ['Nothing yet']);
    assert.deepEqual([again.rows[0].statusText, again.rows[0].tone], ['Look: a Slack line\'s design was deleted', 'danger']);
  }
  await records.remove('notification_edit', empty.id, ADMIN, ACCESS).catch(function() {});
  await records.remove('notification_edit', off.id, ADMIN, ACCESS).catch(function() {});
});

test('an order and its items: a row for each item, one id shared by the call\'s actions', async function(t) {
  if (skip) return t.skip(skip);
  var records = factory.stores().records;
  var fns = factory.stores().functions;
  var login = await require('@xeplr/db').resolveConfig('api', process.env.XEPLR_SLACK_NOTIFIER_CONNECTION);
  await knex.schema.createTable('order_rows_test', function(tb) {
    tb.increments('id'); tb.string('ref', 25); tb.string('kind'); tb.string('sku'); tb.integer('qty');
  });
  t.after(function() { return knex.schema.dropTableIfExists('order_rows_test'); });
  var db = await connections.add({ label: 'Orders DB', connectionType: 'database',
    values: { dbType: 'postgres', host: login.host || 'localhost', port: Number(login.port) || 5432, user: login.user, password: login.password || '', database: DB } }, ADMIN.id);
  var orders = await records.save('notification_edit', { values: { name: 'Shop orders', enabled: true } }, ADMIN, ACCESS);
  var secret = (await fns.press('notification_edit', 'newSecret', { id: orders.id }, ADMIN, ACCESS)).message.split(': ').pop();
  orders = await knex('notifications').where({ id: orders.id }).first();
  var send = function(body) { return post('/api/workflow/public/hooks/' + orders.hookId, body, { 'x-api-key': orders.apiKey, 'x-api-secret': secret }); };
  var sample = JSON.stringify({ order_id: 'S-1', lines: [{ sku: 'A-1', qty: 2 }, { sku: 'B-2', qty: 1 }] });

  // The lists its call holds; the item's values and the shared ids offered.
  // Asked with the notification alone (a dropdown waits for every value it depends on).
  var opts = function() { return fns.fieldOptions('call_action_edit', 'itemsFrom', ADMIN, ACCESS, { values: { notificationId: orders.id } }); };
  assert.deepEqual(await opts(), [], 'no call and no example yet');
  var base = { kind: 'database', notificationId: orders.id, connectionInfoId: db.id, tableName: 'order_rows_test', sample: sample };
  await assert.rejects(records.save('call_action_edit', { values: Object.assign({ name: 'No', eachCall: 'update', keyColumn: 'ref', itemsFrom: 'lines' }, base) }, ADMIN, ACCESS), /A row for each item is added/);
  var order = await records.save('call_action_edit', { values: Object.assign({ name: 'Save order', eachCall: 'add' }, base) }, ADMIN, ACCESS);
  assert.deepEqual((await opts()).map(function(l) { return [l.id, l.name]; }), [['lines', 'lines — 2 items in the example call pasted on the action']], 'an example on one of its actions');
  var items = await records.save('call_action_edit', { values: Object.assign({ name: 'Save items', eachCall: 'add', itemsFrom: 'lines' }, base) }, ADMIN, ACCESS);
  var words = await fns.fieldOptions('call_action_column_edit', 'value', ADMIN, ACCESS, { values: { callActionId: items.id } });
  var ids = words.map(function(w) { return w.id; });
  assert.deepEqual(ids.slice(0, 3), ['$received', '$newId', '$newId.order_rows_test']);
  assert.ok(ids.indexOf('item.sku') !== -1 && ids.indexOf('item.qty') !== -1 && ids.indexOf('order_id') !== -1, JSON.stringify(ids));
  assert.match(words[2].name, /^One new id for the whole call — the same in "Save order"/);
  var col = function(a, c, w) { return records.save('call_action_column_edit', { values: { callActionId: a.id, columnName: c, value: w } }, ADMIN, ACCESS); };
  await col(order, 'ref', '{{$newId.order}}');
  await col(order, 'kind', 'order {{order_id}}');
  // {{item.…}} on an action with no Items from: refused, naming the list to pick — never a column that is always blank.
  await assert.rejects(col(order, 'sku', '{{item.sku}}'), /no Items from — set Items from to "lines"/);
  // One saved before this rule: Try it says why it is blank.
  await knex('call_action_columns').insert({ id: 'zz-item-col', callActionId: String(order.id), columnName: 'sku', value: '{{item.sku}}', isActive: true, mtId1: '*', recordCreatedDate: new Date(), recordModifiedDate: new Date() });
  var blank = await fns.press('call_action_edit', 'tryLastCall', { id: order.id }, ADMIN, ACCESS);
  assert.match(blank.message, /sku is blank: \{\{item\.…\}\} is each item of a list, and the action has no Items from — set Items from to "lines"/);
  await knex('call_action_columns').where({ id: 'zz-item-col' }).del();
  var filled = await fns.press('call_action_edit', 'fillColumns', { id: items.id }, ADMIN, ACCESS);
  assert.match(filled.message, /added 2: sku ← \{\{item\.sku\}\}, qty ← \{\{item\.qty\}\}\./, 'the item\'s own values by name');
  await col(items, 'ref', '{{$newId.order}}');
  var tried = await fns.press('call_action_edit', 'tryLastCall', { id: items.id }, ADMIN, ACCESS);
  assert.equal(tried.message, 'With the example call pasted on the action: 2 rows, one for each item in lines — (1) sku = A-1 · qty = 2 · ref = (a new id, when the row is added); (2) sku = B-2 · qty = 1 · ref = (a new id, when the row is added). Nothing was written.');

  // A call: the order row and a row per item, all with the order's one id.
  for (var a of [order, items]) await records.save('notification_action_edit', { values: { notificationId: orders.id, actionName: 'saved:' + a.id, enabled: true } }, ADMIN, ACCESS);
  var r = await send({ order_id: 'S-9', lines: [{ sku: 'C-3', qty: 4 }, { sku: 'D-4', qty: 5 }, { sku: 'E-5', qty: 6 }] });
  var run = await finished(r.body.dataArray[0].runId);
  assert.equal(run.status, 'success', JSON.stringify(run.error));
  assert.match((await opts())[0].name, /^lines — 3 items in Shop orders's call at /, 'the real call once there is one');
  var rows = await knex('order_rows_test').orderBy('id');
  assert.deepEqual(rows.map(function(x) { return [x.kind, x.sku, x.qty]; }), [['order S-9', null, null], [null, 'C-3', 4], [null, 'D-4', 5], [null, 'E-5', 6]]);
  assert.match(rows[0].ref, /^[0-9a-f]{24}$/);
  assert.ok(rows.every(function(x) { return x.ref === rows[0].ref; }), 'one id for the whole call');
  var tried2 = await fns.press('call_action_edit', 'tryLastCall', { id: items.id }, ADMIN, ACCESS);
  assert.match(tried2.message, /^With Shop orders's call at .+: 3 rows, one for each item in lines — \(1\) .+; \(2\) .+; \(3\) .+\. Nothing was written\.$/);
  await knex('notifications').where({ id: orders.id }).update({ enabled: false });
});
