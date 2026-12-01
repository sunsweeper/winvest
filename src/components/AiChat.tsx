'use client';
// "Ask AI" panel on the right: questions about the deals, answered from the deals this person can see.
// Read-only. The conversation lives only in this browser tab.
import { useEffect, useRef, useState } from 'react';

const OPEN_KEY = 'win_ai_chat_open';
type Msg = { role: 'user' | 'assistant'; content: string };
const EXAMPLES = ['Which deals close in the next 14 days?', 'How many deals are pending, and which ones?', 'Which deals have no buyer yet?'];

// Light formatting for answers: **bold** and "- " bullets; everything else is plain text.
function Rich({ text }: { text: string }) {
  return <>{text.split('\n').map((line, i) => {
    const bullet = /^\s*[-•]\s+/.test(line);
    const parts = line.replace(/^\s*[-•]\s+/, '').split(/(\*\*[^*]+\*\*)/g).map((p, j) => p.startsWith('**') && p.endsWith('**') ? <b key={j}>{p.slice(2, -2)}</b> : p);
    return bullet ? <div key={i} className="aic-li">{parts}</div> : <div key={i} className={line.trim() ? '' : 'aic-gap'}>{parts}</div>;
  })}</>;
}

export default function AiChat() {
  const [open, setOpenState] = useState(false);
  // Open by default on wide screens (1600px+, the page makes room and the deal table still fits); starts collapsed on laptops and phones, where the deal table needs the room.
  // Remembers if the person collapsed it.
  useEffect(() => {
    let saved: string | null = null; try { saved = localStorage.getItem(OPEN_KEY); } catch { /* private mode */ }
    setOpenState(saved ? saved === '1' : window.innerWidth >= 1600);
  }, []);
  const setOpen = (v: boolean) => { setOpenState(v); try { localStorage.setItem(OPEN_KEY, v ? '1' : '0'); } catch { /* private mode */ } };
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [msgs, open]);
  // On wide screens the page makes room for the panel instead of hiding under it
  useEffect(() => { document.body.classList.toggle('aic-open', open); return () => document.body.classList.remove('aic-open'); }, [open]);

  async function ask(text: string) {
    const question = text.trim(); if (!question || busy) return;
    const next: Msg[] = [...msgs, { role: 'user', content: question }];
    setMsgs([...next, { role: 'assistant', content: '' }]); setQ(''); setBusy(true);
    const ac = new AbortController(); abort.current = ac;
    let out = '';
    const show = (s: string) => setMsgs(m => [...m.slice(0, -1), { role: 'assistant', content: s }]);
    try {
      const r = await fetch('/api/ai-chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messages: next }), signal: ac.signal });
      if (!r.ok || !r.body) { const j = await r.json().catch(() => ({})); show('⚠ ' + (j.error || 'Something went wrong. Try again.')); return; }
      const reader = r.body.getReader(); const dec = new TextDecoder();
      for (;;) { const { done, value } = await reader.read(); if (done) break; out += dec.decode(value, { stream: true }); show(out); }
      if (!out.trim()) show('⚠ No answer came back. Try again.');
    } catch (e) {
      if ((e as Error).name !== 'AbortError') show(out + '\n\n⚠ Connection lost. Try again.');
    } finally { setBusy(false); abort.current = null; }
  }

  if (!open) return <button className="aic-fab" onClick={() => setOpen(true)} aria-label="Ask AI about your deals">✨ Ask AI</button>;
  return (
    <aside className="aic" aria-label="Ask AI about your deals">
      <div className="aic-h">
        <span>✨ Ask about your deals</span>
        <span>
          {msgs.length > 0 && <button onClick={() => { abort.current?.abort(); setMsgs([]); }} title="Start over">New chat</button>}
          <button onClick={() => setOpen(false)} aria-label="Collapse" title="Collapse">»</button>
        </span>
      </div>
      <div className="aic-b">
        {!msgs.length && (
          <div className="aic-intro">
            Ask anything about the deals in the tracker. Answers come only from what&apos;s saved here, and it will tell you when the tracker doesn&apos;t have the answer. It can&apos;t change deals.
            <div className="aic-ex">{EXAMPLES.map(x => <button key={x} onClick={() => ask(x)}>{x}</button>)}</div>
          </div>
        )}
        {msgs.map((m, i) => (
          <div key={i} className={`aic-m ${m.role}`}>
            {m.role === 'assistant' ? (m.content ? <Rich text={m.content} /> : <span className="aic-dots">Looking through the deals…</span>) : m.content}
          </div>
        ))}
        <div ref={end} />
      </div>
      <form className="aic-f" onSubmit={e => { e.preventDefault(); ask(q); }}>
        <textarea value={q} onChange={e => setQ(e.target.value)} placeholder="Ask a question…" rows={2} maxLength={4000}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(q); } }} aria-label="Your question" />
        <button className="btn primary" disabled={busy || !q.trim()}>{busy ? '…' : 'Ask'}</button>
      </form>
    </aside>
  );
}
