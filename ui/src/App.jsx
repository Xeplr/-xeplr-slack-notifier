import { useMemo } from 'react'
import { Routes, Route, Outlet, Navigate, useNavigate } from 'react-router-dom'
import { authRoutes, authPath, authFetch, NavPage, ProtectedRoute, useAccess } from '@xeplr/ui-account'
import { AppSettingsPage } from '@xeplr/ui-setup'
import Home from './pages/Home.jsx'
import FlowDesigner from './pages/FlowDesigner.jsx'
import Journey from './pages/Journey.jsx'
import FlowsHome from './pages/FlowsHome.jsx'
import ConfigureUI from './pages/ConfigureUI.jsx'
import Connections from './pages/Connections.jsx'
import { FORM_MENU_PREFIX } from './menu.js'
import FormDesigner from './pages/FormDesigner.jsx'
import FormRecords from './pages/FormRecords.jsx'
import Notifications from './pages/Notifications.jsx'
import EditNotification from './pages/EditNotification.jsx'
import Designs from './pages/Designs.jsx'
import DesignEditor from './pages/DesignEditor.jsx'
import Calls from './pages/Calls.jsx'
import CallActions from './pages/CallActions.jsx'
import EditCallAction from './pages/EditCallAction.jsx'

// The rail is ICON-ONLY when collapsed, so a drawer item without one is
// invisible until somebody widens the rail. Same 24x24 stroke language the
// account library's own icons use.
const FlowsIcon = (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor"
       strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <rect x="3" y="3" width="6" height="6" rx="1" />
    <rect x="15" y="15" width="6" height="6" rx="1" />
    <path d="M9 6h4a2 2 0 0 1 2 2v7" />
  </svg>
)

const FormsIcon = (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor"
       strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <rect x="3" y="3" width="18" height="18" rx="2" />
    <path d="M3 9h18M9 21V9" />
  </svg>
)

const HomeIcon = (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor"
       strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
    <path d="M9 22V12h6v10" />
  </svg>
)

const NotificationsIcon = (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor"
       strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
    <path d="M13.73 21a2 2 0 0 1-3.46 0" />
  </svg>
)

const DesignsIcon = (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor"
       strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
    <path d="M8 9h8M8 13h5" />
  </svg>
)

const CallsIcon = (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor"
       strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M22 12h-6l-2 3h-4l-2-3H2" />
    <path d="M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" />
  </svg>
)

const ActionsIcon = (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor"
       strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <ellipse cx="12" cy="5" rx="8" ry="3" />
    <path d="M4 5v6c0 1.66 3.58 3 8 3s8-1.34 8-3V5" />
    <path d="M4 11v6c0 1.66 3.58 3 8 3s8-1.34 8-3v-6" />
  </svg>
)

// Module-level (stable reference) so NavPage's memoization actually holds.
const notifications = { count: 0, onClick: () => {} }

// Rendered above the framework's built-in Profile / Change Password section.
// `key` is the menu row it matches (shown only to roles given that row); what
// people read is its label, changed in Configure UI → Menu.
const settingsOverrides = [
  { key: 'Admin', path: authPath('userRoles') },
  // Super Admin only (migrations-auth/0003): every form, and the side rail.
  { key: 'Configure UI', path: '/configure' },
  // Admins (@xeplr/connections' migrations-auth): Google Sheets, Shopify,
  // databases, APIs, S3 — what flows and jobs read from and write to.
  { key: 'Connections', path: '/settings/connections' },
  // Super Admin only (migrations-auth/0006): the install's own settings — the
  // env file — changed in place; the app restarts into them (@xeplr/ui-setup).
  { key: 'App settings', path: '/settings/app' }
]


