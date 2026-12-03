// Server-only: the whole county workup for one deal, run in the background on the server:
// pull county records → download clerk PDFs (4 per batch) while the AI reads each finished batch → payoff estimate.
import type { SupabaseClient } from '@supabase/supabase-js';
import { pullCountyRecords, type County, type CountyResult } from './fetchers';
import { clerkLoginConfigured, downloadClerkPdfs } from './clerkDocs';
import { assessDeal, extractDocs, unreadFiles } from './analyze';
import { pickAuto, type RunStatus } from './pick';

const safe = (f: string) => f.replace(/[^A-Za-z0-9-]/g, '_');

/** Pull the county records for a deal and save them, keeping PDFs, readings, payoff and request logs from earlier pulls. */
export async function pullAndSave(admin: SupabaseClient, dealId: string, county: County | null, by: string): Promise<CountyResult> {
  const { data: deal } = await admin.from('deals').select('data').eq('id', dealId).single();
  const d = (deal?.data || {}) as Record<string, unknown>;
  const address = String(d.address || '').trim();
  if (!address) throw new Error('This deal has no address yet.');
  const t0 = Date.now();
  const result = await pullCountyRecords({ address, sellerName: String(d.seller_name || ''), county, by });
  console.log(`[county] ${dealId} ${result.county || '-'} ${Date.now() - t0}ms`, result.sources.map(s => `${s.name}:${s.ok ? 'ok' : 'fail'}`).join(' | '));
  const { data: prev } = await admin.from('records').select('data').eq('collection', 'county_records').eq('id', dealId).maybeSingle();
  const prevRec = prev?.data as CountyResult | undefined;
  // Same property (same account, or same address when there is no account)? Then keep the PDFs, readings, payoff
  // and request log. A different property starts clean so an old estimate never shows under a new address.
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const same = !!prevRec && (prevRec.account && result.account ? prevRec.account === result.account : norm(prevRec.address) === norm(result.address));
  const p = same ? prevRec : undefined;
  if (prevRec && !same) await admin.from('records').delete().eq('collection', 'county_extract').like('id', `${dealId}|%`);
  if (p?.attachments) result.attachments = p.attachments;
  if (p?.extracted) result.extracted = p.extracted;
  if (p?.payoff) result.payoff = p.payoff;
  if (p?.payoffRequests) result.payoffRequests = p.payoffRequests;
  const { error } = await admin.from('records').upsert({ collection: 'county_records', id: dealId, data: result, updated_at: new Date().toISOString() });
  if (error) throw new Error('Pulled, but could not save: ' + error.message);
  return result;
}

/** Download clerk PDFs into the private bucket and record them on the deal. Returns the updated record and the files saved. */
export async function attachDocs(admin: SupabaseClient, dealId: string, files: string[], by: string) {
  const results = await downloadClerkPdfs(files);
  const saved: NonNullable<CountyResult['attachments']> = {};
  const failed: Record<string, string> = {};
  for (const r of results) {
    if ('error' in r) { failed[r.file] = r.error; continue; }
    const path = `${dealId}/${safe(r.file)}.pdf`;
    const { error } = await admin.storage.from('county-docs').upload(path, r.bytes, { contentType: 'application/pdf', upsert: true });
    if (error) { failed[r.file] = 'Could not save: ' + error.message; continue; }
    saved[r.file] = { path, size: r.bytes.length, pages: r.pages, at: new Date().toISOString(), by };
  }
  const { data: latest } = await admin.from('records').select('data').eq('collection', 'county_records').eq('id', dealId).maybeSingle();
  const cur = latest?.data as CountyResult;
  const attachments = { ...(cur.attachments || {}), ...saved };
  const attachErrors = { ...(cur.attachErrors || {}) };
  for (const f of Object.keys(saved)) delete attachErrors[f];
  Object.assign(attachErrors, failed);
  const next = { ...cur, attachments, attachErrors };
  await admin.from('records').upsert({ collection: 'county_records', id: dealId, data: next, updated_at: new Date().toISOString() });
  console.log(`[county-attach] ${dealId} saved=${Object.keys(saved).length} failed=${JSON.stringify(failed)}`);
  return { rec: next, saved: Object.keys(saved) };
}

export async function setRun(admin: SupabaseClient, dealId: string, s: Omit<RunStatus, 'at'>) {
  await admin.from('records').upsert({ collection: 'county_run', id: dealId, data: { ...s, at: new Date().toISOString() }, updated_at: new Date().toISOString() });
}

/** The full workup. Never throws: the outcome is written to the run status. */
export async function runWorkup(admin: SupabaseClient, o: { dealId: string; by: string; county?: County | null; skipPull?: boolean; retry?: boolean }) {
  const t0 = Date.now();
  const startedAt = new Date().toISOString();
  const status = (stage: RunStatus['stage'], msg: string, extra: Partial<RunStatus> = {}) =>
    setRun(admin, o.dealId, { stage, msg, startedAt, by: o.by, ...extra });
  try {
    let rec: CountyResult;
    if (o.skipPull) {
      const { data } = await admin.from('records').select('data').eq('collection', 'county_records').eq('id', o.dealId).maybeSingle();
      if (!data?.data) throw new Error('Pull county records for this deal first.');
      rec = data.data as CountyResult;
    } else {
      await status('pull', 'Pulling county records…');
      rec = await pullAndSave(admin, o.dealId, o.county ?? null, o.by);
    }
    // Counties without an automatic pull stop here until staff upload documents.
    if (!rec.county && !Object.keys(rec.attachments || {}).length) { await status('skipped', 'No automatic pull for this county. Upload the clerk PDFs to get a payoff estimate.', { ms: Date.now() - t0 }); return; }

    // Download in batches of 4; the AI starts reading each batch as soon as it lands.
    const reading: Promise<unknown>[] = [];
    if (rec.county === 'harris' && clerkLoginConfigured()) {
      const files = pickAuto(rec);
      try {
        for (let i = 0; i < files.length; i += 4) {
          await status('attach', `Downloading clerk documents (${Math.min(files.length, i + 4)} of ${files.length}) and reading them…`);
          const r = await attachDocs(admin, o.dealId, files.slice(i, i + 4), o.by);
          rec = r.rec;
          if (r.saved.length) reading.push(extractDocs(admin, o.dealId, rec, r.saved));
        }
      } catch (e) {
        // Clerk sign-in or site trouble: still estimate from what we have.
        console.error(`[county-run] ${o.dealId} clerk download failed:`, e);
      }
    }
    await status('read', 'AI is reading the documents…');
    await Promise.all(reading);
    // Anything attached earlier (or by hand) that hasn't been read yet.
    const left = await unreadFiles(admin, o.dealId, rec, o.retry);
    if (left.length) await extractDocs(admin, o.dealId, rec, left);

    await status('assess', 'Estimating the payoff…');
    await assessDeal(admin, o.dealId, o.by);
    await status('done', '', { ms: Date.now() - t0 });
    console.log(`[county-run] ${o.dealId} done in ${Date.now() - t0}ms`);
  } catch (e) {
    console.error(`[county-run] ${o.dealId} failed:`, e);
    await status('error', '', { error: (e as Error).message || 'Something went wrong.', ms: Date.now() - t0 });
  }
}
