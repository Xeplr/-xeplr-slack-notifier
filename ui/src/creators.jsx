// "＋ NEW…" IN THE LINE FORM — what the notification line's boxes open when
// what they need does not exist yet (`addNew` in
// api/screens/notification_line/notification-line-edit.screen.json names
// these by key). Each is a ready-made page of a library, drawn in the form's
// popup; once it saves, the new one is picked in the box (@xeplr/ui-factory).
//
//   textDesign / slackDesign   the designers (as on /designs/text/new, /designs/new)
//   slackConnection            Settings → Connections' own form, Slack chosen,
//                              webhook or bot as the entry says (params.postsWith)
import { SlackDesignerPage, TextDesignerPage } from '@xeplr/ui-factory'
import { NewConnectionPage } from '@xeplr/ui-connections'
import { slack } from './api/slack.js'
import { text } from './api/text.js'
import { connections } from './api/connections.js'

// A designer in a popup: the designer's own Save, then the popup closes with
// the new design picked. Its selection goes in the URL under its own key, so
// it never takes the page's.
function designer(Page, api, name) {
  return {
    title: name,
    width: 1180,
    render: ({ done }) => (
      <div className="app-designer app-designer--popup">
        <div className="app-designer-canvas">
          <Page api={api} name={name} urlKey="newDesign" onSaved={(saved) => done({ id: saved.id, name: saved.name })} />
        </div>
      </div>
    )
  }
}

export const lineCreators = {
  textDesign: designer(TextDesignerPage, text, 'New text message'),
  slackDesign: designer(SlackDesignerPage, slack, 'New Slack message'),
  slackConnection: {
    title: 'New Slack connection',
    width: 600,
    // A webhook posts to its own channel: picked by its name. A bot's
    // channels are suggested once it is saved: type one in the box.
    render: ({ params, done, cancel }) => (
      <NewConnectionPage api={connections} type="slack" values={{ postsWith: params.postsWith || 'webhook' }}
        onSaved={(saved) => done(params.postsWith === 'bot' ? null : { value: saved.label, label: saved.label })}
        onCancel={cancel} />
    )
  }
}
