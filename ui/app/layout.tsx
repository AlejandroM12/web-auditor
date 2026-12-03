import type { Metadata } from 'next';
import './globals.css';
import { Nav } from '@/components/Nav';

export const metadata: Metadata = { title: 'AtajoLab Web Auditor', description: 'Herramienta local para encontrar sitios web de empresas, auditarlos y preparar informes comerciales', robots: { index: false, follow: false } };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es">
      <body className="min-h-screen font-sans antialiased">
        <Nav />
        <main className="mx-auto max-w-7xl px-4 py-6">{children}</main>
        <footer className="mx-auto max-w-7xl px-4 pb-8 text-xs text-muted">
          Herramienta local de uso personal. Revisión externa, pública y de solo lectura: no se envía ningún mensaje ni se contacta a nadie desde esta aplicación.
        </footer>
      </body>
    </html>
  );
}
