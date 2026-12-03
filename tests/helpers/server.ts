import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml' };

export interface Fixture { origin: string; close(): Promise<void>; hits: string[]; urls: string[]; reqs: { method: string; url: string }[] }

/** Servidor estático local para los fixtures. `override` permite simular bloqueos (403, desafíos) o robots restrictivos. */
export async function serveFixture(dir: string, override?: (url: string) => { status: number; body: string; type?: string } | null, port = 0): Promise<Fixture> {
  const root = path.resolve(dir), shared = path.resolve('fixtures/_shared');
  const hits: string[] = [], urls: string[] = [], reqs: { method: string; url: string }[] = [];
  const server = http.createServer((req, res) => {
    const url = (req.url ?? '/').split('?')[0];
    hits.push(url); urls.push(req.url ?? '/'); reqs.push({ method: req.method ?? 'GET', url: req.url ?? '/' });
    const o = override?.(url);
    if (o) { res.writeHead(o.status, { 'content-type': o.type ?? 'text/html; charset=utf-8' }); return res.end(o.body); }
    let file = url === '/' ? path.join(root, 'index.html') : path.join(url.startsWith('/img/') ? shared : root, url.startsWith('/img/') ? url.slice(5) : url);
    if (!file.startsWith(root) && !file.startsWith(shared)) { res.writeHead(403); return res.end(); }
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404, { 'content-type': 'text/html' }); return res.end('<h1>No encontrado</h1>'); }
    let body = fs.readFileSync(file, 'utf8');
    body = body.replaceAll('__ORIGIN__', `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'text/plain' });
    res.end(body);
  });
  await new Promise<void>((r) => server.listen(port, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { origin, hits, urls, reqs, close: () => new Promise((r) => { server.close(() => r()); server.closeAllConnections(); }) };
}
