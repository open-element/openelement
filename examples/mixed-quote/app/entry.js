import serve from './dist/server/index.js';

/**
 * The application exports a thin WinterCG fetch handler. The example's
 * caching experiment and check scripts call the built entry with an event
 * object (`{ req, env?, platform?, onComplete? }`), so this bridge forwards to
 * the standard `(request, env?, platform?)` handler. The optional `onComplete`
 * callback used by the ISR experiment travels on `env` to `c.env.onComplete`;
 * a deployment binding of that name is unused.
 */
export function eventHandler(application) {
  return ({ req, env, platform, onComplete }) =>
    application(req, onComplete ? { ...env, onComplete } : env, platform);
}

export default eventHandler(serve);
