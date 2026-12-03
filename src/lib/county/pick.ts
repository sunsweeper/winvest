import type { CountyResult } from './fetchers';

/** Documents worth reading for a payoff: this lot's title documents, plus liens, suits and releases found by the owner's name. */
export function pickAuto(r: CountyResult) {
  const have = r.attachments || {};
  const docs = (r.clerk?.docs || []).filter(d => d.image && !have[d.file] && !r.attachErrors?.[d.file]);
  const lot = docs.filter(d => d.via.includes('Legal:') && d.kind !== 'other').slice(0, 14);
  const lotOther = docs.filter(d => d.via.includes('Legal:') && d.kind === 'other').slice(0, 3);
  const byName = docs.filter(d => !d.via.includes('Legal:') && ['lien', 'lis_pendens', 'foreclosure', 'release'].includes(d.kind));
  return [...new Set([...lot, ...byName, ...lotOther].map(d => d.file))].slice(0, 24);
}

/** Progress of a background workup, kept in records (collection "county_run", id = deal id). */
export type RunStatus = { stage: 'pull' | 'attach' | 'read' | 'assess' | 'done' | 'error' | 'skipped'; msg: string; at: string; startedAt: string; by: string; error?: string; ms?: number };
export const RUN_STALE_MS = 6 * 60 * 1000; // a run that hasn't updated in 6 minutes died (server time limit)
export const runActive = (r?: RunStatus | null) => !!r && !['done', 'error', 'skipped'].includes(r.stage) && Date.now() - Date.parse(r.at) < RUN_STALE_MS;
