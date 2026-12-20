// ACTIONS FOR CALLS — what a notification's "Run an action" lines run.
//
// A line names one of these; when a call comes in, the action gets the WHOLE
// call, exactly as the sender posted it, and decides what to do with it:
// which database, which table, add a row or update one, anything. The
// notifier only hands it over (@xeplr/actions `action` sender).
//
// Register each with `event: 'call'` and a `label` (what a person picks in
// the line's Action box). It is called as execute({ data, line, signal, log }):
//
//   data    the call, as it came
//   signal  the run's stop switch — pass it on to every query, so a stopped
//           run stops in the database too (and give each query a time limit)
//   log     a line in the call's log
//
// What it returns is kept on the call's line (Calls shows ✓); what it throws
// fails that line with its message (✗), and the notification's other lines
// still run. Restart the API after adding one.
//
// Example — keep each courier update in a database saved under Settings →
// Connections:
//
//   var { register } = require('@xeplr/actions');
//   register({
//     name: 'save-shipment-event',
//     label: 'Save shipment updates',
//     event: 'call',
//     description: 'Keeps each courier update in the shipments database.',
//     execute: async function({ data, signal }) {
//       // open the database, write what this call means, with `signal`
//       return { saved: 1, awb: data.awb };
//     }
//   });
