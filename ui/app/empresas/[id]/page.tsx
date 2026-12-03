'use client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { api, type Detail, type Opp } from '@/lib/api';
import { Badge, Button, Card, CONFIDENCE_LABEL, ErrorBox, Spinner, auditTone, confidenceTone, fmtDate, fmtDur, fmtHour, potentialTone, useCopy, verificationTone } from '@/components/ui';
import { JobPanel } from '@/components/JobPanel';

const PRIO_TONE: Record<string, 'bad' | 'warn' | 'neutral'> = { Alta: 'bad', Media: 'warn', Baja: 'neutral' };
const NEED_TONE: Record<string, 'ok' | 'info' | 'warn'> = { comprobada: 'ok', potencial: 'info', pendiente: 'warn' };
const NEED_LABEL: Record<string, string> = { comprobada: 'Necesidad comprobada', potencial: 'Oportunidad potencial', pendiente: 'Pendiente de confirmar' };
const VIA_LABEL: Record<string, string> = { configuracion: 'Configuración', plantilla: 'Plantilla', integracion: 'Integración / app externa', desarrollo: 'Desarrollo a medida', plataforma: 'Limitación de la plataforma', 'por-confirmar': 'Por confirmar' };

export default function Detalle() {
  const { id } = useParams<{ id: string }>();
  const [d, setD] = useState<Detail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [site, setSite] = useState('');
  const [notes, setNotes] = useState('');
  const { copied, copy } = useCopy();

  const load = useCallback(async () => {
    try { const r = await api<Detail>(`/api/companies/${id}`); setD(r); setNotes((n) => n || r.company.notes || ''); } catch (e) { setErr((e as Error).message); }
  }, [id]);
  useEffect(() => { void load(); }, [load]);

  async function act<T>(key: string, fn: () => Promise<T>) { setBusy(key); setErr(null); try { await fn(); await load(); } catch (e) { setErr((e as Error).message); } finally { setBusy(null); } }
  const patch = (body: Record<string, unknown>) => api<Detail>(`/api/companies/${id}`, { method: 'PATCH', body });

  if (!d) return err ? <ErrorBox>{err}</ErrorBox> : <Spinner label="Cargando…" />;
  const c = d.company, run = d.latestRun, rep = d.reports;
  const audited = run && ['completa', 'parcial'].includes(run.status);
  const running = d.audit.status === 'ejecutando' || d.audit.status === 'en-cola';

  return (
    <div className="space-y-5">
      <div>
        <Link href="/empresas" className="text-sm">← Empresas</Link>
        <div className="mt-1 flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-bold">{c.name}</h1>
          <Badge tone={verificationTone(d.verification?.status ?? 'sin-verificar')}>{d.verification?.label ?? 'Sin verificar'}</Badge>
          <Badge tone={auditTone(d.audit.status)}>{d.audit.label}</Badge>
          <Badge tone={potentialTone(d.potential.label)} title={d.potential.orientative ? 'Datos insuficientes' : `Confianza ${d.potential.confidence} %`}>Potencial {d.potential.label}{d.potential.score != null ? ` · ${d.potential.score}` : ''}</Badge>
          {c.excluded && <Badge tone="bad">No contactar</Badge>}
        </div>
        <p className="text-sm text-muted">{[c.sector, c.city, c.province].filter(Boolean).join(' · ')}</p>
      </div>

      <JobPanel onChange={load} />
      {err && <ErrorBox>{err}</ErrorBox>}

      <div className="grid min-w-0 gap-5 lg:grid-cols-3 [&>*]:min-w-0">
        <Card title="Datos comerciales" className="lg:col-span-1">
          <dl className="space-y-2 text-sm">
            <Row k="Sitio web">{c.website ? <a href={c.website} target="_blank" rel="noreferrer noopener">{c.domain}</a> : <span className="text-muted">No informado (no significa que no tenga)</span>}</Row>
            {c.publicData.contact?.email && <Row k="Correo">{c.publicData.contact.email}</Row>}
            {c.publicData.contact?.phone && <Row k="Teléfono">{c.publicData.contact.phone}</Row>}
            {c.publicData.contact?.address && <Row k="Dirección">{c.publicData.contact.address}</Row>}
            {Object.entries(c.socials).map(([k, v]) => <Row key={k} k={k[0].toUpperCase() + k.slice(1)}><a href={v} target="_blank" rel="noreferrer noopener">{v.replace(/^https?:\/\/(www\.)?/, '')}</a></Row>)}
            <Row k="Fuente">{c.source ?? '—'}</Row>
            <Row k="Incorporada">{fmtDate(c.addedAt)}</Row>
            {d.verification?.platform && <Row k="Plataforma">{d.verification.platform}</Row>}
            {d.verification && <Row k="Verificación">{d.verification.label}{d.verification.http ? ` (HTTP ${d.verification.http})` : ''}{d.verification.https === false ? ' · sin https' : ''}{d.verification.reason ? <div className="text-xs text-amber-800">{d.verification.reason}</div> : d.verification.notes.map((n, i) => <div key={i} className="text-xs text-muted">{n}</div>)}{d.verification.cooldown && <div className="text-xs text-muted">Se puede reintentar después de las {fmtHour(d.verification.cooldown.until)}; no se reintenta solo.</div>}</Row>}
            {c.publicData?.siteConfidence && <Row k="Sitio web"><Badge tone={confidenceTone(c.publicData.siteConfidence)}>{CONFIDENCE_LABEL[c.publicData.siteConfidence]}</Badge>{c.publicData.siteEvidence ? <div className="text-xs text-muted">{c.publicData.siteEvidence}</div> : null}{c.publicData.siteConfidence !== 'confirmado' && <div><button className="mt-1 text-xs text-brand-700 underline" onClick={() => void act('conf', () => patch({ siteConfirmed: true }))}>Confirmar que es el sitio de la empresa</button></div>}</Row>}
          </dl>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button variant="secondary" disabled={!c.domain || busy === 'verify' || !!d.verification?.cooldown} onClick={() => act('verify', () => api(`/api/companies/${id}/verify`, { method: 'POST' }))}>{busy === 'verify' ? 'Verificando…' : 'Verificar sitio'}</Button>
            <Button disabled={!c.domain || c.excluded || running || busy === 'audit'}
              onClick={() => { if (confirm(`Auditoría rápida de ${c.domain} (2–5 min, solo lectura, unas 40 solicitudes). ¿Continuar?`)) void act('audit', () => api('/api/audit', { method: 'POST', body: { companyIds: [id], level: 'rapida', force: audited } })); }}>
              {audited ? 'Volver a auditar' : 'Auditar'}
            </Button>
          </div>
          {!c.domain && (
            <div className="mt-4 rounded-lg bg-surface p-3 text-sm">
              <p className="font-medium">¿Tiene sitio web?</p>
              <p className="mb-2 text-xs text-muted">Que la fuente no lo informe no significa que no exista. Buscalo a mano y, si lo encontrás, cargalo acá.</p>
              <ul className="mb-2 list-disc pl-5 text-xs">{d.links.map((l) => <li key={l.url}><a href={l.url} target="_blank" rel="noreferrer noopener">{l.label}</a></li>)}</ul>
              <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (site.trim()) void act('site', () => patch({ website: site.trim() })).then(() => setSite('')); }}>
                <input aria-label="Sitio web encontrado" placeholder="empresa.com.ar" value={site} onChange={(e) => setSite(e.target.value)} className="min-w-0 flex-1 rounded-lg border border-line px-3 py-1.5" />
                <Button type="submit" variant="secondary" disabled={busy === 'site'}>Guardar</Button>
              </form>
            </div>
          )}
        </Card>

        <Card title="Estado comercial" className="lg:col-span-1">
          <label className="text-sm font-medium">Estado
            <select value={c.contactStatus} onChange={(e) => void act('state', () => patch({ contactStatus: e.target.value }))} className="mt-1 w-full rounded-lg border border-line bg-white px-3 py-2">
              {d.contactStates.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}
            </select>
          </label>
          <label className="mt-3 block text-sm font-medium">Notas
            <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={5} className="mt-1 w-full rounded-lg border border-line px-3 py-2" />
          </label>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button variant="secondary" disabled={busy === 'notes' || notes === (c.notes ?? '')} onClick={() => void act('notes', () => patch({ notes }))}>Guardar notas</Button>
            <Button variant={c.excluded ? 'secondary' : 'danger'} onClick={() => void act('excl', () => api(`/api/companies/${id}/exclude`, { method: 'POST', body: c.excluded ? { excluded: false } : { reason: 'No contactar (marcado a mano)' } }))}>{c.excluded ? 'Quitar «No contactar»' : 'Marcar «No contactar»'}</Button>
          </div>
          <p className="mt-3 text-xs text-muted">Esta aplicación nunca envía mensajes ni contacta a nadie: el contacto es siempre manual.</p>
        </Card>

        <Card title="Captura del sitio" className="lg:col-span-1">
          {d.screenshots.length ? (
            <div className="space-y-3">{d.screenshots.map((s) => (
              <figure key={s.url}><a href={s.url} target="_blank" rel="noreferrer"><img src={s.url} alt={`Captura del sitio (${s.label})`} className="w-full rounded-lg border border-line" loading="lazy" /></a><figcaption className="mt-1 text-xs text-muted">{s.label}</figcaption></figure>
            ))}</div>
          ) : <p className="py-6 text-center text-sm text-muted">Las capturas se generan al auditar el sitio.</p>}
        </Card>
      </div>

      <Card title="Resultados de la auditoría" right={run && <Badge tone={auditTone(run.status)}>{d.audit.label}</Badge>}>
        {!audited ? (
          <p className="text-sm text-muted">{running ? 'La auditoría está en curso; el progreso aparece arriba.' : run ? `La última corrida terminó como «${d.audit.label}».` : 'Todavía no se auditó este sitio.'}</p>
        ) : (
          <>
            <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2 lg:grid-cols-4">
              <Row k="Nivel">{run!.level === 'rapida' ? 'Rápida' : run!.level}</Row><Row k="Fecha">{fmtDate(run!.startedAt)}</Row><Row k="Duración">{fmtDur(run!.durationMs)}</Row><Row k="Solicitudes">{run!.requests ?? '—'}</Row>
              <Row k="Hallazgos comprobados">{run!.proven ?? '—'}</Row><Row k="Velocidad en celular">{run!.lighthouseMobile != null ? `${run!.lighthouseMobile}/100 (Lighthouse)` : '—'}</Row><Row k="Plataforma">{run!.platform ?? 'No detectada'}</Row>
            </dl>
            <details className="mt-3 text-sm"><summary className="cursor-pointer text-brand-700">Cómo se calcula el potencial comercial</summary><pre className="mt-2 whitespace-pre-wrap rounded-lg bg-surface p-3 text-xs">{d.potential.explain}</pre></details>
          </>
        )}
      </Card>

      {audited && (
        <div className="grid gap-5 lg:grid-cols-2 [&>*]:min-w-0">
          <Card title={`Problemas comprobados (${d.problems.length})`}>
            <p className="mb-2 text-xs text-muted">Medidos y repetibles. Aprobá o descartá los que no apliquen: los descartados no aparecen en los informes.</p>
            <OppList list={d.problems} onReview={(oid, how) => act('rev', () => api(`/api/companies/${id}/review`, { method: 'POST', body: how === 'ok' ? { approve: [oid] } : { discard: [oid] } }))} />
          </Card>
          <Card title={`Oportunidades de mejora (${d.opportunities.length})`}>
            <p className="mb-2 text-xs text-muted">Hipótesis y recomendaciones: hay que confirmarlas antes de proponerlas.</p>
            <OppList list={d.opportunities} onReview={(oid, how) => act('rev', () => api(`/api/companies/${id}/review`, { method: 'POST', body: how === 'ok' ? { approve: [oid] } : { discard: [oid] } }))} />
          </Card>
        </div>
      )}

      <Card title="Soluciones que puedo ofrecer">
        {d.needs.length === 0 ? <p className="text-sm text-muted">Aparecen cuando hay rubro o resultados de auditoría.</p> : (
          <ul className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
            {d.needs.map((n) => (
              <li key={n.serviceId} className="rounded-lg border border-line p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2"><span className="font-medium">{n.nombre}</span><Badge tone={NEED_TONE[n.state]}>{NEED_LABEL[n.state]}</Badge>{n.product && <Badge tone="neutral">Producto</Badge>}</div>
                <p className="mt-1 text-xs text-muted">{n.descripcion}</p>
                <p className="mt-1 text-xs">{n.reason}</p>
              </li>
            ))}
          </ul>
        )}
        {d.potential.pending.length > 0 && <details className="mt-3 text-sm"><summary className="cursor-pointer text-brand-700">Qué falta confirmar ({d.potential.pending.length})</summary><ul className="mt-1 list-disc pl-5 text-xs text-muted">{d.potential.pending.map((p, i) => <li key={i}>{p}</li>)}</ul></details>}
      </Card>

      <Card title="Informes y borrador de contacto" right={<Button disabled={!audited || busy === 'rep' || running} onClick={() => void act('rep', () => api(`/api/companies/${id}/reports`, { method: 'POST', body: { mode: 'both', pdf: true } }))}>{busy === 'rep' ? 'Generando…' : rep ? 'Volver a generar informes' : 'Generar informes'}</Button>}>
        {busy === 'rep' && <Spinner label="Generando informes y PDF (puede tardar unos segundos)…" />}
        {!rep ? <p className="text-sm text-muted">{audited ? 'Todavía no se generaron los informes de esta auditoría.' : 'Primero hay que auditar el sitio.'}</p> : (
          <div className="grid gap-5 lg:grid-cols-2 [&>*]:min-w-0">
            <div>
              <h3 className="mb-2 text-sm font-semibold">Informes</h3>
              <ul className="space-y-1 text-sm">
                <Link2 href={rep.executive.html} label="Informe ejecutivo (2–3 páginas)" /><Link2 href={rep.executive.pdf} label="Informe ejecutivo en PDF" />
                <Link2 href={rep.full.html} label="Informe completo" /><Link2 href={rep.full.pdf} label="Informe completo en PDF" />
                <Link2 href={rep.plan} label="Plan de mejoras" /><Link2 href={rep.technical} label="Informe técnico" />
              </ul>
              {rep.evidences.length > 0 && <p className="mt-2 text-xs text-muted">Evidencias visuales: {rep.evidences.map((e) => <a key={e.url} href={e.url} target="_blank" rel="noreferrer" className="mr-2">{e.name}</a>)}</p>}
            </div>
            <div>
              <h3 className="mb-2 text-sm font-semibold">Borrador de contacto <span className="font-normal text-muted">(no se envía)</span></h3>
              {rep.draft?.status === 'borrador' ? (
                <div className="space-y-3 text-sm">
                  <Draft title={`Correo — asunto: ${rep.draft.subject}`} text={rep.draft.email ?? ''} k="mail" copied={copied} copy={copy} />
                  <Draft title="Versión corta (WhatsApp o LinkedIn)" text={rep.draft.short ?? ''} k="short" copied={copied} copy={copy} />
                  <p className="text-xs text-muted">Completá [Nombre] y [Tu nombre], revisá que los datos sigan vigentes y enviá vos, a mano, por un canal que la empresa publique.</p>
                </div>
              ) : <p className="text-sm text-muted">{rep.draft?.reason ?? 'Sin borrador: no hay hallazgos comprobados y relevantes para un primer contacto.'}</p>}
            </div>
          </div>
        )}
      </Card>

      {d.history.length > 0 && (
        <Card title="Auditorías anteriores">
          <div className="overflow-x-auto"><table className="w-full text-left text-sm">
            <thead className="border-b border-line text-xs uppercase text-muted"><tr><th className="py-2">Fecha</th><th>Nivel</th><th>Estado</th><th>Duración</th><th>Comprobados</th><th>Informes</th></tr></thead>
            <tbody>{d.history.map((h) => (
              <tr key={h.id} className="border-b border-line/60"><td className="py-2">{fmtDate(h.startedAt)}</td><td>{h.level}</td><td>{h.label}</td><td>{fmtDur(h.durationMs)}</td><td>{h.proven ?? '—'}</td>
                <td>{h.reports ? <span className="flex flex-wrap gap-2">{h.reports.executive.html && <a href={h.reports.executive.html} target="_blank" rel="noreferrer">Ejecutivo</a>}{h.reports.executive.pdf && <a href={h.reports.executive.pdf} target="_blank" rel="noreferrer">PDF</a>}{h.reports.full.html && <a href={h.reports.full.html} target="_blank" rel="noreferrer">Completo</a>}</span> : '—'}</td></tr>
            ))}</tbody>
          </table></div>
        </Card>
      )}
    </div>
  );
}

