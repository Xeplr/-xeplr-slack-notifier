// THE ACTIONS PAGE — actions a person saves once and a notification runs on
// its calls ("Save to a database"), made in the app, not in code. What its
// screens name, by event:
//
//   screen                    names                        event          does
//   call_action_edit          callActionBeforeSave         beforeSave     the notification whose calls it takes, a saved database connection, a table, a key when each call updates, an example call that is JSON
//                             callActionBeforeDelete       beforeDelete   refused while a notification runs it
//                             databaseConnections          fieldOptions   the saved database connections (@xeplr/connections)
//                             databaseTables               fieldOptions   the chosen connection's tables (dependsOn connectionInfoId)
//                             databaseColumns              fieldOptions   the chosen table's columns (dependsOn connectionInfoId, tableName)
//                             fillCallActionColumns        button         a column for each one of the table's whose name the call holds
//                             tryCallAction                button         the row the call would make — nothing written
//   call_action_column_edit   callActionColumnBeforeSave   beforeSave     a column of the table, once; a value from the call
//                             callActionColumns            fieldOptions   the action's table's columns (dependsOn callActionId)
//                             callValueChoices             fieldOptions   the call's values (dependsOn callActionId), "When the call came", "A new unique id"
//
// WHERE AN ACTION'S VALUES COME FROM — one place only: the latest call of
// the notification it belongs to (notificationId), or, until one comes, the
// example call pasted on it (sample). Never another notification's calls,
// never a guess: with neither, the form says there is no call yet (callOf).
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
var MAX_SAMPLE = 65536;

