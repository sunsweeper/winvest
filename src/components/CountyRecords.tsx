'use client';
// "County" tab on a deal: public records pulled from the county websites (Harris and Dallas), plus PDFs staff upload
// from any other county's clerk site.
// A screening tool, not a title search: what the county sites show today, with links to check the source.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import type { CountyResult } from '@/lib/county/fetchers';
import { attachFiles, removeUpload, startRun, uploadFiles } from '@/lib/county/pipeline';
import { runActive, type RunStatus } from '@/lib/county/pick';
import PayoffBox from './PayoffBox';
import type { Me } from './TrackerApp';

const fmt = (n: number | null | undefined) => (n == null ? '—' : '$' + n.toLocaleString('en-US', { maximumFractionDigits: n % 1 ? 2 : 0 }));
const KIND_LABEL: Record<string, string> = { deed: 'Deed', mortgage: 'Mortgage', release: 'Release', lien: 'Lien / judgment', foreclosure: 'Foreclosure', lis_pendens: 'Lis pendens', other: 'Other' };

export default function CountyRecords({ dealId, address, deal, me }: { dealId: string; address: string; deal: Record<string, unknown>; me: Me }) {
  const supabase = useMemo(() => createClient(), []);
  const [res, setRes] = useState<CountyResult | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [err, setErr] = useState('');
  const [county, setCounty] = useState<'' | 'harris' | 'dallas'>('');
  const [filter, setFilter] = useState<'all' | 'legal' | 'flags'>('all');
  const [showAll, setShowAll] = useState(false);
  const [attaching, setAttaching] = useState<Set<string>>(new Set());
  const [docMsg, setDocMsg] = useState('');

  // The workup runs on the server; its progress is in records (collection "county_run").
  const [run, setRun] = useState<RunStatus | null>(null);
  const working = runActive(run);
  const load = useCallback(async () => {
    const { data } = await supabase.from('records').select('collection, data').in('collection', ['county_records', 'county_run']).eq('id', dealId);
    for (const r of (data || []) as { collection: string; data: unknown }[]) {
      if (r.collection === 'county_records') setRes(r.data as CountyResult);
      else setRun(r.data as RunStatus);
    }
    setLoaded(true);
  }, [supabase, dealId]);
  useEffect(() => { void load(); }, [load]);
  // While a workup runs, check on it every 3 seconds (and show results as they land).
  useEffect(() => {
    if (!working) return;
    const t = setInterval(() => { void load(); }, 3000);
    return () => clearInterval(t);
  }, [working, load]);
  useEffect(() => { if (run?.stage === 'error') setErr(run.error || 'Something went wrong.'); }, [run]);

  async function start(opts: { county?: 'harris' | 'dallas'; skipPull?: boolean; retry?: boolean }) {
    setErr(''); setDocMsg('');
    try {
      await startRun(dealId, opts);
      setRun({ stage: opts.skipPull ? 'read' : 'pull', msg: 'Starting…', at: new Date().toISOString(), startedAt: new Date().toISOString(), by: me.name });
    } catch (e) {
      setErr((e as Error).message);
    }
  }
  const pull = () => start({ county: county || undefined });
  const reanalyze = () => start({ skipPull: true, retry: true });

  async function attach(files: string[]) {
    if (!files.length || !res) return;
    setDocMsg('');
    setAttaching(x => new Set([...x, ...files]));
    try {
      const r = await attachFiles(dealId, files, res, cur => setRes(cur));
      const n = files.filter(f => r.attachments?.[f]).length;
      setDocMsg(n ? `${n} document${n > 1 ? 's' : ''} attached. Run the payoff analysis again to include ${n > 1 ? 'them' : 'it'}.` : 'Could not attach that document.');
    } catch (e) {
      setDocMsg((e as Error).message);
    }
    setAttaching(x => { const n = new Set(x); files.forEach(f => n.delete(f)); return n; });
  }

  const [upMsg, setUpMsg] = useState('');
  const [uploading, setUploading] = useState(false);
  async function upload(list: FileList | null) {
    const files = [...(list || [])];
    if (!files.length || !res) return;
    const bad = files.filter(f => !/\.pdf$/i.test(f.name));
    if (bad.length) { setUpMsg(`Only PDFs can be read: ${bad.map(f => f.name).join(', ')}.`); return; }
    setUpMsg(''); setUploading(true);
    try {
      const r = await uploadFiles(dealId, files, res, async (path, token, f) => {
        const { error } = await supabase.storage.from('county-docs').uploadToSignedUrl(path, token, f, { contentType: 'application/pdf' });
        if (error) throw new Error(`Could not upload ${f.name}: ${error.message}`);
      }, (cur, n) => { setRes(cur); setUpMsg(`Uploaded ${n} of ${files.length}…`); });
      setRes(r);
      setUpMsg(`${files.length} document${files.length > 1 ? 's' : ''} uploaded. Click “Read & estimate payoff” when you have them all.`);
    } catch (e) {
      setUpMsg((e as Error).message);
    }
    setUploading(false);
  }
  async function remove(file: string) {
    if (!res) return;
    try { setRes(await removeUpload(dealId, file, res)); setUpMsg('Removed.'); } catch (e) { setUpMsg((e as Error).message); }
  }

  function openDoc(path: string) {
    window.open('/api/county-records/doc?path=' + encodeURIComponent(path), '_blank', 'noopener');
  }

  const stale = res && res.address.trim().toLowerCase() !== address.trim().toLowerCase();
  const docs = res?.clerk?.docs || [];
  const shown = docs.filter(d => filter === 'all' ? true : filter === 'legal' ? d.via.includes('Legal:') : ['lien', 'foreclosure', 'lis_pendens'].includes(d.kind));
  const visible = showAll ? shown : shown.slice(0, 15);

  const uploads = Object.entries(res?.attachments || {}).filter(([f]) => f.startsWith('UP-'));
  const readState = (f: string) => { const x = res?.extracted?.[f]; return !x ? 'not read yet' : 'error' in x ? 'could not read' : (x.summary || 'read'); };
  const uploadBox = res && (
    <div className="cr-upload">
      <h3 style={{ marginTop: 14 }}>{res.manual ? 'Documents from the county site' : 'Upload documents'}</h3>
      {res.manual ? (
        <ol className="panel-note cr-steps">
          <li>Open the county search{res.links.length ? <>: {res.links.slice(0, 2).map((l, i) => <span key={l.url}>{i > 0 && ' or '}<a href={l.url} target="_blank" rel="noopener noreferrer">{l.label} ↗</a></span>)}</> : ' for this county'}.</li>
          <li>Download the deeds, deeds of trust, releases, liens, judgments and lis pendens for this property and owner. Free unofficial (watermarked) copies are fine.</li>
          <li>Drop the PDFs here. The AI reads them and estimates the payoff.</li>
        </ol>
      ) : (
        <p className="panel-note">Have a document the automatic pull missed (or a Dallas clerk PDF)? Upload it and the AI reads it with the rest.</p>
      )}
      <label className={`cr-drop ${uploading ? 'busy' : ''}`}
        onDragOver={e => e.preventDefault()}
        onDrop={e => { e.preventDefault(); if (!uploading) void upload(e.dataTransfer.files); }}>
        <input id={`cr-up-${dealId}`} type="file" accept="application/pdf,.pdf" multiple hidden disabled={uploading || working} onChange={e => { void upload(e.target.files); e.target.value = ''; }} />
        {uploading ? 'Uploading…' : 'Drop PDFs here or click to choose'}
      </label>
      {uploads.length > 0 && (
        <ul className="cr-uplist">
          {uploads.map(([f, a]) => (
            <li key={f}>
              <button className="linkish" onClick={() => openDoc(a.path)}>📄 {a.name || f}</button>
              <span className="small muted"> · {readState(f)}</span>
              {(me.role === 'admin' || (a.by === me.name || a.by === me.email)) && <button className="btn sm" style={{ marginLeft: 6 }} disabled={working || uploading} onClick={() => void remove(f)}>Remove</button>}
            </li>
          ))}
        </ul>
      )}
      {uploads.length > 0 && <button className="btn primary sm" disabled={working || uploading} onClick={reanalyze}>Read &amp; estimate payoff</button>}
      {upMsg && <p className="panel-note" style={{ color: /uploaded|Removed|Uploaded/.test(upMsg) ? 'var(--green)' : 'var(--red)' }}>{upMsg}</p>}
    </div>
  );

  return (
    <div className="sec county">
      <div className="cr-bar">
        <div>
          <h3 style={{ margin: 0 }}>County records</h3>
          <div className="panel-note">
            {res ? <>Pulled {new Date(res.fetched_at).toLocaleString()} by {res.fetched_by}{res.countyName ? ` · ${res.countyName}` : ''}{res.countySource && res.countySource !== 'US Census address lookup' ? ` (${res.countySource})` : ''}</> : loaded ? 'Not pulled yet.' : 'Loading…'}
          </div>
        </div>
        <div className="cr-actions">
          <select value={county} onChange={e => setCounty(e.target.value as '' | 'harris' | 'dallas')} aria-label="County">
            <option value="">County: auto</option>
            <option value="harris">Harris</option>
            <option value="dallas">Dallas</option>
          </select>
          <button className="btn primary sm" onClick={pull} disabled={working}>{working ? 'Working…' : res ? 'Refresh' : 'Pull county records'}</button>
        </div>
      </div>
      {working && <div className="cr-flag info cr-run">⏳ {run!.msg} This runs on the server: you can close this panel or the tab.</div>}
      {!working && run?.stage === 'done' && run.ms && <div className="panel-note">Last full workup took {Math.round(run.ms / 1000)} seconds ({new Date(run.at).toLocaleString()}).</div>}
      {stale && <div className="cr-flag amber">The deal address changed since this pull. Refresh to update.</div>}
      {err && <div className="err" style={{ margin: '8px 0' }}>{err}</div>}
      {!res && loaded && !working && (
        <p className="panel-note">Pulls owner, legal description, values and taxes owed, plus (Harris) deeds, mortgages, liens and lis pendens from the clerk, straight from the county websites. Other Texas counties get a prefilled link to the county search and a place to upload the PDFs, which the AI reads the same way. Free public data; a screening tool, not a title search.</p>
      )}

      {res && <>
        {res.error && <div className="cr-flag amber">{res.error}</div>}
        {(res.payoff || ((res.county || Object.keys(res.attachments || {}).length > 0) && !working)) && <PayoffBox res={res} deal={deal} me={me} onChange={setRes} working={working} onRun={reanalyze} onOpen={file => res.attachments?.[file] && openDoc(res.attachments[file].path)} />}
        {res.flags.length > 0 && <div className="cr-flags">{res.flags.map((f, i) => <div key={i} className={`cr-flag ${f.level}`}>{f.text}</div>)}</div>}
        {res.manual && uploadBox}

        {res.account && (
          <div className="cr-grid">
            <div><label>Owner of record</label><div>{res.owner.join(' / ') || '—'}</div></div>
            <div><label>Tax mailing address</label><div>{res.mailing || '—'}</div></div>
            <div><label>Account</label><div>{res.account}</div></div>
            <div><label>Property address (county)</label><div>{res.situs || '—'}</div></div>
            <div className="full"><label>Legal description</label><div>{res.legal.join(' · ') || '—'}</div></div>
            <div><label>Market value {res.values.year && `(${res.values.year})`}</label><div>{fmt(res.values.market)}{res.values.land != null && <span className="muted small"> · land {fmt(res.values.land)}, improvements {fmt(res.values.improvement)}</span>}</div></div>
            {res.values.appraised != null && <div><label>Appraised (after caps)</label><div>{fmt(res.values.appraised)}</div></div>}
            <div><label>Exemptions</label><div>{res.exemptions || 'None shown'}</div></div>
            {res.building && <div><label>Building</label><div>{[res.building.yearBuilt && `built ${res.building.yearBuilt}`, res.building.livingArea, res.building.beds && `${res.building.beds} bd`, res.building.baths && `${res.building.baths} ba`, res.building.stories].filter(Boolean).join(' · ') || '—'}</div></div>}
            {res.lastDeed && (res.lastDeed.date || res.lastDeed.instrument) && <div><label>Last deed</label><div>{res.lastDeed.date || res.lastDeed.recorded}{res.lastDeed.instrument && <span className="muted small"> · instrument {res.lastDeed.instrument}</span>}</div></div>}
          </div>
        )}

        {res.taxes && (
          <div className="cr-tax">
            <div><label>{res.taxes.year} taxes</label><div>{fmt(res.taxes.levy)}</div></div>
            <div><label>Current due</label><div>{fmt(res.taxes.currentDue)}</div></div>
            <div className={res.taxes.priorDue ? 'bad' : ''}><label>Prior years owed</label><div>{fmt(res.taxes.priorDue)}</div></div>
            <div><label>Total due now</label><div>{fmt(res.taxes.totalDue)}</div></div>
            {res.taxes.detail.length > 0 && <div className="full small muted">{res.taxes.detail.join(' · ')}</div>}
          </div>
        )}

        {res.clerk && (
          <div className="cr-clerk">
            {res.attachments && Object.keys(res.attachments).length > 0 && (
              <div className="cr-attached">
                <h3 style={{ marginTop: 14 }}>Documents on file ({Object.keys(res.attachments).length})</h3>
                <div className="cr-chips">
                  {docs.filter(d => res.attachments![d.file]).map(d => (
                    <button key={d.file} className="chip" onClick={() => openDoc(res.attachments![d.file].path)}>📄 {d.date} · {d.typeLabel}</button>
                  ))}
                </div>
              </div>
            )}
            <div className="cr-bar" style={{ marginTop: 14 }}>
              <h3 style={{ margin: 0 }}>Clerk records ({docs.length})</h3>
              <div className="cr-actions">
                {(['all', 'legal', 'flags'] as const).map(k => (
                  <button key={k} className={`btn sm ${filter === k ? 'primary' : ''}`} onClick={() => setFilter(k)}>
                    {k === 'all' ? 'All' : k === 'legal' ? 'This lot' : 'Liens & suits'}
                  </button>
                ))}
              </div>
            </div>
            <p className="panel-note" style={{ margin: '4px 0 8px' }}>
              &ldquo;This lot&rdquo; matched the legal description. Others matched the owner&rsquo;s name only (last 10 years), so they may be a different person with the same name.
            </p>
            {visible.length ? (
              <div className="tablebox">
                <table className="cr-table">
                  <thead><tr><th>Recorded</th><th>Type</th><th>From (grantor)</th><th>To (grantee)</th><th>Legal</th><th></th></tr></thead>
                  <tbody>
                    {visible.map(d => (
                      <tr key={d.file} className={`k-${d.kind}`}>
                        <td>{d.date}</td>
                        <td><span className={`cr-kind k-${d.kind}`} title={KIND_LABEL[d.kind]}>{d.typeLabel}</span>{!d.via.includes('Legal:') && <div className="small muted">name match</div>}</td>
                        <td>{d.grantors.join('; ')}</td>
                        <td>{d.grantees.join('; ')}</td>
                        <td className="small">{d.legal}</td>
                        <td className="small cr-doc">
                          {res.attachments?.[d.file]
                            ? <button className="btn sm" onClick={() => openDoc(res.attachments![d.file].path)} title={`Saved ${new Date(res.attachments[d.file].at).toLocaleDateString()}`}>📄 PDF</button>
                            : attaching.has(d.file) ? <span className="muted">Attaching…</span>
                            : res.county === 'harris' && d.image ? <button className="btn sm" disabled={working} onClick={() => attach([d.file])} title={res.attachErrors?.[d.file] || 'Download this document onto the deal'}>{res.attachErrors?.[d.file] ? 'Retry' : 'Attach'}</button>
                            : null}
                          <div className="muted">{d.file}</div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <p className="panel-note">No records in this view.</p>}
            {shown.length > 15 && <button className="cl-more" onClick={() => setShowAll(x => !x)}>{showAll ? 'Show fewer' : `Show all ${shown.length}`}</button>}
            {docMsg && <p className="panel-note" style={{ color: /attached/.test(docMsg) ? 'var(--green)' : 'var(--red)' }}>{docMsg}</p>}
            {res.clerk.note && <p className="panel-note">{res.clerk.note}</p>}
          </div>
        )}

        {!res.manual && uploadBox}

        {res.links.length > 0 && (
          <div className="cr-links">
            <h3>Check at the source</h3>
            <ul>{res.links.map(l => <li key={l.url + l.label}><a href={l.url} target="_blank" rel="noopener noreferrer">{l.label} ↗</a></li>)}</ul>
          </div>
        )}

        <details className="cr-src">
          <summary>Sources ({res.sources.filter(s => s.ok).length} of {res.sources.length} answered)</summary>
          <ul>{res.sources.map(s => <li key={s.name}>{s.ok ? '✓' : '✕'} {s.name}{s.note ? ` · ${s.note}` : ''}</li>)}</ul>
          <p>Public county data, read from the county websites at the time shown above. Texas does not publish sale prices. This is a screening tool, not a title search: confirm anything that matters with a title company.</p>
        </details>
      </>}
    </div>
  );
}
