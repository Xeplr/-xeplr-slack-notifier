// THE SLACK DESIGNER — /designs/new and /designs/:id. Web only (ui/pages.json):
// designing a message is building, done on a computer, like the form designer.
//
// Everything on it is @xeplr/ui-factory's SlackDesignerPage: the blocks, the
// sample (typed, or a call a sender really made), the preview drawn as Slack
// draws it, Save, and "Send a test" to a channel the saved bots see. This page
// only says which design and where the API is (api/slack.js).
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { SlackDesignerPage } from '@xeplr/ui-factory'
import { slack } from '../api/slack.js'

export default function DesignEditor() {
  const { id } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const isNew = !id || id === 'new'

  return (
    // The app's designer layout (the form and flow designers'): the full
    // height below the top bar. Back to the list is the rail's Designs.
    <div className="app-designer">
      <div className="app-designer-canvas">
        <SlackDesignerPage
          api={slack}
          id={isNew ? undefined : id}
          name="New Slack message"
          urlKey="design"
          // A new design has its id after the first Save: put it in the
          // address, so a refresh opens the same design.
          onSaved={(saved) => { if (isNew) navigate({ pathname: `/designs/${saved.id}`, search: location.search }, { replace: true }) }}
        />
      </div>
    </div>
  )
}
