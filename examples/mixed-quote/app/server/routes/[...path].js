import { createOpenElementNitroHandler } from '@openelement/router/nitro-mount';
import app from '../../dist/server/index.js';
import { streamEncoding } from '../../stream-encoding.js';

export default createOpenElementNitroHandler({
  async handler(req, context) {
    const response = await app.fetch(req, context.env, context.platform);
    return streamEncoding(req, response);
  },
});
