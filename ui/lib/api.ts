// Cliente del motor local. El navegador solo habla con este servidor (Next reenvía /api y /files al motor en 127.0.0.1).
export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const method = init.method ?? 'GET';
  const res = await fetch(path, {
    method,
    headers: { ...(method !== 'GET' ? { 'content-type': 'application/json', 'x-atajolab': '1' } : {}) },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    cache: 'no-store',
  });
  const data = await res.json().catch(() => ({ error: `Respuesta inválida (HTTP ${res.status})` }));
  if (!res.ok) throw new Error((data as { error?: string }).error ?? `Error HTTP ${res.status}`);
  return data as T;
}

export interface Meta {
  version: string;
  localities: { id: string; nombre: string; provincia: string; activa: boolean }[];
  sectors: { id: string; nombre: string }[];
  providers: { id: string; name: string; description: string; ready: boolean; sectors: string[]; requiresKey: boolean; configured: boolean }[];
  credits: Credits;
  plannedSources: { id: string; name: string; note: string }[];
  contactStates: { id: string; nombre: string }[];
  levels: { id: string; nombre: string }[];
  contact: { nombre: string; sitio: string; email: string | null; whatsapp: string | null; telefono: string | null };
}

export interface Credits { used: number; limit: number; remaining: number; month: string; maxPerSearch: number; note: string }
export type Confidence = 'confirmado' | 'plausible' | 'dudoso';
export interface Candidate {
  key: string; name: string; sector: string; city: string | null; province: string | null; website: string | null; socials: Record<string, string>;
  phone: string | null; email: string | null; address: string | null; source: string; sourceUrl: string | null; siteStatus: 'informado' | 'no-informado';
  confidence?: Confidence; evidence?: string[]; doubts?: string[];
}
export interface DiscoverItem { candidate: Candidate; status: 'nuevo' | 'duplicado-dominio' | 'posible-duplicado' | 'duplicado-en-archivo' | 'invalido'; matches: { id: string; name: string; reason: string }[]; warnings: string[] }
export interface DiscoverResponse {
  provider: string; locality: { nombre: string; provincia: string }; fetchedAt: string; cached: boolean;
  stats: { total: number; withWebsite: number; withoutName: number; truncated: boolean; excluded?: Record<string, number>; duplicates?: number }; notes: string[]; items: DiscoverItem[];
  credits: Credits | null; spent: number;
}

export interface Audit { status: string; label: string; runId: string | null; level: string | null; at: string | null; durationMs: number | null }
export interface Potential { score: number | null; label: string; confidence: number; orientative: boolean }
export interface CompanyRow {
  id: string; name: string; sector: string | null; city: string | null; province: string | null; domain: string | null; website: string | null; source: string | null;
  verification: { status: string; label: string; cooldown: { until: string; reason: string } | null }; siteConfidence: Confidence | null; audit: Audit; potential: Potential; contactStatus: string; excluded: boolean; hasReports: boolean;
}

export interface JobInfo {
  id: number; companyId: string; company: string; level: string | null; status: string; attempts: number; note: string | null; error: string | null; runId: string | null;
  progress: { current: string | null; currentLabel: string | null; planned: { phase: string; label: string }[]; done: { phase: string; status: string; ms: number }[] } | null;
}
export interface CurrentJobs { active: boolean; lastError?: string | null; batch: { id: string; status: string; total: number; finished: number; counts: Record<string, number>; jobs: JobInfo[] } | null }

export interface Opp { id: string; key: string; title: string; area: string; priority: string; confidence: string; kind: string; via: string; services: string[]; isTop: boolean; review: string | null }
export interface ReportLinks {
  executive: { html: string | null; pdf: string | null }; full: { html: string | null; pdf: string | null }; plan: string | null; technical: string | null; evidences: { name: string; url: string }[];
  draft: { status: string; reason?: string; subject?: string; email?: string; short?: string; usedFindings: string[] } | null;
}
export interface Detail {
  company: { id: string; name: string; sector: string | null; city: string | null; province: string | null; country: string | null; website: string | null; domain: string | null; socials: Record<string, string>; source: string | null; notes: string | null; contactStatus: string; excluded: boolean; exclusionReason: string | null; publicData: { siteConfidence?: Confidence; siteEvidence?: string; contact?: { email?: string; phone?: string; whatsapp?: string; address?: string } }; addedAt: string };
  verification: { reason?: string; retryAt?: string | null; cooldown: { until: string; reason: string } | null; label: string; status: string; http?: number; urlFinal?: string; https: boolean | null; httpRedirectsToHttps: boolean | null; platform: string | null; technologies: string[]; title?: string | null; notes: string[]; checkedAt: string; requests: number } | null;
  audit: Audit; latestRun: { id: string; level?: string; startedAt?: string; durationMs?: number | null; status: string; requests?: number | null; proven?: number | null; reviewed?: boolean; platform?: string | null; lighthouseMobile?: number | null } | null;
  potential: Potential & { explain: string; pending: string[] };
  needs: { serviceId: string; nombre: string; descripcion: string; state: string; reason: string; product?: boolean }[];
  problems: Opp[]; opportunities: Opp[]; screenshots: { label: string; url: string }[]; reports: ReportLinks | null;
  history: { id: string; level: string; status: string; label: string; startedAt: string; durationMs: number | null; requests: number | null; proven: number | null; hasReports: boolean; reports: ReportLinks | null }[];
  links: { label: string; url: string }[]; contactStates: { id: string; nombre: string }[];
}
