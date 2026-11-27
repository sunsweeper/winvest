'use client';
// Vendor Directory: title, agents, attorneys, contractors. "Do not use" vendors sit in their own grey table.
import { useMemo, useState } from 'react';
import { useCollection, newId, type Item } from '@/lib/useCollection';
import { Modal, ConfirmDelete, safeUrl } from './ui';
import type { Me } from './TrackerApp';

export interface Vendor extends Item {
  name: string; company?: string; phone?: string; email?: string; trade?: string; location?: string; notes?: string; website?: string; dnu?: boolean;
}
const TRADES = ['TITLE / ESCROW', 'ATTORNEY', 'LISTING AGENT', 'BOOTS / PHOTOS', 'INSPECTIONS', 'HVAC / GENERAL CONTRACTOR', 'NOTARY', 'APPRAISER', 'MOVERS', 'REALTOR', 'OTHER'];

export default function Vendors({ me, say }: { me: Me; say: (m: string) => void }) {
  const { items, loaded, error, save, remove } = useCollection<Vendor>('vendors');
  const [q, setQ] = useState('');
  const [trade, setTrade] = useState('');
  const [edit, setEdit] = useState<Vendor | null | undefined>(undefined);

  const sorted = useMemo(() => [...items].sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''))), [items]);
  const active = sorted.filter(v => !v.dnu), dnu = sorted.filter(v => v.dnu);
  const trades = [...new Set(active.map(v => v.trade || 'OTHER'))].sort();
  const ql = q.toLowerCase();
  const shown = active.filter(v => (!ql || [v.name, v.company, v.trade, v.location, v.phone].join('').toLowerCase().includes(ql)) && (!trade || v.trade === trade));
  const shownDnu = dnu.filter(v => !ql || [v.name, v.company].join('').toLowerCase().includes(ql));

  return (
    <>
      <div className="head">
        <div><h1>Vendor Directory</h1><div className="sub">Title · Agents · Attorneys · Contractors</div></div>
        <div className="tools">
          <input placeholder="🔍 Search…" value={q} onChange={e => setQ(e.target.value)} />
          <button className="btn primary" onClick={() => setEdit(null)}>+ Add Vendor</button>
        </div>
      </div>
      {error && <div className="err">{error}</div>}
      <div className="chips">
        <button className={`trade ${trade === '' ? 'on' : ''}`} onClick={() => setTrade('')}>All</button>
        {trades.map(t => <button key={t} className={`trade ${trade === t ? 'on' : ''}`} onClick={() => setTrade(t)}>{t}</button>)}
      </div>
      <div className="tablebox">{loaded ? <VendorTable list={shown} onOpen={setEdit} /> : <div className="empty">Loading…</div>}</div>
      <div className="dnu-h">⚠ DO NOT USE</div>
      <div className="tablebox dnu-b"><VendorTable list={shownDnu} onOpen={setEdit} /></div>
      {edit !== undefined && (
        <VendorForm v={edit} isAdmin={me.role === 'admin'} onClose={() => setEdit(undefined)}
          onSave={async v => { const e = await save(v); if (e) return say(e); setEdit(undefined); say(edit ? 'Vendor updated ✓' : 'Vendor added ✓'); }}
          onDelete={async id => { const e = await remove(id); if (e) return say(e); setEdit(undefined); say('Deleted'); }} />
      )}
    </>
  );
}

function VendorTable({ list, onOpen }: { list: Vendor[]; onOpen: (v: Vendor) => void }) {
  if (!list.length) return <div className="empty">None.</div>;
  return (
    <table className="tk lite">
      <thead><tr><th>Name</th><th>Company</th><th>Trade</th><th>Phone</th><th>Email</th><th>Location</th><th>Website</th><th>Notes</th></tr></thead>
      <tbody>
        {list.map(v => {
          const url = safeUrl(v.website);
          return (
            <tr key={v.id} onClick={() => onOpen(v)}>
              <td style={{ fontWeight: 700, minWidth: 140 }}>{v.name}</td>
              <td className="small">{v.company || '—'}</td>
              <td><span className="pill">{v.trade || '—'}</span></td>
              <td className="small">{v.phone ? <a href={`tel:${v.phone}`} onClick={e => e.stopPropagation()} className="tel">{v.phone}</a> : '—'}</td>
              <td className="small">{v.email ? <a href={`mailto:${v.email}`} onClick={e => e.stopPropagation()}>{v.email}</a> : '—'}</td>
              <td className="small">{v.location || '—'}</td>
              <td className="small">{url ? <a href={url} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()}>🔗</a> : '—'}</td>
              <td className="small muted clip" title={v.notes || ''}>{v.notes || ''}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function VendorForm({ v, isAdmin, onClose, onSave, onDelete }: {
  v: Vendor | null; isAdmin: boolean; onClose: () => void; onSave: (v: Vendor) => void; onDelete: (id: string) => void;
}) {
  const [f, setF] = useState<Vendor>(v ? { ...v } : { id: newId(), name: '', company: '', phone: '', email: '', trade: '', location: '', notes: '', website: '', dnu: false });
  const [err, setErr] = useState('');
  const [confirm, setConfirm] = useState(false);
  const set = (k: keyof Vendor) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const submit = () => {
    if (!String(f.name || '').trim()) return setErr('Name required');
    const out: Vendor = { ...f };
    (['name', 'company', 'phone', 'email', 'location', 'notes', 'website'] as const).forEach(k => { out[k] = String(f[k] || '').trim(); });
    onSave(out);
  };
  const tradeOpts = f.trade && !TRADES.includes(f.trade) ? [f.trade, ...TRADES] : TRADES;
  return (
    <Modal title={v ? 'Edit Vendor' : 'Add Vendor'} onClose={onClose}
      footer={<>
        {v && isAdmin && <button className="btn danger sm" style={{ marginRight: 'auto' }} onClick={() => setConfirm(true)}>🗑 Delete</button>}
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" onClick={submit}>Save Vendor</button>
      </>}>
      <div className="g2">
        <div className="fld"><label>Name *</label><input value={f.name} onChange={set('name')} placeholder="John Smith" autoFocus /></div>
        <div className="fld"><label>Company</label><input value={f.company || ''} onChange={set('company')} placeholder="ABC Title Co." /></div>
        <div className="fld"><label>Phone</label><input value={f.phone || ''} onChange={set('phone')} placeholder="(555) 123-4567" /></div>
        <div className="fld"><label>Email</label><input value={f.email || ''} onChange={set('email')} placeholder="john@example.com" /></div>
        <div className="fld"><label>Trade / Role *</label>
          <select value={f.trade || ''} onChange={set('trade')}><option value="">— Select —</option>{tradeOpts.map(t => <option key={t}>{t}</option>)}</select>
        </div>
        <div className="fld"><label>Location</label><input value={f.location || ''} onChange={set('location')} placeholder="Austin, TX" /></div>
        <div className="fld full"><label>Website</label><input value={f.website || ''} onChange={set('website')} placeholder="https://" /></div>
        <div className="fld full"><label>Notes</label><textarea value={f.notes || ''} onChange={set('notes')} style={{ minHeight: 60 }} /></div>
      </div>
      <label className="check red"><input type="checkbox" checked={!!f.dnu} onChange={e => setF({ ...f, dnu: e.target.checked })} /> Mark as DO NOT USE</label>
      {err && <div className="err">{err}</div>}
      {confirm && <ConfirmDelete what={<>vendor <strong>{v?.name}</strong></>} onCancel={() => setConfirm(false)} onConfirm={() => onDelete(f.id)} />}
    </Modal>
  );
}
