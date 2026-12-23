import { createOpenElementNitroHandler } from '@openelement/router/nitro-mount';
import serve from '../../dist/server/index.js';
import { streamEncoding } from '../../stream-encoding.js';

export default createOpenElementNitroHandler({
  async handler(req, context) {
    const response = await serve(req, context.env, context.platform);
    return streamEncoding(req, response);
  },
});