/** A pasted example call: the object it is, or null (blank, not JSON, not an object). */
function sampleOf(text) {
  if (!text || !String(text).trim()) return null;
  try {
    var v = JSON.parse(String(text));
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch (e) { return null; }
}

/** The call an action's values come from: { payload, from } — its notification's latest, else its example; null: neither. */
async function callOf(a) {
  var real = a && a.notificationId ? await notifier.lastCallOf(a.notificationId) : null;
  if (real) return { payload: real.payload, from: real.label };
  var pasted = sampleOf(a && a.sample);
  return pasted ? { payload: pasted, from: 'the example call pasted on the action' } : null;
}

/** What to say when an action has no call to take values from. */
async function noCall(a, user) {
  if (!a || !a.notificationId) return 'Choose the notification whose calls it takes, and save.';
  var n = await factory.table('notifications', { user: user }).where({ id: String(a.notificationId) }).first();
  return 'No call yet: "' + ((n && n.name) || 'its notification') + '" has not received one. Give the other system its address and let it send one (Calls keeps it), or paste an example call on the action.';
}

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

/** "name ← {{first_name}} {{last_name}}" — a column and its words, as a person reads them. */
function fromText(c) {
  var words = notifier.columnOf(c).value;
  return c.columnName + ' ← ' + (words === '{{' + database.RECEIVED + '}}' ? 'when the call came' : words === '{{' + database.NEW_ID + '}}' ? 'a new unique id' : words);
}

/** The lists a call holds, by path (lines, order.lines) → the list; never inside a list. */
function listsIn(payload) {
  var out = new Map();
  (function walk(v, path, depth) {
    if (Array.isArray(v)) { if (path) out.set(path, v); return; }
    if (!v || typeof v !== 'object' || depth > 5) return;
    Object.keys(v).forEach(function(k) { walk(v[k], path ? path + '.' + k : k, depth + 1); });
  })(payload, '', 0);
  return out;
}

// {{item}} / {{item.sku}}: a value of each item of the action's list (Items from).
var ITEM_VALUE = /\{\{\s*item(\.|\s*\}\})/;

/** "set Items from to items" — the call's lists, to pick from; or how to get one. */
function itemsHint(payload) {
  var names = payload ? Array.from(listsIn(payload).keys()) : [];
  if (names.length === 1) return 'set Items from to "' + names[0] + '" (a row for each of its items)';
  if (names.length) return 'set Items from to the list it is: ' + names.map(function(n) { return '"' + n + '"'; }).join(', ');
  return 'set Items from to the list in the call (its latest has none)';
}

/** An action's item values, from its call's list (`itemsFrom`), first item: [{ id: 'item.sku', name }]; [] with no list. */
async function itemChoices(a, call) {
  if (!a || !a.itemsFrom || !call) return [];
  var list = listsIn(call.payload).get(a.itemsFrom);
  if (!list || !list.length) return [];
  var first = list[0];
  if (!first || typeof first !== 'object') return [{ id: 'item', name: 'item — each of ' + a.itemsFrom + ', e.g. ' + String(first).slice(0, 60) }];
  var out = [];
  (await notifier.callPaths(first)).forEach(function(value, path) {
    var e = value === undefined || value === null || typeof value === 'object' ? '' : String(value);
    out.push({ id: 'item.' + path, name: 'item.' + path + ' — each item of ' + a.itemsFrom + (e ? ', e.g. ' + e.slice(0, 60) : '') });
  });
  return out;
}

/** A named new id's name for an action, from its table: "orders" → $newId.orders. */
function sharedIdOf(a) {
  var name = String(a.tableName || '').split('.').pop().toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
  return name ? database.NEW_ID + '.' + name : null;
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
  description: 'A name; the notification whose calls it takes; a saved database connection and one of its tables; a key column when each call updates the row with the same key; an example call, if given, that is a JSON object.',
  execute: async function(ctx) {
    var v = Object.assign({}, ctx.values);
    v.name = String(v.name || '').replace(/\s+/g, ' ').trim();
    if (!v.name) ctx.reject('Give the action a name', { field: 'name' });
    var n = v.notificationId ? await factory.table('notifications', { user: ctx.user }).where({ id: String(v.notificationId) }).first() : null;
    if (!n) ctx.reject('Choose the notification whose calls it saves', { field: 'notificationId' });
    v.sample = String(v.sample || '').trim() || null;
    if (v.sample) {
      if (v.sample.length > MAX_SAMPLE) ctx.reject('The example call is too long: at most ' + MAX_SAMPLE + ' characters', { field: 'sample' });
      if (!sampleOf(v.sample)) ctx.reject('The example call must be JSON — an object, as the other system sends it: { "order_id": "…", … }', { field: 'sample' });
    }
    v.kind = 'database';
    var target = await openConnection(ctx, v.connectionInfoId);
    v.tableName = String(v.tableName || '').trim();
    if (!v.tableName) ctx.reject('Choose the table each call is saved in', { field: 'tableName' });
    var columns = await database.columnsIn(target, v.tableName, { signal: ctx.signal });
    if (!columns.length) ctx.reject('There is no table "' + v.tableName + '" in that database', { field: 'tableName' });
    v.eachCall = EACH.indexOf(v.eachCall) !== -1 ? v.eachCall : 'add';
    v.keyColumn = String(v.keyColumn || '').trim() || null;
    v.itemsFrom = String(v.itemsFrom || '').trim() || null;
    if (v.itemsFrom && v.eachCall === 'update') ctx.reject('A row for each item is added: a list\'s items have no one key to find a row by. Choose "Adds a row", or leave the list empty', { field: 'itemsFrom' });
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

/**
 * A column for each of the table's columns whose name THE action's call holds
 * (awb ← awb, or shipment.awb) and the action has not got yet; null when it
 * has no call (callOf). `table(name)` is
 * where the action's columns are read and written (a button's db, or
 * factory.table). → { added: [{ columnName, value: '{{path}}' }], left: [names] }.
 */
async function fillColumns(ctx, a, table) {
  var call = await callOf(a);
  if (!call) return null;
  var columns = await columnsOf(ctx, a.connectionInfoId, a.tableName);
  var have = await table('call_action_columns').where({ callActionId: String(a.id) }).select('columnName');
  var taken = new Set(have.map(function(c) { return key(c.columnName); }));
  var paths = await notifier.callPaths(call.payload);
  // A call's value whose last part names the column: "awb", "shipment.awb";
  // with a row per item, the item's own first: "item.sku".
  var byName = new Map();
  (await itemChoices(a, call)).forEach(function(c) {
    var last = key(c.id.split('.').pop());
    if (c.id !== 'item' && !byName.has(last)) byName.set(last, c.id);
  });
  paths.forEach(function(value, path) {
    var last = key(path.split('.').pop());
    if (!byName.has(last)) byName.set(last, path);
  });
  var added = [], left = [];
  columns.forEach(function(c) {
    if (taken.has(key(c.name))) return;
    var from = byName.get(key(c.name));
    if (from) added.push({ callActionId: String(a.id), columnName: c.name, value: '{{' + from + '}}', valueFrom: from });
    else left.push(c.name);
  });
  if (added.length) await table('call_action_columns').insert(added);
  return { added: added, left: left, from: call.from };
}

register({
  name: 'fillCallActionColumns',
  event: 'button',
  description: 'Adds a column for each of the table\'s columns whose name the action\'s call holds (awb ← awb) — its notification\'s latest call, else its example — and says which are left to fill in by hand.',
  inputSchema: [],
  execute: async function(args) {
    var s = args.system;
    var a = Object.assign({}, s.record || {}, { id: s.id });
    var got = await fillColumns(s, a, function(name) { return s.db(name); });
    if (!got) return { message: await noCall(a, s.user) };
    var said = 'From ' + got.from + ': ' + (got.added.length ? 'added ' + got.added.length + ': ' + got.added.map(fromText).join(', ') + '.' : 'no other column\'s name is in it.');
    if (got.left.length) said += ' Fill in by hand, or leave out: ' + got.left.join(', ') + '.';
    return { message: said };
  }
});

register({
  name: 'tryCallAction',
  event: 'button',
  description: 'Shows the row the action\'s call would make (its notification\'s latest, else its example), column by column. Nothing is written.',
  inputSchema: [],
  execute: async function(args) {
    var s = args.system;
    var a = await notifier.savedAction(s.id);
    if (!a) return { message: 'Save the action first.' };
    if (!a.columns.length) return { message: 'Add the columns first: each takes a value from the call.' };
    var call = await callOf(a);
    if (!call) return { message: await noCall(a, s.user) };
    var m = await import('@xeplr/ui-factory/model');
    var mapping = database.mappingOf(a.columns.map(notifier.columnOf));
    var data = call.payload || {};
    var rowText = function(row) {
      return mapping.map(function(c) {
        var v = row[c.column];
        if (database.takesNewId(c)) return c.column + ' = ' + (/^\{\{\s*\$newId(\.[A-Za-z0-9_]+)?\s*\}\}$/.test(c.value) ? '(a new id' : '(' + c.value + ' with a new id') + ', when the row is added)';
        return c.column + ' = ' + (v === null || v === undefined ? '(blank)' : String(v).slice(0, 80));
      }).join(' · ');
    };
    if (a.itemsFrom) {
      var rows;
      try { rows = database.rowsOf(m, mapping, data, new Date(), a.itemsFrom, {}); } catch (err) { return { message: 'With ' + call.from + ': ' + err.message }; }
      if (!rows.length) return { message: 'With ' + call.from + ': no items in ' + a.itemsFrom + ', so no row. Nothing was written.' };
      var shown = rows.slice(0, 3).map(function(r, i) { return '(' + (i + 1) + ') ' + rowText(r); });
      return { message: 'With ' + call.from + ': ' + rows.length + ' row' + (rows.length === 1 ? '' : 's') + ', one for each item in ' + a.itemsFrom + ' — ' + shown.join('; ') + (rows.length > 3 ? '; and ' + (rows.length - 3) + ' more' : '') + '. Nothing was written.' };
    }
    var row = database.rowOf(m, mapping, data, new Date(), {});
    var said = 'With ' + call.from + ': ' + rowText(row) + '.';
    // {{item.…}} with no Items from: there is no item, so those columns are blank — say why, and which list.
    var itemCols = mapping.filter(function(c) { return ITEM_VALUE.test(c.value || ''); }).map(function(c) { return c.column; });
    if (itemCols.length) said += ' ' + itemCols.join(', ') + (itemCols.length === 1 ? ' is' : ' are') + ' blank: {{item.…}} is each item of a list, and the action has no Items from — ' + itemsHint(call.payload) + '.';
    if (a.eachCall === 'update') {
      var keyCol = mapping.filter(function(c) { return c.column.toLowerCase() === String(a.keyColumn || '').toLowerCase(); })[0];
      if (!keyCol) said += ' The key column "' + a.keyColumn + '" needs a value: add it to the columns.';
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
  name: 'callValueChoices',
  event: 'fieldOptions',
  description: 'What a column can take: the values of the action\'s call (its notification\'s latest, else its example; a list\'s first item as scans.0.at), when the call came, or a new unique id. A value already given that this call lacks stays listed, marked.',
  execute: async function(ctx) {
    var out = [
      { id: database.RECEIVED, name: 'When the call came' },
      { id: database.NEW_ID, name: 'A new unique id — for an id the table does not make itself' }
    ];
    var a = await ctx.db('call_actions').where({ id: String(ctx.values.callActionId || '') }).first();
    if (!a) return out;
    var call = await callOf(a);
    var paths = call ? await notifier.callPaths(call.payload) : new Map();
    paths.forEach(function(value, path) {
      var e = value === undefined || value === null || typeof value === 'object' ? '' : String(value);
      var fromAddress = /^mtId[1-4]$/.test(path) ? ' — from the address' : '';
      out.push({ id: path, name: path + fromAddress + (e ? (fromAddress ? ', e.g. ' : ' — e.g. ') + e.slice(0, 60) : '') });
    });
    var given = await ctx.db('call_action_columns').where({ callActionId: String(a.id) }).select('valueFrom');
    given.forEach(function(g) {
      if (g.valueFrom && !out.some(function(o) { return o.id === g.valueFrom; })) out.push({ id: g.valueFrom, name: g.valueFrom + ' — not in ' + (call ? 'this call' : 'any call yet') });
    });
    return out;
  }
});

register({
  name: 'callLists',
  event: 'fieldOptions',
  description: 'The lists the action\'s notification\'s latest call holds (lines, order.lines), for "One row for each item in". Asked once the notification is chosen — never waiting on the example call, which is empty once real calls come; an action with only an example has it read from its saved row.',
  execute: async function(ctx) {
    var a = { notificationId: ctx.values.notificationId };
    var call = await callOf(a);
    if (!call) {
      // No real call yet: the examples pasted on this notification's actions.
      var pasted = await ctx.db('call_actions').where({ notificationId: String(a.notificationId || ''), isActive: true }).whereNotNull('sample').orderBy('recordCreatedDate').select('sample');
      for (var i = 0; i < pasted.length && !call; i++) call = await callOf({ sample: pasted[i].sample });
    }
    var out = [];
    if (call) listsIn(call.payload).forEach(function(list, path) { out.push({ id: path, name: path + ' — ' + list.length + ' item' + (list.length === 1 ? '' : 's') + ' in ' + call.from }); });
    return out;
  }
});

register({
  name: 'callValueWords',
  event: 'fieldOptions',
  description: 'The {{values}} a column\'s words may hold: when the call came, a new unique id, then the values of the action\'s call (its notification\'s latest, else its example; a list\'s first item as scans.0.at; mtId1… from the address).',
  execute: async function(ctx) {
    var out = [
      { id: database.RECEIVED, name: 'When the call came' },
      { id: database.NEW_ID, name: 'A new unique id' }
    ];
    var a = await ctx.db('call_actions').where({ id: String(ctx.values.callActionId || '') }).first();
    if (!a) return out;
    var call = await callOf(a);
    // One id for the whole call, shared by its actions: one per action of
    // this notification, named by its table (an order's id, its items' link).
    var mine = a.notificationId ? await ctx.db('call_actions').where({ notificationId: String(a.notificationId), isActive: true }).orderBy('recordCreatedDate').select('id', 'name', 'tableName') : [a];
    mine.forEach(function(x) {
      var id = sharedIdOf(x);
      if (id && !out.some(function(o) { return o.id === id; })) out.push({ id: id, name: 'One new id for the whole call — the same in "' + x.name + '" and every other action of it' });
    });
    (await itemChoices(a, call)).forEach(function(c) { out.push(c); });
    var paths = call ? await notifier.callPaths(call.payload) : new Map();
    paths.forEach(function(value, path) {
      var e = value === undefined || value === null || typeof value === 'object' ? '' : String(value);
      var fromAddress = /^mtId[1-4]$/.test(path) ? ' — from the address' : '';
      out.push({ id: path, name: path + fromAddress + (e ? (fromAddress ? ', e.g. ' : ' — e.g. ') + e.slice(0, 60) : '') });
    });
    return out;
  }
});

register({
  name: 'callActionColumnBeforeSave',
  event: 'beforeSave',
  description: 'A column of the action\'s table, given once; its words with {{values}} — values of the call, when the call came, a new unique id (never in the key an update finds its row by), fixed words, or all of them joined.',
  execute: async function(ctx) {
    var v = Object.assign({}, ctx.values);
    v.columnName = String(v.columnName || '').trim();
    if (!v.columnName) ctx.reject('Choose the column', { field: 'columnName' });
    // Words with {{values}}: "{{first_name}} {{last_name}}", "CheckOutDrop".
    // A form from before words sends valueFrom alone: its one value, as words.
    var from = String(v.valueFrom || '').trim();
    if (from.toLowerCase() === 'when the call came') from = database.RECEIVED;
    if (from.toLowerCase() === 'a new unique id') from = database.NEW_ID;
    v.value = String(v.value || '').trim() || (from ? '{{' + from + '}}' : '');
    if (!v.value) ctx.reject('Say what goes in it: a value of the call, words, or both', { field: 'value' });
    // {{item.…}} needs the action's Items from: without it there is no item, and the column is always blank.
    if (ITEM_VALUE.test(v.value)) {
      var act = await factory.table('call_actions', { user: ctx.user }).where({ id: String(v.callActionId || '') }).first();
      if (act && !act.itemsFrom) {
        var c0 = await callOf(act);
        ctx.reject('{{item.…}} is each item of a list, and this action has no Items from — ' + itemsHint(c0 && c0.payload) + '. Or use {{items.0.…}} for the first item only', { field: 'value' });
      }
    }
    var one = /^\{\{\s*([^{}]+?)\s*\}\}$/.exec(v.value);
    v.valueFrom = one ? one[1] : '';
    if (database.takesNewId({ value: v.value })) {
      var a = await factory.table('call_actions', { user: ctx.user }).where({ id: String(v.callActionId || '') }).first();
      if (a && a.eachCall === 'update' && String(a.keyColumn || '').toLowerCase() === v.columnName.toLowerCase()) {
        ctx.reject('The key column cannot take a new id: no call would find its row again. Give it a value from the call', { field: 'value' });
      }
    }
    var same = await ctx.db().where({ callActionId: String(v.callActionId || '') }).select('id', 'columnName');
    if (same.some(function(c) { return c.id !== ctx.id && c.columnName.toLowerCase() === v.columnName.toLowerCase(); })) {
      ctx.reject('The column "' + v.columnName + '" is already given', { field: 'columnName' });
    }
    return v;
  }
});
