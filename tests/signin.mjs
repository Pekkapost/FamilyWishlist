// Opens the real page in a browser with the real Firebase Auth kit, and stands in for Google's servers.
// Nothing leaves this computer. Run: npm run test:signin (first time: npx playwright install chromium)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.join(here, '..');
const SDK = 'https://www.gstatic.com/firebasejs/10.12.2/', SITE = 'http://localhost:8123/';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.png': 'image/png', '.webmanifest': 'application/json' };

// The part of Google's window kit that Firebase uses, always ready and never sending a result.
const GAPI = `window.gapi = { load: (n, o) => o.callback(), iframes: { CROSS_ORIGIN_IFRAMES_FILTER: 1, Iframe: 1, getContext: () => ({
  open: (o, ready) => ready({ restyle: async () => {}, ping: async done => done(), register() {}, send: (t, d, done) => setTimeout(() => { try { done([{ webStorageSupport: true }]); } catch {} }) }) }) } };
  window[new URL(document.currentScript.src).searchParams.get('onload')]();`;
// Firestore stand-in: not an admin, and window.groups holds what the server knows. The real kit is used where { realData: true }.
const FIRESTORE = ['initializeFirestore', 'persistentLocalCache', 'persistentMultipleTabManager', 'doc', 'getDocs', 'getDocsFromServer', 'addDoc', 'setDoc',
  'updateDoc', 'deleteDoc', 'where', 'writeBatch', 'serverTimestamp', 'arrayUnion', 'arrayRemove'].map(n => `export const ${n} = () => ({});`).join('\n') + `
  export const collection = (db, ...p) => p.join('/'), query = c => c;
  export const getDoc = async () => { if (window.dropped) throw Object.assign(new Error('offline'), { code: 'unavailable' }); return { exists: () => false }; };
  export const onSnapshot = (q, ...rest) => { const f = rest.find(x => typeof x === 'function');
    const tell = () => { const docs = q === 'groups' && !window.dropped ? window.groups || [] : []; f({ docs, metadata: { fromCache: !!window.dropped }, forEach: g => docs.forEach(g) }); };
    setTimeout(tell); addEventListener('back', tell); return () => removeEventListener('back', tell); };`;

let browser;
before(async () => { browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined, args: ['--no-sandbox'] }); });
after(() => browser?.close());

