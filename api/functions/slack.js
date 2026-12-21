// WHAT THE NOTIFIER'S SCREENS DO — every function they name, by event. Most
// are the libraries' own; this file only names them and says this app's words.
//
//   screen                    names                          event          from
//   notification_edit         notificationBeforeSave         beforeSave     here: a new one gets its hook id and API key; neither changes
//                             newNotificationSecret          button         here: a new secret, shown once (only its hash is kept)
//                             notificationAddress            recordDetails  here: the address, the API key, the headers
//   notification_line_edit    notificationLineBeforeSave     beforeSave     here: the channel typed → @xeplr/connections slackChannels.pick
//                             slackChannels                  suggest        @xeplr/connections (fills slackChannelId, slackConnectionId)
//                             payloadPaths                   suggest        here: values senders posted
//   notification_email_edit   notificationEmailBeforeSave    beforeSave     here: addresses / {{values}} checked, a text design only
//                             emailRecipients                suggest        here: addresses used before, {{values}} that hold an address
//   notification_api_call_edit    notificationCallBeforeSave     beforeSave     here: the API connection typed → @xeplr/connections connectionChoices.pick
//                             apiConnections                 suggest        @xeplr/connections connectionChoices (fills apiConnectionId)
//   notification_action_edit  notificationActionBeforeSave   beforeSave     here: the action chosen → one saved on the Actions page, or registered for calls
//                             actionChoices                  fieldOptions   here: the Action dropdown — saved actions ("saved:<id>"), then those registered for calls
//                             callActionChoices              suggest        here: the old Action box (type to search), kept for a form published before the dropdown
//   call_action_edit, call_action_column_edit                               functions/callActions.js
//   slack_design_board        textDesignList / removeTextDesign  listRows/button @xeplr/factory designFunctions (text)
//                             designList / removeDesign      listRows/button @xeplr/factory designFunctions (slack)
//   call_board                callList / resendCall          listRows/button @xeplr/workflow-api runsList (the workflow's runs)

var { register, callActions } = require('@xeplr/actions');
var { slackChannels, connectionChoices } = require('@xeplr/connections');
var { runsList } = require('@xeplr/workflow-api');
var factory = require('@xeplr/factory');
var notifier = require('../lib/notifier');

var NO_VALUE_OPS = ['isEmpty', 'notEmpty'];

// ── notification_edit ────────────────────────────────────────────────────

register({
  name: 'notificationBeforeSave',
  event: 'beforeSave',
  description: 'Gives a new notification the address senders post to (a hook id nobody can guess) and its API key. An existing one keeps both, whatever the form sends; the key and the secret\'s hash never come from the form.',
  execute: function(ctx) {
    var name = String(ctx.values.name || '').replace(/\s+/g, ' ').trim();
    if (!name) ctx.reject('Give the notification a name', { field: 'name' });
    var prev = ctx.previous || {};
    var v = Object.assign({}, ctx.values, { name: name, hookId: prev.hookId || notifier.newHookId() });
    if (prev.apiKey && prev.secretHash) {
      v.apiKey = prev.apiKey;
      v.secretHash = prev.secretHash;
    } else {
      // A new notification (or one made before keys): a key, and the hash of a
      // secret nobody has seen — "New secret" gives one to send.
      var keys = notifier.newKeys();
      v.apiKey = keys.apiKey;
      v.secretHash = keys.secretHash;
    }
    v.secret = prev.secret || null;
    return v;
  }
});

register({
  name: 'newNotificationSecret',
  event: 'button',
  description: 'Makes a new secret for the notification\'s API key and shows it once. The old secret stops working at once; only the new one\'s hash is kept.',
  inputSchema: [],
  execute: async function(args) {
    var s = args.system;
    var r = s.record || {};
    var made = notifier.newSecret();
    var patch = { secretHash: made.secretHash, secret: null };
    if (!r.apiKey) patch.apiKey = notifier.newKeys().apiKey;
    var knex = await require('../db/setup');
    await knex('notifications').where({ id: String(s.id) }).update(patch);
    return { message: 'New secret — copy it now, it is not shown again: ' + made.secret };
  }
});

