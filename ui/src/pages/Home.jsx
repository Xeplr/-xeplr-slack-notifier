// HOME — the three things a notification needs, in the order they are made:
// where messages go (a Slack bot or webhook), what they say (a design), and
// when they are sent (a notification, whose lines pick a design and a place).
//
// The page is the "home_board" screen (api/screens/home): a tiles control.
// What the tiles say is handed in here — how many of each there are, the
// "＋ New" ways straight into making one, and which is the next to do.
// Counts come from the routes the pages themselves use; each request stops
// when the page is left.
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { FactoryScreen } from '@xeplr/ui-factory'
import { factory } from '../api/factory.js'
import { connections } from '../api/connections.js'

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`
const names = (rows, pick) => rows.slice(0, 3).map(pick).join(', ') + (rows.length > 3 ? '…' : '')

/** Each tile's words from what exists — null while it is being read, false when it cannot be. */
function tilesFrom({ slack, designs, notifications }) {
  const said = (rows, none, some) => (rows === null ? 'Reading…' : rows === false ? 'Not shown to you' : rows.length ? some(rows) : none)
  const tiles = [
    {
      key: 'Slack', label: '1 · Where messages go: Slack', path: '/settings/connections',
      description: said(slack, 'None yet. A bot posts to any channel it is in; a webhook to its own channel.', (r) => `${plural(r.length, 'saved', 'saved')}: ${names(r, (c) => c.label)}`),
      actions: slack === false ? [] : [{ label: '＋ New Slack connection', path: '/settings/connections?connection=new:slack' }],
      count: slack
    },
    {
      key: 'Designs', label: '2 · What they say: designs', path: '/designs',
      description: said(designs, 'None yet. Plain text for any sender, or Slack\'s own blocks.', (r) => `${plural(r.length, 'design', 'designs')}: ${names(r, (d) => d.name)}`),
      actions: [{ label: '＋ New text design', path: '/designs/text/new' }, { label: '＋ New Slack design', path: '/designs/new' }],
      count: designs
    },
    {
      key: 'Notifications', label: '3 · When they are sent: notifications', path: '/notifications',
      description: said(notifications, 'None yet. An address senders post to, and lines that pick a design and where it goes.', (r) => `${plural(r.length, 'notification', 'notifications')}: ${names(r, (n) => n.name)}`),
      actions: [{ label: '＋ New notification', path: '/notifications/new' }],
      count: notifications
    }
  ]
  // The first with none yet is the one to do next.
  const next = tiles.find((t) => Array.isArray(t.count) && !t.count.length)
  return tiles.map(({ count, ...t }) => (next && t.key === next.key ? { ...t, next: true } : t))
}

export default function Home() {
  const navigate = useNavigate()
  const [screen, setScreen] = useState(null)
  const [error, setError] = useState(null)
  const [have, setHave] = useState({ slack: null, designs: null, notifications: null })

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
    read('slack', () => connections.list('slack', { signal }))
    read('designs', () => factory.fetchOptions({ table: 'factory_designs', signal }))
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
        />
      )}
    </div>
  )
}
