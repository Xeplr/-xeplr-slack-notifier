// THE NOTIFIER — this app's whole part in sending. Everything else is a
// library's:
//
//   a sender POSTs   /api/workflow/public/hooks/<hookId>   (@xeplr/workflow-api)
//                    with X-Api-Key + X-Api-Secret (the notification's own)
//   the address      → hookSource() below: the notification with that hook id,
//                    its API key and the secret's hash, on/off, and its lines —
//                    Slack lines, emails, API calls and actions (four forms, one list):
//                    each line's design (the WHOLE document, text or Slack),
//                    sender, where it goes, only-when
//   the run          the one workflow below (keepWorkflow): one step,
//                    notify (@xeplr/actions), given what was posted and the
//                    lines — it checks each line's only-when, fills the
//                    design, hands it to the line's sender, and says what each
//                    line did
//   the calls        are that workflow's runs (functions/slack.js: runsList)
//   the designs      @xeplr/factory's factory_designs (store + the designers' routes)
//
// Notifications and their lines are forms (screens/), in this app's database.

var engine = require('@xeplr/workflow-engine');
var factory = require('@xeplr/factory');

var KEY = 'slack-notifier';
// The business's zone, for every time a person reads here.
var TIME_ZONE = 'Asia/Kolkata';

var WORKFLOW = {
  key: KEY,
  name: 'Notifier',
  description: 'A call to a notification\'s address → its lines (Slack, email, API calls, actions), each sent by its sender.',
  steps: [{
    stepKey: 'send',
    name: 'Send',
    actionName: 'notify',
    // mt: the ids the address carried (mtId1–mtId4, workflow-engine 5.7) —
    // read beside the call's values as mtId1…mtId4 (@xeplr/actions notify).
    values: { data: '{trigger.body}', lines: '{trigger.data.lines}', mt: '{trigger.mt}' }
  }]
};

function db() {
  return require('../db/setup');
}

async function hasTable(knex, name) {
  return knex.schema.hasTable(name);
}

// The kinds a line's design can be; the designs table knows which one it is.
var KINDS = ['text', 'slack'];

/** A design by id, whichever kind it is. null: not there (deleted). */
async function designOf(id) {
  if (!id) return null;
  for (var i = 0; i < KINDS.length; i++) {
    var d = await factory.designs().get(KINDS[i], id).catch(function() { return null; });
    if (d) return d.document;
  }
  return null;
}

function whenRules(row) {
  return row.whenField ? [{ field: row.whenField, op: row.whenOp || 'eq', value: row.whenValue === null ? '' : row.whenValue }] : [];
}

