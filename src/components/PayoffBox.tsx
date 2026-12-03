'use client';
// Payoff estimate on the County tab. Loan balances are amortization estimates from the recorded original amount;
// the real number only comes from the lender's payoff statement.
import type { CountyResult } from '@/lib/county/fetchers';
import { Fragment, useMemo, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import type { DocExtract, LienEst, LoanEst, LoanStatus } from '@/lib/county/payoff';
import { buildPayoffRequest, gmailComposeUrl, type SentLog } from '@/lib/county/payoffRequest';
import type { Me } from './TrackerApp';

const fmt = (n: number | null | undefined) => (n == null ? '—' : '$' + Math.round(n).toLocaleString('en-US'));
const STATUS: Record<LoanStatus, string> = { open: 'Open', no_extra_debt: 'Needs release, no extra debt', released: 'Released', likely_paid_off: 'Likely paid off', not_this_property: 'Other property', unknown: 'Unclear' };
const counts = (s?: LoanStatus) => s === 'open' || s === 'unknown';

export default function PayoffBox({ res, deal, me, onChange, working, onRun, onOpen }: {
  res: CountyResult; deal: Record<string, unknown>; me: Me; onChange: (r: CountyResult) => void; working: boolean; onRun: () => void; onOpen: (file: string) => void;
}) {
  const p = res.payoff;
  const [req, setReq] = useState<string | null>(null);
  const reqBtn = (file: string) => {
    const logs = res.payoffRequests?.[file] || [];
    const label = logs.some(l => l.via === 'received') ? '✓ Payoff received' : logs.length ? `✉ Request sent (${logs.length})` : '✉ Payoff request';
    return <button className={`btn sm ${req === file ? 'primary' : ''}`} style={{ marginTop: 4 }} onClick={() => setReq(req === file ? null : file)}>{label}</button>;
  };
  const draftRow = (file: string, kind: 'loan' | 'lien', holder: string, original: number | null, cols: number) => req === file && (
    <tr><td colSpan={cols}><RequestDraft file={file} kind={kind} holder={holder} original={original} res={res} deal={deal} me={me} onChange={onChange} /></td></tr>
  );
  const fileLink = (f: string) => res.attachments?.[f] ? <button className="linkish" onClick={() => onOpen(f)}>{f}</button> : <span>{f}</span>;

  if (!p) {
    return (
      <div className="cr-payoff">
        <div className="cr-bar"><h3 style={{ margin: 0 }}>Payoff estimate</h3>
          <button className="btn sm" onClick={onRun} disabled={working}>Estimate payoff</button></div>
        <p className="panel-note">The AI reads the clerk documents on file and estimates what it takes to clear the loans, liens and back taxes.</p>
      </div>
    );
  }
  const stale = !!res.attachments && Object.keys(res.attachments).length > p.docsTotal;
  const diff = p.dealInput != null ? p.low - p.dealInput : null;
  const shown = (s?: LoanStatus) => s !== 'not_this_property';

  return (
    <div className={`cr-payoff conf-${p.confidence}`}>
      <div className="cr-bar">
        <div>
          <h3 style={{ margin: 0 }}>Payoff estimate</h3>
          <div className="panel-note">{new Date(p.at).toLocaleString()} · {p.docsRead} of {p.docsTotal} documents read · confidence <b>{p.confidence}</b></div>
        </div>
        <button className="btn sm" onClick={onRun} disabled={working}>{stale ? 'Re-run (new documents)' : 'Re-run'}</button>
      </div>

      <div className="cr-pay-total">
        <div><label>Estimated payoff</label><div className="big">{p.low === p.high ? fmt(p.low) : `${fmt(p.low)} – ${fmt(p.high)}`}</div></div>
        <div><label>Mortgage balance you entered</label><div className="big">{fmt(p.dealInput)}</div>
          {diff != null && Math.abs(diff) > Math.max(5000, (p.dealInput || 0) * 0.1) && <div className={diff > 0 ? 'bad small' : 'small'}>{diff > 0 ? `County estimate is ${fmt(diff)} higher` : `County estimate is ${fmt(-diff)} lower`}</div>}
        </div>
      </div>

      <p className="cr-pay-sum">{p.summary}</p>
      {p.notes.map((n, i) => <div key={i} className="cr-flag amber">{n}</div>)}

      {p.loans.filter(l => shown(l.status)).length > 0 && (
        <div className="tablebox"><table className="cr-table">
          <thead><tr><th>Loan</th><th>Original</th><th>Est. balance today</th><th>Status</th></tr></thead>
          <tbody>{p.loans.filter(l => shown(l.status)).map((l: LoanEst) => [
            <tr key={l.file} className={counts(l.status) ? '' : 'muted'}>
              <td>{l.date} · {l.lender || 'lender not read'}<div className="small muted">{fileLink(l.file)}</div></td>
              <td>{l.amountUnknown ? 'Not readable' : fmt(l.original)}</td>
              <td>{l.amountUnknown ? <span className="muted">Unknown: not in the total</span> : <>{fmt(l.balance)}<div className="small muted">{l.rate}% {l.rateSource === 'assumed' ? '(assumed, market avg)' : '(from document)'} · {Math.round(l.termMonths / 12)} yr {l.termSource === 'maturity date' ? '' : '(assumed)'} · {fmt(l.payment)}/mo</div></>}</td>
              <td><b>{STATUS[l.status || 'unknown']}</b><div className="small muted">{l.reason}</div>{counts(l.status) && reqBtn(l.file)}</td>
            </tr>,
            <Fragment key={l.file + '-d'}>{draftRow(l.file, 'loan', l.lender, l.original, 4)}</Fragment>,
          ])}</tbody>
        </table></div>
      )}

      {p.liens.filter(l => shown(l.status)).length > 0 && (
        <div className="tablebox" style={{ marginTop: 8 }}><table className="cr-table">
          <thead><tr><th>Lien / suit</th><th>Amount</th><th>Status</th></tr></thead>
          <tbody>{p.liens.filter(l => shown(l.status)).map((l: LienEst) => [
            <tr key={l.file} className={counts(l.status) ? '' : 'muted'}>
              <td>{l.date} · {l.description}<div className="small muted">{fileLink(l.file)}</div></td>
              <td>{fmt(l.amount)}</td>
              <td><b>{STATUS[l.status]}</b><div className="small muted">{l.reason}</div>{counts(l.status) && !/lis pendens|foreclos/i.test(l.description) && reqBtn(l.file)}</td>
            </tr>,
            <Fragment key={l.file + '-d'}>{draftRow(l.file, 'lien', '', l.amount, 3)}</Fragment>,
          ])}</tbody>
        </table></div>
      )}

      {p.taxes && (p.taxes.prior > 0 || p.taxes.current > 0) && <p className="small">Property taxes in the total: {fmt(p.taxes.prior)} prior years{p.taxes.current ? `, ${fmt(p.taxes.current)} due for ${p.taxes.year}` : ''}.</p>}

      {p.questions.length > 0 && <div className="cr-pay-q"><label>Ask the seller or title</label><ul>{p.questions.map((q, i) => <li key={i}>{q}</li>)}</ul></div>}

      <p className="panel-note">How this works: recorded documents show each loan&rsquo;s <b>original</b> amount, never today&rsquo;s balance. Balances are estimated as if every payment was made on schedule, at the rate printed on the document or the average market rate for that year. Missed payments, late fees, escrow shortages, HELOC draws and loan modifications are not visible. The low number counts what looks open; the high number adds items the AI couldn&rsquo;t settle. Get the real number from a lender payoff statement before you rely on it.</p>
    </div>
  );
}

function RequestDraft({ file, kind, holder, original, res, deal, me, onChange }: {
  file: string; kind: 'loan' | 'lien'; holder: string; original: number | null; res: CountyResult; deal: Record<string, unknown>; me: Me; onChange: (r: CountyResult) => void;
}) {
  const supabase = useMemo(() => createClient(), []);
  const ex = res.extracted?.[file];
  const x = ex && !('error' in ex) ? ex as DocExtract : undefined;
  const d0 = useMemo(() => buildPayoffRequest({ file, res, x, deal, kind, holderFallback: holder, original, me: { name: me.name, email: me.email || '' } }), [file, res, x, deal, kind, holder, original, me]);
  const [to, setTo] = useState(d0.to);
  const [subject, setSubject] = useState(d0.subject);
  const [body, setBody] = useState(d0.body);
  const [msg, setMsg] = useState('');
  const sent: SentLog[] = res.payoffRequests?.[file] || [];

  function printAuth() {
    const w = window.open('', '_blank');
    if (!w) return;
    const esc = (t: string) => t.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]!));
    w.document.write(`<!doctype html><title>Payoff authorization</title><body style="font:14px/1.6 Georgia,serif;max-width:680px;margin:40px auto;white-space:pre-wrap">${esc(d0.authText)}</body>`);
    w.document.close();
    w.focus();
    w.print();
  }
  async function markSent(via: string) {
    setMsg('');
    const { data } = await supabase.from('records').select('data').eq('collection', 'county_records').eq('id', String(deal.id)).maybeSingle();
    const cur = (data?.data || res) as CountyResult;
    const log: SentLog = { at: new Date().toISOString(), by: me.name, to: to || d0.fax || d0.mail, via, file };
    const payoffRequests = { ...(cur.payoffRequests || {}), [file]: [...(cur.payoffRequests?.[file] || []), log] };
    const next = { ...cur, payoffRequests };
    const { error } = await supabase.from('records').upsert({ collection: 'county_records', id: String(deal.id), data: next, updated_at: new Date().toISOString() });
    if (error) { setMsg('Could not save: ' + error.message); return; }
    onChange({ ...res, payoffRequests });
    setMsg(via === 'received' ? 'Marked as received.' : 'Logged on this deal.');
  }

  return (
    <div className="cr-req">
      <div className="cr-req-head"><b>Payoff request to {d0.holder}</b>
        <span className="small muted">{[d0.phone && `☎ ${d0.phone}`, d0.fax && `Fax ${d0.fax}`, d0.mail && `✉ ${d0.mail}`].filter(Boolean).join(' · ') || 'No contact details in the document'}</span></div>
      {d0.missing.length > 0 && <div className="cr-flag amber">Not found in the document: {d0.missing.join('; ')}.</div>}
      <div className="cr-flag info">Lenders only release payoffs with the borrower&rsquo;s signed authorization. Print or send the authorization for the seller to sign, then attach the signed copy to the email.</div>
      <label>To</label><input className="fi" value={to} onChange={e => setTo(e.target.value)} placeholder="payoffs@servicer.com (not in the document)" />
      <label>Subject</label><input className="fi" value={subject} onChange={e => setSubject(e.target.value)} />
      <label>Message</label><textarea className="fi" rows={14} value={body} onChange={e => setBody(e.target.value)} />
      <div className="cr-actions" style={{ marginTop: 8 }}>
        <button className="btn sm" onClick={printAuth}>🖨 Seller authorization</button>
        <a className="btn sm primary" href={gmailComposeUrl({ to, subject, body })} target="_blank" rel="noopener noreferrer">Open in Gmail</a>
        <button className="btn sm" onClick={() => { void navigator.clipboard?.writeText(`To: ${to}\nSubject: ${subject}\n\n${body}`); setMsg('Copied.'); }}>Copy</button>
        <button className="btn sm" onClick={() => markSent(to ? 'email' : d0.fax ? 'fax' : 'mail')}>Mark as sent</button>
        <button className="btn sm" onClick={() => markSent('received')}>Payoff received</button>
      </div>
      {msg && <div className="small" style={{ marginTop: 4 }}>{msg}</div>}
      {sent.length > 0 && <ul className="small muted" style={{ margin: '6px 0 0', paddingLeft: 18 }}>{sent.map((s, i) => <li key={i}>{s.via === 'received' ? `Payoff received, logged ${new Date(s.at).toLocaleString()} by ${s.by}` : `Sent ${new Date(s.at).toLocaleString()} by ${s.by} via ${s.via}${s.to ? ` to ${s.to}` : ''}`}</li>)}</ul>}
    </div>
  );
}
