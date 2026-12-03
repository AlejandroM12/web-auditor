'use client';
import { useRef, useState } from 'react';
import { api, type CurrentJobs } from '@/lib/api';
import { Button, Card, usePolling } from '@/components/ui';

const STATUS_LABEL: Record<string, string> = { pendiente: 'En cola', ejecutando: 'Auditando', completado: 'Completada', parcial: 'Parcial', bloqueado: 'Bloqueada', fallido: 'Falló', cancelado: 'Cancelada', excluido: 'Excluida', omitido: 'Ya auditada recientemente' };

/** Progreso real de las auditorías en curso (lee las fases que escribe el motor). Avisa cuando algo cambia para refrescar la pantalla. */
export function JobPanel({ onChange }: { onChange?: () => void }) {
  const [cur, setCur] = useState<CurrentJobs | null>(null);
  const last = useRef<string>('');
  const [active, setActive] = useState(true);

  usePolling(async () => {
    try {
      const c = await api<CurrentJobs>('/api/jobs/current');
      setCur(c); setActive(c.active || (c.batch?.status === 'cancelando'));
      const sig = JSON.stringify(c.batch?.jobs.map((j) => [j.id, j.status, j.progress?.current]));
      if (sig !== last.current) { last.current = sig; onChange?.(); }
    } catch { /* el motor puede estar reiniciándose */ }
  }, active ? 2000 : 8000, true);

  const b = cur?.batch;
  if (!b) return null;
  const showing = cur?.active || b.jobs.some((j) => ['pendiente', 'ejecutando'].includes(j.status));
  if (!showing) return null;

  return (
    <Card title={`Auditoría en curso · ${b.finished}/${b.total}`} className="border-brand-200 bg-brand-50/40"
      right={<Button variant="danger" onClick={() => api(`/api/jobs/${b.id}/cancel`, { method: 'POST' }).then(() => onChange?.())}>Cancelar</Button>}>
      <ul className="space-y-3">
        {b.jobs.map((j) => {
          const p = j.progress, total = p?.planned.length ?? 0, done = p?.done.length ?? 0;
          const pct = j.status === 'completado' ? 100 : total ? Math.round((done / total) * 100) : 0;
          return (
            <li key={j.id} className="text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium">{j.company}</span>
                <span className="text-muted">{STATUS_LABEL[j.status] ?? j.status}{j.status === 'ejecutando' && p?.currentLabel ? ` · ${p.currentLabel}` : ''}{j.note && j.status !== 'completado' ? ` · ${j.note}` : ''}</span>
              </div>
              {(j.status === 'ejecutando' || (j.status === 'completado' && total > 0)) && (
                <div className="mt-1" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={`Progreso de ${j.company}`}>
                  <div className="h-2 overflow-hidden rounded-full bg-white ring-1 ring-line"><div className="h-full rounded-full bg-brand-600 transition-all" style={{ width: `${pct}%` }} /></div>
                  <div className="mt-1 flex flex-wrap gap-1 text-xs text-muted">
                    {p?.planned.map((ph) => { const d = p.done.find((x) => x.phase === ph.phase); return <span key={ph.phase} className={d ? (d.status === 'ok' ? 'text-emerald-700' : 'text-amber-700') : p.current === ph.phase ? 'font-semibold text-brand-700' : ''}>{d ? (d.status === 'ok' ? '✓' : '!') : p.current === ph.phase ? '…' : '·'} {ph.label}</span>; })}
                  </div>
                </div>
              )}
              {j.error && <p className="mt-1 text-xs text-red-700">{j.error}</p>}
            </li>
          );
        })}
      </ul>
      {cur?.lastError && <p className="mt-2 text-xs text-red-700">{cur.lastError}</p>}
    </Card>
  );
}
