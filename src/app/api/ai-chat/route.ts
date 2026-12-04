import { loadPrivateRows } from '@/lib/privateRows';
import Anthropic from '@anthropic-ai/sdk';
import { createClient, currentProfile } from '@/lib/supabase/server';
import { dealsForChat } from '@/lib/dealChat';
import { priceView } from '@/lib/dealModel';

export const runtime = 'nodejs';
export const maxDuration = 120;

// Read-only "Ask about your deals" chat. The deals come from the database as the signed-in person
// (row-level security applies), so each person's chat only ever sees what they can see in the app.
const MAX_TURNS = 20, MAX_CHARS = 4000;
const MODEL = 'claude-sonnet-5-5';

const json = (body: unknown, status: number) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

export async function POST(req: Request) {
  const me = await currentProfile();
  if (!me || !me.active) return json({ error: 'Please sign in again.' }, 401);
  if (!process.env.ANTHROPIC_API_KEY) return json({ error: 'The AI chat is not set up yet. An admin needs to add ANTHROPIC_API_KEY in Vercel.' }, 503);

  const body = await req.json().catch(() => ({}));
  const raw = Array.isArray(body?.messages) ? body.messages.slice(-MAX_TURNS) : [];
  const messages = raw
    .filter((m: unknown): m is { role: string; content: string } => !!m && typeof (m as { content?: unknown }).content === 'string')
    .map((m: { role: string; content: string }) => ({ role: m.role === 'assistant' ? 'assistant' as const : 'user' as const, content: m.content.slice(0, MAX_CHARS) }))
    .filter((m: { content: string }) => m.content.trim());
  if (!messages.length || messages[messages.length - 1].role !== 'user') return json({ error: 'Type a question first.' }, 400);
  while (messages.length && messages[0].role !== 'user') messages.shift();

  const t0 = Date.now();
  const isAdmin = me.role === 'admin';
  const view = priceView({ role: me.role, dispo: !!me.dispo });
  const db = await createClient();
  const [deals, money, priv] = await Promise.all([
    db.from('deals').select('id, data').order('sort_order', { ascending: true, nullsFirst: false }),
    isAdmin ? db.from('deal_money').select('deal_id, data') : Promise.resolve({ data: [], error: null }),
    loadPrivateRows(db),   // row-level security hands each person only their side
  ]);
  if (deals.error || money.error || priv.error) return json({ error: 'Could not load the deals. Try again.' }, 500);
  const moneyBy: Record<string, Record<string, unknown>> = {};
  for (const x of [...((priv.data || []) as { deal_id: string; data: Record<string, unknown> }[]), ...((money.data || []) as { deal_id: string; data: Record<string, unknown> }[])]) moneyBy[x.deal_id] = { ...moneyBy[x.deal_id], ...x.data };
  const data = dealsForChat(((deals.data || []) as { id: string; data: Record<string, unknown> }[]).map(r => ({ ...r.data, id: r.id })), moneyBy, view);
  const tDb = Date.now() - t0;
  const today = new Date().toLocaleDateString('en-US', { timeZone: 'America/Chicago', weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });

  const system = `You answer questions about a real estate wholesaling company's deals, for a team member using their deal tracker.
Answer only from the deal data below. If the data does not contain what is needed, say plainly that the tracker doesn't have that information; never guess, estimate or fill gaps from general knowledge. When you count, total or list deals, be exact and name the deals (by address) when there are only a few. Dates in the data are YYYY-MM-DD; money fields are dollars.
You can only read. If asked to change a deal, say that changes are made in the deal itself.
Keep answers short and plain: no tables, no headings. Use "- " bullet lines for lists and **bold** sparingly.
${view === 'all' ? '' : `This person is not an admin: assignment fees, profit, reductions, splits and financing are not in their data. ${view === 'dispo' ? 'They also do not get the contract price or heir payout amounts.' : 'They also do not get the asking price or buyer offers.'} If asked for any of those, or to work one out, say they are admin-only. Never estimate a fee, profit or spread.`}
Today is ${today} (Central time).`;

  const client = new Anthropic();
  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(ctrl) {
      try {
        const s = client.messages.stream({
          model: MODEL,
          max_tokens: 4000,
          output_config: { effort: 'low' },   // fast answers; it still thinks briefly when a question needs it
          system: [
            { type: 'text', text: system },
            { type: 'text', text: `<deals count="${(deals.data || []).length}">\n${data}\n</deals>`, cache_control: { type: 'ephemeral' } },
          ],
          messages,
        });
        let tFirst = 0;
        for await (const ev of s) {
          if (ev.type === 'content_block_delta' && ev.delta.type === 'text_delta') {
            if (!tFirst) tFirst = Date.now() - t0;
            ctrl.enqueue(enc.encode(ev.delta.text));
          }
        }
        const final = await s.finalMessage();
        const u = final.usage;
        console.log(`[ai-chat] model=${MODEL} admin=${isAdmin} db_ms=${tDb} first_text_ms=${tFirst} total_ms=${Date.now() - t0} in=${u.input_tokens} cache_read=${u.cache_read_input_tokens ?? 0} cache_write=${u.cache_creation_input_tokens ?? 0} out=${u.output_tokens}`);
        if (final.stop_reason === 'refusal') ctrl.enqueue(enc.encode('\n\nSorry, I can’t answer that one.'));
        if (final.stop_reason === 'max_tokens') ctrl.enqueue(enc.encode('\n\n(Answer cut short. Ask a narrower question.)'));
      } catch (e) {
        const msg = e instanceof Anthropic.AuthenticationError ? 'The AI key in Vercel was rejected. An admin needs to check ANTHROPIC_API_KEY.'
          : e instanceof Anthropic.RateLimitError ? 'The AI is busy. Wait a minute and try again.'
          : 'Could not reach the AI service. Try again.';
        ctrl.enqueue(enc.encode(`\n\n⚠ ${msg}`));
      } finally { ctrl.close(); }
    },
  });
  return new Response(stream, { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' } });
}
