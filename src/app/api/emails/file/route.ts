import { NextResponse } from 'next/server';
import { createClient, createServiceClient, currentProfile } from '@/lib/supabase/server';
import { BUCKET } from '@/lib/email/store';

export const runtime = 'nodejs';

// Opens an email attachment (?id=<file id>) or, for admins, the original .eml (?email=<email id>).
// The lookup runs as the signed-in person, so they only get files on emails they can see;
// then a download link that works for one minute is handed out.
export async function GET(req: Request) {
  const me = await currentProfile();
  if (!me || !me.active) return NextResponse.json({ error: 'Sign in first' }, { status: 401 });
  const u = new URL(req.url);
  const fileId = u.searchParams.get('id');
  const emailId = u.searchParams.get('email');
  const asUser = await createClient();

  let path: string | null = null;
  let filename = 'file';
  let forceDownload = false;
  if (fileId) {
    const { data } = await asUser.from('deal_email_files').select('storage_path, filename, content_type').eq('id', fileId).maybeSingle();
    if (data) {
      path = data.storage_path; filename = data.filename;
      // Never open web pages or SVGs from an email in the browser; download them instead
      forceDownload = /html|svg|xml|javascript/i.test(data.content_type) || /\.(html?|svg|xml|js)$/i.test(data.filename);
    }
  } else if (emailId && me.role === 'admin') {
    const { data } = await asUser.from('deal_emails').select('subject, inbound_id').eq('id', emailId).maybeSingle();
    if (data?.inbound_id) {
      const { data: inb } = await asUser.from('email_inbound').select('raw_path').eq('id', data.inbound_id).maybeSingle();
      if (inb?.raw_path) { path = inb.raw_path; forceDownload = true; filename = `${(data.subject || 'email').replace(/[^\w .-]+/g, '').slice(0, 80) || 'email'}.eml`; }
    }
  }
  if (!path) return NextResponse.json({ error: 'File not found' }, { status: 404 });

  const download = u.searchParams.get('download') === '1' || forceDownload ? filename : undefined;
  const { data: signed, error } = await createServiceClient().storage.from(BUCKET).createSignedUrl(path, 60, download ? { download } : undefined);
  if (error || !signed) return NextResponse.json({ error: 'Could not open the file' }, { status: 500 });
  return NextResponse.redirect(signed.signedUrl);
}
