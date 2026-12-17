import { createServer } from 'node:http';
import { createConnection, createServer as createTcpServer } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';

const upstream = 'http://mediamtx:9997';
let armed;
let fault;
let writes = [];
let reads = {};
let delayNextProbe = false;
const mutation = /^\/v3\/config\/paths\/(add|patch|replace|delete)\/(camera_[a-f0-9]{32}_(?:main|sub))$/;

function json(response, status, data) {
  response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(data));
}

createServer(async (request, response) => {
  const { url, method } = request;
  try {
    if (url === '/test/trace' && method === 'GET') return json(response, 200, { fault, writes, reads });
    if (url === '/test/trace' && method === 'DELETE') {
      writes = [];
      reads = {};
      fault = undefined;
      armed = undefined;
      delayNextProbe = false;
      return json(response, 200, {});
    }
    if (url === '/test/delay-probe' && method === 'POST') {
      delayNextProbe = true;
      return json(response, 200, {});
    }
    if (url?.startsWith('/test/fail-delete/') && method === 'POST') {
      const name = url.split('/').at(-1);
      if (!/^camera_[a-f0-9]{32}_sub$/.test(name)) return json(response, 400, {});
      armed = name;
      return json(response, 200, {});
    }
    if (!url?.startsWith('/v3/')) return json(response, 404, {});
    const managedRead = /^\/v3\/config\/paths\/get\/(camera_[a-f0-9]{32}_main)$/.exec(url);
    if (method === 'GET' && managedRead) {
      const name = managedRead[1];
      reads[name] = (reads[name] ?? 0) + 1;
    }
    const [, operation, path] = mutation.exec(url) ?? [];
    if (operation === 'delete' && method === 'DELETE' && armed === path) {
      armed = undefined;
      const main = path.replace(/_sub$/, '_main');
      const state = name => fetch(upstream + '/v3/config/paths/get/' + name, { signal: AbortSignal.timeout(2000) });
      const [mainState, subState] = await Promise.all([state(main), state(path)]);
      fault = { main: mainState.status, sub: subState.status };
      await Promise.all([mainState.body?.cancel(), subState.body?.cancel()]);
      return json(response, 503, {});
    }

    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    if (delayNextProbe && method === 'POST' && url.startsWith('/v3/config/paths/add/probe_')) {
      delayNextProbe = false;
      await sleep(2000);
    }
    const result = await fetch(upstream + url, {
      method,
      headers: request.headers['content-type'] ? { 'content-type': request.headers['content-type'] } : undefined,
      body: chunks.length ? Buffer.concat(chunks) : undefined,
      signal: AbortSignal.timeout(2500),
    });
    if (operation && method !== 'GET' && writes.length < 1000) writes.push({ operation, path, status: result.status });
    const headers = result.headers.get('content-type');
    response.writeHead(result.status, headers ? { 'content-type': headers } : undefined).end(Buffer.from(await result.arrayBuffer()));
  } catch {
    if (!response.headersSent) json(response, 503, {});
    else response.destroy();
  }
}).listen(9997);

// The backend also sends RTSP DESCRIBE to the host from MEDIAMTX_API_URL.
createTcpServer(client => {
  const target = createConnection({ host: 'mediamtx', port: 8554 });
  client.on('error', () => target.destroy());
  target.on('error', () => client.destroy());
  client.on('close', () => target.destroy());
  target.on('close', () => client.destroy());
  client.pipe(target).pipe(client);
}).listen(8554);
