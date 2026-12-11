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
//   slack_design_board        textDesignList / removeTextDesign  listRows/button @xeplr/factory designFunctions (text)
//                             designList / removeDesign      listRows/button @xeplr/factory designFunctions (slack)
//   call_board                callList / resendCall          listRows/button @xeplr/workflow-api runsList (the workflow's runs)

var { register } = require('@xeplr/actions');
var { slackChannels } = require('@xeplr/connections');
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

register({
  name: 'payloadPaths',
  event: 'suggest',
  description: 'Values senders posted — from recent calls and the designs\' samples — for a line\'s "only when".',
  execute: async function(ctx) {
    var m = await import('@xeplr/ui-factory/model');
    var want = String(ctx.query.q || '').toLowerCase();
    var seen = new Map();
    function take(payload) {
      if (!payload || typeof payload !== 'object') return;
      m.samplePaths(payload).forEach(function(p) {
        if (!p.list && !seen.has(p.path)) seen.set(p.path, p.value);
      });
    }
    (await notifier.recentCalls(20)).forEach(function(c) { take(c.payload); });
    var designs = factory.designs();
    var kinds = ['text', 'slack'];
    for (var k = 0; k < kinds.length; k++) {
      var all = await designs.list(kinds[k]);
      for (var i = 0; i < all.length; i++) take(((await designs.get(kinds[k], all[i].id)).document || {}).sample);
    }
    var out = [];
    seen.forEach(function(value, path) {
      if (want && path.toLowerCase().indexOf(want) === -1) return;
      out.push({ value: path, label: path, sub: value === undefined || value === null ? '' : 'e.g. ' + String(value).slice(0, 60) });
    });
    return out.slice(0, 20);
  }
});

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

    var field = String(v.whenField || '').trim();
    if (!field) {
      v.whenField = null; v.whenOp = null; v.whenValue = null;
    } else {
      v.whenField = field;
      v.whenOp = v.whenOp || 'eq';
      if (NO_VALUE_OPS.indexOf(v.whenOp) !== -1) v.whenValue = null;
      else if (v.whenValue === null || v.whenValue === undefined || String(v.whenValue).trim() === '') ctx.reject('Say what "' + field + '" is compared with', { field: 'whenValue' });
    }
    return v;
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
