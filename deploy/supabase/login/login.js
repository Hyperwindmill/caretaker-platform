// The page Supabase Auth sends people to when the tracker asks who they are:
// it signs them in, asks once for their consent and sends them back.
// Nothing is kept in the browser: signing out of the tracker is enough.
const $ = (id) => document.getElementById(id);
const authorization = new URLSearchParams(location.search).get('authorization_id');
const request = `/oauth/authorizations/${encodeURIComponent(authorization ?? '')}`;
const EXPIRED = 'This sign-in is no longer valid. Go back to the tracker and sign in again.';

let token = '';

async function auth(method, path, body) {
  const res = await fetch(`/auth/v1${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body),
  });
  const answer = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(answer.msg ?? 'Something went wrong. Try again.'), { status: res.status, code: answer.error_code });
  return answer;
}

function show(section, error = '') {
  for (const id of ['sign-in', 'consent']) $(id).hidden = id !== section;
  $('error').textContent = error;
  $('error').hidden = !error;
}

/** Runs one step with the buttons off, and says what went wrong. */
async function step(section, work) {
  const buttons = document.querySelectorAll('button');
  for (const button of buttons) button.disabled = true;
  try {
    await work();
  } catch (err) {
    if (err.code === 'oauth_authorization_not_found') {
      await signOut();
      show(null, EXPIRED);
    } else if (err.code === 'invalid_credentials') show(section, 'Wrong email or password.');
    else if (err.status === 429) show(section, 'Too many attempts. Wait a few minutes and try again.');
    else show(section, err.message);
  } finally {
    for (const button of buttons) button.disabled = false;
  }
}

/** Closes the session this page opened. */
async function signOut() {
  if (token) await auth('POST', '/logout?scope=local').catch(() => {});
  token = '';
}

async function leave(url) {
  await signOut();
  location.replace(url);
}

$('sign-in').addEventListener('submit', (event) => {
  event.preventDefault();
  step('sign-in', async () => {
    await signOut();
    const session = await auth('POST', '/token?grant_type=password', {
      email: $('email').value.trim(),
      password: $('password').value,
    });
    token = session.access_token;
    const details = await auth('GET', request);
    // Consent was given another time.
    if (details.redirect_url) return leave(details.redirect_url);
    $('title').textContent = `Sign in to ${details.client.name}`;
    $('client').textContent = details.client.name;
    $('account').textContent = details.user.email;
    show('consent');
    $('approve').focus();
  });
});

for (const action of ['approve', 'deny']) {
  $(action).addEventListener('click', () =>
    step('consent', async () => leave((await auth('POST', `${request}/consent`, { action })).redirect_url)),
  );
}

if (authorization) show('sign-in');
else show(null, 'Open the tracker and sign in from there.');
