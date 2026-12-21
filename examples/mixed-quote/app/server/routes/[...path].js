import { createOpenElementNitroHandler } from '@openelement/router/nitro-mount';
import serve from '../../dist/server/index.js';
import { streamEncoding } from '../../stream-encoding.js';

export default createOpenElementNitroHandler({
  async handler(req) {
    const response = await serve({ req });
    return streamEncoding(req, response);
  },
});
