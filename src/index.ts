/** API de la biblioteca: usar el motor sin CLI (futuro panel, auditoría en lote, integraciones). */
export { makeConfig } from './config';
export { runAudit } from './runner';
export { LEVELS, parseLevel } from './levels';
export { buildReport, assembleFindings, stableId } from './report/index';
export { genericFindings } from './report/rules';
export { assertAuditableUrl, isPrivateIp, parseRobots } from './safety';
export { classifyPage, pickPages } from './pages';
export { detectTech } from './tech';
export { loadProfile } from './profile';
export type { SiteProfile } from './profile';
export type { AuditConfig, Finding, LevelName } from './types';
