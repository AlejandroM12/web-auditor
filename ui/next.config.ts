import type { NextConfig } from 'next';

/**
 * La interfaz solo escucha en localhost (ver scripts de package.json: -H 127.0.0.1).
 * El navegador solo habla con este servidor; las rutas /api y /files se reenvían al motor local (también en 127.0.0.1).
 */
const API = `http://127.0.0.1:${process.env.ATAJOLAB_API_PORT ?? 3201}`;

const config: NextConfig = {
  poweredByHeader: false,
  // las pruebas compilan en otra carpeta para no pisar la aplicación en uso
  distDir: process.env.NEXT_DIST_DIR ?? '.next',
  async rewrites() {
    return [
      { source: '/api/:path*', destination: `${API}/api/:path*` },
      { source: '/files/:path*', destination: `${API}/files/:path*` },
    ];
  },
  async headers() {
    return [{ source: '/:path*', headers: [
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'Referrer-Policy', value: 'no-referrer' },
      { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
    ] }];
  },
};
export default config;
