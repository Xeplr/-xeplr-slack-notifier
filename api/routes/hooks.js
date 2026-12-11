// WHERE SENDERS POST — PUBLIC (app.js names /api/hooks in auth.publicPaths).
// A shop, a courier, a form tool: none of them can sign in, so the address
// itself is the key — a hook id nobody can guess (lib/notifier newHookId) —
// plus, when the notification has one, the secret in X-Notifier-Secret.
//
//   POST /api/hooks/:hookId   a JSON object → 202 { received: true, call }
//                             404 no notification has this address
//                             403 turned off, or the secret does not match
//                             400 not a JSON object
//
// The answer goes before Slack is posted to: a sender that waits too long
// sends the same call again. What each line did is on the Calls page.
//
// Its `apis` row (public) is in migrations-auth/0007_slack.sql.
var express = require('express');
var notifier = require('../lib/notifier');

var router = express.Router();

router.post('/:hookId', function(req, res) {
  notifier.receive(req.params.hookId, req.body, req.headers).then(function(out) {
    res.status(202).json({ received: true, call: out.callId });
  }).catch(function(err) {
    var status = err.status || 500;
    if (status === 500) console.error('[hooks]', err.stack || err.message);
    res.status(status).json({ received: false, message: status === 500 ? 'Something went wrong' : err.message });
  });
});

module.exports = router;
