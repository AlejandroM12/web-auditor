/** API del registro de candidatos (interfaz prevista para integrar con a separate follow-up tool sin duplicar funciones). */
export { openDb } from './db';
export { exportCompanies, EXPORT_SCHEMA } from './export';
export { applyImport, previewImport, readRows, parseCsv } from './import';
export { authorize, generateReports, history, latestRun, preselect, rankAll, refresh, review, summarizeAudit, ENGINE_VERSION } from './pipeline';
export { createBatch, runBatch, progress, pauseBatch, resumeBatch, cancelBatch, retryBatch, recover } from './queue';
export { rankCompany, sortRankings, loadRankingConfig } from './ranking';
export { addExclusion, getCompany, insertCompany, listCompanies, updateCompany } from './repo';
export { computeNeeds, loadServices } from './services';
export { verifyCompany } from './verify';
export type { Company, Need } from './repo';
export type { Ranking } from './ranking';
