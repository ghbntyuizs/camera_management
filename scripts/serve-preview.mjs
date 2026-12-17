import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';

const html = await readFile(new URL('../preview.html', import.meta.url));
const host = '127.0.0.1';
const port = 8080;

createServer((request, response) => {
  if (request.url !== '/' && request.url !== '/preview.html') {
    response.writeHead(404).end();
    return;
  }

  response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html);
}).listen(port, host, () => {
  console.log(`Camera preview: http://${host}:${port}/`);
});
