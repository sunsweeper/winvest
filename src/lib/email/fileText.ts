// Text inside an attachment, so a search finds words in PDFs and text files.
// Best effort: a file we can't read is still filed, just not searchable by its contents.
const MAX_CHARS = 400_000;

export async function fileText(content: Uint8Array, contentType: string, filename: string): Promise<string | null> {
  const name = filename.toLowerCase();
  try {
    if (contentType === 'application/pdf' || name.endsWith('.pdf')) {
      if (content.byteLength > 30 * 1024 * 1024) return null;
      const { extractText, getDocumentProxy } = await import('unpdf');
      const pdf = await getDocumentProxy(new Uint8Array(content));
      const { text } = await extractText(pdf, { mergePages: true });
      return clip(text);
    }
    if (contentType.startsWith('text/') || /\.(txt|csv|md|ics|html?)$/.test(name)) {
      const t = new TextDecoder().decode(content);
      return clip(contentType.includes('html') || /\.html?$/.test(name) ? t.replace(/<[^>]+>/g, ' ') : t);
    }
  } catch {
    return null;
  }
  return null;
}

function clip(t: string) {
  const s = t.replace(/\u0000/g, '').replace(/[ \t]+/g, ' ').trim();
  return s ? s.slice(0, MAX_CHARS) : null;
}