// Layout route: NavPage and the routed page are independent siblings, and this
// holds no state of its own — lifting page state up here would re-render the
// nav on every unrelated change.
function Shell() {
  const navigate = useNavigate()

  const { access } = useAccess()
  const menus = (access && access.menus) || []

  // The drawer's catalog, by KEY. A key must match a `menus` row's name —
  // @xeplr/ui-account drops unknown keys SILENTLY, so a typo removes the item
  // with no error anywhere. The text shown is the row's label (Configure UI →
  // Menu), in the order set there — never written here. `path` is how the rail
  // marks the page you are on (and /notifications/12 still counts as Notifications).
  //
  // GROUPS: Home alone at the top, then the notifier's three pages together,
  // then Flows; a gap between them in the rail, a small heading in the open
  // menu. The order inside comes from the menu rows (0008_menu_order.sql).
  const drawerItems = useMemo(() => [
    { key: 'Home', icon: HomeIcon, path: '/home', clickHandler: () => navigate('/home') },
    // The notifier (migrations-auth/0007_slack.sql).
    { key: 'Notifications', group: 'Notifier', icon: NotificationsIcon, path: '/notifications', clickHandler: () => navigate('/notifications') },
    { key: 'Designs', group: 'Notifier', icon: DesignsIcon, path: '/designs', clickHandler: () => navigate('/designs') },
    { key: 'Calls', group: 'Notifier', icon: CallsIcon, path: '/calls', clickHandler: () => navigate('/calls') },
    { key: 'Actions', group: 'Notifier', icon: ActionsIcon, path: '/actions', clickHandler: () => navigate('/actions') },
    // Always in the rail — the page says when Xeplr Workflow is not connected.
    { key: 'Flows', group: 'Automation', icon: FlowsIcon, path: '/flows', clickHandler: () => navigate('/flows') },
    // Every form added to the menu, with no code: "form:crop" opens /forms/crop.
    ...menus.filter((key) => key.startsWith(FORM_MENU_PREFIX)).map((key) => ({
      key, group: 'Records', icon: FormsIcon,
      path: '/forms/' + key.slice(FORM_MENU_PREFIX.length),
      clickHandler: () => navigate('/forms/' + key.slice(FORM_MENU_PREFIX.length))
    }))
  ], [navigate, menus])

  return (
    <div className="app">
      {/* The xeplr X: `logo` in the phone's top bar and the open menu,
          `expandedLogo` the wordmark the open menu shows; the tab's icon is
          public/favicon.png (index.html). The rail's top button is ☰. */}
      <NavPage
        logo="/logo.png"
        expandedLogo="/logo-wide.png"
        notifications={notifications}
        settingsOverrides={settingsOverrides}
        drawerItems={drawerItems}
      />
      <main className="main"><Outlet /></main>
    </div>
  )
}

export default function App() {
  return (
    <Routes>
      {/* @xeplr/ui-account supplies every auth screen — login, register,
          forgot/reset password, activate, profile, change password, and the
          RBAC admin pages. We hand it our Shell so signed-in pages render in
          our own chrome. */}
      {authRoutes({}, { layout: <Shell /> })}

      <Route element={<ProtectedRoute><Shell /></ProtectedRoute>}>
        <Route path="/" element={<Navigate to="/home" replace />} />
        <Route path="/home" element={<Home />} />
        {/* The notifier: notifications (a page each), designs (the Slack
            designer), and the calls senders made. */}
        <Route path="/notifications" element={<Notifications />} />
        <Route path="/notifications/new" element={<EditNotification />} />
        <Route path="/notifications/:id" element={<EditNotification />} />
        <Route path="/actions" element={<CallActions />} />
        <Route path="/actions/new" element={<EditCallAction />} />
        <Route path="/actions/:id" element={<EditCallAction />} />
        <Route path="/designs" element={<Designs />} />
        <Route path="/designs/text/new" element={<DesignEditor kind="text" />} />
        <Route path="/designs/text/:id" element={<DesignEditor kind="text" />} />
        <Route path="/designs/new" element={<DesignEditor />} />
        <Route path="/designs/:id" element={<DesignEditor />} />
        <Route path="/calls" element={<Calls />} />
        <Route path="/forms/:form" element={<FormRecords />} />
        <Route path="/configure" element={<ConfigureUI />} />
        <Route path="/settings/connections" element={<Connections />} />
        <Route path="/settings/app" element={<AppSettingsPage base="/api/app-settings" fetch={authFetch} statusUrl="/setup/status" />} />
        <Route path="/configure/forms/:form/design/:part" element={<FormDesigner />} />
        {/* Flows — run by @xeplr/workflow inside this app's own API. */}
        <Route path="/flows" element={<FlowsHome />} />
        <Route path="/configure/flows/:flow" element={<FlowDesigner />} />
        {/* A journey: its run id joins the address once it starts, so it can be resumed. */}
        <Route path="/journey/:flow" element={<Journey />} />
        <Route path="/journey/:flow/:run" element={<Journey />} />
      </Route>

      <Route path="*" element={<Navigate to="/auth/login" replace />} />
    </Routes>
  )
}