register({
  name: 'notificationAddress',
  event: 'recordDetails',
  description: 'Where senders post this notification\'s calls, its API key, and the headers the key and secret go in.',
  execute: function(ctx) {
    var r = ctx.record || {};
    if (!r.hookId) return { sections: [] };
    var rows = [{ label: 'Address (POST, JSON)', text: notifier.hookAddress(r.hookId) }];
    rows.push({ label: 'Saying which app, company or channel', text: 'Add up to four ids to the address — ' + notifier.hookAddress(r.hookId) + '/<mtId1>/<mtId2>/… or ?mtId1=…&mtId2=… — and use them as mtId1…mtId4 in designs, only when, and actions' });
    if (r.apiKey) {
      rows.push({ label: 'API key', text: r.apiKey });
      rows.push({ label: 'Headers', text: 'X-Api-Key: the key · X-Api-Secret: the secret (New secret makes one)' });
    } else {
      rows.push({ label: 'Secret', text: r.secret ? 'Send it in the X-Hook-Secret header' : 'None — anyone with the address can post' });
    }
    if (!r.enabled) rows.push({ label: 'Turned off', text: 'Calls are refused until it is enabled again', tone: 'warning' });
    return { sections: [{ title: '', rows: rows }] };
  }
});

// ── notification_line_edit ───────────────────────────────────────────────

slackChannels.functions.forEach(register);

var postedPaths = notifier.postedPaths;

register({
  name: 'payloadPaths',
  event: 'suggest',
  description: 'Values senders posted — from recent calls and the designs\' samples — for a line\'s "only when".',
  execute: async function(ctx) {
    var want = String(ctx.query.q || '').toLowerCase();
    var out = [];
    (await postedPaths()).forEach(function(value, path) {
      if (want && path.toLowerCase().indexOf(want) === -1) return;
      out.push({ value: path, label: path, sub: value === undefined || value === null ? '' : 'e.g. ' + String(value).slice(0, 60) });
    });
    return out.slice(0, 20);
  }
});

/** A line's "only when", whole or empty: a field without a test or a value is refused on its own field. */
function whenOf(ctx, v) {
  var field = String(v.whenField || '').trim();
  if (!field) {
    v.whenField = null; v.whenOp = null; v.whenValue = null;
    return v;
  }
  v.whenField = field;
  v.whenOp = v.whenOp || 'eq';
  if (NO_VALUE_OPS.indexOf(v.whenOp) !== -1) v.whenValue = null;
  else if (v.whenValue === null || v.whenValue === undefined || String(v.whenValue).trim() === '') ctx.reject('Say what "' + field + '" is compared with', { field: 'whenValue' });
  return v;
}

/** The design a line names must be a text design (email and API send words). */
async function textDesignOr(ctx, designId, field) {
  if (!designId) return;
  var d = await factory.designs().get('text', String(designId)).catch(function() { return null; });
  if (!d) ctx.reject('Choose a text design: emails and API calls send words, not Slack blocks', { field: field || 'designId' });
}

register({
  name: 'notificationLineBeforeSave',
  event: 'beforeSave',
  description: 'Finds the channel typed among the saved Slack connections\' channels (when it was not picked from the list), and makes the "only when" whole or empty.',
  execute: async function(ctx) {
    var v = Object.assign({}, ctx.values);
    v.sender = v.sender || 'slack';
    var typed = String(v.channel || '').trim();
    if (!typed) ctx.reject('Choose the channel to post in', { field: 'channel' });

    var picked = v.slackConnectionId && ctx.previous && ctx.previous.channel === typed;
    if (!picked) {
      var hit = await slackChannels.pick(typed, { connectionId: v.slackConnectionId, channelId: v.slackChannelId });
      if (!hit || hit.none) {
        var why = hit && hit.problems && hit.problems.length ? ' (' + hit.problems.join('; ') + ')' : '';
        ctx.reject(hit && hit.connections === 0
          ? 'Save a Slack connection first: Settings → Connections → New → Slack'
          : 'No saved Slack connection can post to ' + typed + why + '. Pick one from the list, or invite the bot to a private channel: /invite @your-bot', { field: 'channel' });
      }
      v.channel = slackChannels.shownAs(hit);
      v.slackChannelId = hit.channelId;
      v.slackConnectionId = hit.connectionId;
    }

    return whenOf(ctx, v);
  }
});

// ── notification_email_edit ──────────────────────────────────────────────
var ADDRESS = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/;
var VALUE = /^\{\{\s*[^{}]+\s*\}\}$/;

