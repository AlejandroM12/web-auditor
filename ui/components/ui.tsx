'use client';
import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';

export function Button({ variant = 'primary', className = '', ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'ghost' | 'danger' }) {
  const v = {
    primary: 'bg-brand-600 text-white hover:bg-brand-700 disabled:bg-brand-300',
    secondary: 'border border-line bg-white text-ink hover:bg-surface disabled:text-muted',
    ghost: 'text-brand-700 hover:bg-brand-50 disabled:text-muted',
    danger: 'border border-red-300 bg-white text-red-700 hover:bg-red-50',
  }[variant];
  return <button {...p} className={`inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors disabled:cursor-not-allowed ${v} ${className}`} />;
}

export function Card({ title, children, className = '', right }: { title?: ReactNode; children: ReactNode; className?: string; right?: ReactNode }) {
  return (
    <section className={`rounded-xl border border-line bg-white p-4 shadow-sm ${className}`}>
      {title && <div className="mb-3 flex items-center justify-between gap-2"><h2 className="text-base font-semibold text-ink">{title}</h2>{right}</div>}
      {children}
    </section>
  );
}

const TONES: Record<string, string> = {
  ok: 'bg-emerald-50 text-emerald-800 ring-emerald-200', warn: 'bg-amber-50 text-amber-800 ring-amber-200', bad: 'bg-red-50 text-red-800 ring-red-200',
  info: 'bg-sky-50 text-sky-800 ring-sky-200', neutral: 'bg-slate-100 text-slate-700 ring-slate-200', brand: 'bg-brand-50 text-brand-800 ring-brand-200',
};
export function Badge({ tone = 'neutral', children, title }: { tone?: keyof typeof TONES; children: ReactNode; title?: string }) {
  return <span title={title} className={`inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${TONES[tone]}`}>{children}</span>;
}

export const verificationTone = (s: string) => (s === 'verificado' ? 'ok' : s === 'sin-verificar' ? 'neutral' : s === 'sin-sitio' ? 'info' : 'warn');
export const confidenceTone = (c: string | null | undefined) => (c === 'confirmado' ? 'ok' : c === 'plausible' ? 'info' : c === 'dudoso' ? 'warn' : 'neutral');
export const CONFIDENCE_LABEL: Record<string, string> = { confirmado: 'Confirmado', plausible: 'Plausible', dudoso: 'Dudoso' };
export const fmtHour = (iso: string) => new Date(iso).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
export const auditTone = (s: string) => (s === 'completa' ? 'ok' : s === 'ejecutando' || s === 'en-cola' ? 'brand' : s === 'sin-auditar' ? 'neutral' : s === 'parcial' ? 'warn' : 'bad');
export const potentialTone = (l: string) => (l === 'Alto' ? 'ok' : l === 'Medio' ? 'warn' : l === 'Bajo' ? 'neutral' : 'neutral');

export function Spinner({ label }: { label?: string }) {
  return <span role="status" className="inline-flex items-center gap-2 text-sm text-muted"><span className="h-4 w-4 animate-spin rounded-full border-2 border-brand-300 border-t-brand-700" />{label}</span>;
}

export function ErrorBox({ children }: { children: ReactNode }) {
  return <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{children}</div>;
}

export function Notice({ children, tone = 'info' }: { children: ReactNode; tone?: 'info' | 'warn' }) {
  return <div className={`rounded-lg border px-3 py-2 text-sm ${tone === 'warn' ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-sky-200 bg-sky-50 text-sky-900'}`}>{children}</div>;
}

/** Ejecuta `fn` ahora y cada `ms` mientras `enabled` (para mostrar progreso real). */
export function usePolling(fn: () => void | Promise<void>, ms: number, enabled = true) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    if (!enabled) return;
    void ref.current();
    const t = setInterval(() => void ref.current(), ms);
    return () => clearInterval(t);
  }, [ms, enabled]);
}

export function useCopy() {
  const [copied, setCopied] = useState<string | null>(null);
  return {
    copied,
    copy: async (key: string, text: string) => {
      try { await navigator.clipboard.writeText(text); } catch {
        const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
      }
      setCopied(key); setTimeout(() => setCopied(null), 1800);
    },
  };
}

export const fmtDate = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' }) : '—');
export const fmtDur = (ms: number | null | undefined) => (ms == null ? '—' : ms >= 60000 ? `${Math.floor(ms / 60000)} min ${Math.round((ms % 60000) / 1000)} s` : `${Math.round(ms / 1000)} s`);
