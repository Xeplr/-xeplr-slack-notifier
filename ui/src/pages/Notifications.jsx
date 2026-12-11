// NOTIFICATIONS — one per kind of call a sender makes (Shiprocket's shipment
// updates, a form tool's new entries). Each has its own address; its lines
// say which design goes to which channel. The list is the "notification_list"
// screen; a notification opens on a page of its own (EditNotification.jsx).
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { FactoryScreen } from '@xeplr/ui-factory'
import { factory } from '../api/factory.js'
import { notificationHooks } from './EditNotification.jsx'

export default function Notifications() {
  const [screen, setScreen] = useState(null)
  const [error, setError] = useState(null)
  const navigate = useNavigate()

  useEffect(() => {
    factory.loadScreen('notification_list').then(setScreen, (e) => setError(e.message))
  }, [])

  return (
    <div className="app-page">
      {error && <div className="app-error">Could not load the notifications — {error}</div>}
      {screen && (
        <FactoryScreen
          document={screen}
          {...factory.screenProps}
          hooks={notificationHooks}
          onOpenRecord={({ id }) => navigate(id ? `/notifications/${id}` : '/notifications/new')}
        />
      )}
    </div>
  )
}
