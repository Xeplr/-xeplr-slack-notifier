// A NOTIFICATION — its name, whether it is on, its secret, where senders post
// (the "notificationAddress" details panel) and its lines (a sub-table of
// notification_lines, each opening the line form in a popup). A line's Design
// and Post to boxes can make what they need there ("＋ New…", src/creators.jsx);
// New secret sits beside Save and Cancel.
//
// The form is the "notification_edit" screen. Its hook id is given by the
// server's notificationBeforeSave (api/functions/slack.js), never typed.
import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { FactoryScreen, FactoryHooks } from '@xeplr/ui-factory'
import { factory } from '../api/factory.js'
import { lineCreators } from '../creators.jsx'

// What the notification screens do in the browser: the defaults. Rules that
// must hold are server functions (api/functions/slack.js).
export class NotificationHooks extends FactoryHooks {
  get(ctx) {
    return super.get(ctx)
  }

  save(values, ctx) {
    return super.save(values, ctx)
  }

  delete(record, ctx) {
    return super.delete(record, ctx)
  }

  step(ctx) {
    return super.step(ctx)
  }

  actions(ctx) {
    return super.actions(ctx)
  }
}

export const notificationHooks = new NotificationHooks()

/** /notifications/new, or /notifications/:id. Save and Cancel go back to the list. */
export default function EditNotification() {
  const { id } = useParams()
  const navigate = useNavigate()
  const [screen, setScreen] = useState(null)
  const [record, setRecord] = useState(null)
  const [error, setError] = useState(null)

  useEffect(() => {
    factory.loadScreen('notification_edit').then(setScreen, (e) => setError(e.message))
  }, [])

  useEffect(() => {
    if (!id || id === 'new') return
    factory.fetchRecord({ screen: 'notification_edit', id }).then(setRecord, (e) => setError(e.message))
  }, [id])

  if (error) return <div className="app-error">Could not load the notification — {error}</div>
  if (!screen || (id && id !== 'new' && !record)) return null
  return (
    <div className="app-page">
      <FactoryScreen
        document={screen}
        record={record}
        {...factory.screenProps}
        hooks={notificationHooks}
        // The line popup's "＋ New design / webhook / bot" (src/creators.jsx).
        creators={lineCreators}
        urlKey="notification"
        onDone={() => navigate('/notifications')}
      />
    </div>
  )
}
