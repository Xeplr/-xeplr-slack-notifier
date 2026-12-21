// HOME — "Your notifications": each notification, what its lines do, its
// last call and whether something needs looking at. The list on the
// home_board screen (rowsFrom homeNotifications); a row opens the
// notification's page (openLink).
//
//   home_board   homeNotifications   listRows   here
//
// Read through factory.table: this company's rows only, active ones.

var { register } = require('@xeplr/actions');
var factory = require('@xeplr/factory');
var notifier = require('../lib/notifier');

// A line of each kind → [{ notificationId, text, problem? }].
var KINDS = [
  { table: 'notification_lines', text: function(r, n) { return 'Slack → ' + (r.channel || '?') + n.design(r.designId); },
    problem: function(r, n) { return !r.designId ? 'a Slack line has no design' : !n.designs.has(String(r.designId)) ? 'a Slack line\'s design was deleted' : null; } },
  { table: 'notification_emails', text: function(r, n) { return 'Email → ' + (r.sendTo || '?') + n.design(r.designId); },
    problem: function(r, n) { return !r.designId ? 'an email line has no design' : !n.designs.has(String(r.designId)) ? 'an email line\'s design was deleted' : null; } },
  { table: 'notification_api_calls', text: function(r) { return 'API call → ' + (r.path || '/'); }, problem: function() { return null; } },
  { table: 'notification_actions', text: function(r) { return 'Action → ' + (r.action || r.actionName || '?'); },
    problem: function(r, n) {
      var name = String(r.actionName || '');
      if (!name) return 'an action line has no action';
      return name.indexOf(notifier.SAVED) === 0 && !n.actions.has(name.slice(notifier.SAVED.length)) ? 'an action line\'s action was deleted' : null;
    } }
];

/** Rows of a table this app may not have made yet: [] then. */
function rowsOf(name, user, cols) {
  return factory.table(name, { user: user }).select(cols).catch(function() { return []; });
}

register({
  name: 'homeNotifications',
  event: 'listRows',
  description: 'Each notification with what its lines do (Slack, email, API call, action), its last call, and what needs looking at: no lines, a design or action deleted, a call that failed.',
  execute: async function(ctx) {
    var user = ctx.user;
    var found = await Promise.all([
      rowsOf('notifications', user, ['id', 'name', 'enabled']),
      rowsOf('factory_designs', user, ['id', 'name']),
      rowsOf('call_actions', user, ['id']),
      notifier.lastCalls().catch(function() { return new Map(); })
    ].concat(KINDS.map(function(k) { return rowsOf(k.table, user, ['*']); })));
    var notes = found[0], calls = found[3];
    var names = new Map(found[1].map(function(d) { return [String(d.id), d.name]; }));
    var known = {
      designs: names,
      actions: new Set(found[2].map(function(a) { return String(a.id); })),
      design: function(id) { return id && names.has(String(id)) ? ' · ' + names.get(String(id)) : ''; }
    };
    var lines = new Map();
    KINDS.forEach(function(k, i) {
      found[4 + i].forEach(function(r) {
        var id = String(r.notificationId);
        if (!lines.has(id)) lines.set(id, []);
        lines.get(id).push({ text: k.text(r, known) + (r.enabled ? '' : ' (off)'), on: Boolean(r.enabled), problem: r.enabled ? k.problem(r, known) : null });
      });
    });
    var q = String((ctx.query && ctx.query.q) || '').trim().toLowerCase();
    var rows = notes.map(function(n) {
      var own = lines.get(String(n.id)) || [];
      var last = calls.get(String(n.id));
      var problem = own.map(function(l) { return l.problem; }).filter(Boolean)[0];
      var status = !n.enabled ? ['Off', 'muted']
        : !own.some(function(l) { return l.on; }) ? ['No lines yet', 'warning']
        : problem ? ['Look: ' + problem, 'danger']
        : last && last.status === 'failed' ? ['Last call failed', 'danger']
        : !last ? ['Waiting for a call', 'muted']
        : ['Working', 'success'];
      return {
        id: n.id,
        name: n.name,
        linesText: own.length ? own.map(function(l) { return l.text; }).join('  ·  ') : 'No lines yet: open it and add one',
        lastAt: last ? new Date(last.at).toISOString() : '',
        lastText: last ? notifier.when(last.at) + (last.today ? ' · ' + last.today + ' today' : '') : 'No calls yet',
        statusText: status[0],
        tone: status[1],
        link: '/notifications/' + n.id
      };
    }).filter(function(r) { return !q || r.name.toLowerCase().indexOf(q) !== -1 || r.linesText.toLowerCase().indexOf(q) !== -1; });
    rows.sort(function(a, b) { return (b.lastAt || '').localeCompare(a.lastAt || '') || a.name.localeCompare(b.name); });
    return { rows: rows, counts: { all: rows.length } };
  }
});
