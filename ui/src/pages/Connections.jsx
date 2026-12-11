// SETTINGS → CONNECTIONS — /settings/connections.
//
// The systems this app reads from and writes to: a Google Sheet, a Shopify
// store, a database, another system's API, an S3 bucket. "Add a connection"
// asks WHAT first and then only that type's fields; passwords and keys are
// stored encrypted and never shown again. A flow step or a job names a saved
// connection and gets its login only while it runs.
//
// The page is @xeplr/ui-connections' — an upgrade reaches this app. The open
// form lives in the address (?connection=…), so a reload lands on it.
import { authFetch } from '@xeplr/ui-account'
import { ConnectionsPage, createConnectionsApi } from '@xeplr/ui-connections'

const api = createConnectionsApi({ fetch: authFetch, base: '/api/connections' })

export default function Connections() {
  return <ConnectionsPage api={api} />
}
