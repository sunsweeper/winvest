'use client';
// Admin: copy or replace the permanent New Deal Intake Form link for acquisition reps
import { useState } from 'react';

export default function IntakeLinkSection({ say }: { say: (m: string) => void }) {
  const [url, setUrl] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [askReplace, setAskReplace] = useState(false);

  const copy = async (u: string, msg: string) => {
    setUrl(u);
    try { await navigator.clipboard.writeText(u); say(msg); } catch { say('Select the link below and copy it'); }
  };
  const run = async (rotate: boolean) => {
    setBusy(true); setErr('');
    try {
      const r = await fetch('/api/intake-form', rotate ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'rotate' }) } : {});
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.url) throw new Error(j.error || 'The server did not answer');
      await copy(j.url, rotate ? 'New form link created and copied ✓ — the old link no longer works' : 'New Deal Intake Form link copied ✓ — send it to your acquisition reps');
      setAskReplace(false);
    } catch (e) {
      setErr('Could not get the form link: ' + (e as Error).message);
    } finally { setBusy(false); }
  };

  return (
    <div className="sec">
      <h3>New Deal Intake Form link</h3>
      <p className="small muted" style={{ marginTop: 0 }}>One permanent link for all acquisition reps. A submitted form adds the deal straight to the Deal Database, no login needed. Replace it only if it was shared with someone who should not have it — the old link stops working at once.</p>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button className="btn primary" disabled={busy} onClick={() => run(false)}>📋 Copy form link</button>
        {!askReplace && <button className="btn danger" disabled={busy} onClick={() => setAskReplace(true)}>Replace form link</button>}
      </div>
      {askReplace && (
        <div className="note" style={{ marginTop: 8 }}>
          The current link stops working immediately, and you will need to send the new link to every acquisition rep.
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <button className="btn danger" disabled={busy} onClick={() => run(true)}>Yes, replace the link</button>
            <button className="btn" disabled={busy} onClick={() => setAskReplace(false)}>Cancel</button>
          </div>
        </div>
      )}
      {url && <input className="small" style={{ width: '100%', marginTop: 8 }} readOnly value={url} onFocus={e => e.target.select()} aria-label="Form link" />}
      {err && <div className="err">{err}</div>}
    </div>
  );
}
