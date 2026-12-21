// HOME — many notifications, and how one is made.
//
// The page is the "home_board" screen (api/screens/home):
//   - "Your notifications": a list worked out on the server
//     (functions/home.js homeNotifications) — each one's lines, last call,
//     and what needs looking at; a row opens the notification (openLink).
//   - the steps of making a notification, as tiles (where it goes, what it
//     says, the notification, its first call, what to save — an action
//     takes its values from that call): each says what you
//     already have (shared by every notification) and offers "＋ New" ways
//     straight into making one. The first step with nothing yet is marked next.
// Counts come from the routes the pages themselves use; each request stops
// when the page is left.
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { FactoryScreen } from '@xeplr/ui-factory'
import { factory } from '../api/factory.js'
import { connections } from '../api/connections.js'

const GROUP = 'Making a notification — at each step pick what you have, or make it there'
const names = (rows, pick) => rows.slice(0, 3).map(pick).join(', ') + (rows.length > 3 ? '…' : '')

/** Each tile's words from what exists — null while it is being read, false when it cannot be. */
function tilesFrom({ conns, designs, actions, notifications }) {
  const said = (rows, none, some) => (rows === null ? 'Reading…' : rows === false ? 'Not shown to you' : rows.length ? some(rows) : none)
  const typed = { slack: 'Slack', database: 'database', api: 'API' }
  const tiles = [
    {
      key: 'Connections', label: '1 · Where it goes', path: '/settings/connections', group: GROUP,
      description: said(conns, 'Nothing saved yet. A Slack bot or webhook, a database to save calls in, another system\'s API.',
        (r) => `${r.length} saved: ${names(r, (c) => `${c.label} (${typed[c.connectionType] || c.connectionType})`)}`),
      actions: conns === false ? [] : [
        { label: '＋ Slack', path: '/settings/connections?connection=new:slack' },
        { label: '＋ Database', path: '/settings/connections?connection=new:database' },
        { label: '＋ API', path: '/settings/connections?connection=new:api' }
      ],
      count: conns
    },
    {
      key: 'Designs', label: '2 · What it says', path: '/designs', group: GROUP,
      description: said(designs, 'No designs yet. The words of a message, with the call\'s values in them — plain text, or Slack\'s own blocks.',
        (r) => `${r.length} design${r.length === 1 ? '' : 's'}: ${names(r, (d) => d.name)}`),
      actions: [{ label: '＋ Text design', path: '/designs/text/new' }, { label: '＋ Slack design', path: '/designs/new' }],
      count: designs
    },
    {
      key: 'Notifications', label: '3 · The notification', path: '/notifications', group: GROUP,
      description: said(notifications, 'None yet. Its address and key, and its lines: each picks a design or action and where it goes, with "only when".',
        (r) => `${r.length} notification${r.length === 1 ? '' : 's'} — listed above`),
      actions: [{ label: '＋ New notification', path: '/notifications/new' }],
      count: notifications
    },
    {
      key: 'Calls', label: '4 · Its first call', path: '/calls', group: GROUP,
      description: 'Give the other system the notification\'s address, key and secret, and let it send one call. Calls shows what each line did — and an action takes its values from it.',
      actions: [{ label: 'Open Calls', path: '/calls' }]
    },
    {
      key: 'Actions', label: '5 · What to save (if calls should be kept)', path: '/actions', group: GROUP,
      description: said(actions, 'None yet — skip this if you only send messages. On a notification, ＋ New action saves each of its calls as a row in a database table, with values from its call.',
        (r) => `${r.length} action${r.length === 1 ? '' : 's'}: ${names(r, (a) => a.name)}`),
      actions: [{ label: '＋ New action', path: '/actions/new' }],
      optional: true
    }
  ]
  // The first with nothing yet is the one to do next (an optional step never is).
  const next = tiles.find((t) => !t.optional && Array.isArray(t.count) && !t.count.length)
  return tiles.map(({ count, optional, ...t }) => (next && t.key === next.key ? { ...t, next: true } : t))
}

export default function Home() {
  const navigate = useNavigate()
  const [screen, setScreen] = useState(null)
  const [error, setError] = useState(null)
  const [have, setHave] = useState({ conns: null, designs: null, actions: null, notifications: null })

  useEffect(() => {
    factory.loadScreen('home_board').then(setScreen, (e) => setError(e.message))
  }, [])

  useEffect(() => {
    const stop = new AbortController()
    const signal = stop.signal
    const read = (key, call) => call().then(
      (rows) => { if (!signal.aborted) setHave((h) => ({ ...h, [key]: Array.isArray(rows) ? rows : [] })) },
      () => { if (!signal.aborted) setHave((h) => ({ ...h, [key]: false })) }
    )
    read('conns', () => connections.list(['slack', 'database', 'api'], { signal }))
    read('designs', () => factory.fetchOptions({ table: 'factory_designs', signal }))
    read('actions', () => factory.fetchOptions({ table: 'call_actions', signal }))
    read('notifications', () => factory.fetchOptions({ table: 'notifications', signal }))
    return () => stop.abort()
  }, [])

  const menu = useMemo(() => tilesFrom(have), [have])

  return (
    <div className="app-page">
      {error && <div className="app-error">Could not load the home page — {error}</div>}
      {screen && (
        <FactoryScreen
          document={screen}
          {...factory.screenProps}
          menu={menu}
          onNavigate={(item) => navigate(item.path)}
          onOpenRecord={({ link }) => { if (link) navigate(link) }}
        />
      )}
    </div>
  )
}
