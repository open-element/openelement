// Mirror www/playwright.config.ts: Firefox's content-process seatbelt sandbox
// cannot initialize inside the local macOS harness sandbox. Disabling it here
// keeps this fixture's Firefox project runnable; the shared fixture Playwright
// config should own this once updated.
process.env.MOZ_DISABLE_CONTENT_SANDBOX ??= '1';
