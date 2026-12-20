// THE ACTIONS PAGE — actions a person saves once and a notification runs on
// its calls ("Save to a database"), made in the app, not in code. What its
// screens name, by event:
//
//   screen                    names                        event          does
//   call_action_edit          callActionBeforeSave         beforeSave     the connection is a saved database one, a table chosen, a key when each call updates
//                             callActionBeforeDelete       beforeDelete   refused while a notification runs it
//                             databaseConnections          fieldOptions   the saved database connections (@xeplr/connections)
//                             databaseTables               fieldOptions   the chosen connection's tables (dependsOn connectionInfoId)
//                             databaseColumns              fieldOptions   the chosen table's columns (dependsOn connectionInfoId, tableName)
//                             fillCallActionColumns        button         a column for each one of the table's whose name a call holds
//                             tryCallAction                button         the row the last call would make — nothing written
//   call_action_column_edit   callActionColumnBeforeSave   beforeSave     a column of the table, once; a value from the call
//                             callActionColumns            fieldOptions   the action's table's columns (dependsOn callActionId)
//                             callValuePaths               suggest        values senders posted (scans.0.at), and "When the call came"
//
// Sending is @xeplr/actions' `database` sender: lib/notifier.js turns a
// notification's action line that picked one of these ("saved:<id>") into
// that sender's line. Every read of a database here takes the request's stop
// signal (ctx.signal), so a person leaving the form stops it in the database;
// a button's reads have the 15 s limit inside the database (no stop signal
// reaches a button yet).

var { register, builtins } = require('@xeplr/actions');
var { connectionChoices, resolveConnection } = require('@xeplr/connections');
var factory = require('@xeplr/factory');
var notifier = require('../lib/notifier');

var database = builtins.notifyDatabase;
var TYPES = ['database'];
var EACH = ['add', 'update'];

/** A saved database connection of this company, opened: { dbType, connection }. Refuses one that is not. */
async function openConnection(ctx, id) {
  var known = await connectionChoices.find('', TYPES);
  if (!id || !known.some(function(c) { return c.id === id; })) ctx.reject('Choose one of the saved database connections', { field: 'connectionInfoId' });
  return resolveConnection(id, { field: 'connectionInfoId', inputs: {} });
}

/** The table's columns: [{ name, type }]. */
async function columnsOf(ctx, connectionInfoId, table) {
  return database.columnsIn(await openConnection(ctx, connectionInfoId), table, { signal: ctx.signal });
}

/** "status ← current_status" — a column and where its value comes from, as a person reads it. */
function fromText(c) {
  return c.columnName + ' ← ' + (c.valueFrom === database.RECEIVED ? 'when the call came' : c.valueFrom);
}

/** The same name, ignoring case and _ - spaces: "AWB_no" ~ "awbNo". */
function key(name) {
  return String(name || '').toLowerCase().replace(/[\s_-]+/g, '');
}

// ── call_action_edit ─────────────────────────────────────────────────────

register({
  name: 'databaseConnections',
  event: 'fieldOptions',
  description: 'The saved database connections (Settings → Connections), by name.',
  execute: async function() {
    return (await connectionChoices.find('', TYPES)).map(function(c) { return { id: c.id, name: c.label }; });
  }
});

register({
  name: 'databaseTables',
  event: 'fieldOptions',
  description: 'The tables of the database connection chosen above.',
  execute: async function(ctx) {
    var target = await openConnection(ctx, ctx.values.connectionInfoId);
    return database.tablesOf(target, { signal: ctx.signal });
  }
});

register({
  name: 'databaseColumns',
  event: 'fieldOptions',
  description: 'The columns of the table chosen above.',
  execute: async function(ctx) {
    return (await columnsOf(ctx, ctx.values.connectionInfoId, ctx.values.tableName)).map(function(c) { return c.name; });
  }
});

register({
  name: 'callActionBeforeSave',
  event: 'beforeSave',
  description: 'A name; a saved database connection and one of its tables; a key column when each call updates the row with the same key.',
  execute: async function(ctx) {
    var v = Object.assign({}, ctx.values);
    v.name = String(v.name || '').replace(/\s+/g, ' ').trim();
    if (!v.name) ctx.reject('Give the action a name', { field: 'name' });
    v.kind = 'database';
    var target = await openConnection(ctx, v.connectionInfoId);
    v.tableName = String(v.tableName || '').trim();
    if (!v.tableName) ctx.reject('Choose the table each call is saved in', { field: 'tableName' });
    var columns = await database.columnsIn(target, v.tableName, { signal: ctx.signal });
    if (!columns.length) ctx.reject('There is no table "' + v.tableName + '" in that database', { field: 'tableName' });
    v.eachCall = EACH.indexOf(v.eachCall) !== -1 ? v.eachCall : 'add';
    v.keyColumn = String(v.keyColumn || '').trim() || null;
    if (v.eachCall === 'update') {
      if (!v.keyColumn) ctx.reject('Choose the key column: the row with the same value is updated', { field: 'keyColumn' });
      if (!columns.some(function(c) { return c.name === v.keyColumn; })) ctx.reject('The table "' + v.tableName + '" has no column "' + v.keyColumn + '"', { field: 'keyColumn' });
    }
    return v;
  }
});

register({
  name: 'callActionBeforeDelete',
  event: 'beforeDelete',
  description: 'Refused while a notification runs the action: remove it from the notification first.',
  execute: async function(ctx) {
    var lines = await factory.table('notification_actions', { user: ctx.user }).where({ actionName: notifier.SAVED + ctx.id }).select('notificationId');
    if (!lines.length) return;
    var names = await factory.table('notifications', { user: ctx.user }).whereIn('id', lines.map(function(l) { return l.notificationId; })).select('name');
    ctx.reject('Runs on ' + names.map(function(n) { return '"' + n.name + '"'; }).join(', ') + ' — take it off the notification first');
  }
});

