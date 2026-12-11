// DESIGNS — the messages notifications send. The "slack_design_board" screen
// has two lists: text designs (node "textList": rows from
// api/functions/slack.js textDesignList, Delete = removeTextDesign) and Slack
// designs (node "list": designList / removeDesign). A design opens in its
// designer (DesignEditor.jsx), chosen by the list it was opened from.
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { FactoryScreen } from '@xeplr/ui-factory'
import { factory } from '../api/factory.js'

export default function Designs() {
  const [screen, setScreen] = useState(null)
  const [error, setError] = useState(null)
  const navigate = useNavigate()

  useEffect(() => {
    factory.loadScreen('slack_design_board').then(setScreen, (e) => setError(e.message))
  }, [])

  return (
    <div className="app-page">
      {error && <div className="app-error">Could not load the designs — {error}</div>}
      {screen && (
        <FactoryScreen
          document={screen}
          {...factory.screenProps}
          urlKey="designs"
          onOpenRecord={({ id, node }) => {
            const base = node && node.id === 'textList' ? '/designs/text' : '/designs'
            navigate(id ? `${base}/${id}` : `${base}/new`)
          }}
        />
      )}
    </div>
  )
}
