// THE DESIGNER'S ROUTES — /api/slack, behind the sign-in gate. The designs
// list, notifications, lines and calls are screens (@xeplr/factory's routes);
// these are what the Slack designer page (ui/src/pages/DesignEditor.jsx)
// needs beyond them:
//
//   GET    /designs/:id     one design, for the designer             slack:view    View Slack designs
//   POST   /designs         a new design                             slack:design  Save Slack designs
//   PUT    /designs/:id     a design changed                         slack:design  Save Slack designs
//   GET    /calls           what senders posted, as samples          slack:view    View Slack designs
//   GET    /channels        channels the saved bots see (Send test)  slack:view    View Slack designs
//   POST   /test            a design, filled with a sample, posted   slack:design  Send a Slack test
//
// Each route checks its `apis` row (migrations-auth/0007_slack.sql, which maps
// them to roles); `catalog` below lists the same, for base-apis to register.

var express = require('express');
var { requireApi } = require('@xeplr/base-apis');
var notifier = require('../lib/notifier');

var API = {
  view: 'View Slack designs',
  save: 'Save Slack designs',
  test: 'Send a Slack test'
};

function answer(fn) {
  return function(req, res) {
    Promise.resolve().then(function() { return fn(req, res); }).then(function(out) {
      if (!res.headersSent) res.json(out === undefined ? { ok: true } : out);
    }).catch(function(err) {
      if (res.headersSent) return;
      var status = err.status || (err.code === 'SLACK_INVALID' || err.code === 'SLACK_BAD_VALUE' ? 400 : err.name === 'SlackError' ? 502 : 500);
      if (status === 500) console.error('[slack]', err.stack || err.message);
      res.status(status).json({ message: status === 500 ? 'Something went wrong' : err.message, code: err.code || null, field: err.field || null, errors: err.errors || null });
    });
  };
}

/** A signal that fires when the person stops waiting. */
function stopWhenGone(req, res) {
  var ctl = new AbortController();
  res.on('close', function() { if (!res.writableFinished) ctl.abort(new Error('The request was closed')); });
  return ctl.signal;
}

var router = express.Router();

router.get('/designs/:id', requireApi(API.view), answer(function(req) {
  return notifier.getDesign(req.params.id);
}));

router.post('/designs', requireApi(API.save), answer(function(req) {
  return notifier.saveDesign(null, req.body && req.body.document, req.user);
}));

router.put('/designs/:id', requireApi(API.save), answer(function(req) {
  return notifier.saveDesign(req.params.id, req.body && req.body.document, req.user);
}));

router.get('/calls', requireApi(API.view), answer(async function(req) {
  var rows = await notifier.recentCalls(req.query.notificationId, req.query.limit);
  return {
    samples: rows.map(function(c) {
      return { id: c.id, label: c.notificationName + ' · ' + notifier.when(c.receivedAt), payload: c.payload };
    })
  };
}));

router.get('/channels', requireApi(API.view), answer(async function(req, res) {
  var found = await notifier.findChannels(req.query.q, stopWhenGone(req, res));
  return { channels: found.channels.slice(0, 200), problems: found.problems, bots: found.bots };
}));

router.post('/test', requireApi(API.test), answer(async function(req) {
  var b = req.body || {};
  if (!b.connectionId || !b.channelId) throw notifier.fail(400, 'Choose the channel the test goes to', 'channel');
  var posted = await notifier.sendTest(b.document, b.payload, String(b.connectionId), String(b.channelId));
  return { ok: true, channel: posted.channel, ts: posted.ts };
}));

router.API = API;

var catalog = {
  source: 'xeplr-slack-notifier',
  groups: ['slack:view', 'slack:design'],
  routes: [
    { method: 'GET', path: '/designs/:id', group: 'slack:view', label: API.view },
    { method: 'POST', path: '/designs', group: 'slack:design', label: API.save },
    { method: 'PUT', path: '/designs/:id', group: 'slack:design', label: API.save },
    { method: 'GET', path: '/calls', group: 'slack:view', label: API.view },
    { method: 'GET', path: '/channels', group: 'slack:view', label: API.view },
    { method: 'POST', path: '/test', group: 'slack:design', label: API.test }
  ],
  menus: [
    { name: 'Notifications', group: 'slack:view' },
    { name: 'Designs', group: 'slack:view' },
    { name: 'Calls', group: 'slack:view' }
  ]
};

module.exports = { router: router, catalog: catalog, API: API };
