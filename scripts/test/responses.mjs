import { createServer as createHttpServer } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';

createTcpServer(socket => {
  let buffer = '';
  socket.on('error', () => {});
  socket.on('data', async data => {
    buffer += data.toString();
    const end = buffer.indexOf('\r\n\r\n');
    if (end === -1) return;
    const request = buffer.slice(0, end);
    buffer = buffer.slice(end + 4);
    const [, url] = request.split(/\s+/);
    const path = URL.parse(url)?.pathname;
    // Accept the TCP connection but never answer to exercise the app's own deadline.
    if (path === '/timeout') return;

    let status = '404 Not Found';
    let body = '';
    if (path === '/other') status = '461 Unsupported Transport';
    if (path === '/audio') {
      status = '200 OK';
      body = 'v=0\r\nm=audio 0 RTP/AVP 0\r\n';
    }
    if (path === '/probe-slow' && !request.includes('User-Agent: CameraHub/1.0')) return;
    if (['/probe-fails', '/probe-slow'].includes(path) && request.includes('User-Agent: CameraHub/1.0')) {
      if (path === '/probe-slow') await sleep(4400);
      status = '200 OK';
      body = 'v=0\r\nm=video 0 RTP/AVP 96\r\na=rtpmap:96 H264/90000\r\na=framesize:96 640-360\r\n';
    }
    const sequence = /^CSeq:\s*(\d+)/im.exec(request)?.[1] ?? '1';
    socket.write(`RTSP/1.0 ${status}\r\nCSeq: ${sequence}\r\nContent-Type: application/sdp\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
  });
}).listen(8554);

createHttpServer(async (request, response) => {
  let raw = '';
  for await (const chunk of request) raw += chunk;
  try {
    const { user, password, action } = JSON.parse(raw);
    const allowed = action === 'publish'
      || (action === 'read' && user === 'tester' && password === 'CANARY-pw-7f3a@/:#%');
    response.writeHead(allowed ? 200 : 401).end();
  } catch {
    response.writeHead(400).end();
  }
}).listen(8080);
