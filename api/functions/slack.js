// WHAT THE NOTIFIER'S SCREENS DO — every function they name, by event.
//
//   screen                    names                          event
//   notification_edit         notificationBeforeSave         beforeSave     a new one gets its hook id; it never changes
//                             notificationAddress            recordDetails  "Where senders post": the address, the secret header
//   notification_line_edit    notificationLineBeforeSave     beforeSave     the channel → its Slack bot and id; the "only when" made whole
//                             slackChannels                  suggest        channels every saved Slack bot sees
//                             payloadPaths                   suggest        values senders posted (recent calls, designs' samples)
//   slack_design_board        designList                     listRows       the designs, what uses each
//                             removeDesign                   button         delete one no line uses
//   call_board                callList                       listRows       calls, by result, in a date range
//                             resendCall                     button         send a call's payload again
//
// The work is lib/notifier.js's; these only shape it for the screens. Times
// are written in the business's zone (notifier.when) — the screens show the
// text these write.

var { register } = require('@xeplr/actions');
var notifier = require('../lib/notifier');

var TIME_ZONE = notifier.TIME_ZONE;
var when = notifier.when;
var NO_VALUE_OPS = ['isEmpty', 'notEmpty'];
var STATUS = {
  received: { text: 'Sending', tone: 'muted' },
  sent: { text: 'Sent', tone: 'success' },
  partly: { text: 'Partly sent', tone: 'warning' },
  failed: { text: 'Failed', tone: 'danger' },
  skipped: { text: 'Skipped', tone: 'muted' },
  refused: { text: 'Refused', tone: 'danger' }
};

function escapeLike(s) {
  return String(s).replace(/[%_\\]/g, '\\$&');
}

// ── notification_edit ────────────────────────────────────────────────────

register({
  name: 'notificationBeforeSave',
  event: 'beforeSave',
  description: 'Gives a new notification the address senders post to (a hook id nobody can guess). An existing one keeps its address, whatever the form sends.',
  execute: function(ctx) {
    var name = String(ctx.values.name || '').replace(/\s+/g, ' ').trim();
    if (!name) ctx.reject('Give the notification a name', { field: 'name' });
    var hookId = ctx.previous && ctx.previous.hookId ? ctx.previous.hookId : notifier.newHookId();
    var secret = String(ctx.values.secret || '').trim();
    return Object.assign({}, ctx.values, { name: name, hookId: hookId, secret: secret || null });
  }
});

register({
  name: 'notificationAddress',
  event: 'recordDetails',
  description: 'Where senders post this notification\'s calls, and the header its secret goes in.',
  execute: function(ctx) {
    var r = ctx.record || {};
    if (!r.hookId) return { sections: [] };
    var rows = [
      { label: 'Address (POST, JSON)', text: notifier.hookAddress(r.hookId) },
      { label: 'Secret', text: r.secret ? 'Send it in the X-Notifier-Secret header' : 'None — anyone with the address can post' }
    ];
    if (!r.enabled) rows.push({ label: 'Turned off', text: 'Calls are refused until it is enabled again', tone: 'warning' });
    return { sections: [{ title: '', rows: rows }] };
  }
});

// ── notification_line_edit ───────────────────────────────────────────────

register({
  name: 'slackChannels',
  event: 'suggest',
  description: 'Channels the saved Slack bots can post in, by name. Picking one keeps which bot and which channel.',
  execute: async function(ctx) {
    var found = await notifier.findChannels(ctx.query.q);
    return found.channels.slice(0, 20).map(function(c) {
      return {
        value: '#' + c.name,
        label: '#' + c.name,
        sub: c.connectionLabel + (c.isPrivate ? ' · private' : ''),
        fill: { channelId: c.channelId, connectionId: c.connectionId }
      };
    });
  }
});

