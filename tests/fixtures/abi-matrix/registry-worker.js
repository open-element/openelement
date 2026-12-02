import { createServer } from 'node:http';
import { parentPort, workerData } from 'node:worker_threads';

let hits = 0;
let origin = '';
const server = createServer((request, response) => {
  hits += 1;
  if (request.url === '/registry-fixture') {
    response.setHeader('content-type', 'application/json');
    response.end(
      JSON.stringify({
        name: 'registry-fixture',
        'dist-tags': { latest: '1.0.0' },
        versions: {
          '1.0.0': {
            name: 'registry-fixture',
            version: '1.0.0',
            dist: {
              tarball: origin + '/registry-fixture-1.0.0.tgz',
              integrity: workerData.integrity,
            },
          },
        },
      }),
    );
  } else if (request.url === '/registry-fixture-1.0.0.tgz') {
    response.setHeader('content-type', 'application/octet-stream');
    response.end(Buffer.from(workerData.tarBytes));
  } else {
    response.statusCode = 404;
    response.end('not found');
  }
});
parentPort.on('message', (message) => {
  if (message.type === 'read-hits') parentPort.postMessage({ type: 'hits', hits });
});
server.listen(0, '127.0.0.1', () => {
  origin = 'http://127.0.0.1:' + String(server.address().port);
  parentPort.postMessage({ type: 'listening', origin });
});
