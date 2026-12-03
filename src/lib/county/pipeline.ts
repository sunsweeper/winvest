'use client';
// Runs the whole county workup for a deal in the browser: pull records → attach clerk PDFs → AI reads them → payoff estimate.
// It lives at module level, so it keeps going after the deal panel closes (as long as the tracker tab stays open),
// and the County tab picks up its progress whenever it is opened.
import type { CountyResult } from './fetchers';

export type Stage = 'pull' | 'attach' | 'read' | 'assess' | 'done' | 'error';
export type RunState = { stage: Stage; msg: string; result?: CountyResult | null; error?: string };

const runs = new Map<string, RunState>();
const subs = new Map<string, Set<(s: RunState) => void>>();

export const runState = (dealId: string) => runs.get(dealId);
export function subscribeRun(dealId: string, fn: (s: RunState) => void) {
  if (!subs.has(dealId)) subs.set(dealId, new Set());
  subs.get(dealId)!.add(fn);
  return () => { subs.get(dealId)?.delete(fn); };
}
function emit(dealId: string, s: RunState) {
  runs.set(dealId, s);
  subs.get(dealId)?.forEach(fn => fn(s));
}
const running = (id: string) => { const s = runs.get(id); return !!s && s.stage !== 'done' && s.stage !== 'error'; };

async function post(url: string, body: unknown) {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || `Something went wrong (${r.status}).`), { status: r.status, body: j });
  return j;
}

/** Documents worth reading for a payoff: this lot's title documents, plus liens, suits and releases found by the owner's name. */
export function pickAuto(r: CountyResult) {
  const have = r.attachments || {};
  const docs = (r.clerk?.docs || []).filter(d => d.image && !have[d.file] && !r.attachErrors?.[d.file]);
  const lot = docs.filter(d => d.via.includes('Legal:') && d.kind !== 'other').slice(0, 14);
  const lotOther = docs.filter(d => d.via.includes('Legal:') && d.kind === 'other').slice(0, 3);
  const byName = docs.filter(d => !d.via.includes('Legal:') && ['lien', 'lis_pendens', 'foreclosure', 'release'].includes(d.kind));
  return [...new Set([...lot, ...byName, ...lotOther].map(d => d.file))].slice(0, 24);
}

/** Upload PDFs staff downloaded from a county site, one at a time. Returns the updated result. */
export async function uploadFiles(dealId: string, files: File[], base: CountyResult, upload: (path: string, token: string, f: File) => Promise<void>, onFile?: (r: CountyResult, done: number) => void) {
  let cur = base;
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    const s = await post('/api/county-records/upload', { action: 'sign', dealId, name: f.name, size: f.size });
    await upload(s.path, s.token, f);
    const j = await post('/api/county-records/upload', { action: 'done', dealId, path: s.path, name: f.name });
    cur = { ...cur, attachments: j.attachments, extracted: j.extracted };
    onFile?.(cur, i + 1);
  }
  return cur;
}

export async function removeUpload(dealId: string, file: string, base: CountyResult) {
  const j = await post('/api/county-records/upload', { action: 'remove', dealId, file });
  return { ...base, attachments: j.attachments, extracted: j.extracted, payoff: undefined } as CountyResult;
}

/** Attach a set of clerk PDFs in batches of 4. Returns the updated result. */
export async function attachFiles(dealId: string, files: string[], base: CountyResult, onBatch?: (r: CountyResult, done: number) => void) {
  let cur = base;
  for (let i = 0; i < files.length; i += 4) {
    const j = await post('/api/county-records/attach', { dealId, files: files.slice(i, i + 4) });
    cur = { ...cur, attachments: j.attachments, attachErrors: j.attachErrors };
    onBatch?.(cur, Math.min(files.length, i + 4));
  }
  return cur;
}

export async function runPipeline(dealId: string, opts: { county?: 'harris' | 'dallas'; skipPull?: boolean; base?: CountyResult | null; retry?: boolean } = {}) {
  if (running(dealId)) return;
  let res: CountyResult | null = opts.base || null;
  try {
    if (!opts.skipPull || !res) {
      emit(dealId, { stage: 'pull', msg: 'Pulling county records (up to a minute)…', result: res });
      const j = await post('/api/county-records', { dealId, county: opts.county });
      res = j.result as CountyResult;
      // Counties without an automatic pull stop here until staff upload documents.
      if (!res.county && !Object.keys(res.attachments || {}).length) { emit(dealId, { stage: 'done', msg: '', result: res }); return; }
    }
    if (res.county === 'harris' && res.clerk?.docs?.length) {
      const files = pickAuto(res);
      if (files.length) {
        emit(dealId, { stage: 'attach', msg: `Downloading ${files.length} clerk documents…`, result: res });
        try {
          res = await attachFiles(dealId, files, res, (r, n) => emit(dealId, { stage: 'attach', msg: `Downloading clerk documents (${n} of ${files.length})…`, result: r }));
        } catch (e) {
          // No clerk login yet: still estimate from what we have.
          if ((e as { status?: number }).status !== 503) throw e;
        }
      }
    }
    if (Object.keys(res.attachments || {}).length) {
      for (let i = 0, retry = !!opts.retry; i < 12; i++, retry = false) {
        emit(dealId, { stage: 'read', msg: 'AI is reading the documents…', result: res });
        const j = await post('/api/county-records/analyze', { dealId, step: 'extract', retry });
        res = { ...res, extracted: j.extracted };
        if (!j.remaining) break;
        emit(dealId, { stage: 'read', msg: `AI is reading the documents (${j.remaining} left)…`, result: res });
      }
    }
    emit(dealId, { stage: 'assess', msg: 'Estimating the payoff…', result: res });
    const j = await post('/api/county-records/analyze', { dealId, step: 'assess' });
    res = { ...res, payoff: j.payoff };
    emit(dealId, { stage: 'done', msg: '', result: res });
  } catch (e) {
    emit(dealId, { stage: 'error', msg: '', result: res, error: (e as Error).message || 'Something went wrong.' });
  }
}