function Row({ k, children }: { k: string; children: React.ReactNode }) { return <div className="flex gap-2"><dt className="w-32 shrink-0 text-muted">{k}</dt><dd className="min-w-0 break-words">{children}</dd></div>; }
function Link2({ href, label }: { href: string | null; label: string }) { return href ? <li><a href={href} target="_blank" rel="noreferrer">{label}</a></li> : null; }

function OppList({ list, onReview }: { list: Opp[]; onReview: (id: string, how: 'ok' | 'no') => void }) {
  if (!list.length) return <p className="text-sm text-muted">Ninguno.</p>;
  return (
    <ul className="divide-y divide-line/60">
      {list.map((o) => (
        <li key={o.id} className={`py-2 text-sm ${o.review === 'descartado' ? 'opacity-50' : ''}`}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{o.title}</span>
            <Badge tone={PRIO_TONE[o.priority]}>Prioridad {o.priority}</Badge>
            {o.isTop && <Badge tone="brand">Destacado</Badge>}
            {o.review && <Badge tone={o.review === 'aprobado' ? 'ok' : 'neutral'}>{o.review === 'aprobado' ? 'Aprobado' : 'Descartado'}</Badge>}
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-3 text-xs text-muted"><span>{o.area}</span><span>Se resolvería por: {VIA_LABEL[o.via] ?? o.via}</span><span>Confianza {o.confidence.toLowerCase()}</span></div>
          <div className="mt-1 flex gap-1"><Button variant="ghost" className="!min-h-7 !px-2 !py-0.5 text-xs" onClick={() => onReview(o.id, 'ok')}>Aprobar</Button><Button variant="ghost" className="!min-h-7 !px-2 !py-0.5 text-xs" onClick={() => onReview(o.id, 'no')}>Descartar</Button></div>
        </li>
      ))}
    </ul>
  );
}

function Draft({ title, text, k, copied, copy }: { title: string; text: string; k: string; copied: string | null; copy: (k: string, t: string) => void }) {
  return (
    <div>
      <div className="mb-1 flex items-center justify-between gap-2"><span className="text-xs font-medium">{title}</span><Button variant="secondary" className="!min-h-7 !py-0.5 text-xs" onClick={() => copy(k, text)}>{copied === k ? '¡Copiado!' : 'Copiar'}</Button></div>
      <pre className="max-h-56 overflow-auto whitespace-pre-wrap rounded-lg bg-surface p-3 text-xs">{text}</pre>
    </div>
  );
}
