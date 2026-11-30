// Cloudflare Email Worker for deal email addresses.
// Every email sent to <anything>@<deal domain> comes here. It stores the untouched email in the
// app's storage, then asks the app to file it on the right deal. No npm packages: this file can
// be pasted straight into the Cloudflare dashboard editor.
//
// Settings (Worker → Settings → Variables and Secrets):
//   APP_URL               https://your-app-domain        (plain text)
//   INBOUND_EMAIL_SECRET  same value as in Vercel          (secret)
//   VERCEL_BYPASS         optional: Vercel "Protection Bypass for Automation" secret, only
//                         needed while the app sits behind Vercel's login wall
//   FALLBACK_TO           optional: a verified address that gets the email if the app is down

const worker = {
  async email(message, env) {
    const base = String(env.APP_URL || '').replace(/\/+$/, '');
    const headers = { authorization: `Bearer ${env.INBOUND_EMAIL_SECRET}`, 'content-type': 'application/json' };
    if (env.VERCEL_BYPASS) headers['x-vercel-protection-bypass'] = env.VERCEL_BYPASS;

    let stored = false;
    try {
      const start = await fetch(`${base}/api/inbound-email/start`, {
        method: 'POST', headers,
        body: JSON.stringify({ to: message.to, from: message.from, size: message.rawSize }),
      });
      if (start.status === 413) {
        message.setReject('This email is too large for the deal inbox (limit 25 MB). Share big files with a link instead.');
        return;
      }
      if (!start.ok) throw new Error(`start ${start.status}`);
      const { id, uploadUrl, apiKey } = await start.json();

      const raw = await new Response(message.raw).arrayBuffer();
      const up = await fetch(uploadUrl, { method: 'PUT', headers: { 'content-type': 'message/rfc822', ...(apiKey ? { apikey: apiKey } : {}) }, body: raw });
      if (!up.ok) throw new Error(`upload ${up.status}`);
      stored = true;

      const done = await fetch(`${base}/api/inbound-email/process`, { method: 'POST', headers, body: JSON.stringify({ id }) });
      if (!done.ok) console.log(`Stored email ${id} but filing failed (${done.status}); an admin can file it again.`);
    } catch (err) {
      console.log(`Deal inbox error: ${err && err.message}`);
      if (stored) return; // the email is safe in storage; filing can be retried from the app
      if (env.FALLBACK_TO) {
        await message.forward(env.FALLBACK_TO);
      } else {
        message.setReject('The deal inbox could not file this email right now. Please send it again in a few minutes.');
      }
    }
  },
};

export default worker;
