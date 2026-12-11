// MODEL LAYER — the text designer's calls to the API's own routes
// (@xeplr/factory's text design routes, at /api/factory/text in api/app.js):
// a design, what senders posted (samples), Send a test. authFetch carries the
// sign-in and returns the parsed body; createTextApi takes it as it is.
import { authFetch } from '@xeplr/ui-account'
import { createTextApi } from '@xeplr/ui-factory'

export const text = createTextApi({ fetch: authFetch, base: '/api/factory/text' })
