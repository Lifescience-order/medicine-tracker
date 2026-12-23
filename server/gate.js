// Every request (pages, pictures and data) passes through here first.
// Without a login, only the sign-in page can be opened.
import { readSession, startLogin, finishLogin, logOut, findUser } from './auth.js';
import { handleApi } from './api.js';

const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Strict-Transport-Security': 'max-age=31536000',
  'X-Robots-Tag': 'noindex, nofollow'
};

function secure(response, cache) {
  const copy = new Response(response.body, response);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) copy.headers.set(name, value);
  copy.headers.set('Cache-Control', cache);
  return copy;
}

const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function page(status, title, text, button = '') {
  const link = button ? `<p style="margin-top:28px"><a href="/auth/google" style="display:block;background:#7b1e3a;color:#fff;text-align:center;text-decoration:none;font-weight:600;padding:16px;border-radius:10px">${escapeHtml(button)}</a></p>` : '';
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title></head><body style="font:18px/1.5 system-ui,sans-serif;max-width:26rem;margin:14vh auto;padding:0 1.25rem;color:#2b1a20;background:#fbf8f9">
<h1 style="font-size:1.5rem">${escapeHtml(title)}</h1><p>${escapeHtml(text)}</p>${link}</body></html>`,
  { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const path = url.pathname;
  const isApi = path.startsWith('/api/');
  const send = (response) => secure(response, 'no-store');
  const refuse = (status, title, text, button) => send(isApi ? Response.json({ error: `${title}. ${text}` }, { status }) : page(status, title, text, button));

  const missing = [!env.DB && 'DB (the D1 database binding)', ...['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'OWNER_EMAIL'].map((n) => !String(env[n] || '').trim() && n)].filter(Boolean);
  if (missing.length) return refuse(503, 'Setup is not finished', `Still missing in Cloudflare settings: ${missing.join(', ')}. Add them under Settings, Variables and Secrets.`);

  if (path === '/auth/google') return send(await startLogin(url, env));
  if (path === '/auth/callback') {
    return send(await finishLogin(request, url, env) || page(400, 'Login did not work', 'Please try again. If it keeps failing, the owner should check the Google settings in the setup guide.', 'Sign in with Google'));
  }
  if (path === '/auth/logout' && request.method === 'POST' && request.headers.get('X-App') === '1') return send(logOut());

  const session = await readSession(request, env);
  if (path === '/login') {
    return session ? send(new Response(null, { status: 302, headers: { Location: '/' } }))
      : refuse(200, 'Medicine Tracker', 'For staff only. Use the Google account the owner added for you.', 'Sign in with Google');
  }
  if (!session) {
    if (path === '/') return send(new Response(null, { status: 302, headers: { Location: '/login' } }));
    return refuse(401, 'Login needed', 'Please sign in first.', 'Sign in with Google');
  }

  let user;
  try {
    user = await findUser(session, env);
  } catch {
    return refuse(503, 'Database is not ready', 'Run schema.sql and then seed.sql in the Console of the database named medicine-db.');
  }
  if (user === 'ended') return refuse(401, 'Please sign in again', 'The owner logged out all phones.', 'Sign in with Google');
  if (!user) return refuse(403, 'No access yet', `${session.email} is not on the staff list. Ask the owner to add exactly this e-mail in the app, under Staff and jobs.`, 'Use another Google account');

  if (isApi) return send(await handleApi(context, user, url));
  return secure(await context.next(), 'no-cache');
}