register({
  name: 'payloadPaths',
  event: 'suggest',
  description: 'Values senders posted — from recent calls and the designs\' samples — for a line\'s "only when".',
  execute: async function(ctx) {
    var m = await notifier.ui();
    var want = String(ctx.query.q || '').toLowerCase();
    var seen = new Map();
    function take(payload) {
      if (!payload || typeof payload !== 'object') return;
      m.samplePaths(payload).forEach(function(p) {
        if (p.list || seen.has(p.path)) return;
        seen.set(p.path, p.value);
      });
    }
    (await notifier.recentCalls(null, 20)).forEach(function(c) { take(c.payload); });
    (await notifier.listDesigns()).forEach(function(d) { take(d.document && d.document.sample); });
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
  description: 'Finds the channel typed among the saved Slack bots\' channels (when it was not picked from the list), and makes the "only when" whole or empty.',
  execute: async function(ctx) {
    var v = Object.assign({}, ctx.values);
    var typed = String(v.channel || '').replace(/^#/, '').trim();
    if (!typed) ctx.reject('Choose the channel to post in', { field: 'channel' });
    v.channel = '#' + typed;

    var picked = v.channelId && v.connectionId && ctx.previous && ctx.previous.channel === v.channel;
    if (!picked) {
      var found = await notifier.findChannels(typed);
      if (!found.bots) ctx.reject('Save a Slack bot first: Settings → Connections → New → Slack', { field: 'channel' });
      var exact = found.channels.filter(function(c) { return c.name.toLowerCase() === typed.toLowerCase(); });
      var mine = exact.filter(function(c) { return c.channelId === v.channelId && c.connectionId === v.connectionId; });
      var hit = mine[0] || exact[0];
      if (!hit) {
        ctx.reject('None of the saved Slack bots can see #' + typed + (found.problems.length ? ' (' + found.problems.join('; ') + ')' : '. Pick one from the list, or invite the bot to a private channel: /invite @your-bot'), { field: 'channel' });
      }
      v.channelId = hit.channelId;
      v.connectionId = hit.connectionId;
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

register({
  name: 'designList',
  event: 'listRows',
  description: 'The Slack message designs, newest change first, with how many notification lines send with each.',
  execute: async function(ctx) {
    var designs = await notifier.listDesigns(ctx.query.q);
    var knex = await notifier.db();
    var counts = {};
    if (await knex.schema.hasTable('notification_lines')) {
      (await knex('notification_lines').where('isActive', true).groupBy('designId').select('designId').count('* as n'))
        .forEach(function(r) { counts[r.designId] = Number(r.n); });
    }
    var rows = designs.map(function(d) {
      var blocks = (d.document && d.document.blocks) || [];
      var used = counts[d.id] || 0;
      return {
        id: d.id,
        name: d.name,
        blocksText: blocks.length + ' block' + (blocks.length === 1 ? '' : 's'),
        usedBy: used,
        usedByText: used ? used + ' line' + (used === 1 ? '' : 's') : 'Not used yet',
        changedAt: d.recordModifiedDate,
        changedText: when(d.recordModifiedDate)
      };
    });
    return { rows: rows };
  }
});

register({
  name: 'removeDesign',
  event: 'button',
  description: 'Deletes a design no notification line sends with.',
  inputSchema: { type: 'object', properties: {} },
  execute: async function(args) {
    var system = args.system;
    try {
      await notifier.removeDesign(system.id);
    } catch (err) {
      system.reject(err.message);
    }
    return { message: 'Deleted' };
  }
});

// ── call_board ───────────────────────────────────────────────────────────

register({
  name: 'callList',
  event: 'listRows',
  description: 'Calls senders made, newest first: what each line did with them. Chips by result; the date range is when they came.',
  execute: async function(ctx) {
    var knex = await notifier.db();
    var q = ctx.query || {};
    function base() {
      var b = knex('notification_calls').where('isActive', true);
      if (q.from) b.where('receivedAt', '>=', knex.raw("(?::date)::timestamp AT TIME ZONE ?", [q.from, TIME_ZONE]));
      if (q.to) b.where('receivedAt', '<', knex.raw("((?::date) + 1)::timestamp AT TIME ZONE ?", [q.to, TIME_ZONE]));
      if (q.q) {
        var like = '%' + escapeLike(q.q) + '%';
        b.where(function() { this.whereILike('notificationName', like).orWhereRaw('"payload"::text ILIKE ?', [like]); });
      }
      return b;
    }
    var counts = { all: 0, sent: 0, failed: 0, skipped: 0, refused: 0 };
    (await base().groupBy('status').select('status').count('* as n')).forEach(function(r) {
      var n = Number(r.n);
      counts.all += n;
      var key = r.status === 'partly' ? 'failed' : r.status;
      if (counts[key] !== undefined) counts[key] += n;
    });
    var list = base().orderBy('receivedAt', 'desc').limit(500);
    if (q.filter === 'failed') list.whereIn('status', ['failed', 'partly']);
    else if (q.filter && q.filter !== 'all') list.where('status', q.filter);
    var rows = (await list).map(function(c) {
      var lines = Array.isArray(c.lines) ? c.lines : [];
      var said = STATUS[c.status] || { text: c.status, tone: 'muted' };
      var linesText = c.error && !lines.length ? c.error : lines.map(function(l) {
        return String(l.channel || '') + (l.skipped ? ' — skipped' : l.ok ? ' ✓' : ' ✗ ' + l.error);
      }).join(' · ');
      return {
        id: c.id,
        receivedAt: c.receivedAt,
        receivedText: when(c.receivedAt),
        notificationName: c.notificationName,
        linesText: linesText,
        status: c.status,
        statusText: said.text,
        tone: said.tone,
        preview: c.payload ? notifier.preview(c.payload) : ''
      };
    });
    return { rows: rows, counts: counts };
  }
});

register({
  name: 'resendCall',
  event: 'button',
  description: 'Sends what a sender posted again, through the notification\'s lines as they are now — a new call on the list.',
  inputSchema: { type: 'object', properties: {} },
  execute: async function(args) {
    var system = args.system;
    var row;
    try {
      row = await notifier.resend(system.id);
    } catch (err) {
      system.reject(err.message);
    }
    return { message: (STATUS[row.status] || { text: row.status }).text + (row.error ? ': ' + row.error : '') };
  }
});
