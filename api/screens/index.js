// THE SCREENS THIS APP SHIPS WITH — designed with @xeplr/ui-factory.
//
// Each entity is two screens: a list, and the add / edit form the list opens
// in a popup. Their records live in a REAL table named for the entity
// ("tasks"), one column per field.
//
// On startup (bin/www) every screen here that has never been published is
// published — which creates its table. One published already is updated from
// its file only while nobody has changed it in Configure UI → Forms; once a
// person has, the DATABASE holds the design and the file changes nothing
// (@xeplr/factory publishScreens).
//
// ADD ONE: follow "Create a new UI" in the project's CLAUDE.md — or ask Claude
// to, with the prompt there. Every form's folder holds the same files:
//
//   screens/<form>/<form>.entity.json       its name and fields
//   screens/<form>/<form>-list.screen.json  the list
//   screens/<form>/<form>-edit.screen.json  the add / edit form
//   screens/<form>/<form>.model.js          server model — getters / setters
//
// Code around a form's records — checks on save, an email after — is not in
// these folders: it is a FUNCTION in functions/, named in the screen's
// `events` (task-edit.screen.json names tidyTaskTitle).

module.exports = {
  // Publish order is worked out for you: a table before the dropdowns that
  // point at it, lists last.
  documents: [
    require('./task/task-edit.screen.json'),
    require('./task/task-list.screen.json'),
    // The notifier. Notifications before their lines (a line's dropdown
    // points at notifications); the two boards read tables made by
    // migrations/0003_slack.sql.
    require('./notification/notification-edit.screen.json'),
    require('./notification/notification-list.screen.json'),
    require('./notification_line/notification-line-edit.screen.json'),
    require('./notification_line/notification-line-list.screen.json'),
    // A notification's emails and API calls: lines of their own kinds.
    require('./notification_email/notification-email-edit.screen.json'),
    require('./notification_email/notification-email-list.screen.json'),
    require('./notification_api_call/notification-api-call-edit.screen.json'),
    require('./notification_api_call/notification-api-call-list.screen.json'),
    // Actions: the whole call handed to an action of this app's (functions/calls.js).
    // Actions saved on the Actions page, and their columns — before the
    // action lines, which offer them.
    require('./call_action/call-action-edit.screen.json'),
    require('./call_action/call-action-list.screen.json'),
    require('./call_action_column/call-action-column-edit.screen.json'),
    require('./call_action_column/call-action-column-list.screen.json'),
    require('./notification_action/notification-action-edit.screen.json'),
    require('./notification_action/notification-action-list.screen.json'),
    require('./slack_design/slack-design-board.screen.json'),
    require('./call/call-board.screen.json'),
    // Home: the three things a notification needs, as tiles (ui/src/pages/Home.jsx
    // hands in what each holds and its "＋ New" ways in).
    require('./home/home-board.screen.json')
  ],

  // How each table's values are shaped — see task/task.model.js.
  models: [
    require('./task/task.model'),
    require('./notification/notification.model'),
    require('./notification_line/notification-line.model'),
    require('./notification_email/notification-email.model'),
    require('./notification_api_call/notification-api-call.model'),
    require('./notification_action/notification-action.model'),
    require('./call_action/call-action.model'),
    require('./call_action_column/call-action-column.model')
  ]
};
