// MODEL LAYER — the Slack designer's calls to the API's own routes
// (@xeplr/factory's Slack designer routes, at /api/factory/slack in api/app.js): a design, what senders
// posted (samples), the bots' channels, Send a test. authFetch carries the
// sign-in and returns the parsed body; createSlackApi takes it as it is.
import { authFetch } from '@xeplr/ui-account'
import { createSlackApi } from '@xeplr/ui-factory'

export const slack = createSlackApi({ fetch: authFetch, base: '/api/factory/slack' })
