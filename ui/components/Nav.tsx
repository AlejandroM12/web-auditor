'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

const ITEMS = [
  { href: '/buscar', label: 'Buscar empresas' },
  { href: '/empresas', label: 'Empresas' },
  { href: '/informes', label: 'Informes' },
];

export function Nav() {
  const path = usePathname();
  return (
    <header className="border-b border-line bg-white">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
        <Link href="/empresas" className="flex items-center gap-2 text-lg font-bold text-brand-800 no-underline">
          <span aria-hidden className="inline-block h-6 w-6 rounded-md bg-brand-600" />
          AtajoLab <span className="font-normal text-muted">Web Auditor</span>
        </Link>
        <nav aria-label="Principal" className="flex gap-1">
          {ITEMS.map((i) => {
            const active = path === i.href || (i.href !== '/' && path.startsWith(i.href));
            return (
              <Link key={i.href} href={i.href} aria-current={active ? 'page' : undefined}
                className={`rounded-lg px-3 py-1.5 text-sm font-medium no-underline ${active ? 'bg-brand-800 !text-white' : 'text-ink hover:bg-brand-50'}`}>
                {i.label}
              </Link>
            );
          })}
        </nav>
      </div>
    </header>
  );
}
