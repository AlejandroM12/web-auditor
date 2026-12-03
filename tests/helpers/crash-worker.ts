// Proceso hijo de prueba: ejecuta un lote y se «cae» (SIGKILL) en mitad de la primera auditoría, como un apagado o un cierre inesperado.
import { openDb } from '../../src/leads/db';
import { runBatch } from '../../src/leads/queue';

const [dbFile, batchId, auditsDir] = process.argv.slice(2);
const db = openDb(dbFile);
await runBatch(db, batchId, {
  auditsDir, allowPrivate: true, heartbeatMs: 50,
  auditFn: async () => { process.kill(process.pid, 'SIGKILL'); await new Promise((r) => setTimeout(r, 5000)); return { status: 'completa' as const, durationMs: 1, requests: 1 }; },
});
