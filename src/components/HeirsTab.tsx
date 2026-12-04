'use client';
import { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Deal } from '@/lib/dealModel';
import type { Me } from './TrackerApp';
import {
  heirsOf, newHeirId, percentTotal, percentOk, pct, heirProceeds, signatureProgress, missingFields, mailingLine,
  signedCopyPath, HEIR_BUCKET, HEIR_DOC_SUGGESTIONS, RELATIONSHIPS, DEFAULT_CLOSING_PCT, type Heir, type HeirDoc, type PayoffLite,
} from '@/lib/heirs';

const todayYmd = () => { const t = new Date(); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`; };
const usd = (x: number) => '$' + Math.round(x).toLocaleString('en-US');
const ACCEPT = 'application/pdf,image/jpeg,image/png,image/heic,image/heif,image/webp,.pdf,.jpg,.jpeg,.png,.heic,.heif,.webp';

export default function HeirsTab({ d, setD, me, supabase, say, showMissing, onUploading, onRemoveFile }: {
  d: Deal;
  setD: (f: (x: Deal) => Deal) => void;
  me: Me;
  supabase: SupabaseClient;
  say: (m: string) => void;
  /** after a blocked save: outline what's missing */
  showMissing: boolean;
  /** tells the panel an upload is running, so it can hold Save until it finishes */
  onUploading: (busy: boolean) => void;
  /** queue a stored file for deletion once the deal saves (so Cancel keeps it) */
  onRemoveFile: (path: string) => void;
}) {
  const heirs = heirsOf(d);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [confirmRm, setConfirmRm] = useState<string | null>(null);
  const [allDoc, setAllDoc] = useState('');
  const [busyDoc, setBusyDoc] = useState<string | null>(null);

  const setHeirs = (f: (h: Heir[]) => Heir[]) => setD(x => ({ ...x, heirs: f(heirsOf(x)) }));
  const setHeir = (id: string, patch: Partial<Heir>) => setHeirs(hs => hs.map(h => (h.id === id ? { ...h, ...patch } : h)));
  const setDoc = (hid: string, did: string, patch: Partial<HeirDoc>) =>
    setHeirs(hs => hs.map(h => (h.id === hid ? { ...h, docs: h.docs.map(x => (x.id === did ? { ...x, ...patch } : x)) } : h)));

  const total = percentTotal(heirs);
  const ok = percentOk(heirs);
  // The County tab's payoff estimate, when there is one (it covers every open loan, lien and back tax it found).
  const [payoff, setPayoff] = useState<PayoffLite>(null);
  useEffect(() => {
    let live = true;
    void supabase.from('records').select('payoff:data->payoff, addr:data->>address').eq('collection', 'county_records').eq('id', d.id).maybeSingle()
      .then(({ data }) => { const row = data as { payoff?: PayoffLite; addr?: string | null } | null; const p = row?.payoff;
        if (live) setPayoff(p && typeof p.high === 'number' ? { ...p, addr: String(row?.addr || '') } : null); });
    return () => { live = false; };
  }, [supabase, d.id]);
  // A County estimate pulled for an older address doesn't describe this property: fall back to the mortgage balance.
  const countyStale = !!payoff && payoff.addr?.trim().toLowerCase() !== String(d.address || '').trim().toLowerCase();
  // Dispo staff never get heir dollars: with the County payoff they give the contract price away.
  const proceeds = me.role !== 'admin' && me.dispo ? { amount: null, estimated: false, basis: null } : heirProceeds(d, countyStale ? null : payoff);
  const b = proceeds.basis;
  const prog = signatureProgress(d);

  function addHeir() {
    const id = newHeirId();
    // New heirs start with the documents everyone else has to sign, unsigned.
    const names = [...new Set(heirs.flatMap(h => h.docs.map(x => x.name)).filter(Boolean))];
    setHeirs(hs => [...hs, { id, name: '', percent: '', docs: names.map(name => ({ id: newHeirId(), name, signed: false })) }]);
    setOpen(o => ({ ...o, [id]: true }));
  }

  function splitEvenly() {
    if (!heirs.length) return;
    const each = Math.floor((10000 / heirs.length)) / 100;           // 33.33
    const last = Math.round((100 - each * (heirs.length - 1)) * 100) / 100; // 33.34
    setHeirs(hs => hs.map((h, i) => ({ ...h, percent: String(i === hs.length - 1 ? last : each) })));
  }

  function addDocToAll() {
    const name = allDoc.trim();
    if (!name || !heirs.length) return;
    setHeirs(hs => hs.map(h => (h.docs.some(x => x.name.toLowerCase() === name.toLowerCase()) ? h : { ...h, docs: [...h.docs, { id: newHeirId(), name, signed: false }] })));
    setAllDoc('');
    say(`"${name}" added for every heir`);
  }

  async function upload(h: Heir, doc: HeirDoc, file: File) {
    if (file.size > 25 * 1024 * 1024) { say('That file is over 25 MB'); return; }
    setBusyDoc(doc.id); onUploading(true);
    const path = signedCopyPath(d.id, h.id, doc.id, file.name);
    const { error } = await supabase.storage.from(HEIR_BUCKET).upload(path, file, { upsert: false, contentType: file.type || undefined });
    setBusyDoc(null); onUploading(false);
    if (error) {
      say(/bucket not found/i.test(error.message) ? 'Signed-copy storage isn’t switched on yet (an admin needs to run the setup SQL)' : `Upload failed: ${error.message}`);
      return;
    }
    // Attaching a signed copy also marks the document signed (today, unless a date is already set).
    setDoc(h.id, doc.id, { file_path: path, file_name: file.name, signed: true, signed_date: doc.signed_date || todayYmd() });
    say('Signed copy attached. Save the deal to keep it.');
  }

  async function view(doc: HeirDoc) {
    if (!doc.file_path) return;
    const w = window.open('', '_blank');   // open now, so the popup isn't blocked after the await
    const { data, error } = await supabase.storage.from(HEIR_BUCKET).createSignedUrl(doc.file_path, 120);
    if (error || !data?.signedUrl) { w?.close(); say(`Couldn’t open the file: ${error?.message || 'not found'}`); return; }
    if (w) w.location.href = data.signedUrl; else window.location.href = data.signedUrl;
  }

  function removeFile(h: Heir, doc: HeirDoc) {
    if (!doc.file_path) return;
    onRemoveFile(doc.file_path);   // the file itself is deleted only after the deal saves
    setDoc(h.id, doc.id, { file_path: undefined, file_name: undefined });
    say('Copy removed. Save the deal to delete the file (Cancel keeps it).');
  }

  const inp = (h: Heir, k: keyof Heir, label: string, o: { req?: boolean; type?: string; full?: boolean; list?: string; ph?: string; w?: string } = {}) => {
    const v = String(h[k] ?? '');
    const bad = showMissing && o.req && !v.trim();
    return (
      <div className={`fld ${o.full ? 'full' : ''}`} style={o.w ? { gridColumn: `span ${o.w}` } : undefined}>
        <label htmlFor={`h-${h.id}-${k}`}>{label}{o.req ? ' *' : ''}</label>
        <input id={`h-${h.id}-${k}`} type={o.type || 'text'} list={o.list} placeholder={o.ph} value={v} className={bad ? 'miss' : ''}
          inputMode={k === 'percent' ? 'decimal' : undefined}
          onChange={e => setHeir(h.id, { [k]: k === 'percent' ? e.target.value.replace(/[^0-9.]/g, '') : e.target.value } as Partial<Heir>)} />
      </div>
    );
  };

  return (
    <div className="sec heirs">
      <div className="heirs-sum">
        <div>
          <b>{heirs.length ? `${heirs.length} heir${heirs.length === 1 ? '' : 's'}` : 'No heirs yet'}</b>
          {prog.total > 0 && <span className={`sigprog ${prog.signed === prog.total ? 'all' : ''}`}>{prog.signed}/{prog.total} documents signed</span>}
          {heirs.length > 0 && <span className={`pcttot ${ok ? 'ok' : 'bad'}`}>{ok ? '✓ Shares total 100%' : `Shares total ${total}%, should be 100%`}</span>}
        </div>
        {me.role === 'admin' || !me.dispo ? <div className="heirs-proc">
          <label htmlFor="f-heir_proceeds">Net proceeds to heirs ($)</label>
          <input id="f-heir_proceeds" inputMode="decimal" value={String(d.heir_proceeds ?? '')}
            placeholder={proceeds.estimated && proceeds.amount !== null ? `Est. ${usd(proceeds.amount)}` : 'From settlement statement'}
            onChange={e => { const v = e.target.value.replace(/[^0-9.]/g, ''); setD(x => ({ ...x, heir_proceeds: v })); }} />
          {!proceeds.estimated && <span className="muted small">Typed amount (settlement statement). Clear it to use the estimate.</span>}
        </div> : null}
      </div>
      {heirs.length > 0 && proceeds.estimated && b && (
        <div className="heirs-basis">
          <div><b>Estimated net to heirs {usd(proceeds.amount ?? 0)}</b> = contract price {usd(b.price)}
            {' '}− {b.payoffFrom === 'county' ? <>payoffs {usd(b.payoff)} <span className="muted">(County tab estimate, high end: open and unclear loans, liens and back taxes)</span></>
              : b.payoffFrom === 'mortgage' ? <>mortgage balance {usd(b.payoff)} <span className="muted">(typed on the deal; liens and taxes not checked: {countyStale ? 'the County estimate is for an older address, refresh' : 'run'} the County tab)</span></>
              : <>$0 payoffs <span className="late">(no county estimate and no mortgage balance entered)</span></>}
            {' '}− closing costs {usd(b.closing)} <span className="muted">({b.closingFrom === 'typed' ? 'typed below' : `${DEFAULT_CLOSING_PCT}% estimate`})</span>
            {b.price - b.payoff - b.closing < 0 ? <span className="late"> · owed is more than the price, so heirs get $0</span> : null}
          </div>
          <div className="heirs-cc">
            <label htmlFor="f-heir_closing_costs">Seller closing costs ($)</label>
            <input id="f-heir_closing_costs" inputMode="decimal" value={String(d.heir_closing_costs ?? '')} placeholder={`${DEFAULT_CLOSING_PCT}% = ${usd(Math.round(b.price * DEFAULT_CLOSING_PCT) / 100)}`}
              onChange={e => { const v = e.target.value.replace(/[^0-9.]/g, ''); setD(x => ({ ...x, heir_closing_costs: v })); }} />
          </div>
        </div>
      )}

      {heirs.map((h, i) => {
        const p = pct(h);
        const signed = h.docs.filter(x => x.signed).length;
        const miss = missingFields(h);
        const isOpen = open[h.id] ?? (showMissing && miss.length > 0);
        return (
          <div key={h.id} className={`heir ${showMissing && miss.length ? 'needs' : ''}`}>
            <button type="button" className="heir-h" aria-expanded={isOpen} onClick={() => setOpen(o => ({ ...o, [h.id]: !isOpen }))}>
              <span className="chev">{isOpen ? '▾' : '▸'}</span>
              <span className="nm">{h.name || `Heir ${i + 1}`}{h.relationship ? <span className="muted"> · {h.relationship}</span> : null}</span>
              <span className="pc">{p !== null ? `${p}%` : '—%'}{p !== null && proceeds.amount !== null ? <span className="muted"> · {proceeds.estimated ? '≈' : ''}{usd(proceeds.amount * p / 100)}</span> : null}</span>
              <span className={`sigprog ${h.docs.length && signed === h.docs.length ? 'all' : ''}`}>{h.docs.length ? `${signed}/${h.docs.length} signed` : 'No documents'}</span>
              {miss.length > 0 && <span className="late small">Missing {miss.join(', ')}</span>}
            </button>
            {!isOpen && mailingLine(h) && <div className="heir-addr muted small">{mailingLine(h)}</div>}

            {isOpen && (
              <div className="heir-b">
                <div className="grid">
                  {inp(h, 'name', 'Full Name', { req: true })}
                  {inp(h, 'relationship', 'Relationship', { list: 'heir-rel' })}
                  {inp(h, 'percent', '% of Proceeds', { req: true, ph: 'e.g. 25' })}
                  {inp(h, 'mail_street', 'Mailing Address', { req: true, full: true })}
                  {inp(h, 'mail_city', 'City', { req: true })}
                  {inp(h, 'mail_state', 'State', { req: true })}
                  {inp(h, 'mail_zip', 'ZIP', { req: true })}
                  {inp(h, 'phone', 'Phone', { type: 'tel' })}
                  {inp(h, 'email', 'Email', { type: 'email' })}
                  {inp(h, 'notes', 'Notes', { full: true })}
                </div>

                <h4 className="docs-h">Documents to sign</h4>
                {h.docs.length === 0 && <div className="panel-note">No documents yet. Add the ones this heir has to sign.</div>}
                {h.docs.map(doc => (
                  <div key={doc.id} className="doc-row">
                    <input type="checkbox" id={`sg-${doc.id}`} checked={!!doc.signed} aria-label={`${doc.name || 'Document'} signed`}
                      onChange={e => setDoc(h.id, doc.id, { signed: e.target.checked, signed_date: e.target.checked ? doc.signed_date || todayYmd() : '' })} />
                    <input className="doc-name" value={doc.name} list="heir-docs" placeholder="Document name" aria-label="Document name"
                      onChange={e => setDoc(h.id, doc.id, { name: e.target.value })} />
                    {doc.signed
                      ? <input type="date" className="doc-date" value={doc.signed_date || ''} aria-label="Date signed" title="Date signed"
                          onChange={e => setDoc(h.id, doc.id, { signed_date: e.target.value })} />
                      : <span className="doc-date muted small">Not signed</span>}
                    <span className="doc-file">
                      {doc.file_path ? (
                        <>
                          <button type="button" className="lnk" onClick={() => view(doc)} title={doc.file_name}>📎 View copy</button>
                          {me.role === 'admin' && <button type="button" className="lnk danger" disabled={busyDoc === doc.id} onClick={() => removeFile(h, doc)} title="Delete the stored file">Remove</button>}
                        </>
                      ) : (
                        <label className={`lnk ${busyDoc === doc.id ? 'busy' : ''}`}>
                          {busyDoc === doc.id ? 'Uploading…' : '⤒ Upload signed copy'}
                          <input type="file" accept={ACCEPT} hidden disabled={busyDoc === doc.id}
                            onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) upload(h, doc, f); }} />
                        </label>
                      )}
                    </span>
                    {doc.file_path ? <span className="na-sp" /> : (
                      <button type="button" className="na" aria-label={`Remove ${doc.name || 'document'}`} title="Remove this document from the list"
                        onClick={() => setHeir(h.id, { docs: h.docs.filter(x => x.id !== doc.id) })}>✕</button>
                    )}
                  </div>
                ))}
                <div className="heir-actions">
                  <button type="button" className="btn sm" onClick={() => { setHeir(h.id, { docs: [...h.docs, { id: newHeirId(), name: '', signed: false }] }); }}>+ Document</button>
                  {confirmRm === h.id
                    ? <><span className="err small">Remove {h.name || 'this heir'} from the deal?</span>
                        <button type="button" className="btn sm danger" onClick={() => { setHeirs(hs => hs.filter(x => x.id !== h.id)); setConfirmRm(null); }}>Yes, remove</button>
                        <button type="button" className="btn sm" onClick={() => setConfirmRm(null)}>Keep</button></>
                    : <button type="button" className="btn sm danger" style={{ marginLeft: 'auto' }} onClick={() => setConfirmRm(h.id)}>Remove heir</button>}
                </div>
              </div>
            )}
          </div>
        );
      })}

      <div className="heir-actions">
        <button type="button" className="btn sm primary" onClick={addHeir}>+ Add heir</button>
        {heirs.length > 1 && <button type="button" className="btn sm" onClick={splitEvenly}>Split evenly</button>}
        {heirs.length > 1 && (
          <span className="allDoc">
            <input value={allDoc} list="heir-docs" placeholder="Document every heir signs" aria-label="Document every heir signs"
              onChange={e => setAllDoc(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addDocToAll(); } }} />
            <button type="button" className="btn sm" onClick={addDocToAll} disabled={!allDoc.trim()}>Add to all</button>
          </span>
        )}
      </div>
      <datalist id="heir-docs">{HEIR_DOC_SUGGESTIONS.map(s => <option key={s} value={s} />)}</datalist>
      <datalist id="heir-rel">{RELATIONSHIPS.map(s => <option key={s} value={s} />)}</datalist>
    </div>
  );
}
