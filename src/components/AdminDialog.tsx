'use client';
import { useCallback, useEffect, useState } from 'react';
import type { Me } from './TrackerApp';
import IntakeLinkSection from './IntakeLinkSection';

interface U { id: string; full_name: string; email: string; role: 'admin' | 'user'; dispo?: boolean; active: boolean }
const accessOf = (u: U) => (u.role === 'admin' ? 'admin' : u.dispo ? 'dispo' : 'user');
const ACCESS = { admin: { role: 'admin', dispo: false }, dispo: { role: 'user', dispo: true }, user: { role: 'user', dispo: false } } as const;

export default function AdminDialog({ me, onClose, onImported, say }: { me: Me; onClose: () => void; onImported: () => void; say: (m: string) => void }) {
  const [users, setUsers] = useState<U[]>([]);
  const [err, setErr] = useState('');
  const [form, setForm] = useState({ full_name: '', email: '', password: '', role: 'user' });
  const [busy, setBusy] = useState(false);
  const [importMsg, setImportMsg] = useState<{ summary?: Record<string, unknown>; warnings?: string[]; error?: string } | null>(null);

  const load = useCallback(async () => {
    const r = await fetch('/api/admin/users');
    const j = await r.json();
    if (!r.ok) { setErr(j.error); return; }
    setUsers(j.users);
  }, []);
  useEffect(() => { load(); }, [load]);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr('');
    const r = await fetch('/api/admin/users', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(form) });
    const j = await r.json();
    setBusy(false);
    if (!r.ok) { setErr(j.error); return; }
    say(`Added ${form.full_name || form.email}. Give them their temporary password.`);
    setForm({ full_name: '', email: '', password: '', role: 'user' });
    load();
  }

  async function patch(id: string, p: Partial<U>) {
    setErr('');
    const r = await fetch('/api/admin/users', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, ...p }) });
    const j = await r.json();
    if (!r.ok) { setErr(j.error); return; }
    load();
  }

  async function importFile(file: File) {
    setImportMsg(null); setBusy(true);
    const text = await file.text();
    const r = await fetch('/api/import', { method: 'POST', headers: { 'content-type': 'application/json' }, body: text });
    const j = await r.json().catch(() => ({ error: 'The server did not answer. Try again.' }));
    setBusy(false);
    if (!r.ok) { setImportMsg({ error: j.error }); return; }
    setImportMsg(j);
    onImported();
  }

  const admins = users.filter(u => u.role === 'admin' && u.active).length;

  return (
    <div className="dlg" role="dialog" aria-label="Admin" onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="dlg-card">
        <div className="dlg-h"><span>🔒 Admin</span><button onClick={onClose} aria-label="Close">✕</button></div>
        <div className="dlg-b">
          <div className="sec">
            <h3>People who can log in ({users.filter(u => u.active).length} active · {admins} admin{admins !== 1 ? 's' : ''})</h3>
            <div style={{ overflowX: 'auto' }}>
              <table className="users">
                <thead><tr><th>Name</th><th>Email</th><th>Access</th><th>Status</th></tr></thead>
                <tbody>
                  {users.map(u => (
                    <tr key={u.id}>
                      <td>{u.full_name}{u.id === me.id ? ' (you)' : ''}</td>
                      <td>{u.email}</td>
                      <td>
                        <select aria-label={`Access for ${u.full_name}`} value={accessOf(u)} disabled={u.id === me.id} onChange={e => patch(u.id, ACCESS[e.target.value as keyof typeof ACCESS])}>
                          <option value="admin">Admin (everything)</option>
                          <option value="dispo">User: Dispo (asking price, no contract price)</option>
                          <option value="user">User (contract price, no asking price)</option>
                        </select>
                      </td>
                      <td>
                        {u.id === me.id ? 'Active' : (
                          <button className="btn sm" onClick={() => patch(u.id, { active: !u.active })}>{u.active ? 'Turn off' : 'Turn on'}</button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <form className="sec" onSubmit={add}>
            <h3>Add a person</h3>
            <div className="grid">
              <div className="fld"><label htmlFor="nu-name">Name</label><input id="nu-name" value={form.full_name} onChange={e => setForm({ ...form, full_name: e.target.value })} required /></div>
              <div className="fld"><label htmlFor="nu-email">Email</label><input id="nu-email" type="email" value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} required /></div>
              <div className="fld"><label htmlFor="nu-pass">Temporary password (10+ characters)</label><input id="nu-pass" type="text" autoComplete="new-password" value={form.password} onChange={e => setForm({ ...form, password: e.target.value })} required minLength={10} /></div>
              <div className="fld"><label htmlFor="nu-role">Access</label>
                <select id="nu-role" value={form.role} onChange={e => setForm({ ...form, role: e.target.value })}><option value="user">User (contract price, no asking price)</option><option value="dispo">User: Dispo (asking price, no contract price)</option><option value="admin">Admin (everything)</option></select>
              </div>
            </div>
            <div style={{ marginTop: 10 }}><button className="btn primary" disabled={busy}>Add person</button></div>
          </form>

          <div className="note">
            <b>Users</b> can view, add and edit deals but never see a fee or profit. To keep them from working one out, a user sees one side of the price only: <b>Dispo</b> users see the asking price and buyer offers, never the contract price; other users see the contract price, never the asking price or offers. <b>Admins</b> can also delete deals, manage people, import, and download backups. WinFin, monthly P&amp;L and platform logins are admin-only.
          </div>

          <IntakeLinkSection say={say} />

          <div className="sec">
            <h3>Import from the old tracker</h3>
            <p className="small muted" style={{ marginTop: 0 }}>Choose the JSON file from the old tracker&apos;s JSON button. Deals already here with the same id are replaced by the file&apos;s version, so you can import again with a newer file.</p>
            <input id="import-file" type="file" accept="application/json,.json" disabled={busy} onChange={e => { const f = e.target.files?.[0]; if (f) importFile(f); e.target.value = ''; }} />
            {busy && <div className="small">Working…</div>}
            {importMsg?.error && <div className="err">{importMsg.error}</div>}
            {importMsg?.summary && (
              <div className="note" style={{ marginTop: 8 }}>
                <b>Imported.</b> {Object.entries(importMsg.summary).filter(([k]) => k !== 'exported_at').map(([k, v]) => `${k.replace(/_/g, ' ')}: ${v}`).join(' · ')}
                {importMsg.warnings && importMsg.warnings.length > 0 && (
                  <details style={{ marginTop: 6 }}><summary>{importMsg.warnings.length} note{importMsg.warnings.length > 1 ? 's' : ''}</summary>
                    <ul>{importMsg.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
                  </details>
                )}
              </div>
            )}
          </div>
          {err && <div className="err">{err}</div>}
        </div>
      </div>
    </div>
  );
}
