import type { SiteProfile, Draft, Evidence } from '../../src/profile';
import { findings } from './rules';

/**
 * Example profile for a FICTIONAL real-estate site. It shows how a site-specific profile plugs into the engine:
 * it declares the hosts it may be used on (the engine refuses it anywhere else), adds its own rules and report text.
 * Usage: pnpm web-audit https://ejemplo-inmobiliaria.example --profile example
 */
export const profile: SiteProfile = {
  id: 'example',
  sector: 'inmobiliario',
  hosts: ['ejemplo-inmobiliaria.example'],
  findings: (ev: Evidence): Draft[] => findings(ev),
  narrative: { limitations: ['Perfil de ejemplo con datos ficticios: no refleja ningún sitio real.'] },
  report: { labelUrl: (p) => p.replace(/^\/propiedad\/.+/, '/propiedad/:id (ficha)') },
};
