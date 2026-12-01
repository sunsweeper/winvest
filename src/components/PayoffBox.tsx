'use client';
// Payoff estimate on the County tab. Loan balances are amortization estimates from the recorded original amount;
// the real number only comes from the lender's payoff statement.
import type { CountyResult } from '@/lib/county/fetchers';
import type { LienEst, LoanEst, LoanStatus } from '@/lib/county/payoff';

const fmt = (n: number | null | undefined) => (n == null ? '—' : '$' + Math.round(n).toLocaleString('en-US'));
const STATUS: Record<LoanStatus, string> = { open: 'Open', released: 'Released', likely_paid_off: 'Likely paid off', not_this_property: 'Other property', unknown: 'Unclear' };
const counts = (s?: LoanStatus) => s === 'open' || s === 'unknown';

export default function PayoffBox({ res, working, onRun, onOpen }: { res: CountyResult; working: boolean; onRun: () => void; onOpen: (file: string) => void }) {
  const p = res.payoff;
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
          <tbody>{p.loans.filter(l => shown(l.status)).map((l: LoanEst) => (
            <tr key={l.file} className={counts(l.status) ? '' : 'muted'}>
              <td>{l.date} · {l.lender || 'lender not read'}<div className="small muted">{fileLink(l.file)}</div></td>
              <td>{fmt(l.original)}</td>
              <td>{fmt(l.balance)}<div className="small muted">{l.rate}% {l.rateSource === 'assumed' ? '(assumed, market avg)' : '(from document)'} · {Math.round(l.termMonths / 12)} yr {l.termSource === 'maturity date' ? '' : '(assumed)'} · {fmt(l.payment)}/mo</div></td>
              <td><b>{STATUS[l.status || 'unknown']}</b><div className="small muted">{l.reason}</div></td>
            </tr>
          ))}</tbody>
        </table></div>
      )}

      {p.liens.filter(l => shown(l.status)).length > 0 && (
        <div className="tablebox" style={{ marginTop: 8 }}><table className="cr-table">
          <thead><tr><th>Lien / suit</th><th>Amount</th><th>Status</th></tr></thead>
          <tbody>{p.liens.filter(l => shown(l.status)).map((l: LienEst) => (
            <tr key={l.file} className={counts(l.status) ? '' : 'muted'}>
              <td>{l.date} · {l.description}<div className="small muted">{fileLink(l.file)}</div></td>
              <td>{fmt(l.amount)}</td>
              <td><b>{STATUS[l.status]}</b><div className="small muted">{l.reason}</div></td>
            </tr>
          ))}</tbody>
        </table></div>
      )}

      {p.taxes && (p.taxes.prior > 0 || p.taxes.current > 0) && <p className="small">Property taxes in the total: {fmt(p.taxes.prior)} prior years{p.taxes.current ? `, ${fmt(p.taxes.current)} due for ${p.taxes.year}` : ''}.</p>}

      {p.questions.length > 0 && <div className="cr-pay-q"><label>Ask the seller or title</label><ul>{p.questions.map((q, i) => <li key={i}>{q}</li>)}</ul></div>}

      <p className="panel-note">How this works: recorded documents show each loan&rsquo;s <b>original</b> amount, never today&rsquo;s balance. Balances are estimated as if every payment was made on schedule, at the rate printed on the document or the average market rate for that year. Missed payments, late fees, escrow shortages, HELOC draws and loan modifications are not visible. The low number counts what looks open; the high number adds items the AI couldn&rsquo;t settle. Get the real number from a lender payoff statement before you rely on it.</p>
    </div>
  );
}
