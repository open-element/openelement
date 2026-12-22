import app from './dist/server/index.js';

/**
 * The application exports a Hono app. The example's caching experiment and
 * check scripts call the built entry with an event object
 * (`{ req, env?, platform?, onComplete? }`), so this bridge forwards to
 * `app.fetch`. The optional `onComplete` callback used by the ISR experiment
 * travels on `c.env.onComplete`; a deployment binding of that name is unused.
 */
export function eventHandler(application) {
  return ({ req, env, platform, onComplete }) =>
    application.fetch(req, onComplete ? { ...env, onComplete } : env, platform);
}

export default eventHandler(app);
