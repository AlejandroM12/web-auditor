// Inicia la aplicación local: motor (API) + interfaz Next.js, ambos SOLO en 127.0.0.1.
// Uso: pnpm app [--dev] [--port 3200] [--api-port 3201] [--build]
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createApi } from '../src/server/api';

const args = process.argv.slice(2);
const flag = (n: string) => args.includes(`--${n}`);
const val = (n: string, d: number) => { const i = args.indexOf(`--${n}`); return i >= 0 ? Number(args[i + 1]) : d; };
const uiPort = val('port', 3200), apiPort = val('api-port', 3201), dev = flag('dev');
const ui = path.resolve('ui');
const nextBin = path.join(ui, 'node_modules', 'next', 'dist', 'bin', 'next');

if (!fs.existsSync(nextBin)) { console.error('Faltan las dependencias de la interfaz. Ejecutar una vez: pnpm install'); process.exit(1); }
const env = { ...process.env, ATAJOLAB_API_PORT: String(apiPort), NEXT_TELEMETRY_DISABLED: '1' };

if (!dev && (flag('build') || !fs.existsSync(path.join(ui, '.next', 'BUILD_ID')))) {
  console.log('Compilando la interfaz (solo la primera vez)…');
  const b = spawnSync(process.execPath, [nextBin, 'build'], { cwd: ui, env, stdio: 'inherit' });
  if (b.status !== 0) process.exit(b.status ?? 1);
}

const api = createApi({ allowPrivate: process.env.ATAJOLAB_ALLOW_PRIVATE === '1', uiOrigins: [`http://127.0.0.1:${uiPort}`, `http://localhost:${uiPort}`] });
await api.listen(apiPort);

const next = spawn(process.execPath, [nextBin, dev ? 'dev' : 'start', '-H', '127.0.0.1', '-p', String(uiPort)], { cwd: ui, env, stdio: ['ignore', 'pipe', 'pipe'] });
let ready = false;
const onOut = (b: Buffer) => { const s = String(b); if (!ready && /Ready|ready|started server/.test(s)) { ready = true; console.log(`\nAtajoLab Web Auditor listo → http://127.0.0.1:${uiPort}\n(motor local en 127.0.0.1:${apiPort}; Ctrl+C para salir)\n`); } };
next.stdout.on('data', onOut); next.stderr.on('data', (b) => { onOut(b); if (/error/i.test(String(b))) process.stderr.write(b); });
next.on('exit', (code) => { console.log(`La interfaz terminó (${code}).`); void api.close().then(() => process.exit(code ?? 0)); });

let closing = false;
const shutdown = async () => {
  if (closing) process.exit(130);
  closing = true;
  console.log(api.isBusy() ? '\nHay una auditoría en curso: se espera a que termine la fase actual…' : '\nCerrando…');
  next.kill();
  await Promise.race([api.idle(), new Promise((r) => setTimeout(r, 120_000))]);
  await api.close();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
