import { createOpenElementNitroHandler } from '@openelement/router/nitro-mount';
import app from '../../dist/server/index.js';

export default createOpenElementNitroHandler({
  handler: (req, context) => app.fetch(req, context.env, context.platform),
});
