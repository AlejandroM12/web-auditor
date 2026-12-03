'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api, type ReportLinks } from '@/lib/api';
import { Badge, Card, ErrorBox, Spinner, fmtDate, useCopy } from '@/components/ui';

interface Item { id: string; name: string; domain: string | null; runId: string; level: string; at: string; reports: ReportLinks | null }

export default function Informes() {
  const [items, setItems] = useState<Item[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const { copied, copy } = useCopy();
  useEffect(() => { api<{ items: Item[] }>('/api/reports').then((r) => setItems(r.items)).catch((e) => setErr(e.message)); }, []);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold">Informes</h1>
        <p className="text-sm text-muted">Informes comerciales generados. Se generan desde el detalle de cada empresa, después de auditarla.</p>
      </div>
      {err && <ErrorBox>{err}</ErrorBox>}
      {!items ? <Spinner label="Cargando…" /> : items.length === 0 ? (
        <Card><p className="py-8 text-center text-sm text-muted">Todavía no hay informes. Auditá una empresa y generá sus informes desde <Link href="/empresas">Empresas</Link>.</p></Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {items.map((i) => (
            <Card key={i.runId} title={<Link href={`/empresas/${i.id}`}>{i.name}</Link>} right={<Badge tone="neutral">{fmtDate(i.at)}</Badge>}>
              <p className="mb-2 text-xs text-muted">{i.domain} · auditoría {i.level === 'rapida' ? 'rápida' : i.level}</p>
              {i.reports && (
                <ul className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
                  {([['Informe ejecutivo', i.reports.executive.html], ['Ejecutivo en PDF', i.reports.executive.pdf], ['Informe completo', i.reports.full.html], ['Completo en PDF', i.reports.full.pdf], ['Plan de mejoras', i.reports.plan], ['Informe técnico', i.reports.technical]] as [string, string | null][])
                    .filter(([, u]) => u).map(([l, u]) => <li key={l}><a href={u!} target="_blank" rel="noreferrer">{l}</a></li>)}
                </ul>
              )}
              {i.reports && i.reports.evidences.length > 0 && <p className="mt-2 text-xs text-muted">Evidencias: {i.reports.evidences.map((e) => <a key={e.url} href={e.url} target="_blank" rel="noreferrer" className="mr-2">{e.name.replace(/\.(png|jpg)$/, '')}</a>)}</p>}
              <div className="mt-3 border-t border-line pt-3">
                {i.reports?.draft?.status === 'borrador' ? (
                  <div className="flex flex-wrap gap-2 text-sm">
                    <button className="rounded-lg border border-line px-3 py-1.5 hover:bg-surface" onClick={() => copy(`${i.runId}-m`, `Asunto: ${i.reports!.draft!.subject}\n\n${i.reports!.draft!.email}`)}>{copied === `${i.runId}-m` ? '¡Copiado!' : 'Copiar borrador (correo)'}</button>
                    <button className="rounded-lg border border-line px-3 py-1.5 hover:bg-surface" onClick={() => copy(`${i.runId}-s`, i.reports!.draft!.short ?? '')}>{copied === `${i.runId}-s` ? '¡Copiado!' : 'Copiar versión corta'}</button>
                  </div>
                ) : <p className="text-xs text-muted">{i.reports?.draft?.reason ?? 'Sin borrador de contacto.'}</p>}
                <p className="mt-2 text-xs text-muted">Borrador sin enviar: completá los datos y enviá vos, a mano.</p>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
