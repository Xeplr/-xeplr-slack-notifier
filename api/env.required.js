/**
 * Mandatory env vars for the xeplr-slack-notifier API process. Checked at startup
 * (bin/www) and at build (`npm run check-env`).
 *
 * SPREAD EACH LIBRARY'S OWN LIST rather than re-typing its variable names.
 * The names belong to the library, so a new requirement it adds lands here on
 * the next upgrade with nothing to remember — and nothing drifts out of step.
 * Only APP-SPECIFIC names are written out literally below.
 */
module.exports = [
  // ENCRYPTION_KEY, AUTH_JWT_SECRET, AUTH_PORT, AUTH_DB_NAME,
  // XEPLR_AUTH_MIGRATIONS, AUTH_SUPER_ADMIN_EMAIL / _PASSWORD, REDIS_PREFIX,
  // AUTH_TENANT_HEADER, and the sign-up settings: AUTH_REGISTER_ROLES,
  // AUTH_ACTIVATION_URL, AUTH_RESET_URL
  ...require('@xeplr/auth').requiredEnv,

  // XEPLR_DATA_DIR — the one folder every file this app keeps lives under,
  // a folder per company inside it. Absolute, and never defaulted.
  ...require('@xeplr/actions').requiredEnv,

  // ENCRYPTION_KEY again — saved connections are sealed with it
  // (@xeplr/connections names its own requirement).
  ...require('@xeplr/connections').requiredEnv,

  // ── this app's own ──
  'XEPLR_SLACK_NOTIFIER_PORT',

  // Where the sign-in service is. createApp gates every route by default and
  // validates against this, so a missing one already stops the boot with a
  // named variable — listing it here just moves the same complaint to
  // `npm run check-env`, before anything starts at all.
  'AUTH_URL',

  // This app's own database. NEVER defaulted: a wrong-but-present name boots
  // clean, migrates, serves traffic and reads as EMPTY DATA rather than as an
  // error — the most expensive way for this to go wrong.
  'DB_API',
  'XEPLR_SLACK_NOTIFIER_CONNECTION',

  // Flows' own database (DB_WORKFLOW) — workflow is embedded in this API but
  // keeps its tables apart from yours. The library names it.
  ...require('@xeplr/workflow-api').embedRequiredEnv,

  // Flows' clock (DB_JOBS): a flow's schedules and timed work run as jobs of
  // @xeplr/jobs, in a database of their own. The library names it.
  ...require('@xeplr/jobs').requiredEnv,
];
