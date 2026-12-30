import { createOpenElementNitroHandler } from '@openelement/router/internal/nitro-mount';
import serve from '../../dist/server/index.js';

export default createOpenElementNitroHandler({
  handler: (req, context) => serve(req, context.env, context.platform),
});
