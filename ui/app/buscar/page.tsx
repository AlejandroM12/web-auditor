'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { api, type Credits, type DiscoverResponse, type Meta } from '@/lib/api';
import { Badge, Button, Card, CONFIDENCE_LABEL, confidenceTone, ErrorBox, Spinner } from '@/components/ui';

const STATUS: Record<string, { label: string; tone: 'ok' | 'neutral' | 'warn' }> = {
  nuevo: { label: 'Nueva', tone: 'ok' }, 'duplicado-dominio': { label: 'Ya agregada', tone: 'neutral' },
  'posible-duplicado': { label: 'Posible duplicado', tone: 'warn' }, 'duplicado-en-archivo': { label: 'Repetida', tone: 'neutral' }, invalido: { label: 'Inválida', tone: 'warn' },
};

export default function Buscar() {
  const router = useRouter();
  const [meta, setMeta] = useState<Meta | null>(null);
  const [locality, setLocality] = useState('formosa');
  const [sector, setSector] = useState('hoteleria');
  const [text, setText] = useState('');
  const [provider, setProvider] = useState('tavily');
  const [credits, setCredits] = useState<Credits | null>(null);
  const [limitDraft, setLimitDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [res, setRes] = useState<DiscoverResponse | null>(null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [msg, setMsg] = useState<string | null>(null);
  const [filter, setFilter] = useState<'todas' | 'plausible' | 'dudoso' | 'sin-sitio'>('todas');

  useEffect(() => { api<Meta>('/api/meta').then((m) => { setMeta(m); setCredits(m.credits); setLimitDraft(String(m.credits.limit)); if (!m.providers.find((p) => p.id === 'tavily')?.configured) setProvider('osm'); }).catch((e) => setErr(e.message)); }, []);

  const items = useMemo(() => (res?.items ?? []).filter((i) => filter === 'todas' || (filter === 'sin-sitio' ? i.candidate.siteStatus === 'no-informado' : i.candidate.confidence === filter)), [res, filter]);

  async function search(keepMsg = false, refresh = false) {
    if (refresh && !confirm('Actualizar vuelve a consultar la fuente y gasta hasta 3 créditos de búsqueda. ¿Continuar?')) return;
    setBusy(true); setErr(null); if (!keepMsg) setMsg(null); setRes(null); setFilter('todas');
    try {
      const r = await api<DiscoverResponse>('/api/discover', { method: 'POST', body: { provider, locality, sector, text, refresh } });
      setRes(r); if (r.credits) { setCredits(r.credits); setLimitDraft(String(r.credits.limit)); }
      setSel(new Set(r.items.filter((i) => i.status === 'nuevo' && i.candidate.siteStatus === 'informado' && i.candidate.confidence !== 'dudoso').map((i) => i.candidate.key)));
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }

  const chosen = (res?.items ?? []).filter((i) => sel.has(i.candidate.key));
  const toggle = (k: string) => setSel((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });

  async function add(thenAudit: boolean) {
    setBusy(true); setErr(null); setMsg(null);
    try {
      const r = await api<{ inserted: { id: string; name: string; domain: string | null }[]; skipped: { reason: string }[] }>('/api/companies/add', { method: 'POST', body: { candidates: chosen.map((i) => i.candidate), acceptPossible: chosen.some((i) => i.status === 'posible-duplicado') } });
      if (thenAudit) {
        const withSite = r.inserted.filter((c) => c.domain).map((c) => c.id);
        if (withSite.length) await api('/api/audit', { method: 'POST', body: { companyIds: withSite, level: 'rapida' } });
        router.push('/empresas');
        return;
      }
      setMsg(`Se agregaron ${r.inserted.length} empresa(s) a «Empresas»${r.skipped.length ? ` y se omitieron ${r.skipped.length} (duplicadas o inválidas)` : ''}.`);
      await search(true);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }

  const providerInfo = meta?.providers.find((p) => p.id === provider);
  async function saveLimit() {
    try { const r = await api<{ credits: Credits }>('/api/settings', { method: 'POST', body: { tavilyMonthlyLimit: Number(limitDraft) } }); setCredits(r.credits); setMsg('Límite mensual guardado.'); } catch (e) { setErr((e as Error).message); }
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold">Buscar empresas</h1>
        <p className="text-sm text-muted">Buscá sitios web de empresas por localidad, rubro o texto libre, elegí los que te sirven y mandalos a analizar.</p>
      </div>

      <Card>
        <form onSubmit={(e) => { e.preventDefault(); void search(); }} className="grid gap-3 md:grid-cols-[1fr_1fr_1.2fr_1fr_auto] md:items-end">
          <label className="text-sm font-medium">Localidad
            <select value={locality} onChange={(e) => setLocality(e.target.value)} className="mt-1 w-full rounded-lg border border-line bg-white px-3 py-2">
              {meta?.localities.filter((l) => l.activa).map((l) => <option key={l.id} value={l.id}>{l.nombre} · {l.provincia}</option>)}
              {meta?.localities.some((l) => !l.activa) && <optgroup label="NEA (próximamente)">{meta.localities.filter((l) => !l.activa).map((l) => <option key={l.id} value={l.id} disabled>{l.nombre} · {l.provincia}</option>)}</optgroup>}
            </select>
          </label>
          <label className="text-sm font-medium">Rubro
            <select value={sector} onChange={(e) => setSector(e.target.value)} className="mt-1 w-full rounded-lg border border-line bg-white px-3 py-2">
              {provider === 'tavily' && <option value="">(solo el texto libre)</option>}{meta?.sectors.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}
            </select>
          </label>
          <label className="text-sm font-medium">Texto libre (opcional)
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder="p. ej. loteos, apart hotel…" maxLength={120} className="mt-1 w-full rounded-lg border border-line px-3 py-2" />
          </label>
          <label className="text-sm font-medium">Fuente de búsqueda
            <select value={provider} onChange={(e) => setProvider(e.target.value)} className="mt-1 w-full rounded-lg border border-line bg-white px-3 py-2">
              {meta?.providers.map((p) => <option key={p.id} value={p.id} disabled={!p.configured}>{p.name}{p.id === 'tavily' ? (p.configured ? ' · principal' : ' · falta la clave') : ' · secundaria'}</option>)}
              {meta?.plannedSources.map((p) => <option key={p.id} value={p.id} disabled>{p.name} — próximamente</option>)}
            </select>
          </label>
          <Button type="submit" disabled={busy || !meta}>{busy ? 'Buscando…' : 'Buscar'}</Button>
        </form>
        {providerInfo && <p className="mt-2 text-xs text-muted">{providerInfo.description}</p>}
        {provider === 'tavily' && credits && (
          <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
            <span>Créditos de búsqueda este mes (registro local): <strong className="text-ink">{credits.used} de {credits.limit}</strong>. Puede diferir del consumo real que informa Tavily.</span>
            <span className="inline-flex items-center gap-1">Límite <input aria-label="Límite mensual local" type="number" min={0} value={limitDraft} onChange={(e) => setLimitDraft(e.target.value)} className="w-20 rounded border border-line px-1 py-0.5" /><button type="button" onClick={saveLimit} className="rounded border border-line px-2 py-0.5 hover:bg-surface">Guardar</button></span>
          </p>
        )}
      </Card>

      {err && <ErrorBox>{err}</ErrorBox>}
      {msg && <p className="text-sm text-brand-800">{msg} <Link href="/empresas">Ver empresas</Link></p>}
      {busy && !res && <Spinner label="Consultando la fuente…" />}

      {res && (
        <Card
          title={`Resultados: ${res.items.length} en ${res.locality.nombre}`}
          right={<div className="flex items-center gap-2 text-xs text-muted"><span>{res.stats.withWebsite} con sitio{res.provider === 'tavily' ? ` · ${res.spent} crédito(s) gastados` : ''}</span>{res.cached && <Badge tone="info">guardado</Badge>}{res.provider === 'tavily' && <Button variant="secondary" className="!min-h-7 !py-0.5 text-xs" disabled={busy} onClick={() => search(false, true)}>Actualizar</Button>}</div>}>
          <details className="mb-3 text-xs text-muted">
            <summary className="cursor-pointer">Sobre esta fuente{res.stats.truncated ? ' · resultados recortados' : ''}</summary>
            <ul className="mt-1 list-disc space-y-1 pl-5">{res.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
          </details>
          <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
            <span className="text-muted">Mostrar:</span>
            {(res.provider === 'tavily' ? ['todas', 'plausible', 'dudoso'] as const : ['todas', 'sin-sitio'] as const).map((f) => (
              <button key={f} onClick={() => setFilter(f)} className={`rounded-full px-3 py-1 ${filter === f ? 'bg-brand-600 text-white' : 'bg-surface hover:bg-brand-50'}`}>
                {f === 'todas' ? 'Todas' : f === 'sin-sitio' ? 'Sitio no informado' : f === 'plausible' ? 'Plausibles' : 'Dudosos'}
              </button>
            ))}
            <span className="ml-auto flex gap-2">
              <Button variant="secondary" disabled={busy || !chosen.length} onClick={() => add(false)}>Agregar seleccionadas ({chosen.length})</Button>
              <Button disabled={busy || !chosen.some((i) => i.candidate.website)} onClick={() => add(true)}>Agregar y auditar</Button>
            </span>
          </div>
          {res.items.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted">No se encontraron empresas. Probá otro rubro o texto, agregá la empresa a mano o importá un CSV (abajo).</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-line text-xs uppercase text-muted"><tr><th className="w-8 py-2" /><th>Nombre</th><th>Sitio web</th><th>Rubro</th><th>Confianza</th><th>Estado</th></tr></thead>
                <tbody>
                  {items.map(({ candidate: c, status, matches }) => (
                    <tr key={c.key} className="border-b border-line/60 align-top">
                      <td className="py-2"><input type="checkbox" aria-label={`Elegir ${c.name}`} checked={sel.has(c.key)} onChange={() => toggle(c.key)} disabled={status === 'duplicado-dominio'} /></td>
                      <td className="py-2 pr-3"><div className="font-medium">{c.name}</div><div className="text-xs text-muted">{[c.address, c.phone].filter(Boolean).join(' · ') || c.city}</div></td>
                      <td className="py-2 pr-3">{c.website ? <a href={c.website.startsWith('http') ? c.website : `http://${c.website}`} target="_blank" rel="noreferrer noopener">{c.website.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')}</a>
                        : <span className="text-muted" title="La fuente no lo informa; no significa que no tenga">No informado{Object.keys(c.socials).length ? ` · ${Object.keys(c.socials).join(', ')}` : ''}</span>}</td>
                      <td className="py-2 pr-3 text-muted">{meta?.sectors.find((s) => s.id === c.sector)?.nombre ?? c.sector}</td>
                      <td className="py-2 pr-3">{c.confidence ? <Badge tone={confidenceTone(c.confidence)} title={[...(c.evidence ?? []).map((e) => '✓ ' + e), ...(c.doubts ?? []).map((d) => '? ' + d)].join('\n')}>{CONFIDENCE_LABEL[c.confidence]}</Badge> : <span className="text-xs text-muted">—</span>}</td>
                      <td className="py-2"><Badge tone={STATUS[status]?.tone ?? 'neutral'}>{STATUS[status]?.label ?? status}</Badge>{matches[0] && status !== 'nuevo' && <div className="mt-1 text-xs text-muted">≈ {matches[0].name}</div>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        <ManualAdd meta={meta} onDone={(m) => setMsg(m)} onError={setErr} />
        <CsvImport onDone={(m) => setMsg(m)} onError={setErr} />
      </div>
    </div>
  );
}

function ManualAdd({ meta, onDone, onError }: { meta: Meta | null; onDone: (m: string) => void; onError: (m: string) => void }) {
  const [f, setF] = useState({ name: '', website: '', sector: 'hoteleria', city: 'Formosa', phone: '' });
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true);
    try {
      const r = await api<{ inserted: unknown[]; skipped: { reason: string }[] }>('/api/companies', { method: 'POST', body: { ...f, province: 'Formosa' } });
      if (r.inserted.length) { onDone(`Agregada: ${f.name}.`); setF({ ...f, name: '', website: '', phone: '' }); } else onError(r.skipped[0]?.reason ?? 'No se agregó');
    } catch (x) { onError((x as Error).message); } finally { setBusy(false); }
  }
  return (
    <Card title="Agregar una empresa a mano">
      <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm font-medium sm:col-span-2">Nombre<input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} className="mt-1 w-full rounded-lg border border-line px-3 py-2" /></label>
        <label className="text-sm font-medium">Sitio web (si lo conocés)<input value={f.website} onChange={(e) => setF({ ...f, website: e.target.value })} placeholder="empresa.com.ar" className="mt-1 w-full rounded-lg border border-line px-3 py-2" /></label>
        <label className="text-sm font-medium">Rubro
          <select value={f.sector} onChange={(e) => setF({ ...f, sector: e.target.value })} className="mt-1 w-full rounded-lg border border-line bg-white px-3 py-2">{meta?.sectors.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}</select></label>
        <label className="text-sm font-medium">Localidad<input value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} className="mt-1 w-full rounded-lg border border-line px-3 py-2" /></label>
        <label className="text-sm font-medium">Teléfono (opcional)<input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} className="mt-1 w-full rounded-lg border border-line px-3 py-2" /></label>
        <div className="sm:col-span-2"><Button type="submit" disabled={busy}>Agregar</Button></div>
      </form>
    </Card>
  );
}

function CsvImport({ onDone, onError }: { onDone: (m: string) => void; onError: (m: string) => void }) {
  const [csv, setCsv] = useState('');
  const [prev, setPrev] = useState<{ counts: Record<string, number>; total: number; items: { line: number; status: string; name: string | null; errors: string[] }[] } | null>(null);
  const [busy, setBusy] = useState(false);
  async function run(confirm: boolean) {
    setBusy(true);
    try {
      const r = await api<{ applied: boolean; counts: Record<string, number>; total: number; items: { line: number; status: string; name: string | null; errors: string[] }[]; inserted?: number }>('/api/import/csv', { method: 'POST', body: { csv, confirm } });
      setPrev(r);
      if (r.applied) { onDone(`CSV importado: ${r.inserted} empresa(s) nuevas.`); setCsv(''); setPrev(null); }
    } catch (x) { onError((x as Error).message); } finally { setBusy(false); }
  }
  return (
    <Card title="Importar un CSV">
      <p className="mb-2 text-xs text-muted">Columnas: nombre, sector, localidad, provincia, web, instagram, email, telefono, fuente, observaciones. Se muestra una vista previa antes de guardar.</p>
      <input type="file" accept=".csv,text/csv" aria-label="Archivo CSV" onChange={async (e) => { const f = e.target.files?.[0]; if (f) { setCsv(await f.text()); setPrev(null); } }} className="mb-2 block w-full text-sm" />
      {csv && <p className="mb-2 text-xs text-muted">{csv.split(/\r?\n/).length - 1} filas leídas.</p>}
      <div className="flex gap-2"><Button variant="secondary" disabled={busy || !csv} onClick={() => run(false)}>Vista previa</Button><Button disabled={busy || !prev || !prev.counts.nuevo} onClick={() => run(true)}>Importar {prev?.counts.nuevo ?? 0} nuevas</Button></div>
      {prev && (
        <div className="mt-3 text-sm">
          <p>{Object.entries(prev.counts).filter(([, n]) => n).map(([k, n]) => `${n} ${STATUS[k]?.label.toLowerCase() ?? k}`).join(' · ')}</p>
          <ul className="mt-1 max-h-32 overflow-auto text-xs text-muted">{prev.items.filter((i) => i.status !== 'nuevo').slice(0, 20).map((i) => <li key={i.line}>Fila {i.line}: {i.name ?? '(sin nombre)'} — {STATUS[i.status]?.label ?? i.status}{i.errors[0] ? ` (${i.errors[0]})` : ''}</li>)}</ul>
        </div>
      )}
    </Card>
  );
}
