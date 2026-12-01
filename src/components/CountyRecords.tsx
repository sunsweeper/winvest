'use client';
// "County" tab on a deal: public records pulled from the county websites (Harris and Dallas for now).
// A screening tool, not a title search: what the county sites show today, with links to check the source.
import { useEffect, useMemo, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import type { CountyResult } from '@/lib/county/fetchers';

const fmt = (n: number | null | undefined) => (n == null ? '—' : '$' + n.toLocaleString('en-US', { maximumFractionDigits: n % 1 ? 2 : 0 }));
const KIND_LABEL: Record<string, string> = { deed: 'Deed', mortgage: 'Mortgage', release: 'Release', lien: 'Lien / judgment', foreclosure: 'Foreclosure', lis_pendens: 'Lis pendens', other: 'Other' };

export default function CountyRecords({ dealId, address }: { dealId: string; address: string }) {
  const supabase = useMemo(() => createClient(), []);
  const [res, setRes] = useState<CountyResult | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [county, setCounty] = useState<'' | 'harris' | 'dallas'>('');
  const [filter, setFilter] = useState<'all' | 'legal' | 'flags'>('all');
  const [showAll, setShowAll] = useState(false);
  const [attaching, setAttaching] = useState<Set<string>>(new Set());
  const [docMsg, setDocMsg] = useState('');

  useEffect(() => {
    (async () => {
      const { data } = await supabase.from('records').select('data').eq('collection', 'county_records').eq('id', dealId).maybeSingle();
      if (data?.data) setRes(data.data as CountyResult);
      setLoaded(true);
    })();
  }, [supabase, dealId]);

  async function pull() {
    setBusy(true); setErr('');
    try {
      const r = await fetch('/api/county-records', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dealId, county: county || undefined }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) setErr(j.error || `Something went wrong (${r.status}).`);
      else {
        setRes(j.result);
        if (j.warning) setErr(j.warning);
        if (j.result?.county === 'harris' && j.result?.clerk?.docs?.length) void attach(pickAuto(j.result), j.result);
      }
    } catch {
      setErr('Could not reach the server. Try again.');
    }
    setBusy(false);
  }

  // The documents worth having on file without asking: this lot's records (newest 10) and any lien, suit or foreclosure notice.
  function pickAuto(r: CountyResult) {
    const have = r.attachments || {};
    const docs = (r.clerk?.docs || []).filter(d => d.image && !have[d.file]);
    const lot = docs.filter(d => d.via.includes('Legal:')).slice(0, 10);
    const bad = docs.filter(d => ['lien', 'lis_pendens', 'foreclosure'].includes(d.kind));
    return [...new Set([...lot, ...bad].map(d => d.file))].slice(0, 16);
  }

  async function attach(files: string[], base?: CountyResult) {
    if (!files.length) return;
    setDocMsg('');
    setAttaching(x => new Set([...x, ...files]));
    let total = 0;
    for (let i = 0; i < files.length; i += 4) {
      const batch = files.slice(i, i + 4);
      try {
        const r = await fetch('/api/county-records/attach', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dealId, files: batch }) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) {
          setDocMsg(j.error || `Could not attach documents (${r.status}).`);
          setAttaching(x => { const n = new Set(x); files.forEach(f => n.delete(f)); return n; });
          return;
        }
        total += batch.filter(f => j.attachments?.[f]).length;
        setRes(cur => { const c = cur || base || null; return c ? { ...c, attachments: j.attachments, attachErrors: j.attachErrors } : null; });
      } catch {
        setDocMsg('Lost connection while attaching documents.');
      }
      setAttaching(x => { const n = new Set(x); batch.forEach(f => n.delete(f)); return n; });
    }
    if (total) setDocMsg(`${total} document${total > 1 ? 's' : ''} attached to this deal.`);
  }

  async function openDoc(path: string) {
    const w = window.open('', '_blank');
    const { data, error } = await supabase.storage.from('county-docs').createSignedUrl(path, 3600);
    if (error || !data) { w?.close(); setDocMsg('Could not open that document: ' + (error?.message || 'unknown error')); return; }
    if (w) w.location.href = data.signedUrl; else window.location.href = data.signedUrl;
  }

  const stale = res && res.address.trim().toLowerCase() !== address.trim().toLowerCase();
  const docs = res?.clerk?.docs || [];
  const shown = docs.filter(d => filter === 'all' ? true : filter === 'legal' ? d.via.includes('Legal:') : ['lien', 'foreclosure', 'lis_pendens'].includes(d.kind));
  const visible = showAll ? shown : shown.slice(0, 15);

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
          <button className="btn primary sm" onClick={pull} disabled={busy}>{busy ? 'Pulling… (up to a minute)' : res ? 'Refresh' : 'Pull county records'}</button>
        </div>
      </div>
      {stale && <div className="cr-flag amber">The deal address changed since this pull. Refresh to update.</div>}
      {err && <div className="err" style={{ margin: '8px 0' }}>{err}</div>}
      {!res && loaded && !busy && (
        <p className="panel-note">Pulls owner, legal description, values and taxes owed, plus (Harris) deeds, mortgages, liens and lis pendens from the clerk, straight from the county websites. Free public data; a screening tool, not a title search.</p>
      )}

      {res && <>
        {res.error && <div className="cr-flag amber">{res.error}</div>}
        {res.flags.length > 0 && <div className="cr-flags">{res.flags.map((f, i) => <div key={i} className={`cr-flag ${f.level}`}>{f.text}</div>)}</div>}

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
                            : res.county === 'harris' && d.image ? <button className="btn sm" onClick={() => attach([d.file])} title={res.attachErrors?.[d.file] || 'Download this document onto the deal'}>{res.attachErrors?.[d.file] ? 'Retry' : 'Attach'}</button>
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
