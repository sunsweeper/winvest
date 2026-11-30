'use client';
// "🤖 AI Auto-Fill from Text" (from the old tracker): paste an email, notes or a contract summary, review what the
// AI found, then fill the deal form. Nothing is saved until the person presses Save Deal.
import { useEffect, useState } from 'react';
import { AI_FIELDS, MAX_TEXT } from '@/lib/aiFill';
import { usDate } from '@/lib/dealModel';

const show = (kind: string, v: string) => kind === 'date' ? usDate(v) : kind === 'money' && /^-?\d+(\.\d+)?$/.test(v) ? '$' + Number(v).toLocaleString('en-US') : v;

export default function AiFillModal({ current, onApply, onClose }: {
  current: Record<string, unknown>; onApply: (vals: Record<string, string>) => void; onClose: () => void;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [found, setFound] = useState<Record<string, string> | null>(null);
  const [skip, setSkip] = useState<Set<string>>(new Set());
  // Escape closes only this dialog: caught first (capture) so the deal panel's own Escape handler never sees it
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); e.preventDefault(); onClose(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const parse = async () => {
    if (!text.trim()) { setErr('Paste some text first'); return; }
    setBusy(true); setErr(''); setFound(null);
    try {
      const r = await fetch('/api/ai-parse', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'The server did not answer');
      setFound(j.result || {});
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };
  const has = (k: string) => current[k] != null && String(current[k]).trim() !== '';
  const keys = found ? AI_FIELDS.filter(f => found[f.k] != null) : [];

  return (
    <div className="dlg" role="dialog" aria-label="AI Auto-Fill" style={{ zIndex: 60 }} onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="dlg-card" style={{ width: 'min(620px, 100%)' }}>
        <div className="dlg-h"><span>🤖 AI Auto-Fill from Text</span><button onClick={onClose} aria-label="Close">✕</button></div>
        <div className="dlg-b">
          <p className="small" style={{ margin: 0 }}>Paste any text (an email, notes, a contract summary) and AI will fill the deal fields it finds. You review them before saving.</p>
          {!found && (
            <div className="fld full">
              <label htmlFor="ai-text">Paste your text here</label>
              <textarea id="ai-text" rows={8} maxLength={MAX_TEXT} value={text} onChange={e => setText(e.target.value)} placeholder="Paste email, notes, deal terms…" style={{ width: '100%' }} />
            </div>
          )}
          {busy && <div className="note">⏳ Reading the text…</div>}
          {err && <div className="err">{err}</div>}
          {found && (keys.length ? (
            <div className="note">
              <b style={{ color: 'var(--green, #15803d)' }}>✓ Found {keys.length} field{keys.length === 1 ? '' : 's'}</b>
              <span className="small muted"> · untick any you don&apos;t want</span>
              <table style={{ width: '100%', marginTop: 8, fontSize: 13 }}><tbody>
                {keys.map(f => (
                  <tr key={f.k}>
                    <td style={{ width: 24 }}><input type="checkbox" aria-label={`Use ${f.label}`} checked={!skip.has(f.k)}
                      onChange={e => setSkip(s => { const n = new Set(s); if (e.target.checked) n.delete(f.k); else n.add(f.k); return n; })} /></td>
                    <td className="muted" style={{ paddingRight: 10, whiteSpace: 'nowrap' }}>{f.label}</td>
                    <td style={{ fontWeight: 600 }}>{show(f.kind, found[f.k])}{has(f.k) && String(current[f.k]) !== found[f.k] && <span className="small muted" style={{ fontWeight: 400 }}> (replaces “{String(current[f.k])}”)</span>}</td>
                  </tr>
                ))}
              </tbody></table>
            </div>
          ) : <div className="note">The AI didn&apos;t find any deal details in that text.</div>)}
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button className="btn" onClick={onClose}>Cancel</button>
            {!found && <button className="btn primary" onClick={parse} disabled={busy}>✨ Parse with AI</button>}
            {found && <button className="btn" onClick={() => { setFound(null); setSkip(new Set()); }}>← Edit text</button>}
            {found && keys.length > 0 && (
              <button className="btn primary" onClick={() => { onApply(Object.fromEntries(keys.filter(f => !skip.has(f.k)).map(f => [f.k, found[f.k]]))); onClose(); }}>✓ Fill fields</button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