register({
  name: 'emailRecipients',
  event: 'suggest',
  description: 'Who an email can go to: addresses used in other email lines, and values from the calls that hold an address ({{customer.email}}). Picked after a comma, it is added to the ones already there.',
  execute: async function(ctx) {
    var q = String(ctx.query.q || '');
    var cut = q.lastIndexOf(',');
    var before = cut === -1 ? '' : q.slice(0, cut + 1).trim() + ' ';
    var want = q.slice(cut + 1).trim().replace(/^\{+/, '').toLowerCase();
    var out = [];
    (await postedPaths()).forEach(function(value, path) {
      var looks = /mail/i.test(path) || ADDRESS.test(String(value || ''));
      if (!looks || (want && path.toLowerCase().indexOf(want) === -1)) return;
      out.push({ value: before + '{{' + path + '}}', label: '{{' + path + '}}', sub: 'From the call' + (value ? ', e.g. ' + String(value).slice(0, 60) : '') });
    });
    var knex = await require('../db/setup');
    var used = await knex('notification_emails').where({ isActive: true }).select('sendTo').catch(function() { return []; });
    var seen = new Set();
    used.forEach(function(r) {
      String(r.sendTo || '').split(/[,;]+/).map(function(a) { return a.trim(); }).forEach(function(a) {
        if (!ADDRESS.test(a) || seen.has(a) || (want && a.toLowerCase().indexOf(want) === -1)) return;
        seen.add(a);
        out.push({ value: before + a, label: a, sub: 'Used in another email' });
      });
    });
    return out.slice(0, 20);
  }
});

register({
  name: 'notificationEmailBeforeSave',
  event: 'beforeSave',
  description: 'Checks each address in "Send to" (an address, or a {{value}} from the call), keeps each once, and needs a subject and a text design.',
  execute: async function(ctx) {
    var v = Object.assign({}, ctx.values);
    var list = String(v.sendTo || '').split(/[,;\n]+/).map(function(a) { return a.trim(); }).filter(Boolean);
    if (!list.length) ctx.reject('Say who it goes to: an address, or a value from the call', { field: 'sendTo' });
    var wrong = list.filter(function(a) { return !ADDRESS.test(a) && !VALUE.test(a); });
    if (wrong.length) ctx.reject('Not an email address: ' + wrong.join(', ') + ' — or pick a {{value}} from the list', { field: 'sendTo' });
    if (list.length > 50) ctx.reject('At most 50 addresses', { field: 'sendTo' });
    v.sendTo = list.filter(function(a, i) { return list.indexOf(a) === i; }).join(', ');
    v.subject = String(v.subject || '').replace(/\s+/g, ' ').trim();
    if (!v.subject) ctx.reject('Give it a subject', { field: 'subject' });
    await textDesignOr(ctx, v.designId);
    return whenOf(ctx, v);
  }
});

// ── notification_api_call_edit ───────────────────────────────────────────────
connectionChoices.functions({ name: 'apiConnections', types: ['api'], fill: 'apiConnectionId' }).forEach(register);

register({
  name: 'notificationCallBeforeSave',
  event: 'beforeSave',
  description: 'Finds the API connection typed among the saved ones (when it was not picked from the list), keeps the path to the part after the address, and needs a text design when the words are sent.',
  execute: async function(ctx) {
    var v = Object.assign({}, ctx.values);
    var typed = String(v.connection || '').trim();
    if (!typed) ctx.reject('Choose the API connection to call', { field: 'connection' });
    var hit = await connectionChoices.pick(typed, ['api'], v.apiConnectionId);
    if (!hit) {
      var any = (await connectionChoices.find('', ['api'])).length;
      ctx.reject(any ? 'No saved API connection is called "' + typed + '". Pick one from the list' : 'Save an API connection first: Settings → Connections → New → API', { field: 'connection' });
    }
    v.connection = hit.label;
    v.apiConnectionId = hit.id;
    v.method = ['POST', 'PUT', 'PATCH'].indexOf(String(v.method || 'POST').toUpperCase()) !== -1 ? String(v.method || 'POST').toUpperCase() : 'POST';
    v.path = String(v.path || '').trim();
    if (/^https?:\/\//i.test(v.path)) ctx.reject('Only the part after the connection\'s address, e.g. /alerts — the address is the connection\'s', { field: 'path' });
    if (v.path && v.path.charAt(0) !== '/') v.path = '/' + v.path;
    v.sendWhat = ['received', 'message', 'both'].indexOf(v.sendWhat) !== -1 ? v.sendWhat : 'received';
    if (v.sendWhat !== 'received' && !v.designId) ctx.reject('Choose the design whose words are sent', { field: 'designId' });
    await textDesignOr(ctx, v.designId);
    return whenOf(ctx, v);
  }
});

// ── notification_action_edit ─────────────────────────────────────────────────

/**
 * Every action a line can run: those saved on the Actions page (this
 * company's — actionName "saved:<id>"; given a notification, only those that
 * take its calls), then those written for calls in code.
 * [{ label, actionName, sub }].
 */
async function runnable(ctx, notificationId) {
  var q = factory.table('call_actions', { user: ctx.user }).select('id', 'name', 'tableName', 'notificationId').orderBy('name');
  // A notification's line runs only the actions that take ITS calls.
  if (notificationId !== undefined) q = q.where({ notificationId: String(notificationId || '') });
  var saved = await q.catch(function() { return []; });
  return saved.map(function(a) { return { label: a.name, actionName: notifier.SAVED + a.id, sub: 'Save to a database · ' + a.tableName }; })
    .concat(callActions().map(function(a) { return { label: a.label, actionName: a.name, sub: a.description || a.name }; }));
}

/** The action a person typed or picked: the one picked first when it still has that name, else the first of that name. */
async function callActionOf(ctx, typed, chosenName, notificationId) {
  var want = String(typed || '').trim().toLowerCase();
  if (!want) return null;
  var same = (await runnable(ctx, notificationId)).filter(function(a) { return a.label.toLowerCase() === want || a.actionName.toLowerCase() === want; });
  return same.filter(function(a) { return a.actionName === chosenName; })[0] || same[0] || null;
}

register({
  name: 'callActionChoices',
  event: 'suggest',
  description: 'The actions saved on the Actions page, then those this app wrote for calls (functions/calls.js), whose name holds what is typed. Picking one fills actionName.',
  execute: async function(ctx) {
    var want = String((ctx.query && ctx.query.q) || '').trim().toLowerCase();
    return (await runnable(ctx)).filter(function(a) {
      return !want || a.label.toLowerCase().indexOf(want) !== -1;
    }).slice(0, 20).map(function(a) {
      return { value: a.label, label: a.label, sub: a.sub, fill: { actionName: a.actionName } };
    });
  }
});

register({
  name: 'actionChoices',
  event: 'fieldOptions',
  description: 'Every action this notification\'s line can run, listed at once: those saved for its calls ("saved:<id>", dependsOn notificationId), then those this app wrote for calls (functions/calls.js).',
  execute: async function(ctx) {
    return (await runnable(ctx, (ctx.values && ctx.values.notificationId) || '')).map(function(a) { return { id: a.actionName, name: a.label + ' — ' + a.sub }; });
  }
});

register({
  name: 'notificationActionBeforeSave',
  event: 'beforeSave',
  description: 'The action chosen must be one there is for this notification (saved for its calls, or written for calls); keeps its name beside it, and makes the "only when" whole or empty.',
  execute: async function(ctx) {
    var v = Object.assign({}, ctx.values);
    var all = await runnable(ctx, v.notificationId || '');
    var hit = all.filter(function(a) { return a.actionName === v.actionName; })[0]
      // A form from before the dropdown sends the name typed.
      || await callActionOf(ctx, v.action, v.actionName, v.notificationId || '');
    if (!hit) {
      ctx.reject(all.length ? 'Choose one of the actions' : 'There are no actions yet: choose ＋ New action to make one', { field: 'actionName' });
    }
    v.action = hit.label;
    v.actionName = hit.actionName;
    return whenOf(ctx, v);
  }
});

// ── slack_design_board ───────────────────────────────────────────────────

factory.designFunctions({ kind: 'text', list: 'textDesignList', remove: 'removeTextDesign', usedBy: notifier.usedBy, when: notifier.when }).forEach(register);
factory.designFunctions({ kind: 'slack', list: 'designList', remove: 'removeDesign', usedBy: notifier.usedBy, when: notifier.when }).forEach(register);

// ── call_board ───────────────────────────────────────────────────────────

/** What each line did, in a sentence: "#ops ✓ · #shipping — skipped". */
function linesText(run) {
  var t = run.triggerData || {};
  var out = run.steps && run.steps.send && run.steps.send.output;
  if (out && Array.isArray(out.lines)) {
    return out.lines.map(function(l) {
      return String(l.label || l.channel || 'Line ' + l.line) + (l.skipped ? ' — skipped' : l.ok ? ' ✓' : ' ✗ ' + l.error);
    }).join(' · ');
  }
  if (t.data && Array.isArray(t.data.lines) && !t.data.lines.length) return 'The notification has no lines';
  return '';
}

runsList({
  workflowKey: notifier.KEY,
  list: 'callList',
  again: 'resendCall',
  timeZone: notifier.TIME_ZONE,
  row: function(run) {
    var t = run.triggerData || {};
    var body = '';
    try { body = JSON.stringify(t.body || {}); } catch (e) { body = ''; }
    var out = run.steps && run.steps.send && run.steps.send.output;
    var said = run.status === 'success' ? 'Sent'
      : run.status === 'failed' ? (out && out.sent ? 'Partly sent' : 'Failed')
      : 'Sending';
    var row = {
      statusText: said,
      receivedAt: run.startedAt,
      receivedText: notifier.when(run.startedAt),
      notificationName: (t.data && t.data.notificationName) || '',
      linesText: linesText(run),
      preview: body.length > 160 ? body.slice(0, 159) + '…' : body
    };
    if (said === 'Partly sent') row.tone = 'warning';
    return row;
  }
}).forEach(register);
