'use client';
// New Deal Intake Form for acquisition reps: a standalone page with no login. It only talks to
// /api/intake/info and /api/intake/submit, using the signed form key in the link's #fragment.
import { useCallback, useEffect, useRef, useState } from 'react';
import { BLOCKED_MSG, BLOCKED_STAGES, DEAL_TYPES, FIELDS, LEAD_SOURCES, MONEY, OCCUPANCY, STAGES, fmtPhone, validate, type Field } from '@/lib/intake';
import './intake.css';

type View = 'loading' | 'linkError' | 'form' | 'done';
const SID_KEY = 'intake:sid';
const blank = (): Record<Field, string> => Object.fromEntries(FIELDS.map(f => [f, f === 'stage' ? 'PENDING PHOTOS' : f === 'occupancy' ? 'Unknown' : ''])) as Record<Field, string>;
const store = {
  get: (k: string) => { try { return sessionStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { sessionStorage.setItem(k, v); } catch { /* private mode */ } },
  del: (k: string) => { try { sessionStorage.removeItem(k); } catch { /* private mode */ } },
};
// One id per deal being entered: a retry, double-click or refresh re-sends the SAME submission (never added twice)
// Kept in memory too, for browsers that block sessionStorage (otherwise every retry would get a new id).
let memSid: string | null = null;
function submissionId() {
  let id = store.get(SID_KEY) || memSid;
  if (!id) id = Array.from(crypto.getRandomValues(new Uint8Array(18)), b => b.toString(16).padStart(2, '0')).join('');
  memSid = id; store.set(SID_KEY, id);
  return id;
}
const clearSid = () => { memSid = null; store.del(SID_KEY); };
const fmtMoney = (s: string) => { const v = s.replace(/[^0-9.]/g, ''); const p = v.split('.'); const i = p[0].replace(/^0+(?=\d)/, '');
  return (i ? Number(i).toLocaleString('en-US') : '') + (p.length > 1 ? '.' + p[1].slice(0, 2) : ''); };
async function call(path: string, body: unknown) {
  const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), credentials: 'omit', cache: 'no-store' });
  let j: { ok?: boolean; code?: string; error?: string; acquisition?: { id: string; name: string }[] } = {};
  try { j = await r.json(); } catch { /* empty */ }
  return { status: r.status, body: j };
}

