// THE NOTIFIER — what happens to a call a sender makes, and the reads the
// screens and the designer need.
//
//   a sender POSTs  /api/hooks/<hookId>          (routes/hooks.js, public)
//     receive()   finds the notification by its hook id, checks it is on and
//                 the secret matches, logs the call (notification_calls) and
//                 answers at once — Slack is posted to after the answer
//     deliver()   each enabled line of it: its "only when" (slackWhen), its
//                 design filled with what was posted (fillSlack), posted with
//                 the line's Slack bot (@xeplr/utils slack, over the saved
//                 connection) — then the call's row says what each line did
//
// The design document and its filling are @xeplr/ui-factory's Slack model,
// the same code the designer's preview runs, so what the preview shows is
// what Slack is sent. It is an ES module, loaded once with import().
//
// Tables: slack_designs and notification_calls (migrations/0003_slack.sql);
// notifications and notification_lines are forms' tables (screens/), made by
// publishing them — until then they do not exist, and a call finds nothing.

var crypto = require('crypto');
var connections = require('@xeplr/connections');
var slackApi = require('@xeplr/utils').slack;
var generateId = require('@xeplr/utils').generateId;

var knexReady = null;
function db() {
  if (!knexReady) knexReady = require('../db/setup');
  return knexReady;
}

var modelReady = null;
/** @xeplr/ui-factory's model (fillSlack, slackWhen, validateSlack, samplePaths …). */
function ui() {
  if (!modelReady) modelReady = import('@xeplr/ui-factory/model');
  return modelReady;
}

// How long one line may take, Slack's waits and retries included. A sender
// is never kept waiting for this: the answer went before it started.
var LINE_TIME_MS = 60000;
// The business's zone, for every time a person reads here (the Slack model's
// default zone too: SLACK_TIME_ZONE).
var TIME_ZONE = 'Asia/Kolkata';
var PREVIEW_CHARS = 160;
var CHANNELS_FOR_MS = 60000;

