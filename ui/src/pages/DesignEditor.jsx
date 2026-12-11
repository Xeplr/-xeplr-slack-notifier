// THE DESIGNERS — a text message (/designs/text/new, /designs/text/:id) or a
// Slack message (/designs/new, /designs/:id). Web only (ui/pages.json):
// designing a message is building, done on a computer, like the form designer.
//
// Everything on it is @xeplr/ui-factory's: TextDesignerPage (plain words with
// {{values}}, for any sender) or SlackDesignerPage (Slack's own blocks) — the
// sample (typed, or a call a sender really made), the preview, Save, and
// "Send a test". This page only says which design and where the API is
// (api/text.js, api/slack.js).
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { SlackDesignerPage, TextDesignerPage } from '@xeplr/ui-factory'
import { slack } from '../api/slack.js'
import { text } from '../api/text.js'

const KINDS = {
  text: { Page: TextDesignerPage, api: text, name: 'New text message', base: '/designs/text' },
  slack: { Page: SlackDesignerPage, api: slack, name: 'New Slack message', base: '/designs' }
}

export default function DesignEditor({ kind = 'slack' }) {
  const { id } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const isNew = !id || id === 'new'
  const { Page, api, name, base } = KINDS[kind]

  return (
    // The app's designer layout (the form and flow designers'): the full
    // height below the top bar. Back to the list is the rail's Designs.
    <div className="app-designer">
      <div className="app-designer-canvas">
        <Page
          key={kind}
          api={api}
          id={isNew ? undefined : id}
          name={name}
          urlKey="design"
          // A new design has its id after the first Save: put it in the
          // address, so a refresh opens the same design.
          onSaved={(saved) => { if (isNew) navigate({ pathname: `${base}/${saved.id}`, search: location.search }, { replace: true }) }}
        />
      </div>
    </div>
  )
}