register({
  name: 'fillCallActionColumns',
  event: 'button',
  description: 'Adds a column for each of the table\'s columns whose name a call holds (awb ← awb), and says which ones are left to fill in by hand.',
  inputSchema: [],
  execute: async function(args) {
    var s = args.system;
    var a = s.record || {};
    var columns = await columnsOf(s, a.connectionInfoId, a.tableName);
    var have = await s.db('call_action_columns').where({ callActionId: String(s.id) }).select('columnName');
    var taken = new Set(have.map(function(c) { return key(c.columnName); }));
    var paths = await notifier.postedPaths({ items: true });
    // A call's value whose last part names the column: "awb", "shipment.awb".
    var byName = new Map();
    paths.forEach(function(value, path) {
      var last = key(path.split('.').pop());
      if (!byName.has(last)) byName.set(last, path);
    });
    var added = [], left = [];
    columns.forEach(function(c) {
      if (taken.has(key(c.name))) return;
      var from = byName.get(key(c.name));
      if (from) added.push({ callActionId: String(s.id), columnName: c.name, valueFrom: from });
      else left.push(c.name);
    });
    if (added.length) await s.db('call_action_columns').insert(added);
    var said = added.length ? 'Added ' + added.length + ': ' + added.map(fromText).join(', ') + '.' : 'No column\'s name is in the calls received so far.';
    if (left.length) said += ' Fill in by hand, or leave out: ' + left.join(', ') + '.';
    return { message: said };
  }
});

register({
  name: 'tryCallAction',
  event: 'button',
  description: 'Shows the row the last call would make, column by column. Nothing is written.',
  inputSchema: [],
  execute: async function(args) {
    var s = args.system;
    var a = await notifier.savedAction(s.id);
    if (!a) return { message: 'Save the action first.' };
    if (!a.columns.length) return { message: 'Add the columns first: each takes a value from the call.' };
    var calls = await notifier.recentCalls(1);
    if (!calls.length) return { message: 'No call has come yet. Send one to a notification\'s address, then try again.' };
    var m = await import('@xeplr/ui-factory/model');
    var mapping = database.mappingOf(a.columns.map(function(c) { return { column: c.columnName, from: c.valueFrom }; }));
    var row = database.rowOf(m, mapping, calls[0].payload || {}, new Date());
    var parts = mapping.map(function(c) {
      var v = row[c.column];
      return c.column + ' = ' + (v === null || v === undefined ? '(blank)' : String(v).slice(0, 80));
    });
    var said = 'With ' + calls[0].label + ': ' + parts.join(' · ') + '.';
    if (a.eachCall === 'update') {
      var keyCol = mapping.filter(function(c) { return c.column.toLowerCase() === String(a.keyColumn || '').toLowerCase(); })[0];
      if (!keyCol) said += ' The key column "' + a.keyColumn + '" needs a value from the call: add it to the columns.';
      else if (row[keyCol.column] === null) said += ' The key "' + keyCol.column + '" is blank in this call, so it would not be saved.';
    }
    return { message: said + ' Nothing was written.' };
  }
});

// ── call_action_column_edit ──────────────────────────────────────────────

register({
  name: 'callActionColumns',
  event: 'fieldOptions',
  description: 'The columns of the action\'s table.',
  execute: async function(ctx) {
    var a = await ctx.db('call_actions').where({ id: String(ctx.values.callActionId || '') }).first();
    if (!a) return [];
    return (await columnsOf(ctx, a.connectionInfoId, a.tableName)).map(function(c) { return c.name; });
  }
});

register({
  name: 'callValuePaths',
  event: 'suggest',
  description: 'Values senders posted — a list\'s first item as scans.0.at — and the time the call came.',
  execute: async function(ctx) {
    var want = String(ctx.query.q || '').toLowerCase();
    var out = [{ value: database.RECEIVED, label: 'When the call came', sub: 'the time this app got the call' }];
    (await notifier.postedPaths({ items: true })).forEach(function(value, path) {
      out.push({ value: path, label: path, sub: value === undefined || value === null ? '' : 'e.g. ' + String(value).slice(0, 60) });
    });
    return out.filter(function(o) { return !want || o.value.toLowerCase().indexOf(want) !== -1 || o.label.toLowerCase().indexOf(want) !== -1; }).slice(0, 20);
  }
});

register({
  name: 'callActionColumnBeforeSave',
  event: 'beforeSave',
  description: 'A column of the action\'s table, given once; a value from the call (a path, or when the call came).',
  execute: async function(ctx) {
    var v = Object.assign({}, ctx.values);
    v.columnName = String(v.columnName || '').trim();
    if (!v.columnName) ctx.reject('Choose the column', { field: 'columnName' });
    v.valueFrom = String(v.valueFrom || '').trim();
    if (!v.valueFrom || v.valueFrom.toLowerCase() === 'when the call came') v.valueFrom = v.valueFrom ? database.RECEIVED : '';
    if (!v.valueFrom) ctx.reject('Say which value of the call goes in it', { field: 'valueFrom' });
    var same = await ctx.db().where({ callActionId: String(v.callActionId || '') }).select('id', 'columnName');
    if (same.some(function(c) { return c.id !== ctx.id && c.columnName.toLowerCase() === v.columnName.toLowerCase(); })) {
      ctx.reject('The column "' + v.columnName + '" is already given', { field: 'columnName' });
    }
    return v;
  }
});