/** A time as people here read it: "11 Dec, 12:08 pm". */
function when(at) {
  if (!at) return '';
  return new Intl.DateTimeFormat('en-IN', { timeZone: TIME_ZONE, day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(at));
}

function fail(status, message, field) {
  var e = new Error(message);
  e.status = status;
  if (field) e.field = field;
  return e;
}

async function tableExists(knex, name) {
  return knex.schema.hasTable(name);
}

// ── DESIGNS ──────────────────────────────────────────────────────────────

async function listDesigns(q) {
  var knex = await db();
  var query = knex('slack_designs').where('isActive', true).orderBy('name');
  if (q) query.whereILike('name', '%' + String(q).replace(/[%_\\]/g, '\\$&') + '%');
  return query.select('id', 'name', 'document', 'recordModifiedDate');
}

async function getDesign(id) {
  var knex = await db();
  var row = await knex('slack_designs').where({ id: String(id), isActive: true }).first();
  if (!row) throw fail(404, 'No such design');
  return { id: row.id, name: row.name, document: row.document, changedAt: row.recordModifiedDate };
}

/** Saves a design: a new one when `id` is empty. Refuses one the designer would refuse. */
async function saveDesign(id, document, user) {
  var m = await ui();
  var doc = document && typeof document === 'object' ? document : null;
  if (!doc || doc.kind !== m.SLACK_KIND) throw fail(400, 'That is not a Slack message design');
  var checked = m.validateSlack(doc);
  if (!checked.ok) {
    var e = fail(400, checked.errors[0].message);
    e.errors = checked.errors;
    throw e;
  }
  var name = String(doc.name || '').trim().slice(0, 200);
  if (!name) throw fail(400, 'Give the design a name', 'name');
  var knex = await db();
  var who = user && user.id ? String(user.id).slice(0, 25) : null;
  if (id) {
    var n = await knex('slack_designs').where({ id: String(id), isActive: true })
      .update({ name: name, document: doc, recordModifiedDate: knex.fn.now(), recordModifiedBy: who });
    if (!n) throw fail(404, 'No such design');
    return getDesign(id);
  }
  var newId = generateId();
  doc = Object.assign({}, doc, { id: newId });
  await knex('slack_designs').insert({ id: newId, name: name, document: doc, recordCreatedBy: who, recordModifiedBy: who });
  return getDesign(newId);
}

/** The notification lines that send with this design. */
async function linesUsing(designId) {
  var knex = await db();
  if (!(await tableExists(knex, 'notification_lines'))) return [];
  return knex('notification_lines').where({ designId: String(designId), isActive: true }).select('id', 'notificationId');
}

/** Turns a design off — refused while a line still sends with it. */
async function removeDesign(id) {
  var used = await linesUsing(id);
  if (used.length) {
    var owners = new Set(used.map(function(l) { return l.notificationId; })).size;
    throw fail(409, used.length + ' line' + (used.length === 1 ? '' : 's') + ' of ' + owners + ' notification' + (owners === 1 ? '' : 's') + ' send with this design. Choose another design on ' + (used.length === 1 ? 'it' : 'them') + ' first.');
  }
  var knex = await db();
  var n = await knex('slack_designs').where({ id: String(id), isActive: true }).update({ isActive: false, recordModifiedDate: knex.fn.now() });
  if (!n) throw fail(404, 'No such design');
}

// ── SLACK, THROUGH THE SAVED CONNECTIONS ────────────────────────────────

async function clientFor(connectionId) {
  var c = connectionId ? await connections.resolveConnection(connectionId) : null;
  if (!c || !c.token) throw fail(400, 'That Slack connection is gone. Choose the channel again.', 'channel');
  return slackApi.create({ token: c.token, endpoint: c.endpoint });
}

// The channels each bot sees, kept a minute so typing in the Channel box
// does not ask Slack at every pause. Read again when older — no timer.
var channelCache = new Map();

async function channelsOf(connectionId, signal) {
  var hit = channelCache.get(connectionId);
  if (hit && Date.now() - hit.at < CHANNELS_FOR_MS) return hit.list;
  var list = await (await clientFor(connectionId)).channels({ signal: signal });
  channelCache.set(connectionId, { at: Date.now(), list: list });
  return list;
}

/** Every saved Slack bot. */
async function slackConnections() {
  return connections.list(['slack']);
}

/**
 * The channels whose name holds `q`, across every Slack bot saved:
 * [{ name, channelId, connectionId, connectionLabel, isPrivate }]. A bot whose
 * token Slack refuses is left out and named in `problems`.
 */
async function findChannels(q, signal) {
  var want = String(q || '').replace(/^#/, '').trim().toLowerCase();
  var bots = await slackConnections();
  var found = [];
  var problems = [];
  for (var i = 0; i < bots.length; i++) {
    try {
      (await channelsOf(bots[i].id, signal)).forEach(function(c) {
        if (!want || c.name.toLowerCase().indexOf(want) !== -1) {
          found.push({ name: c.name, channelId: c.id, connectionId: bots[i].id, connectionLabel: bots[i].label, isPrivate: c.isPrivate });
        }
      });
    } catch (err) {
      if (signal && signal.aborted) throw err;
      problems.push(bots[i].label + ': ' + err.message);
    }
  }
  return { channels: found, problems: problems, bots: bots.length };
}

// ── NOTIFICATIONS ────────────────────────────────────────────────────────

/** A hook id nobody can guess: 24 characters, URL-safe. */
function newHookId() {
  return crypto.randomBytes(18).toString('base64url');
}

/**
 * Where senders post, as the people using this app reach it: the UI's own
 * address (the one sign-up emails link to, AUTH_ACTIVATION_URL — its dev
 * server and the deploy both pass /api through to this API).
 */
function hookAddress(hookId) {
  var origin = '';
  try { origin = new URL(process.env.AUTH_ACTIVATION_URL).origin; } catch (e) { origin = ''; }
  return origin + '/api/hooks/' + hookId;
}

function sameSecret(given, kept) {
  var a = Buffer.from(String(given || ''));
  var b = Buffer.from(String(kept || ''));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function preview(payload) {
  var s = '';
  try { s = JSON.stringify(payload); } catch (e) { s = String(payload); }
  return s.length > PREVIEW_CHARS ? s.slice(0, PREVIEW_CHARS - 1) + '…' : s;
}

/**
 * A sender's call. → { status: 202, callId } — the call is logged and its
 * lines are sent after this returns. Refusals: 404 (no notification has this
 * address), 403 (turned off, or the secret does not match), 400 (not a JSON
 * object). A refusal of a notification that exists is logged too, so the
 * Calls page shows a sender that is getting it wrong.
 */
async function receive(hookId, body, headers, opts) {
  var knex = await db();
  var id = String(hookId || '').slice(0, 64);
  if (!id || !(await tableExists(knex, 'notifications'))) throw fail(404, 'No notification has this address');
  var n = await knex('notifications').where({ hookId: id, isActive: true }).first();
  if (!n) throw fail(404, 'No notification has this address');

  var refused = null;
  if (!n.enabled) refused = fail(403, 'This notification is turned off');
  else if (n.secret && !sameSecret((headers || {})['x-notifier-secret'], n.secret)) refused = fail(403, 'The X-Notifier-Secret header does not match');
  else if (!body || typeof body !== 'object' || Array.isArray(body)) refused = fail(400, 'Send a JSON object');

  var callId = generateId();
  await knex('notification_calls').insert({
    id: callId, notificationId: n.id, notificationName: n.name, hookId: id,
    status: refused ? 'refused' : 'received',
    payload: body && typeof body === 'object' ? JSON.stringify(body) : null,
    error: refused ? refused.message : null,
    finishedAt: refused ? knex.fn.now() : null
  });
  if (refused) throw refused;

  var sending = deliver(callId).catch(function(err) { console.error('[notifier] call ' + callId + ':', err.message); });
  if (opts && opts.wait) await sending;
  return { status: 202, callId: callId };
}

/** One line, for one call: skipped, sent, or why not. Never throws. */
async function sendLine(m, line, payload) {
  var out = { lineId: line.id, designId: line.designId, channel: line.channel };
  try {
    if (line.whenField) {
      var rule = { field: line.whenField, op: line.whenOp || 'eq', value: line.whenValue === null ? '' : line.whenValue };
      if (!m.slackWhen([rule], payload)) { out.skipped = true; out.ok = true; return out; }
    }
    var design = await getDesign(line.designId).catch(function() { throw fail(404, 'Its design was deleted'); });
    out.design = design.name;
    var message = m.fillSlack(design.document, payload);
    var client = await clientFor(line.connectionId);
    var posted = await client.post(Object.assign({ channel: line.channelId || line.channel }, message), { signal: AbortSignal.timeout(LINE_TIME_MS) });
    out.ok = true;
    out.ts = posted.ts;
  } catch (err) {
    out.ok = false;
    out.error = err.message;
    if (err.code) out.code = err.code;
  }
  return out;
}

function statusOf(results) {
  var tried = results.filter(function(r) { return !r.skipped; });
  if (!results.length) return { status: 'skipped', error: 'The notification has no lines' };
  if (!tried.length) return { status: 'skipped', error: null };
  var good = tried.filter(function(r) { return r.ok; }).length;
  if (good === tried.length) return { status: 'sent', error: null };
  return { status: good ? 'partly' : 'failed', error: tried.filter(function(r) { return !r.ok; }).map(function(r) { return '#' + String(r.channel || '').replace(/^#/, '') + ': ' + r.error; }).join('; ') };
}

/** Sends a logged call's lines and writes what each did. → the call's row. */
async function deliver(callId) {
  var knex = await db();
  var m = await ui();
  var call = await knex('notification_calls').where({ id: callId }).first();
  if (!call) throw fail(404, 'No such call');
  var lines = (await tableExists(knex, 'notification_lines'))
    ? await knex('notification_lines').where({ notificationId: call.notificationId, isActive: true, enabled: true }).orderBy('recordCreatedDate')
    : [];
  var results = [];
  for (var i = 0; i < lines.length; i++) results.push(await sendLine(m, lines[i], call.payload));
  var s = statusOf(results);
  await knex('notification_calls').where({ id: callId }).update({ status: s.status, error: s.error, lines: JSON.stringify(results), finishedAt: knex.fn.now() });
  return knex('notification_calls').where({ id: callId }).first();
}

/** "Send again": the same payload, as a new call of the same notification. */
async function resend(callId) {
  var knex = await db();
  var call = await knex('notification_calls').where({ id: String(callId) }).first();
  if (!call) throw fail(404, 'No such call');
  if (call.status === 'refused' || !call.payload) throw fail(409, 'A refused call has nothing to send again');
  var n = await knex('notifications').where({ id: call.notificationId, isActive: true }).first();
  if (!n) throw fail(409, 'Its notification was deleted');
  var again = generateId();
  await knex('notification_calls').insert({ id: again, notificationId: n.id, notificationName: n.name, hookId: n.hookId, status: 'received', payload: JSON.stringify(call.payload) });
  return deliver(again);
}

/** The designer's "Send a test": this design, this sample, to this channel. */
async function sendTest(document, payload, connectionId, channel) {
  var m = await ui();
  var message = m.fillSlack(document, payload || {});
  var client = await clientFor(connectionId);
  return client.post(Object.assign({ channel: channel }, message), { signal: AbortSignal.timeout(LINE_TIME_MS) });
}

/** What senders really posted, newest first — the designer's samples. */
async function recentCalls(notificationId, limit) {
  var knex = await db();
  var q = knex('notification_calls').whereNot('status', 'refused').whereNotNull('payload')
    .orderBy('receivedAt', 'desc').limit(Math.min(Math.max(Number(limit) || 20, 1), 100))
    .select('id', 'notificationName', 'receivedAt', 'payload');
  if (notificationId) q.where('notificationId', String(notificationId));
  return q;
}

module.exports = {
  ui: ui,
  db: db,
  fail: fail,
  when: when,
  TIME_ZONE: TIME_ZONE,
  listDesigns: listDesigns,
  getDesign: getDesign,
  saveDesign: saveDesign,
  removeDesign: removeDesign,
  linesUsing: linesUsing,
  slackConnections: slackConnections,
  findChannels: findChannels,
  newHookId: newHookId,
  hookAddress: hookAddress,
  receive: receive,
  deliver: deliver,
  resend: resend,
  sendTest: sendTest,
  recentCalls: recentCalls,
  preview: preview,
  statusOf: statusOf,
  _channelCache: channelCache
};
