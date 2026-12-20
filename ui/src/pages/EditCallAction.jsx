// AN ACTION — saved once, run by the notifications that pick it. Today one
// kind: "Save to a database" — a saved database connection, one of its
// tables, add a row per call or update the row with the same key, and the
// columns (a sub-table of call_action_columns: each column takes a value
// from the call). "Fill columns from the table" and "Try it with the last
// call" are server functions (api/functions/callActions.js).
//
// The form is the "call_action_edit" screen; its Table and Key column ask the
// server again whenever the connection or table above them changes
// (dependsOn, @xeplr/ui-factory).
import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { FactoryScreen, FactoryHooks } from '@xeplr/ui-factory'
import { factory } from '../api/factory.js'

// What the action screens do in the browser: the defaults. Rules that must
// hold are server functions (api/functions/callActions.js).
export class CallActionHooks extends FactoryHooks {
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

export const callActionHooks = new CallActionHooks()

/** /actions/new, or /actions/:id. Save and Cancel go back to the list. */
export default function EditCallAction() {
  const { id } = useParams()
  const navigate = useNavigate()
  const [screen, setScreen] = useState(null)
  const [record, setRecord] = useState(null)
  const [error, setError] = useState(null)

  useEffect(() => {
    factory.loadScreen('call_action_edit').then(setScreen, (e) => setError(e.message))
  }, [])

  useEffect(() => {
    if (!id || id === 'new') return
    factory.fetchRecord({ screen: 'call_action_edit', id }).then(setRecord, (e) => setError(e.message))
  }, [id])

  if (error) return <div className="app-error">Could not load the action — {error}</div>
  if (!screen || (id && id !== 'new' && !record)) return null
  return (
    <div className="app-page">
      <FactoryScreen
        document={screen}
        record={record}
        {...factory.screenProps}
        hooks={callActionHooks}
        urlKey="action"
        onDone={() => navigate('/actions')}
      />
    </div>
  )
}