/** One Slack line, as notify's `lines` takes it. */
async function lineOf(line) {
  return {
    label: line.channel || null,
    design: await designOf(line.designId),
    sender: line.sender || 'slack',
    connectionInfoId: line.slackConnectionId,
    channel: line.slackChannelId || String(line.channel || '').replace(/^#/, ''),
    when: whenRules(line)
  };
}

/** One email line: the `email` sender (@xeplr/actions) sends it through this app's own mail service. */
async function emailOf(row) {
  return { label: 'Email: ' + row.sendTo, design: await designOf(row.designId), sender: 'email', to: row.sendTo, subject: row.subject, when: whenRules(row) };
}

// A line's actionName for an action saved on the Actions page (call_actions),
// not one written in code: "saved:<id>".
var SAVED = 'saved:';

/**
 * One action line. An action saved on the Actions page (actionName
 * "saved:<id>") becomes its sender's line — "Save to a database": the
 * `database` sender with the action's connection, table, key and columns.
 * Any other is an action written for calls (functions/calls.js), handed the
 * whole call by the `action` sender.
 */
async function actionOf(row) {
  var name = String(row.actionName || '');
  if (name.indexOf(SAVED) === 0) return savedActionLine(name.slice(SAVED.length), row);
  return { label: 'Action: ' + (row.action || row.actionName), sender: 'action', actionName: row.actionName, when: whenRules(row) };
}

/** A saved action as a notify line. One deleted since still runs — and fails, saying it has no connection — so the call log shows it. */
async function savedActionLine(id, row) {
  var a = await savedAction(id);
  if (!a) return { label: 'Action: ' + (row.action || 'a saved action') + ' (deleted)', sender: 'database', when: whenRules(row) };
  return {
    label: 'Action: ' + a.name,
    sender: 'database',
    connectionInfoId: a.connectionInfoId,
    table: a.tableName,
    each: a.eachCall || 'add',
    key: a.keyColumn || '',
    items: a.itemsFrom || '',
    columns: a.columns.map(columnOf),
    when: whenRules(row)
  };
}

/**
 * A saved column as the database sender takes it: its words with {{values}}
 * (`value`), or — saved before words — its one value of the call (`valueFrom`).
 */
function columnOf(c) {
  return { column: c.columnName, value: c.value ? c.value : c.valueFrom ? '{{' + c.valueFrom + '}}' : '' };
}

/** A saved action (call_actions) with its columns in the order made; null: not there, or deleted. */
async function savedAction(id) {
  var knex = await db();
  if (!id || !(await hasTable(knex, 'call_actions'))) return null;
  var a = await knex('call_actions').where({ id: String(id), isActive: true }).first();
  if (!a) return null;
  a.columns = (await hasTable(knex, 'call_action_columns'))
    ? await knex('call_action_columns').where({ callActionId: a.id, isActive: true }).orderBy('recordCreatedDate')
    : [];
  return a;
}

/** One API call line: the `api` sender hands the call on through the saved API connection. */
async function callOf(row) {
  var out = { label: (row.connection || 'API') + ': ' + (row.method || 'POST') + ' ' + (row.path || '/'), sender: 'api', connectionInfoId: row.apiConnectionId,
    method: row.method || 'POST', path: row.path || '', send: row.sendWhat || 'received', when: whenRules(row) };
  if (row.designId) out.design = await designOf(row.designId);
  return out;
}

// Each kind of line: its table, and how a row becomes a notify line. All of a
// notification's enabled lines run on every accepted call, in the order made.
var LINE_TABLES = [['notification_lines', lineOf], ['notification_emails', emailOf], ['notification_api_calls', callOf], ['notification_actions', actionOf]];

/** Every enabled line of a notification, whichever kind, in the order they were made. */
async function linesOf(knex, notificationId) {
  var all = [];
  for (var i = 0; i < LINE_TABLES.length; i++) {
    if (!(await hasTable(knex, LINE_TABLES[i][0]))) continue;
    var rows = await knex(LINE_TABLES[i][0]).where({ notificationId: notificationId, isActive: true, enabled: true }).orderBy('recordCreatedDate');
    rows.forEach(function(r) { all.push({ at: new Date(r.recordCreatedDate || 0).getTime(), row: r, make: LINE_TABLES[i][1] }); });
  }
  all.sort(function(a, b) { return a.at - b.at; });
  return Promise.all(all.map(function(x) { return x.make(x.row); }));
}

/** What a hook id is, for the engine (registerHookSource). null: not one of ours. */
async function hookSource(hookId) {
  var knex = await db();
  if (!(await hasTable(knex, 'notifications'))) return null;
  var n = await knex('notifications').where({ hookId: String(hookId), isActive: true }).first();
  if (!n) return null;
  // A notification with its own API key asks for X-Api-Key + X-Api-Secret;
  // one made before keys (no apiKey yet) still takes its old X-Hook-Secret.
  var caller = n.apiKey && n.secretHash
    ? { apiKey: n.apiKey, secretHash: n.secretHash }
    : { secret: n.secret || null };
  return Object.assign({
    workflowKey: KEY,
    enabled: Boolean(n.enabled),
    data: { notificationId: n.id, notificationName: n.name, lines: await linesOf(knex, n.id) }
  }, caller);
}

/** A new API key, and a secret with its hash: the secret is shown once, only the hash is kept. */
function newKeys() {
  var secret = engine.hooks.newApiSecret();
  return { apiKey: engine.hooks.newApiKey(), secret: secret, secretHash: engine.hooks.hashSecret(secret) };
}

/** A new secret for a key already given. */
function newSecret() {
  var secret = engine.hooks.newApiSecret();
  return { secret: secret, secretHash: engine.hooks.hashSecret(secret) };
}

/** At start, after workflow is up: the workflow kept as described, and the addresses known. */
async function start() {
  await engine.keepWorkflow(WORKFLOW);
  // Lines made before senders were chosen were Slack's: say so.
  var knex = await db();
  if (await hasTable(knex, 'notification_lines') && await knex.schema.hasColumn('notification_lines', 'sender')) {
    await knex('notification_lines').whereNull('sender').update({ sender: 'slack' });
  }
  // Actions made before they belonged to a notification: the notification
  // whose line runs them (the first such line). One no line runs stays
  // without, and its form asks which.
  if (await hasTable(knex, 'call_actions') && await knex.schema.hasColumn('call_actions', 'notificationId') && await hasTable(knex, 'notification_actions')) {
    var loose = await knex('call_actions').whereNull('notificationId').select('id');
    for (var i = 0; i < loose.length; i++) {
      var line = await knex('notification_actions').where({ actionName: SAVED + loose[i].id, isActive: true }).orderBy('recordCreatedDate').first();
      if (line) await knex('call_actions').where({ id: loose[i].id }).update({ notificationId: line.notificationId });
    }
  }
  // Columns saved before a column took words: their one value, as words.
  if (await hasTable(knex, 'call_action_columns') && await knex.schema.hasColumn('call_action_columns', 'value')) {
    var bare = await knex('call_action_columns').whereNull('value').whereNotNull('valueFrom').select('id', 'valueFrom');
    for (var j = 0; j < bare.length; j++) await knex('call_action_columns').where({ id: bare[j].id }).update({ value: '{{' + bare[j].valueFrom + '}}' });
  }
  engine.registerHookSource(hookSource);
}

/**
 * What a call holds as the lines read it: what was posted, with the ids its
 * address carried (mtId1–mtId4) beside it — the address wins, as in
 * @xeplr/actions notify. The designer's samples, an action's values.
 */
function withAddressIds(body, mt) {
  var out = Object.assign({}, body || {});
  if (mt && typeof mt === 'object') Object.keys(mt).forEach(function(k) { if (/^mtId[1-4]$/.test(k)) out[k] = mt[k]; });
  return out;
}

/** Where senders post, as people reach this app (the UI's address passes /api through). */
function hookAddress(hookId) {
  var origin = '';
  try { origin = new URL(process.env.AUTH_ACTIVATION_URL).origin; } catch (e) { origin = ''; }
  return origin + '/api/workflow/public/hooks/' + hookId;
}

/** What senders really posted, newest first — the designer's samples and the only-when suggestions. */
async function recentCalls(limit) {
  var w = await engine.db.model('Workflow').unscopedQuery().where({ key: KEY, isActive: true }).first();
  if (!w) return [];
  var runs = await engine.db.model('WorkflowRun').query().where({ workflowId: w.id })
    .whereRaw("\"triggerData\"->>'kind' = 'hook'").orderBy('startedAt', 'desc').limit(Math.min(Number(limit) || 20, 100));
  return runs.map(function(r) {
    var t = r.triggerData || {};
    return { id: r.id, label: ((t.data && t.data.notificationName) || 'Call') + ' · ' + when(r.startedAt), payload: withAddressIds(t.body, t.mt) };
  });
}

/**
 * One notification's latest call: { payload, at, label } — what its sender
 * really posted (with the ids its address carried, withAddressIds), the only place an action's values may come from (or null:
 * none has come yet).
 */
async function lastCallOf(notificationId) {
  if (!notificationId) return null;
  var w = await engine.db.model('Workflow').unscopedQuery().where({ key: KEY, isActive: true }).first();
  if (!w) return null;
  var r = await engine.db.model('WorkflowRun').query().where({ workflowId: w.id })
    .whereRaw("\"triggerData\"->>'kind' = 'hook'")
    .whereRaw("\"triggerData\"->'data'->>'notificationId' = ?", [String(notificationId)])
    .orderBy('startedAt', 'desc').first().timeout(10000, { cancel: true });
  if (!r) return null;
  var t = r.triggerData || {};
  return { payload: withAddressIds(t.body, t.mt), at: r.startedAt, label: ((t.data && t.data.notificationName) || 'Call') + '\'s call at ' + when(r.startedAt) };
}

/**
 * Each notification's latest call: Map notificationId → { at, status, today }
 * (status of the latest run; today = how many came since midnight here).
 * One query over the runs, grouped, limited in time in the database.
 */
async function lastCalls() {
  var w = await engine.db.model('Workflow').unscopedQuery().where({ key: KEY, isActive: true }).first();
  if (!w) return new Map();
  var q = engine.db.model('WorkflowRun').query();
  var knex = engine.db.conn();
  var raw = function(sql, bindings) { return knex.raw(sql, bindings || []); };
  var nid = "\"triggerData\"->'data'->>'notificationId'";
  var rows = await q.where({ workflowId: w.id }).whereRaw("\"triggerData\"->>'kind' = 'hook'")
    .select(raw(nid + ' AS nid'), raw('MAX("startedAt") AS last'),
      // Today is the app's own day (TIME_ZONE), worked out by Postgres.
      raw('COUNT(*) FILTER (WHERE "startedAt" >= date_trunc(\'day\', now() AT TIME ZONE ?) AT TIME ZONE ?) AS today', [TIME_ZONE, TIME_ZONE]),
      raw('(ARRAY_AGG(status ORDER BY "startedAt" DESC))[1] AS status'))
    .groupByRaw(nid).timeout(10000, { cancel: true });
  var out = new Map();
  rows.forEach(function(r) { if (r.nid) out.set(String(r.nid), { at: r.last, status: r.status, today: Number(r.today) || 0 }); });
  return out;
}

/**
 * Every value senders posted — recent calls and the designs' samples: Map
 * path → an example value. `items: true` also gives a list's first item's
 * values as paths (`scans.0.at`) — what a column of a saved row can take.
 */
async function postedPaths(opts) {
  var items = Boolean(opts && opts.items);
  var m = await import('@xeplr/ui-factory/model');
  var seen = new Map();
  function take(payload) { pathsInto(m, payload, items, seen); }
  (await recentCalls(20)).forEach(function(c) { take(c.payload); });
  var designs = factory.designs();
  var kinds = ['text', 'slack'];
  for (var k = 0; k < kinds.length; k++) {
    var all = await designs.list(kinds[k]);
    for (var i = 0; i < all.length; i++) take(((await designs.get(kinds[k], all[i].id)).document || {}).sample);
  }
  return seen;
}

/** A call's paths into `seen` (Map path → an example value); `items`: a list's first item as scans.0.at. */
function pathsInto(m, payload, items, seen) {
  if (!payload || typeof payload !== 'object') return seen;
  m.samplePaths(payload).forEach(function(p) {
    if (p.list) return;
    var path = items && p.of ? p.of + '.0.' + p.path.replace(/^item\./, '') : p.path;
    if (!seen.has(path)) seen.set(path, p.value);
  });
  return seen;
}

/** ONE call's values as paths (a list's first item as scans.0.at): Map path → its value. */
async function callPaths(payload) {
  return pathsInto(await import('@xeplr/ui-factory/model'), payload, true, new Map());
}

/** The notification lines that send with a design: "Shipping → #ops". */
async function usedBy(designId) {
  var knex = await db();
  var out = [];
  var where = { 'l.designId': String(designId), 'l.isActive': true };
  if (await hasTable(knex, 'notification_lines')) {
    (await knex('notification_lines as l').leftJoin('notifications as n', 'n.id', 'l.notificationId').where(where).select('n.name', 'l.channel'))
      .forEach(function(r) { out.push((r.name || 'A notification') + ' → ' + r.channel); });
  }
  if (await hasTable(knex, 'notification_emails')) {
    (await knex('notification_emails as l').leftJoin('notifications as n', 'n.id', 'l.notificationId').where(where).select('n.name', 'l.sendTo'))
      .forEach(function(r) { out.push((r.name || 'A notification') + ' → email ' + r.sendTo); });
  }
  if (await hasTable(knex, 'notification_api_calls')) {
    (await knex('notification_api_calls as l').leftJoin('notifications as n', 'n.id', 'l.notificationId').where(where).select('n.name', 'l.connection'))
      .forEach(function(r) { out.push((r.name || 'A notification') + ' → API ' + r.connection); });
  }
  return out;
}

/** A time as people here read it: "11 Dec, 12:08 pm". */
function when(at) {
  if (!at) return '';
  return new Intl.DateTimeFormat('en-IN', { timeZone: TIME_ZONE, day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(at));
}

module.exports = { columnOf: columnOf, withAddressIds: withAddressIds, KEY: KEY, TIME_ZONE: TIME_ZONE, WORKFLOW: WORKFLOW, start: start, hookSource: hookSource, newKeys: newKeys, newSecret: newSecret, hookAddress: hookAddress, recentCalls: recentCalls, lastCalls: lastCalls, lastCallOf: lastCallOf, callPaths: callPaths, postedPaths: postedPaths, savedAction: savedAction, SAVED: SAVED, usedBy: usedBy, when: when, newHookId: function() { return engine.hooks.newHookId(); } };
