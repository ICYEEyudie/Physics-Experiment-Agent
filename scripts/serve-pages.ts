import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const contentTypes = new Map<string, string>([
  ['.html', 'text/html; charset=utf-8'], ['.js', 'text/javascript; charset=utf-8'], ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json'], ['.svg', 'image/svg+xml'], ['.png', 'image/png'], ['.pdf', 'application/pdf'],
  ['.txt', 'text/plain; charset=utf-8'],
]);

export async function servePages(folder: string, port = 0, mount = '/') {
  const base = resolve(folder);
  const server = createServer(async (request, response) => {
    try {
      const pathname = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname);
      if ((request.method !== 'GET' && request.method !== 'HEAD') || !pathname.startsWith(mount)) {
        response.writeHead(404).end();
        return;
      }
      const relative = pathname.slice(mount.length);
      const file = resolve(base, relative.endsWith('/') || !relative ? relative + 'index.html' : relative);
      if (!file.startsWith(base + sep) || relative.split('/').some(part => part.startsWith('.'))) {
        response.writeHead(404).end();
        return;
      }
      const metadata = await stat(file);
      if (!metadata.isFile()) {
        response.writeHead(404).end();
        return;
      }
      response.writeHead(200, { 'Content-Type': contentTypes.get(extname(file)) ?? 'application/octet-stream',
        'Content-Length': metadata.size });
      if (request.method === 'HEAD') response.end();
      else createReadStream(file).on('error', error => response.destroy(error)).pipe(response);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise<void>((ready, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', ready);
  });
  return { server, url: 'http://127.0.0.1:' + (server.address() as AddressInfo).port + mount };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { url } = await servePages(process.argv[2] ?? 'docs', Number(process.argv[3] ?? 4174), process.argv[4] ?? '/');
  console.log('Physics Experiment Agent: ' + url);
}
