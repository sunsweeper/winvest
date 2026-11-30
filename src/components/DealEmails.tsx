'use client';
// Emails filed on deals. Inside a deal it shows that deal's address and emails; as a tab it
// searches every deal, and admins also see emails that matched no deal and failed deliveries.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import type { DealRow, Me } from './TrackerApp';

const DOMAIN = (process.env.NEXT_PUBLIC_INBOUND_EMAIL_DOMAIN || '').trim().toLowerCase();

interface Hit {
  id: string; deal_id: string | null; subject: string; from_name: string; from_address: string; sent_at: string | null;
  received_at: string; snippet: string; is_forward: boolean; forwarded_by: string | null; admin_only: boolean; file_count: number;
}
interface Full { to_text: string; cc_text: string; body_text: string; body_html: string | null; inbound_id: number | null }
interface FileRow { id: string; filename: string; content_type: string; size_bytes: number }
interface Failed { id: number; received_at: string; envelope_from: string; envelope_to: string; error: string | null }

const when = (h: Hit) => new Date(h.sent_at || h.received_at);
const fmtDate = (d: Date) => d.toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const fmtSize = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const dealLabel = (r?: DealRow) => (r ? String(r.data.address || r.data.seller_name || 'Deal') : 'Unknown deal');

/** HTML from an email, shown with no scripts and no remote content (blocks tracking pixels). */
function safeDoc(html: string) {
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><base target="_blank"><style>body{font:13px system-ui,sans-serif;margin:8px;color:#1b2436}img{max-width:100%}</style>${html}`;
}

export function inboxAddress(local: string) {
  return DOMAIN ? `${local}@${DOMAIN}` : local;
}

export default function DealEmails({ dealId, rows, me, onOpenDeal, say }: {
  /** set = this deal only; undefined = all deals */
  dealId?: string;
  rows: DealRow[];
  me: Me;
  onOpenDeal?: (id: string) => void;
  say: (m: string) => void;
}) {
  const supabase = useMemo(() => createClient(), []);
  const isAdmin = me.role === 'admin';
  const [q, setQ] = useState('');
  const [unfiled, setUnfiled] = useState(false);
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [err, setErr] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [inbox, setInbox] = useState<string | null>(null);
  const [failed, setFailed] = useState<Failed[]>([]);
  const byId = useMemo(() => new Map(rows.map(r => [r.id, r])), [rows]);

  const search = useCallback(async () => {
    const { data, error } = await supabase.rpc('search_deal_emails', {
      q, p_deal: dealId ?? null, p_unfiled: !dealId && unfiled, p_limit: dealId ? 200 : 300,
    });
    if (error) { setErr(error.message); return; }
    setErr('');
    setHits((data || []) as Hit[]);
  }, [supabase, q, dealId, unfiled]);

  useEffect(() => { const t = setTimeout(search, q ? 300 : 0); return () => clearTimeout(t); }, [search, q]);
  const searchRef = useRef(search);
  useEffect(() => { searchRef.current = search; }, [search]);

  // This deal's address: the readable one if it has one, else the newest
  useEffect(() => {
    if (!dealId) return;
    supabase.from('deal_inboxes').select('local_part, created_at').eq('deal_id', dealId).order('created_at', { ascending: false })
      .then(({ data }) => {
        const list = (data || []) as { local_part: string }[];
        setInbox((list.find(x => !x.local_part.startsWith('deal-')) || list[0])?.local_part ?? null);
      });
  }, [supabase, dealId]);

  const loadFailed = useCallback(async () => {
    if (!isAdmin || dealId) return;
    // Failed, or stored but never filed (the app couldn't be reached right after the upload)
    const stale = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const { data } = await supabase.from('email_inbound').select('id, received_at, envelope_from, envelope_to, error, status')
      .or(`status.eq.error,and(status.eq.receiving,received_at.lt.${stale})`)
      .not('raw_path', 'is', null).order('received_at', { ascending: false }).limit(20);
    setFailed((data || []) as Failed[]);
  }, [supabase, isAdmin, dealId]);
  useEffect(() => { loadFailed(); }, [loadFailed]);

  // New emails appear without reloading
  useEffect(() => {
    const ch = supabase.channel(`deal-emails-${dealId || 'all'}-${Math.random().toString(36).slice(2, 8)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'deal_emails', ...(dealId ? { filter: `deal_id=eq.${dealId}` } : {}) }, () => { search(); })
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [supabase, dealId, search]);

  async function retry(id: number) {
    const r = await fetch('/api/inbound-email/process', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { say(`Still failing: ${j.error || r.status}`); return; }
    say(j.status === 'unfiled' ? 'Filed under Unfiled (no matching deal)' : j.status === 'duplicate' ? 'Already on the deal' : 'Email filed');
    loadFailed(); search();
  }

  const address = inbox ? inboxAddress(inbox) : '';
  async function copy() {
    try { await navigator.clipboard.writeText(address); say('Address copied'); } catch { say(address); }
  }

  return (
    <div className="em">
      {dealId && (
        <div className="em-addr">
          {inbox ? (
            <>
              <span>CC or forward emails to</span>
              <code>{address}</code>
              {DOMAIN ? <button type="button" className="btn sm" onClick={copy}>Copy</button>
                : <span className="muted small">(email domain not set up yet)</span>}
            </>
          ) : <span className="muted">This deal gets an email address once it is saved.</span>}
        </div>
      )}
      <div className="em-tools">
        <input type="search" placeholder={dealId ? 'Search this deal’s emails and attachments…' : 'Search all deal emails and attachments…'}
          value={q} onChange={e => setQ(e.target.value)} aria-label="Search emails" />
        {!dealId && isAdmin && (
          <label className="em-check"><input type="checkbox" checked={unfiled} onChange={e => setUnfiled(e.target.checked)} /> Unfiled only</label>
        )}
      </div>

      {!dealId && isAdmin && failed.length > 0 && (
        <div className="attn" style={{ display: 'block' }}>
          <div className="t" style={{ marginBottom: 6 }}>⚠ {failed.length} email{failed.length > 1 ? 's' : ''} couldn’t be filed</div>
          {failed.map(f => (
            <div key={f.id} className="small" style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 4, flexWrap: 'wrap' }}>
              <span>{fmtDate(new Date(f.received_at))} · from {f.envelope_from} to {f.envelope_to}</span>
              <span className="muted">{f.error || 'Not filed yet'}</span>
              <button type="button" className="btn sm" onClick={() => retry(f.id)}>Try again</button>
            </div>
          ))}
        </div>
      )}

      {err && <div className="err">{err}</div>}
      {hits === null ? <div className="muted small">Loading emails…</div>
        : !hits.length ? <div className="muted small em-empty">{q ? 'No emails match.' : dealId ? 'No emails on this deal yet.' : unfiled ? 'Nothing unfiled.' : 'No deal emails yet.'}</div>
        : (
          <ul className="em-list">
            {hits.map(h => (
              <li key={h.id} className={open === h.id ? 'on' : ''}>
                <button type="button" className="em-row" onClick={() => setOpen(open === h.id ? null : h.id)} aria-expanded={open === h.id}>
                  <span className="em-date">{fmtDate(when(h))}</span>
                  <span className="em-from" title={h.from_address}>{h.from_name || h.from_address || 'Unknown sender'}</span>
                  <span className="em-subj">
                    <b>{h.subject || '(no subject)'}</b>
                    {h.file_count > 0 && <span className="em-tag">📎 {h.file_count}</span>}
                    {h.is_forward && <span className="em-tag" title={h.forwarded_by ? `Forwarded by ${h.forwarded_by}` : 'Forwarded'}>↪ fwd</span>}
                    {h.admin_only && <span className="em-tag lock">🔒 admins</span>}
                    <span className="muted"> {h.snippet}</span>
                  </span>
                  {!dealId && <span className="em-deal">{h.deal_id ? dealLabel(byId.get(h.deal_id)) : <i>Unfiled</i>}</span>}
                </button>
                {open === h.id && <EmailBody hit={h} me={me} rows={rows} inDeal={!!dealId} onOpenDeal={onOpenDeal} say={say} onChanged={search} />}
              </li>
            ))}
          </ul>
        )}
    </div>
  );
}

function EmailBody({ hit, me, rows, inDeal, onOpenDeal, say, onChanged }: {
  hit: Hit; me: Me; rows: DealRow[]; inDeal: boolean; onOpenDeal?: (id: string) => void; say: (m: string) => void; onChanged: () => void;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [full, setFull] = useState<Full | null>(null);
  const [files, setFiles] = useState<FileRow[]>([]);
  const [formatted, setFormatted] = useState(false);
  const [moveTo, setMoveTo] = useState('');
  const [confirmDel, setConfirmDel] = useState(false);
  const isAdmin = me.role === 'admin';

  useEffect(() => {
    (async () => {
      const [{ data: e }, { data: f }] = await Promise.all([
        supabase.from('deal_emails').select('to_text, cc_text, body_text, body_html, inbound_id').eq('id', hit.id).single(),
        supabase.from('deal_email_files').select('id, filename, content_type, size_bytes').eq('email_id', hit.id).eq('inline', false).order('filename'),
      ]);
      setFull(e as Full);
      setFiles((f || []) as FileRow[]);
    })();
  }, [supabase, hit.id]);

  async function patch(p: Partial<{ deal_id: string | null; admin_only: boolean }>, msg: string) {
    const { error } = await supabase.from('deal_emails').update(p).eq('id', hit.id);
    if (error) { say(error.code === '23505' ? 'That deal already has this email.' : error.message); return; }
    say(msg); onChanged();
  }
  async function del() {
    const { error } = await supabase.from('deal_emails').delete().eq('id', hit.id);
    if (error) { say(error.message); return; }
    say('Email deleted'); onChanged();
  }

  const dealOpts = useMemo(() => [...rows].sort((a, b) => dealLabel(a).localeCompare(dealLabel(b))), [rows]);
  if (!full) return <div className="em-body muted small">Opening…</div>;
  return (
    <div className="em-body">
      <div className="em-meta small">
        <div><b>From:</b> {hit.from_name ? `${hit.from_name} <${hit.from_address}>` : hit.from_address}</div>
        {full.to_text && <div><b>To:</b> {full.to_text}</div>}
        {full.cc_text && <div><b>Cc:</b> {full.cc_text}</div>}
        <div><b>Date:</b> {fmtDate(when(hit))}</div>
        {hit.is_forward && hit.forwarded_by && <div className="muted">Forwarded to the deal by {hit.forwarded_by}</div>}
        {!inDeal && hit.deal_id && onOpenDeal && <div><button type="button" className="linkish" onClick={() => onOpenDeal(hit.deal_id!)}>Open deal →</button></div>}
      </div>
      {files.length > 0 && (
        <div className="em-files">
          {files.map(f => (
            <a key={f.id} className="em-file" href={`/api/emails/file?id=${f.id}`} target="_blank" rel="noopener noreferrer">
              📄 {f.filename} <span className="muted">{fmtSize(f.size_bytes)}</span>
            </a>
          ))}
        </div>
      )}
      {full.body_html && (
        <button type="button" className="btn sm" onClick={() => setFormatted(x => !x)} style={{ marginBottom: 8 }}>
          {formatted ? 'Show plain text' : 'Show formatted'}
        </button>
      )}
      {formatted && full.body_html
        ? <iframe className="em-frame" sandbox="allow-popups allow-popups-to-escape-sandbox" srcDoc={safeDoc(full.body_html)} title={hit.subject || 'Email'} />
        : <pre className="em-text">{full.body_text || '(no text)'}</pre>}
      {isAdmin && (
        <div className="em-admin">
          <select value={moveTo} onChange={e => setMoveTo(e.target.value)} aria-label="Move to deal">
            <option value="">{hit.deal_id ? 'Move to another deal…' : 'File on a deal…'}</option>
            {dealOpts.filter(r => r.id !== hit.deal_id).map(r => <option key={r.id} value={r.id}>{dealLabel(r)}</option>)}
          </select>
          <button type="button" className="btn sm" disabled={!moveTo} onClick={() => patch({ deal_id: moveTo }, 'Email moved')}>{hit.deal_id ? 'Move' : 'File'}</button>
          <label className="em-check" title="Hide from regular users, e.g. when it shows the assignment fee">
            <input type="checkbox" checked={hit.admin_only} onChange={e => patch({ admin_only: e.target.checked }, e.target.checked ? 'Now admins only' : 'Visible to everyone')} /> Admins only
          </label>
          {full.inbound_id && <a className="btn sm" href={`/api/emails/file?email=${hit.id}`}>Original .eml</a>}
          {confirmDel
            ? <><button type="button" className="btn sm danger" onClick={del}>Yes, delete</button><button type="button" className="btn sm" onClick={() => setConfirmDel(false)}>Keep</button></>
            : <button type="button" className="btn sm danger" onClick={() => setConfirmDel(true)}>Delete</button>}
        </div>
      )}
    </div>
  );
}
