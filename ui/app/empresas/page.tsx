'use client';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, type CompanyRow, type Meta } from '@/lib/api';
import { Badge, Button, Card, CONFIDENCE_LABEL, ErrorBox, Spinner, auditTone, confidenceTone, fmtDate, fmtHour, potentialTone, verificationTone } from '@/components/ui';
import { JobPanel } from '@/components/JobPanel';

const VERIFS = [['', 'Toda verificación'], ['sin-verificar', 'Sin verificar'], ['verificado', 'Verificado'], ['sin-sitio', 'Sitio no informado'], ['inaccesible', 'No responde'], ['bloqueado', 'Bloquea el acceso']];
const AUDITS = [['', 'Toda auditoría'], ['sin-auditar', 'Sin auditar'], ['en-cola', 'En cola'], ['ejecutando', 'Auditando'], ['completa', 'Completa'], ['parcial', 'Parcial'], ['bloqueada', 'Bloqueada']];

export default function Empresas() {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [items, setItems] = useState<CompanyRow[] | null>(null);
  const [q, setQ] = useState(''); const [sector, setSector] = useState(''); const [ver, setVer] = useState(''); const [aud, setAud] = useState('');
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    const p = new URLSearchParams(); if (q) p.set('q', q); if (sector) p.set('sector', sector); if (ver) p.set('verification', ver); if (aud) p.set('audit', aud);
    try { const r = await api<{ items: CompanyRow[] }>(`/api/companies?${p}`); setItems(r.items); } catch (e) { setErr((e as Error).message); }
  }, [q, sector, ver, aud]);

  useEffect(() => { api<Meta>('/api/meta').then(setMeta).catch((e) => setErr(e.message)); }, []);
  useEffect(() => { const t = setTimeout(() => void load(), 200); return () => clearTimeout(t); }, [load]);

  const toggle = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const auditable = useMemo(() => (items ?? []).filter((i) => i.domain && !i.excluded), [items]);

  async function verify(id: string) {
    setBusy(id); setErr(null);
    try { await api(`/api/companies/${id}/verify`, { method: 'POST' }); await load(); } catch (e) { setErr((e as Error).message); } finally { setBusy(null); }
  }
  async function audit(ids: string[]) {
    if (!ids.length) return;
    const already = (items ?? []).filter((i) => ids.includes(i.id) && i.audit.status === 'completa');
    if (already.length && !confirm(`${already.map((a) => a.name).join(', ')} ya tiene${already.length > 1 ? 'n' : ''} una auditoría completa. ¿Volver a auditar (se hacen unas 40 solicitudes de solo lectura al sitio)?`)) return;
    if (!already.length && !confirm(`Se auditará ${ids.length} sitio(s) con la auditoría rápida (2–5 min cada uno, solo lectura, en secuencia). ¿Continuar?`)) return;
    setBusy('audit'); setErr(null);
    try {
      const r = await api<{ refused: { id: string; reason: string }[] }>('/api/audit', { method: 'POST', body: { companyIds: ids, level: 'rapida', force: already.length > 0 } });
      if (r.refused.length) setErr(r.refused.map((x) => `${items?.find((i) => i.id === x.id)?.name ?? x.id}: ${x.reason}`).join(' · '));
      setSel(new Set()); await load();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(null); }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Empresas</h1>
          <p className="text-sm text-muted">Las empresas incorporadas, ordenadas por potencial comercial (primero las que tienen datos suficientes).</p>
        </div>
        <Link href="/buscar" className="rounded-lg bg-brand-600 px-3 py-2 text-sm font-medium !text-white no-underline hover:bg-brand-700">+ Buscar empresas</Link>
      </div>

      <JobPanel onChange={load} />
      {err && <ErrorBox>{err}</ErrorBox>}

      <Card>
        <div className="mb-3 grid gap-2 md:grid-cols-[2fr_1fr_1fr_1fr_auto]">
          <input aria-label="Buscar por nombre, sitio o localidad" placeholder="Buscar por nombre, sitio o localidad…" value={q} onChange={(e) => setQ(e.target.value)} className="rounded-lg border border-line px-3 py-2 text-sm" />
          <select aria-label="Rubro" value={sector} onChange={(e) => setSector(e.target.value)} className="rounded-lg border border-line bg-white px-2 py-2 text-sm"><option value="">Todos los rubros</option>{meta?.sectors.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}</select>
          <select aria-label="Verificación" value={ver} onChange={(e) => setVer(e.target.value)} className="rounded-lg border border-line bg-white px-2 py-2 text-sm">{VERIFS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          <select aria-label="Auditoría" value={aud} onChange={(e) => setAud(e.target.value)} className="rounded-lg border border-line bg-white px-2 py-2 text-sm">{AUDITS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          <Button disabled={!sel.size || busy === 'audit'} onClick={() => audit([...sel])}>Auditar seleccionadas ({sel.size})</Button>
        </div>

        {!items ? <Spinner label="Cargando…" /> : items.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted">Todavía no hay empresas. <Link href="/buscar">Buscá empresas de Formosa</Link> para empezar.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-line text-xs uppercase text-muted">
                <tr>
                  <th className="w-8 py-2"><input type="checkbox" aria-label="Elegir todas" checked={sel.size > 0 && sel.size === auditable.length} onChange={(e) => setSel(e.target.checked ? new Set(auditable.map((i) => i.id)) : new Set())} /></th>
                  <th>Empresa</th><th>Sitio web</th><th>Verificación</th><th>Auditoría</th><th>Potencial</th><th className="text-right">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {items.map((i) => (
                  <tr key={i.id} className={`border-b border-line/60 align-top ${i.excluded ? 'opacity-60' : ''}`}>
                    <td className="py-2"><input type="checkbox" aria-label={`Elegir ${i.name}`} disabled={!i.domain || i.excluded} checked={sel.has(i.id)} onChange={() => toggle(i.id)} /></td>
                    <td className="py-2 pr-3"><Link href={`/empresas/${i.id}`} className="font-medium">{i.name}</Link><div className="text-xs text-muted">{[meta?.sectors.find((s) => s.id === i.sector)?.nombre ?? i.sector, i.city].filter(Boolean).join(' · ')}{i.excluded && ' · No contactar'}</div></td>
                    <td className="py-2 pr-3">{i.website ? <a href={i.website} target="_blank" rel="noreferrer noopener">{i.domain}</a> : <span className="text-muted">No informado</span>}{i.siteConfidence && <div className="mt-0.5"><Badge tone={confidenceTone(i.siteConfidence)}>{CONFIDENCE_LABEL[i.siteConfidence]}</Badge></div>}</td>
                    <td className="py-2 pr-3"><Badge tone={verificationTone(i.verification.status)} title={i.verification.cooldown?.reason}>{i.verification.label}</Badge>{i.verification.cooldown && <div className="mt-0.5 text-xs text-muted">reintentar tras las {fmtHour(i.verification.cooldown.until)}</div>}</td>
                    <td className="py-2 pr-3"><Badge tone={auditTone(i.audit.status)}>{i.audit.label}</Badge>{i.audit.at && i.audit.status !== 'ejecutando' && <div className="mt-0.5 text-xs text-muted">{fmtDate(i.audit.at)}</div>}</td>
                    <td className="py-2 pr-3"><Badge tone={potentialTone(i.potential.label)} title={i.potential.orientative ? 'Datos insuficientes: el puntaje es orientativo' : `Confianza ${i.potential.confidence} %`}>{i.potential.label}{i.potential.score != null ? ` · ${i.potential.score}` : ''}{i.potential.orientative && i.potential.score != null ? ' (orient.)' : ''}</Badge></td>
                    <td className="py-2 text-right"><div className="flex justify-end gap-1">
                      <Button variant="secondary" disabled={!i.domain || busy === i.id || !!i.verification.cooldown} title={i.verification.cooldown ? `Reintento disponible después de las ${fmtHour(i.verification.cooldown.until)}: ${i.verification.cooldown.reason}` : undefined} onClick={() => verify(i.id)}>{busy === i.id ? 'Verificando…' : 'Verificar'}</Button>
                      <Button variant="secondary" disabled={!i.domain || i.excluded || i.audit.status === 'ejecutando' || i.audit.status === 'en-cola'} onClick={() => audit([i.id])}>Auditar</Button>
                      <Link href={`/empresas/${i.id}`} className="inline-flex min-h-9 items-center rounded-lg px-3 text-sm font-medium no-underline hover:bg-brand-50">Ver</Link>
                    </div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
