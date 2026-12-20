// ACTIONS — what a notification can run on each call, saved in the app
// ("Save to a database"). The list is the "call_action_list" screen; an
// action opens on a page of its own (EditCallAction.jsx). A notification's
// Actions sub-table picks one of these.
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { FactoryScreen } from '@xeplr/ui-factory'
import { factory } from '../api/factory.js'
import { callActionHooks } from './EditCallAction.jsx'

export default function CallActions() {
  const [screen, setScreen] = useState(null)
  const [error, setError] = useState(null)
  const navigate = useNavigate()

  useEffect(() => {
    factory.loadScreen('call_action_list').then(setScreen, (e) => setError(e.message))
  }, [])

  return (
    <div className="app-page">
      {error && <div className="app-error">Could not load the actions — {error}</div>}
      {screen && (
        <FactoryScreen
          document={screen}
          {...factory.screenProps}
          hooks={callActionHooks}
          onOpenRecord={({ id }) => navigate(id ? `/actions/${id}` : '/actions/new')}
        />
      )}
    </div>
  )
}