export default function IntakePage() {
  const [view, setView] = useState<View>('loading');
  const [linkMsg, setLinkMsg] = useState('');
  const [reps, setReps] = useState<{ id: string; name: string }[]>([]);
  const [v, setV] = useState<Record<Field, string>>(blank);
  const [hp, setHp] = useState('');
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [banner, setBanner] = useState('');
  const [busy, setBusy] = useState(false);
  const token = useRef('');
  const formRef = useRef<HTMLFormElement>(null);

  const linkError = (m?: string) => { setLinkMsg(m || 'This form link is not valid. Please ask an Admin for the current New Deal Intake Form link.'); setView('linkError'); };
  const load = useCallback(async () => {
    token.current = new URLSearchParams(location.hash.slice(1)).get('t') || '';
    if (!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token.current)) { linkError(); return; }
    try {
      const r = await call('/api/intake/info', { token: token.current });
      if (r.status !== 200 || !r.body.ok) { linkError(r.body.error); return; }
      setReps(r.body.acquisition || []);
      if (!(r.body.acquisition || []).length) setBanner('No active Acquisition reps are set up yet. Please contact an Admin.');
      setView('form');
    } catch { linkError('Could not reach the server. Check your connection and reload this page.'); }
  }, []);
  useEffect(() => {
    load();
    const onHash = () => location.reload();   // another link opened in the same tab: start over for that link
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [load]);
  useEffect(() => { window.scrollTo(0, 0); }, [view]);

  const set = (f: Field, val: string) => {
    const x = f === 'phone' || f === 'phone2' ? fmtPhone(val) : MONEY.includes(f) ? fmtMoney(val) : val;
    setV(p => ({ ...p, [f]: x }));
    if (f === 'stage') setErrs(e => ({ ...e, stage: BLOCKED_STAGES.includes(x) ? BLOCKED_MSG : '' }));
    else if (errs[f]) setErrs(e => ({ ...e, [f]: '' }));
  };

  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (busy) return;
    const vals = Object.fromEntries(FIELDS.map(f => [f, v[f].trim()])) as Record<Field, string>;
    const e = validate(vals);
    setErrs(e); setBanner('');
    const first = Object.keys(e)[0];
    if (first) {
      setBanner(e.stage === BLOCKED_MSG ? BLOCKED_MSG : 'Please fix the highlighted fields.');
      (formRef.current?.querySelector(`#${first}`) as HTMLElement | null)?.focus();
      return;
    }
    MONEY.forEach(f => { vals[f] = vals[f].replace(/[,\s$]/g, ''); });
    setBusy(true);
    try {
      const send = () => call('/api/intake/submit', { token: token.current, submission_id: submissionId(), website: hp, fields: vals });
      let r = await send();
      // That id already holds a different deal (the earlier one was saved): send this one as a new submission
      if (r.status === 409 && r.body.code === 'new_submission') { clearSid(); r = await send(); }
      if (r.status === 200 && r.body.ok) { clearSid(); setView('done'); return; }
      if (r.status === 403) { linkError(r.body.error); return; }
      setBanner(r.body.error || 'Something went wrong. Please press Submit deal again.');
      window.scrollTo(0, 0);
    } catch {
      setBanner('Could not reach the server. Check your connection and press Submit deal again — the deal will not be added twice.');
      window.scrollTo(0, 0);
    } finally { setBusy(false); }
  };
  const another = () => { const rep = v.acquisition_id; setV({ ...blank(), acquisition_id: rep }); setErrs({}); setBanner(''); clearSid(); setView('form'); };

  const box = (f: Field, label: string, input: React.ReactNode, full = false) => (
    <div className={`${full ? 'full ' : ''}${errs[f] ? 'bad' : ''}`} key={f}>
      <label htmlFor={f}>{label}{REQ.has(f) ? <> <span className="req">*</span></> : null}</label>
      {input}
      {errs[f] && <div className="err">{errs[f]}</div>}
    </div>
  );
  const text = (f: Field, label: string, p: React.InputHTMLAttributes<HTMLInputElement> = {}, full = false) =>
    box(f, label, <input id={f} name={f} value={v[f]} onChange={e => set(f, e.target.value)} autoComplete="off" {...p} />, full);
  const money = (f: Field, label: string) => box(f, label, <div className="money"><input id={f} name={f} inputMode="decimal" placeholder="0" value={v[f]} onChange={e => set(f, e.target.value)} /></div>);
  const select = (f: Field, label: string, opts: string[], placeholder = true, full = false) =>
    box(f, label, <select id={f} name={f} value={v[f]} onChange={e => set(f, e.target.value)}>{placeholder && <option value="">— Select —</option>}{opts.map(o => <option key={o}>{o}</option>)}</select>, full);

  return (
    <div className="intake">
      <header className="top"><div className="top-in"><div className="brand"><span>WIN</span>VESTMENT</div><small>New Deal Intake Form</small></div></header>
      <main>
        {view === 'loading' && <div className="state"><p>Checking your form link…</p></div>}
        {view === 'linkError' && <div className="state"><div className="x-ic" aria-hidden="true">!</div><h2>This link can’t be used</h2><p>{linkMsg}</p></div>}
        {view === 'done' && (
          <div className="state" role="status"><div className="ok-ic" aria-hidden="true">✓</div><h2>Deal submitted</h2>
            <p>Thank you — the deal was added to the Deal Database.</p>
            <button type="button" onClick={another} style={{ marginTop: 18 }}>Submit another deal</button>
            <p style={{ marginTop: 12, fontSize: 13 }}>You can use this same link every time you get a new deal under contract.</p></div>
        )}
        {view === 'form' && (
          <form ref={formRef} noValidate onSubmit={submit}>
            <h1>New deal under contract</h1>
            <p className="lead">Fill in the deal details and press <b>Submit deal</b>. Fields marked <span className="req">*</span> are required.</p>
            {banner && <div className="banner bad" role="alert">{banner}</div>}
            <section className="card"><h2>Deal Status</h2><div className="grid">{select('stage', 'Stage', STAGES, false, true)}</div></section>
            <section className="card"><h2>Property</h2><div className="grid">
              {text('address', 'Property Address', { maxLength: 200, placeholder: '123 Main St, City, TX 75001', autoComplete: 'street-address' }, true)}
              {select('occupancy', 'Occupancy', OCCUPANCY, false)}
              {select('deal_type', 'Exit / Deal Type', DEAL_TYPES)}
              {select('lead_source', 'Lead Source', LEAD_SOURCES)}
              {text('google_drive', 'Google Drive Folder', { type: 'url', inputMode: 'url', maxLength: 500, placeholder: 'https://drive.google.com/…' })}
            </div></section>
            <section className="card"><h2>Seller / Owner</h2><div className="grid">
              {text('seller_name', 'Seller Name', { maxLength: 120 })}
              {text('owner_name2', 'Co-Owner / Spouse', { maxLength: 120 })}
              {text('phone', 'Seller Phone Number', { type: 'tel', inputMode: 'tel', placeholder: '(555) 123-4567' })}
              {text('phone2', 'Secondary Phone Number', { type: 'tel', inputMode: 'tel', placeholder: '(555) 123-4567' })}
              {text('email', 'Seller Email', { type: 'email', inputMode: 'email', maxLength: 254 })}
              {text('email2', 'Co-Owner Email', { type: 'email', inputMode: 'email', maxLength: 254 })}
            </div></section>
            <section className="card"><h2>Contract Details</h2><div className="grid">
              {text('signing_date', 'Signed Date', { type: 'date' })}
              {text('closing_date', 'Closing Date on Contract', { type: 'date' })}
              {text('inspection_end_date', 'Inspection Period End', { type: 'date' })}
              {box('acquisition_id', 'Acquisition', <select id="acquisition_id" name="acquisition_id" value={v.acquisition_id} onChange={e => set('acquisition_id', e.target.value)}>
                <option value="">— Select —</option>{reps.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>)}
            </div></section>
            <section className="card"><h2>Financials</h2><div className="grid">
              {money('contract_price', 'Contract Price')}{money('arv', 'ARV')}{money('repair_estimate', 'Repair Estimate')}{money('mortgage_balance', 'Mortgage Balance')}
            </div></section>
            <section className="card"><h2>Notes</h2>
              {box('notes', 'Notes', <textarea id="notes" name="notes" maxLength={5000} placeholder="Anything the team should know about this deal" value={v.notes} onChange={e => set('notes', e.target.value)} />)}
            </section>
            <div className="hp" aria-hidden="true"><label htmlFor="website">Website</label><input id="website" name="website" tabIndex={-1} autoComplete="off" value={hp} onChange={e => setHp(e.target.value)} /></div>
            <div className="actions"><button type="submit" disabled={busy}>{busy ? 'Submitting…' : 'Submit deal'}</button>
              <div className="hint" style={{ textAlign: 'center' }}>Submitting creates the deal in the Deal Database.</div></div>
          </form>
        )}
      </main>
    </div>
  );
}
const REQ = new Set<Field>(['stage', 'address', 'seller_name', 'phone', 'signing_date', 'closing_date', 'acquisition_id']);
