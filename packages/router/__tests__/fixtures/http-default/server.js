import app from './app.js';
import { toFetchHandler } from '@openelement/router/hono';

// The documented default: a thin WinterCG handler wrapping the internal Hono app.
export default toFetchHandler(app);
