import { NextResponse } from 'next/server';
import Anthropic from '@anthropic-ai/sdk';
import { currentProfile } from '@/lib/supabase/server';
import { AI_FIELDS, MAX_TEXT, cleanResult } from '@/lib/aiFill';

export const runtime = 'nodejs';
export const maxDuration = 60;

// Signed-in team members paste text (an email, notes, a contract summary); Claude pulls out the deal fields.
// Nothing is saved here: the deal form shows the values and the person reviews them before saving.
const schema = {
  type: 'object',
  properties: Object.fromEntries(AI_FIELDS.map(f => [f.k, { type: ['string', 'null'] }])),
  required: AI_FIELDS.map(f => f.k),
  additionalProperties: false,
};
const fieldGuide = AI_FIELDS.map(f => {
  const fmt = f.kind === 'date' ? 'YYYY-MM-DD' : f.kind === 'money' ? 'digits only, no $ or commas' : f.kind === 'phone' ? '10-digit US number'
    : f.kind === 'enum' ? `exactly one of: ${f.opts!.join(' | ')}` : f.kind === 'email' ? 'email address' : 'text';
  return `- ${f.k} (${f.label}; ${fmt})${f.hint ? ': ' + f.hint : ''}`;
}).join('\n');
const SYSTEM = `You extract real estate deal details for a wholesaling company's deal tracker.
The user pastes text: an email, call notes, or a contract summary. Return each field below that the text states clearly; return null for anything the text does not state. Never guess or invent values, and do not fill a field from something that only resembles it (a buyer's phone is not the seller's phone).
Fields:
${fieldGuide}
Dates: if the text gives a date without a year, use the year that makes sense relative to today's date, which the user message states.`;

export async function POST(req: Request) {
  const me = await currentProfile();
  if (!me || !me.active) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
  if (!process.env.ANTHROPIC_API_KEY) {
    return NextResponse.json({ error: 'AI Auto-Fill is not set up yet. An admin needs to add ANTHROPIC_API_KEY in the Vercel project settings.' }, { status: 503 });
  }
  const body = await req.json().catch(() => ({}));
  const text = typeof body?.text === 'string' ? body.text.trim() : '';
  if (!text) return NextResponse.json({ error: 'Paste some text first.' }, { status: 400 });
  if (text.length > MAX_TEXT) return NextResponse.json({ error: `That text is too long (${text.length.toLocaleString()} characters). Paste up to ${MAX_TEXT.toLocaleString()}.` }, { status: 400 });

  const client = new Anthropic();
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
  try {
    const response = await client.beta.messages.create({
      model: 'claude-opus-5-5',
      max_tokens: 4000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low', format: { type: 'json_schema', schema } },
      system: SYSTEM,
      messages: [{ role: 'user', content: `Today's date: ${today}\n\n<pasted_text>\n${text}\n</pasted_text>` }],
    });
    if (response.stop_reason === 'refusal') return NextResponse.json({ error: 'The AI declined to read that text. Fill the fields by hand.' }, { status: 422 });
    const out = response.content.find(b => b.type === 'text');
    if (!out || out.type !== 'text') return NextResponse.json({ error: 'The AI did not return any fields. Try again.' }, { status: 502 });
    let raw: Record<string, unknown>;
    try { raw = JSON.parse(out.text); } catch { return NextResponse.json({ error: 'The AI answer could not be read. Try again.' }, { status: 502 }); }
    const result = cleanResult(raw);
    // Dispo staff never get the contract price (with the asking price it gives the fee away)
    if (me.role !== 'admin' && me.dispo) delete result.contract_price;
    return NextResponse.json({ result });
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) return NextResponse.json({ error: 'The AI key in Vercel was rejected. An admin needs to check ANTHROPIC_API_KEY.' }, { status: 503 });
    if (e instanceof Anthropic.RateLimitError) return NextResponse.json({ error: 'The AI is busy. Wait a minute and try again.' }, { status: 429 });
    if (e instanceof Anthropic.APIError) return NextResponse.json({ error: `The AI service returned an error (${e.status}). Try again.` }, { status: 502 });
    return NextResponse.json({ error: 'Could not reach the AI service. Try again.' }, { status: 502 });
  }
}
