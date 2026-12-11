// MODEL LAYER — the saved connections' routes (@xeplr/connections, at
// /api/connections in api/app.js): the Connections page and the line form's
// "＋ New webhook / bot" both use this one client. authFetch carries the
// sign-in and returns the parsed body.
import { authFetch } from '@xeplr/ui-account'
import { createConnectionsApi } from '@xeplr/ui-connections'

export const connections = createConnectionsApi({ fetch: authFetch, base: '/api/connections' })
