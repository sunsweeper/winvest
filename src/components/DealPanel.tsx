'use client';
import { useEffect, useMemo, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import {
  STAGES, EDITABLE_STAGES, stageLabel, DEAL_TYPES, DEFAULT_SOURCES, CHECKLIST_OWNERS, checklist, setChecklistItem,
  withStageChange, usDate, type Deal,
} from '@/lib/dealModel';
import type { DealRow, Me } from './TrackerApp';
import AiFillModal from './AiFillModal';
import HeirsTab from './HeirsTab';
import { heirProblems, signatureProgress, heirsOf, percentOk, HEIR_BUCKET } from '@/lib/heirs';
import { startRun } from '@/lib/county/pipeline';
import CountyRecords from './CountyRecords';
import { DealExpenses, DealSplit, moneyProblems, cleanExpenses } from './DealMoney';
import { priceView } from '@/lib/dealModel';

type F = { k: string; label: string; type?: 'text' | 'date' | 'money' | 'yesno' | 'select' | 'url' | 'tel' | 'email' | 'textarea'; opts?: string[]; full?: boolean; list?: string; /** admins only (fees and profit) */ admin?: boolean; /** contract side of the price: hidden from Dispo staff */ contract?: boolean };

const SECTIONS: { title: string; fields: F[] }[] = [
  { title: 'Property', fields: [
    { k: 'address', label: 'Property Address', full: true },
    { k: 'occupancy', label: 'Occupancy', type: 'select', opts: ['', 'VACANT', 'OCCUPIED', 'TENANT OCCUPIED'] },
    { k: 'deal_type', label: 'Exit / Deal Type', type: 'select', opts: ['', ...DEAL_TYPES] },
    { k: 'lead_source', label: 'Lead Source', list: 'sources' },
    { k: 'google_drive', label: 'Google Drive Folder', type: 'url', full: true },
  ] },
  { title: 'Seller / Owner', fields: [
    { k: 'seller_name', label: 'Seller Name' },
    { k: 'owner_name2', label: 'Co-Owner / Spouse' },
    { k: 'phone', label: 'Seller Phone #', type: 'tel' },
    { k: 'phone2', label: 'Secondary Phone #', type: 'tel' },
    { k: 'email', label: 'Seller Email', type: 'email' },
    { k: 'email2', label: 'Co-Owner Email', type: 'email' },
  ] },
  { title: 'Contract Details', fields: [
    { k: 'signing_date', label: 'Signed Date', type: 'date' },
    { k: 'closing_date', label: 'Closing Date On Contract', type: 'date' },
    { k: 'closing_date_buyer', label: 'Closing Date with Buyer', type: 'date' },
    { k: 'inspection_end_date', label: 'Inspection Period End', type: 'date' },
    { k: 'memo_filed', label: 'Memo Filed?', type: 'yesno' },
    { k: 'memo_filed_date', label: 'Filed Date', type: 'date' },
    { k: 'memo_recorded', label: 'Memo Recorded?', type: 'yesno' },
    { k: 'memo_recorded_date', label: 'Recorded Date', type: 'date' },
    { k: 'memo_notes', label: 'Memo Notes', full: true },
    { k: 'acquisition', label: 'Acquisition', list: 'acq' },
  ] },
  { title: 'Financials', fields: [
    { k: 'contract_price', label: 'Contract Price ($)', type: 'money', contract: true },
    { k: 'assignment_fee', label: 'Projected Assignment Fee ($)', type: 'money', admin: true },
    { k: 'reduction', label: 'Was there a reduction?', type: 'yesno', admin: true },
    { k: 'reduction_amount', label: 'Reduction Amount ($)', type: 'money', admin: true },
    { k: 'emd_received', label: 'EMD Received?', type: 'yesno' },
    { k: 'emd_amount', label: 'EMD Amount ($)', type: 'money' },
    { k: 'arv', label: 'ARV ($)', type: 'money' },
    { k: 'repair_estimate', label: 'Repair Estimate ($)', type: 'money' },
    { k: 'mortgage_balance', label: 'Mortgage Balance ($)', type: 'money' },
    { k: 'actual_profit', label: 'Actual Profit ($)', type: 'money', admin: true },
  ] },
  { title: 'Title & Partner', fields: [
    { k: 'title_company', label: 'Title Company', list: 'title' },
    { k: 'title_officer', label: 'Title Officer' },
    { k: 'title_phone', label: 'Title Phone', type: 'tel' },
    { k: 'title_email', label: 'Title Email', type: 'email' },
    { k: 'title_issue_note', label: 'Title issue details', full: true },
    { k: 'partner_name', label: 'Partner / Agent Name' },
    { k: 'partner_phone', label: 'Partner Phone', type: 'tel' },
  ] },
  { title: 'Next Task', fields: [
    { k: 'next_task_text', label: 'Next task (leave blank to follow the checklist)', full: true },
    { k: 'next_task_due', label: 'Due', type: 'date' },
  ] },
];
const CLOSED_FIELDS: F[] = [
  { k: 'actual_close_date', label: 'Actual Close Date', type: 'date' },
  { k: 'close_type', label: 'Close Type', type: 'select', opts: ['', 'Assignment', 'Settlement'] },
  { k: 'all_parties_funded', label: 'All Parties Funded?', type: 'select', opts: ['', 'Yes', 'No', 'Partial'] },
];
const SETTLEMENT_FIELDS: F[] = [
  { k: 'settlement_reason', label: 'Settlement Reason', type: 'select', opts: ['', 'Memo Filed', 'Lis Pendens', 'Contract Settlement', 'EMD Settlement', 'Other'] },
  { k: 'settlement_reason_other', label: 'Settlement Description', full: true },
];
const DEAD_FIELDS: F[] = [
  { k: 'cancellation_date', label: 'Cancellation Date', type: 'date' },
  { k: 'cancellation_reason', label: 'Reason', full: true },
  { k: 'cancellation_agreement_sent', label: 'Cancellation Agreement', type: 'select', opts: ['', 'No', 'Yes', 'Signed'] },
];

const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
const todayYmd = () => { const t = new Date(); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`; };

export default function DealPanel({ row, me, onClose, onSave, onDelete, say }: {
  row: DealRow | null;
  me: Me;
  onClose: () => void;
  onSave: (d: Deal, o?: { isNew?: boolean; expectUpdatedAt?: string }) => Promise<string | null>;
  onDelete: (id: string) => Promise<string | null>;
  say: (m: string) => void;
}) {
  const isNew = !row;
  const [d, setD] = useState<Deal>(() => row ? structuredClone(row.data) : {
    id: newId(), stage: 'PENDING', created_at: new Date().toISOString(), signing_date: todayYmd(),
    checklist_tracking_from: todayYmd(), memo_filed: 'No',
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [confirmDel, setConfirmDel] = useState(false);
  const [ptab, setPtab] = useState<'details' | 'checklist' | 'heirs' | 'notes' | 'county' | 'history'>('details');
  const [heirMiss, setHeirMiss] = useState(false);
  const [uploading, setUploading] = useState(0);
  const [filesToDelete, setFilesToDelete] = useState<string[]>([]);
  const [showDone, setShowDone] = useState<Record<string, boolean>>({});
  const [aiOpen, setAiOpen] = useState(false);
  const [lists, setLists] = useState<{ acq: string[]; title: string[]; sources: string[] }>({ acq: [], title: [], sources: DEFAULT_SOURCES });
  const [history, setHistory] = useState<{ changed_at: string; action: string; who: string }[]>([]);

  const supabase = useMemo(() => createClient(), []);
  useEffect(() => {
    (async () => {
      const { data } = await supabase.from('records').select('collection, data').in('collection', ['roster', 'title_contacts', 'lead_sources']);
      const by = (c: string) => (data || []).filter(r => r.collection === c).map(r => r.data as Record<string, unknown>);
      setLists({
        acq: by('roster').filter(p => Array.isArray(p.roles) && (p.roles as string[]).includes('ACQ') && p.active !== false && !p.archived).map(p => String(p.name)),
        title: [...new Set(by('title_contacts').map(t => String(t.company || t.name || '')).filter(Boolean))],
        sources: by('lead_sources').length ? by('lead_sources').map(s => String(s.name || s.value || '')).filter(Boolean) : DEFAULT_SOURCES,
      });
      if (row) {
        const { data: h } = await supabase.from('deal_history').select('changed_at, action, changed_by').eq('deal_id', row.id).order('changed_at', { ascending: false }).limit(15);
        const ids = [...new Set((h || []).map(x => x.changed_by).filter(Boolean))];
        const { data: ppl } = ids.length ? await supabase.from('profiles').select('id, full_name').in('id', ids) : { data: [] };
        const name = new Map((ppl || []).map(p => [p.id, p.full_name]));
        setHistory((h || []).map(x => ({ changed_at: x.changed_at, action: x.action, who: x.changed_by ? name.get(x.changed_by) || 'Someone' : 'Import' })));
      }
    })();
  }, [supabase, row]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const set = (k: string, v: unknown) => setD(x => ({ ...x, [k]: v }));
  const today = new Date();
  const items = checklist(d, today);

  async function save() {
    if (!String(d.address || '').trim()) { setErr('Enter the property address.'); setPtab('details'); return; }
    if (uploading) { setErr('Wait for the signed copy to finish uploading, then save.'); return; }
    const hp = heirProblems(d);
    if (hp.length) { setErr(`Heirs: ${hp.join('; ')}.`); setHeirMiss(true); setPtab('heirs'); return; }
    const mp = moneyProblems(d);
    if (mp.length) { setErr(`Deal money: ${mp.join('; ')}.`); setPtab('details'); return; }
    setBusy(true); setErr('');
    const now = new Date().toISOString();
    const out = withStageChange(row ? row.data : null, { ...cleanExpenses(d), updated_at: now }, now, me.name);
    const e = await onSave(out, { isNew, expectUpdatedAt: row?.updated_at });
    setBusy(false);
    if (e) { setErr(e); return; }
    if (filesToDelete.length) {
      // Only now that the deal no longer points at them; a failure here leaves an unused file, never a broken link.
      const { error } = await supabase.storage.from(HEIR_BUCKET).remove(filesToDelete);
      if (error) console.warn('[heirs] stored copy not deleted', error.message);
    }
    say(isNew ? 'Deal added' : 'Deal saved');
    // New deal: start the county workup in the background (Harris/Dallas only; others stop after the county check).
    if (isNew) void startRun(String(out.id)).catch(() => { /* shown in the County tab */ });
    onClose();
  }

  async function del() {
    setBusy(true);
    const e = await onDelete(d.id);
    setBusy(false);
    if (e) { setErr(e); return; }
    say('Deal deleted');
    onClose();
  }

  function field(f: F) {
    const v = d[f.k] == null ? '' : String(d[f.k]);
    const id = `f-${f.k}`;
    let input;
    if (f.type === 'yesno') {
      input = <select id={id} value={v} onChange={e => set(f.k, e.target.value)}><option value="">—</option><option>No</option><option>Yes</option></select>;
    } else if (f.type === 'select') {
      const opts = f.opts!.includes(v) ? f.opts! : [...f.opts!, v];
      input = <select id={id} value={v} onChange={e => set(f.k, e.target.value)}>{opts.map(o => <option key={o} value={o}>{o || '— Select —'}</option>)}</select>;
    } else {
      const type = f.type === 'money' ? 'text' : f.type || 'text';
      input = <input id={id} type={type} inputMode={f.type === 'money' ? 'decimal' : undefined} list={f.list} value={v}
        onChange={e => set(f.k, f.type === 'money' ? e.target.value.replace(/[^0-9.]/g, '') : e.target.value)} />;
    }
    return <div key={f.k} className={`fld ${f.full ? 'full' : ''}`}><label htmlFor={id}>{f.label}</label>{input}</div>;
  }

  const sig = signatureProgress(d);
  const heirTabNote = sig.heirs
    ? <span className={`n ${sig.total && sig.signed === sig.total ? 'okc' : ''}`}>{sig.total ? `${sig.signed}/${sig.total} signed` : sig.heirs}{!percentOk(heirsOf(d)) ? ' · % ≠ 100' : ''}</span>
    : null;

  const stageUp = String(d.stage || '');
  const stageOpts = EDITABLE_STAGES.includes(stageUp) || !stageUp ? EDITABLE_STAGES : [stageUp, ...EDITABLE_STAGES];

  return (
    <>
      <div className="scrim" onClick={onClose} />
      <aside className="sheet" role="dialog" aria-label={isNew ? 'New deal' : 'Edit deal'}>
        <div className="sheet-h">
          <div className="sheet-top">
            <h2>{isNew ? 'New Deal' : d.address || 'Deal'}</h2>
            <button className="x" onClick={onClose} aria-label="Close">✕</button>
          </div>
          <div className="stagerow">
            <label htmlFor="f-stage">Stage</label>
            <i className="dot" style={{ background: STAGES[stageUp]?.color || '#999' }} />
            <select id="f-stage" value={stageUp} onChange={e => set('stage', e.target.value)}>
              {!stageUp && <option value="">— Select —</option>}
              {stageOpts.map(s => <option key={s} value={s}>{stageLabel(s)}{!EDITABLE_STAGES.includes(s) ? ' (old stage)' : ''}</option>)}
            </select>
          </div>
          <div className="ptabs" role="tablist">
            <button role="tab" aria-selected={ptab === 'details'} className={`tab ${ptab === 'details' ? 'on' : ''}`} onClick={() => setPtab('details')}>Details</button>
            <button role="tab" aria-selected={ptab === 'checklist'} className={`tab ${ptab === 'checklist' ? 'on' : ''}`} onClick={() => setPtab('checklist')}>Checklist <span className="n">{items.filter(i => i.state === 'todo' || i.state === 'late').length} open</span></button>
            <button role="tab" aria-selected={ptab === 'heirs'} className={`tab ${ptab === 'heirs' ? 'on' : ''}`} onClick={() => setPtab('heirs')}>Heirs{heirTabNote}</button>
            <button role="tab" aria-selected={ptab === 'notes'} className={`tab ${ptab === 'notes' ? 'on' : ''}`} onClick={() => setPtab('notes')}>Notes{String(d.notes || '').trim() ? ' •' : ''}</button>
            {!isNew && <button role="tab" aria-selected={ptab === 'county'} className={`tab ${ptab === 'county' ? 'on' : ''}`} onClick={() => setPtab('county')}>County</button>}
            {!isNew && <button role="tab" aria-selected={ptab === 'history'} className={`tab ${ptab === 'history' ? 'on' : ''}`} onClick={() => setPtab('history')}>History</button>}
          </div>
        </div>
        <div className="sheet-b">
          {ptab === 'details' && <>
            {SECTIONS.map(s => (
              <div key={s.title} className="sec"><h3>{s.title}</h3><div className="grid">{s.fields.filter(f => (!f.admin || me.role === 'admin') && (!f.contract || priceView(me) !== 'dispo')).map(field)}</div></div>
            ))}
            {stageUp === 'CLOSED' && <div className="sec"><h3>Closing</h3><div className="grid">
              {[...CLOSED_FIELDS, ...(d.close_type === 'Settlement' ? SETTLEMENT_FIELDS.filter(f => f.k !== 'settlement_reason_other' || d.settlement_reason === 'Other') : [])]
                .filter(f => !f.admin || me.role === 'admin').map(field)}
            </div></div>}
            {stageUp === 'DEAD' && <div className="sec"><h3>Cancellation</h3><div className="grid">{DEAD_FIELDS.map(field)}</div></div>}
            <DealExpenses d={d} setD={setD} />
            {stageUp === 'CLOSED' && me.role === 'admin' && <DealSplit d={d} setD={setD} me={me} />}
          </>}

          {ptab === 'heirs' && <HeirsTab d={d} setD={setD} me={me} supabase={supabase} say={say} showMissing={heirMiss}
            onUploading={b => setUploading(n => Math.max(0, n + (b ? 1 : -1)))} onRemoveFile={p => setFilesToDelete(x => [...x, p])} />}

          {ptab === 'notes' && (
            <div className="sec">
              <h3>Notes</h3>
              <div className="fld full"><textarea id="f-notes" value={String(d.notes || '')} onChange={e => set('notes', e.target.value)} aria-label="Notes" style={{ minHeight: 320 }} /></div>
            </div>
          )}

          {ptab === 'checklist' && (
            <div className="sec">
              {(Object.keys(CHECKLIST_OWNERS) as (keyof typeof CHECKLIST_OWNERS)[]).map(o => {
                const mine = items.filter(i => i.o === o);
                const open = mine.filter(i => i.state === 'todo' || i.state === 'late');
                const closed = mine.filter(i => i.state === 'done' || i.state === 'na');
                const applicable = mine.filter(i => i.state !== 'na').length;
                const shownItems = showDone[o] ? [...open, ...closed] : open;
                return (
                  <div key={o} className="cl-group">
                    <h4><span>{CHECKLIST_OWNERS[o]}</span><span>{mine.filter(i => i.state === 'done').length}/{applicable} done</span></h4>
                    {shownItems.map(i => (
                      <div key={i.id} className="cl-row">
                        <input type="checkbox" id={`cl-${i.id}`} checked={i.state === 'done'} disabled={i.state === 'na'}
                          onChange={e => setD(x => setChecklistItem(x, i.id, e.target.checked ? 'done' : null, new Date().toISOString(), me.name))} />
                        <label htmlFor={`cl-${i.id}`} className={`t ${i.state === 'done' || i.state === 'na' ? 'done' : ''} ${i.state === 'late' ? 'late' : ''}`}>
                          {i.t}{i.state === 'na' ? <span className="muted small"> · N/A</span> : null}
                          {i.due && i.state !== 'done' && i.state !== 'na' ? <span className="muted small"> · {i.state === 'late' ? 'was due' : 'due'} {usDate(i.due)}</span> : null}
                        </label>
                        <button type="button" className="na" aria-label={i.state === 'na' ? `${i.t}: mark as applies` : `${i.t}: mark not applicable`}
                          onClick={() => setD(x => setChecklistItem(x, i.id, i.state === 'na' ? null : 'na', new Date().toISOString(), me.name))}>
                          {i.state === 'na' ? 'Applies' : 'N/A'}
                        </button>
                      </div>
                    ))}
                    {!open.length && !showDone[o] && <div className="panel-note" style={{ padding: '6px 0' }}>All done.</div>}
                    {closed.length > 0 && (
                      <button type="button" className="cl-more" onClick={() => setShowDone(x => ({ ...x, [o]: !x[o] }))}>
                        {showDone[o] ? 'Hide done and N/A' : `Show ${closed.length} done or N/A`}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {ptab === 'county' && !isNew && <CountyRecords dealId={d.id} address={String(row?.data.address || '')} deal={row?.data || d} me={me} />}

          {ptab === 'history' && !isNew && (
            <div className="sec">
              <h3>Change history</h3>
              {history.length ? (
                <ul className="hist">{history.map((h, i) => <li key={i}>{new Date(h.changed_at).toLocaleString()} · {h.who} · {h.action === 'insert' ? 'created' : h.action === 'delete' ? 'deleted' : 'edited'}</li>)}</ul>
              ) : <div className="hist">No changes recorded yet.</div>}
            </div>
          )}
        </div>
        <div className="sheet-f">
          {err && <div className="err" style={{ flexBasis: '100%' }}>{err}</div>}
          {!isNew && me.role === 'admin' && (confirmDel
            ? <><span className="err" style={{ alignSelf: 'center' }}>Delete this deal for everyone?</span><button className="btn danger" onClick={del} disabled={busy}>Yes, delete</button><button className="btn" onClick={() => setConfirmDel(false)}>Keep it</button></>
            : <button className="btn danger" onClick={() => setConfirmDel(true)} style={{ marginRight: 'auto' }}>Delete</button>)}
          <button className="btn" onClick={() => setAiOpen(true)} title="Fill fields from pasted text">AI Fill</button>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" onClick={save} disabled={busy || uploading > 0}>{busy ? 'Saving…' : uploading ? 'Uploading…' : 'Save Deal'}</button>
        </div>
        {aiOpen && <AiFillModal current={d} onApply={vals => { setD(x => ({ ...x, ...vals })); say('Fields filled ✓ — review and save'); }} onClose={() => setAiOpen(false)} />}
        <datalist id="sources">{lists.sources.map(s => <option key={s} value={s} />)}</datalist>
        <datalist id="acq">{lists.acq.map(s => <option key={s} value={s} />)}</datalist>
        <datalist id="title">{lists.title.map(s => <option key={s} value={s} />)}</datalist>
      </aside>
    </>
  );
}
