// THE NOTIFIER — this app's whole part in sending. Everything else is a
// library's:
//
//   a sender POSTs   /api/workflow/public/hooks/<hookId>   (@xeplr/workflow-api)
//                    with X-Api-Key + X-Api-Secret (the notification's own)
//   the address      → hookSource() below: the notification with that hook id,
//                    its API key and the secret's hash, on/off, and its lines —
//                    each line's design (the WHOLE document, text or Slack),
//                    sender, connection, channel, only-when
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
  description: 'A call to a notification\'s address → its lines, each sent by its sender.',
  steps: [{
    stepKey: 'send',
    name: 'Send',
    actionName: 'notify',
    values: { data: '{trigger.body}', lines: '{trigger.data.lines}' }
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

/** One notification line, as notify's `lines` takes it. */
async function lineOf(line) {
  return {
    label: line.channel || null,
    design: await designOf(line.designId),
    sender: line.sender || 'slack',
    connectionInfoId: line.slackConnectionId,
    channel: line.slackChannelId || String(line.channel || '').replace(/^#/, ''),
    when: line.whenField ? [{ field: line.whenField, op: line.whenOp || 'eq', value: line.whenValue === null ? '' : line.whenValue }] : []
  };
}

/** What a hook id is, for the engine (registerHookSource). null: not one of ours. */
async function hookSource(hookId) {
  var knex = await db();
  if (!(await hasTable(knex, 'notifications'))) return null;
  var n = await knex('notifications').where({ hookId: String(hookId), isActive: true }).first();
  if (!n) return null;
  var lines = (await hasTable(knex, 'notification_lines'))
    ? await knex('notification_lines').where({ notificationId: n.id, isActive: true, enabled: true }).orderBy('recordCreatedDate')
    : [];
  // A notification with its own API key asks for X-Api-Key + X-Api-Secret;
  // one made before keys (no apiKey yet) still takes its old X-Hook-Secret.
  var caller = n.apiKey && n.secretHash
    ? { apiKey: n.apiKey, secretHash: n.secretHash }
    : { secret: n.secret || null };
  return Object.assign({
    workflowKey: KEY,
    enabled: Boolean(n.enabled),
    data: { notificationId: n.id, notificationName: n.name, lines: await Promise.all(lines.map(lineOf)) }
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
  engine.registerHookSource(hookSource);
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
    return { id: r.id, label: ((t.data && t.data.notificationName) || 'Call') + ' · ' + when(r.startedAt), payload: t.body };
  });
}

/** The notification lines that send with a design: "Shipping → #ops". */
async function usedBy(designId) {
  var knex = await db();
  if (!(await hasTable(knex, 'notification_lines'))) return [];
  var rows = await knex('notification_lines as l').leftJoin('notifications as n', 'n.id', 'l.notificationId')
    .where({ 'l.designId': String(designId), 'l.isActive': true }).select('n.name', 'l.channel');
  return rows.map(function(r) { return (r.name || 'A notification') + ' → ' + r.channel; });
}

/** A time as people here read it: "11 Dec, 12:08 pm". */
function when(at) {
  if (!at) return '';
  return new Intl.DateTimeFormat('en-IN', { timeZone: TIME_ZONE, day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(at));
}

module.exports = { KEY: KEY, TIME_ZONE: TIME_ZONE, WORKFLOW: WORKFLOW, start: start, hookSource: hookSource, newKeys: newKeys, newSecret: newSecret, hookAddress: hookAddress, recentCalls: recentCalls, usedBy: usedBy, when: when, newHookId: function() { return engine.hooks.newHookId(); } };
