// "Sign in with Google", and the check that every visitor is logged in.
// After Google confirms the e-mail, the phone gets a signed cookie that nobody can fake or change.

const SESSION = '__Host-mt-session';
const FLOW = '__Host-mt-login';
const SESSION_DAYS = 7;

const encode = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const decode = (text) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const encodeJson = (value) => encode(new TextEncoder().encode(JSON.stringify(value)));
const decodeJson = (text) => JSON.parse(new TextDecoder().decode(decode(text)));
const random = () => encode(crypto.getRandomValues(new Uint8Array(32)));
const seconds = () => Math.floor(Date.now() / 1000);
const setting = (value) => String(value || '').trim();

// The signing key is made from the Google client secret, so there is no extra password to look after.
const signingKey = (env) => crypto.subtle.importKey('raw', new TextEncoder().encode('medicine-tracker-session:' + setting(env.GOOGLE_CLIENT_SECRET)),
  { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);

async function seal(kind, data, env) {
  const body = encodeJson({ ...data, kind });
  return `${body}.${encode(await crypto.subtle.sign('HMAC', await signingKey(env), new TextEncoder().encode(body)))}`;
}

async function open(kind, text, env) {
  try {
    const [body, signature] = text.split('.');
    const valid = await crypto.subtle.verify('HMAC', await signingKey(env), decode(signature), new TextEncoder().encode(body));
    const data = valid ? decodeJson(body) : null;
    return data && data.kind === kind && data.exp > seconds() ? data : null;
  } catch {
    return null;
  }
}

function cookie(request, name) {
  const found = (request.headers.get('Cookie') || '').split(/;\s*/).find((c) => c.startsWith(name + '='));
  return found ? found.slice(name.length + 1) : '';
}
const setCookie = (name, value, age) => `${name}=${value}; Path=/; Max-Age=${age}; Secure; HttpOnly; SameSite=Lax`;

function redirect(to, cookies = []) {
  const headers = new Headers({ Location: to });
  for (const c of cookies) headers.append('Set-Cookie', c);
  return new Response(null, { status: 302, headers });
}

// Returns { email, iat } for a logged-in visitor, or null.
export const readSession = (request, env) => open('session', cookie(request, SESSION), env);

// Step 1: send the person to Google.
export async function startLogin(url, env) {
  const flow = { state: random(), nonce: random(), verifier: random(), exp: seconds() + 600 };
  const challenge = encode(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(flow.verifier)));
  const google = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  google.search = new URLSearchParams({
    client_id: setting(env.GOOGLE_CLIENT_ID), redirect_uri: `${url.origin}/auth/callback`, response_type: 'code', scope: 'openid email',
    state: flow.state, nonce: flow.nonce, code_challenge: challenge, code_challenge_method: 'S256', prompt: 'select_account'
  });
  return redirect(google.href, [setCookie(FLOW, await seal('login', flow, env), 600)]);
}

// Step 2: Google sends the person back with a one-time code. Returns a response, or null when the login failed.
export async function finishLogin(request, url, env) {
  const flow = await open('login', cookie(request, FLOW), env);
  const code = url.searchParams.get('code');
  if (!flow || !code || url.searchParams.get('state') !== flow.state) return null;
  let claims;
  try {
    const response = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST', signal: AbortSignal.timeout(10000),
      body: new URLSearchParams({ code, client_id: setting(env.GOOGLE_CLIENT_ID), client_secret: setting(env.GOOGLE_CLIENT_SECRET),
        redirect_uri: `${url.origin}/auth/callback`, grant_type: 'authorization_code', code_verifier: flow.verifier })
    });
    if (!response.ok) {
      const problem = await response.json().catch(() => ({}));
      console.error('Google login refused:', String(problem.error || response.status).slice(0, 60)); // no personal data
      return null;
    }
    claims = decodeJson((await response.json()).id_token.split('.')[1]); // came straight from Google over HTTPS
  } catch {
    return null;
  }
  const fromGoogle = claims.iss === 'https://accounts.google.com' || claims.iss === 'accounts.google.com';
  if (!fromGoogle || claims.aud !== setting(env.GOOGLE_CLIENT_ID) || !(claims.exp > seconds()) || claims.nonce !== flow.nonce) return null;
  if (claims.email_verified !== true || !claims.email) return null;
  const session = { email: String(claims.email).trim().toLowerCase(), iat: seconds(), exp: seconds() + SESSION_DAYS * 86400 };
  return redirect('/', [setCookie(SESSION, await seal('session', session, env), SESSION_DAYS * 86400), setCookie(FLOW, '', 0)]);
}

export const logOut = () => Response.json({ ok: true }, { headers: { 'Set-Cookie': setCookie(SESSION, '', 0) } });

// Matches the e-mail to the staff table on every request, so removing someone works at once.
// OWNER_EMAIL is always an owner, so you can never lock yourself out.
// Returns the user, 'ended' when the owner logged everyone out, or null when the person is not on the list.
export async function findUser(session, env) {
  const [staff, ended] = await env.DB.batch([
    env.DB.prepare('SELECT id, name, email, role, jobs, active FROM staff WHERE email = ?').bind(session.email),
    env.DB.prepare(`SELECT value FROM settings WHERE key = 'logged_out_before'`)
  ]);
  if (ended.results.length && session.iat <= Number(ended.results[0].value)) return 'ended';
  const row = staff.results[0];
  const email = session.email;
  if (email === setting(env.OWNER_EMAIL).toLowerCase()) return { id: row ? row.id : 0, name: row ? row.name : 'Owner', email, role: 'owner', jobs: row ? row.jobs : '' };
  if (!row || !row.active) return null;
  return { id: row.id, name: row.name, email, role: row.role, jobs: row.jobs };
}
