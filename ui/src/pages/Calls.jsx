// CALLS — every call senders made, what each line did with it, and Slack's
// answer. The "call_board" screen: rows from api/functions/slack.js callList,
// "Send again" = its resendCall button.
import { useEffect, useState } from 'react'
import { FactoryScreen } from '@xeplr/ui-factory'
import { factory } from '../api/factory.js'

export default function Calls() {
  const [screen, setScreen] = useState(null)
  const [error, setError] = useState(null)

  useEffect(() => {
    factory.loadScreen('call_board').then(setScreen, (e) => setError(e.message))
  }, [])

  return (
    <div className="app-page">
      {error && <div className="app-error">Could not load the calls — {error}</div>}
      {screen && <FactoryScreen document={screen} {...factory.screenProps} urlKey="calls" />}
    </div>
  )
}
