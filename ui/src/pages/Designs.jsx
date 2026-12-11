// DESIGNS — the Slack messages notifications send. The list is the
// "slack_design_board" screen (rows from api/functions/slack.js designList,
// Delete = its removeDesign button); a design opens in the Slack designer
// (DesignEditor.jsx).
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
          onOpenRecord={({ id }) => navigate(id ? `/designs/${id}` : '/designs/new')}
        />
      )}
    </div>
  )
}