/** answer(call, body) stands in for Google: { json }, { error }, 'drop', or 'hang'. */
async function open(answer = () => ({ json: {} }), { url = SITE, net = { up: true }, blocked = false, realData = false } = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' }), calls = [];
  await context.route('**/*', async route => {
    const req = route.request(), u = new URL(req.url());
    if (u.href.startsWith(SITE)) {
      const f = path.join(root, u.pathname === '/' ? 'index.html' : u.pathname);
      return fs.existsSync(f) ? route.fulfill({ body: fs.readFileSync(f), contentType: TYPES[path.extname(f)] }) : route.fulfill({ status: 404 });
    }
    if (u.href === SDK + 'firebase-firestore.js' && !realData) return route.fulfill({ body: FIRESTORE, contentType: 'text/javascript' });
    if (u.href.startsWith(SDK)) return route.fulfill({ contentType: 'text/javascript',
      body: fs.readFileSync(path.join(here, 'node_modules/firebase', path.basename(u.pathname)), 'utf8').replace(/(firebasejs\/)[\d.]+\//g, (_, a) => a + '10.12.2/') });
    if (u.host === 'apis.google.com') return net.up ? route.fulfill({ body: GAPI, contentType: 'text/javascript' }) : route.abort('internetdisconnected');
    if (u.pathname === '/__/auth/handler') return route.fulfill({ body: '<title>Google</title>Pick an account', contentType: 'text/html' });
    if (u.host !== 'identitytoolkit.googleapis.com') return route.abort();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' } });
    const call = u.pathname.split(/[/:]/).pop(), body = req.postDataJSON?.() ?? null;
    if (call !== 'projects') calls.push({ call, body });
    const a = call !== 'projects' ? answer(call, body) : blocked ? 'drop' : { json: { projectId: 'x', authorizedDomains: ['localhost'] } };
    if (a === 'drop') return route.abort('internetdisconnected');
    if (a === 'hang') return;
    await route.fulfill({ status: a.error ? 400 : 200, headers: { 'access-control-allow-origin': '*' }, json: a.error ? { error: { code: 400, message: a.error } } : a.json });
  });
  const page = await context.newPage(), broken = [];
  page.on('pageerror', e => broken.push(e.message));
  await page.goto(url);
  await page.waitForSelector('#mode-signin', { state: 'visible' });
  const note = text => page.waitForFunction(t => document.getElementById('signin-note').textContent === t, text, { timeout: 12000 });
  const email = async (password = 'secret-1') => { await page.fill('#email-input', 'pat@example.com'); await page.fill('#password-input', password); };
  /** After every ending: still on the sign-in screen, every button works, and what was typed is still there. */
  const ready = async typed => {
    assert(await page.isVisible('#mode-signin'));
    assert.equal(await page.$$eval('#mode-signin button', b => b.filter(x => x.disabled).length), 0);
    if (typed) assert.equal(await page.inputValue('#email-input'), 'pat@example.com');
    assert.deepEqual(broken, []);
  };
  return { page, context, calls, note, email, ready };
}
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const token = `${b64({ alg: 'none' })}.${b64({ sub: 'u1', user_id: 'u1', iat: 1, exp: 9999999999 })}.x`;
const signedIn = call => ({ json: call === 'lookup' ? { users: [{ localId: 'u1', email: 'pat@example.com' }] } : { idToken: token, refreshToken: 'r', expiresIn: '3600', localId: 'u1' } });
const OFFLINE = "Couldn't reach the sign-in service. Check your internet and try again.";
const NO_MATCH = "That email and password don't match. Try again, or reset your password.";
const signInBtn = '#email-form [type=submit]', google = '#google-btn';

test('Google: closing the window brings the button back and can be tried again', async () => {
  const { page, note, ready } = await open();
  const popup = page.waitForEvent('popup'); await page.click(google); await note('Waiting for Google...');
  await (await popup).close(); await note('Not signed in.'); await ready();
  const again = page.waitForEvent('popup'); await page.click(google); assert(await again);
  await note('Waiting for Google...');
});
test('Google: a second try replaces the first, and the first says nothing more', async () => {
  const { page, note, ready } = await open();
  const one = page.waitForEvent('popup'); await page.click(google); const first = await one;
  const two = page.waitForEvent('popup'); await page.click(google); await two;
  await page.waitForTimeout(500); assert(first.isClosed());
  assert.equal(await page.textContent('#signin-note'), 'Waiting for Google...'); await ready();
});
test('Google: no internet when starting, then it is back', async () => {
  const net = { up: false };
  const { page, note, ready } = await open(undefined, { net });
  await page.click(google); await note(OFFLINE); await ready();
  net.up = true;
  const popup = page.waitForEvent('popup'); await page.click(google); assert(await popup); await note('Waiting for Google...');
});
test('Google: the window opens but Google can\'t be reached', async () => {
  const net = { up: true };
  const { page, note, ready } = await open(undefined, { net, blocked: true });
  const popup = page.waitForEvent('popup'); await page.click(google);
  const window = await popup; await note(OFFLINE); if (!window.isClosed()) await window.waitForEvent('close'); await ready();
});
test('Google: internet drops after an earlier try, so its window shows only an error page', async () => {
  const { page, context, note, ready } = await open();
  const one = page.waitForEvent('popup'); await page.click(google); await (await one).close(); await note('Not signed in.');
  await page.evaluate(() => Object.defineProperty(navigator, 'onLine', { get: () => false }));
  const two = page.waitForEvent('popup'); await page.click(google); await (await two).close();
  await note(OFFLINE); await ready();
});
test('Google: popup blocked', async () => {
  const { page, note, ready } = await open();
  await page.evaluate(() => { window.open = () => null; });
  await page.click(google); await note('Your browser blocked the sign-in popup. Allow popups and try again.'); await ready();
});

test('email: wrong password, then the right one', async () => {
  const { page, note, email, ready } = await open((call, body) => call === 'accounts' || call === 'signInWithPassword' && body.password !== 'right-1' ? { error: 'INVALID_LOGIN_CREDENTIALS' } : signedIn(call));
  await email(); await page.click(signInBtn); await note(NO_MATCH); await ready(true);
  await page.fill('#password-input', 'right-1'); await page.click(signInBtn);
  await page.waitForSelector('#mode-nogroup', { state: 'visible' });
  await page.click('#mode-nogroup .btn-quiet'); await page.waitForSelector('#mode-signin', { state: 'visible' });
  assert.equal(await page.textContent('#signin-note'), '');
});
test('email: no internet, then it is back', async () => {
  let online = false;
  const { page, note, email, ready } = await open(call => online ? signedIn(call) : 'drop');
  await email(); await page.click(signInBtn); await note(OFFLINE); await ready(true);
  await page.click('text=Create account'); await note(OFFLINE); await ready(true);
  online = true; await page.click(signInBtn); await page.waitForSelector('#mode-nogroup', { state: 'visible' });
});
test('email: while the server is silent the page says so, and pressing again still works', async () => {
  let silent = true;
  const { page, note, email, ready } = await open(call => silent ? 'hang' : signedIn(call));
  await email(); await page.click(signInBtn); await note('Signing in...'); await ready(true);
  silent = false; await page.click(signInBtn); await page.waitForSelector('#mode-nogroup', { state: 'visible' });
});
test('email: too many tries, and an answer nobody expected', async () => {
  let error = 'TOO_MANY_ATTEMPTS_TRY_LATER';
  const { page, note, email, ready } = await open(() => ({ error }));
  await email(); await page.click(signInBtn); await note('Too many tries. Wait a few minutes, or reset your password.');
  error = 'SOMETHING_NEW'; await page.click(signInBtn); await note('Sign-in failed. Try again.'); await ready(true);
});
test('reset link: never promised without internet, and never tells who has an account', async () => {
  let answer = 'drop';
  const { page, note, email, ready } = await open(() => answer);
  await email(); await page.click('text=Forgot password?'); await note(OFFLINE); await ready(true);
  const same = 'If that email has an account, a reset link is on its way.';
  answer = { error: 'EMAIL_NOT_FOUND' }; await page.click('text=Forgot password?'); await note(same);
  answer = { json: { email: 'pat@example.com' } }; await page.click('text=Forgot password?'); await note(same); await ready(true);
});
test('the password is never written into the page or the address', async () => {
  const { page, note, email } = await open(() => ({ error: 'INVALID_LOGIN_CREDENTIALS' }));
  await email('hunter2-xyz'); await page.click(signInBtn); await note(NO_MATCH);
  assert(!(await page.content()).includes('hunter2-xyz') && !page.url().includes('hunter2-xyz'));
});
test('an invite survives a failed sign-in', async () => {
  const { page, note, email } = await open(() => 'drop', { url: SITE + '?invite=K7QM4XPA' });
  await email(); await page.click(signInBtn); await note(OFFLINE);
  assert.equal(await page.evaluate(() => sessionStorage.fw_invite), 'K7QM4XPA');
});
test('connection drops right after signing in: the invite and the groups are not lost', async () => {
  const { page, email, ready } = await open(signedIn, { url: SITE + '?invite=K7QM4XPA' });
  await page.evaluate(() => { window.dropped = true; window.groups = [{ id: 'g1', data: () => ({ name: 'Smith family', memberUids: ['u1'] }) }]; });
  await email(); await page.click(signInBtn); await page.waitForSelector('#mode-nogroup', { state: 'visible' });
  assert.match(await page.textContent('#setup-subtitle'), /^Couldn't load your groups\. Check your internet/);
  assert.equal(await page.inputValue('#nogroup-code-input'), 'K7QM4XPA');
  await page.evaluate(() => { window.dropped = false; dispatchEvent(new Event('back')); });
  await page.waitForSelector('#app', { state: 'visible' });
});
test('someone who is in no group is still told so once the server answers', async () => {
  const { page, email } = await open(signedIn);
  await page.evaluate(() => { window.dropped = true; });
  await email(); await page.click(signInBtn); await page.waitForSelector('#mode-nogroup', { state: 'visible' });
  await page.evaluate(() => { window.dropped = false; dispatchEvent(new Event('back')); });
  await page.waitForFunction(() => document.getElementById('setup-subtitle').textContent.startsWith("You're not in a group yet."), null, { timeout: 3000 });
});
test('the real Firestore kit without a connection: not stuck on Loading, invite kept', async () => {
  const { page, email } = await open(signedIn, { url: SITE + '?invite=K7QM4XPA', realData: true });
  await email(); await page.click(signInBtn);
  await page.waitForFunction(() => document.getElementById('nogroup-code-input').value === 'K7QM4XPA', null, { timeout: 40000 });
  assert.match(await page.textContent('#setup-subtitle'), /^Couldn't load your groups\./);
});
