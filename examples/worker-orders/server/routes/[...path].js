import { createOpenElementNitroHandler } from '@openelement/router/nitro-mount';
import serve from '../../dist/server/index.js';

export default createOpenElementNitroHandler({
  handler: (req, context) => serve({ req, env: context.env, platform: context.platform }),
});
