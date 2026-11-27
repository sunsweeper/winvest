'use client';
// Platforms & Logins (admins only): which login each tool uses and who owns access. No passwords here.
import { useState } from 'react';
import { useCollection, newId, type Item } from '@/lib/useCollection';
import { Modal, ConfirmDelete, safeUrl } from './ui';

export interface Platform extends Item { name: string; url?: string; login?: string; owner?: string; notes?: string }
const COLORS = ['#1c4587', '#7c3aed', '#0891b2', '#16a34a', '#d97706', '#dc2626', '#374151', '#db2777', '#0d9488'];
function colorOf(name: string) { let h = 0; for (const c of name || 'A') h = (h * 31 + c.charCodeAt(0)) % COLORS.length; return COLORS[h]; }
// Older entries kept the website inside the notes
const urlOf = (p: Platform) => safeUrl(p.url) || safeUrl((String(p.notes || '').match(/https?:\/\/[^\s]+/) || [''])[0]);

export default function Platforms({ say }: { say: (m: string) => void }) {
  const { items, loaded, error, save, remove } = useCollection<Platform>('platforms');
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState<Platform | null | undefined>(undefined);
  const ql = q.toLowerCase();
  const list = [...items].sort((a, b) => String(a.name).localeCompare(String(b.name)))
    .filter(p => !ql || [p.name, p.login, p.owner, p.url, p.notes].join(' ').toLowerCase().includes(ql));

  return (
    <>
      <div className="head">
        <div><h1>Platforms &amp; Logins</h1><div className="sub">🔒 Logins &amp; access owners only — passwords live in the team password manager</div></div>
        <div className="tools">
          <input placeholder="🔍 Search…" value={q} onChange={e => setQ(e.target.value)} />
          <button className="btn primary" onClick={() => setEdit(null)}>+ Add Platform</button>
        </div>
      </div>
      {error && <div className="err">{error}</div>}
      {!loaded ? <div className="empty">Loading…</div> : !list.length ? (
        <div className="empty">No platforms yet. Click <strong>+ Add Platform</strong> to add one.</div>
      ) : (
        <div className="plat-grid">
          {list.map(p => {
            const url = urlOf(p);
            const notes = !p.url && url ? String(p.notes || '').replace(/https?:\/\/[^\s]+/, '').trim() : p.notes;
            return (
              <div key={p.id} className="plat-card">
                <button className="plat-edit" onClick={() => setEdit(p)}>✏ Edit</button>
                <div className="plat-top"><div className="plat-icon" style={{ background: colorOf(p.name) }}>{(p.name || '?')[0].toUpperCase()}</div><div className="plat-name">{p.name}</div></div>
                {p.login && <div className="plat-row"><div className="plat-lbl">Login / Email</div><div className="plat-val">{p.login}</div></div>}
                <div className="plat-row"><div className="plat-lbl">Access Owner</div><div className="plat-val">{p.owner || <span className="muted">—</span>}</div></div>
                {notes && <div className="plat-row"><div className="plat-lbl">Notes</div><div className="small muted">{notes}</div></div>}
                <div className="small muted" style={{ margin: '6px 0' }}>🔒 Password: ask {p.owner || 'the access owner'} / password manager</div>
                {url && <a href={url} target="_blank" rel="noopener noreferrer" className="plat-url">🔗 Open Website ↗</a>}
              </div>
            );
          })}
        </div>
      )}
      {edit !== undefined && (
        <PlatformForm p={edit} onClose={() => setEdit(undefined)}
          onSave={async p => { const e = await save(p); if (e) return say(e); setEdit(undefined); say(edit ? 'Updated ✓' : 'Added ✓'); }}
          onDelete={async id => { const e = await remove(id); if (e) return say(e); setEdit(undefined); say('Deleted'); }} />
      )}
    </>
  );
}

function PlatformForm({ p, onClose, onSave, onDelete }: { p: Platform | null; onClose: () => void; onSave: (p: Platform) => void; onDelete: (id: string) => void }) {
  const [f, setF] = useState<Platform>(p ? { ...p, url: p.url || urlOf(p) } : { id: newId(), name: '', url: '', login: '', owner: '', notes: '' });
  const [err, setErr] = useState('');
  const [confirm, setConfirm] = useState(false);
  const set = (k: keyof Platform) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const submit = () => {
    if (!String(f.name || '').trim()) return setErr('Name required');
    const out: Platform = { ...f };
    (['name', 'url', 'login', 'owner', 'notes'] as const).forEach(k => { out[k] = String(f[k] || '').trim(); });
    onSave(out);
  };
  return (
    <Modal title={p ? 'Edit Platform' : 'Add Platform'} onClose={onClose}
      footer={<>
        {p && <button className="btn danger sm" style={{ marginRight: 'auto' }} onClick={() => setConfirm(true)}>🗑 Delete</button>}
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" onClick={submit}>Save</button>
      </>}>
      <div className="g1">
        <div className="fld"><label>Platform Name *</label><input value={f.name} onChange={set('name')} placeholder="InvestorLift, BatchLeads…" autoFocus /></div>
        <div className="fld"><label>Website URL</label><input value={f.url || ''} onChange={set('url')} placeholder="https://…" /></div>
        <div className="fld"><label>Login / Email</label><input value={f.login || ''} onChange={set('login')} placeholder="username or email" /></div>
        <div className="fld"><label>Access Owner</label><input value={f.owner || ''} onChange={set('owner')} placeholder="Who to ask for the password" /></div>
        <div className="fld"><label>Notes</label><textarea value={f.notes || ''} onChange={set('notes')} style={{ minHeight: 60 }} placeholder="Ask the access owner for the password — never store passwords here." /></div>
      </div>
      <p className="small muted">🔒 Passwords are not stored in this app. Keep them in the team password manager.</p>
      {err && <div className="err">{err}</div>}
      {confirm && <ConfirmDelete what={<>platform <strong>{p?.name}</strong></>} onCancel={() => setConfirm(false)} onConfirm={() => onDelete(f.id)} />}
    </Modal>
  );
}
