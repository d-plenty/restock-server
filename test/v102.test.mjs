// 1.0.2: when signing in to the web page needs a yes on an admin phone (Sign-in and security): off,
// away from home only, or everywhere. Changing it takes the passphrase and a yes (turning it on, that
// yes is the test it works); risky changes always need one. Test asks a yes and changes nothing.
// Several admin phones: the first answer counts, and the others are told who answered.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { house, addPhone, core, start, stop, PASS, ITER } from './helpers.mjs';

const SEALED = 'application/x-restock-sealed';

async function sealed(t, p, method, path, obj) {
  const key = Buffer.from(p.serverKeys[String(p.keyv)], 'base64url');
  const body = obj === undefined ? undefined : Buffer.from(core.sealRsf1(key, obj));
  const auth = p.authHeader(method, path, body);
  const headers = { ...p.headers, Authorization: auth, 'X-Restock-Seal': 'rsf1', ...(body ? { 'Content-Type': SEALED } : {}) };
  const r = await fetch(t.base + path, { method, body, headers });
  const raw = Buffer.from(await r.arrayBuffer());
  if (!String(r.headers.get('content-type')).startsWith(SEALED)) return { status: r.status, body: raw.length ? JSON.parse(raw.toString('utf8')) : {} };
  const out = core.openWithAny(p.serverKeys, raw).msg;
  delete out.reqN;
  return { status: r.status, body: out };
}

async function admin(t, name) {
  const a = await addPhone(t, name);
  a.headers['X-Restock-App'] = '1.0.2';
  assert.equal((await t.web.req('PATCH', '/api/v3/phones/' + a.device, { json: { role: 'admin' } })).status, 200);
  assert.equal((await sealed(t, a, 'GET', '/api/v3/me')).status, 200);
  return a;
}
const yesFrom = async (t, a, what) => {
  const list = (await sealed(t, a, 'GET', '/api/v3/approvals')).body.approvals;
  const r = list.find((x) => x.what === what);
  assert.ok(r, `${what} is waiting on the phone`);
  assert.equal((await sealed(t, a, 'POST', '/api/v3/approvals/' + r.id, { yes: true, number: r.number })).status, 200);
  return r;
};

describe('1.0.2: a yes for signing in, by where you are', () => {
  test('a new server starts with it off: the passphrase alone signs in, even with an admin phone', async () => {
    const t = await house();
    await admin(t, "Declan's Pixel");
    assert.equal((await t.web.get('/api/v3/settings')).body.signInYes, 'off');
    const l = await t.web3().login('admin', PASS, ITER);
    assert.equal(l.status, 200);
    assert.equal(l.approve, undefined);
    assert.ok(l.body.sealed, 'straight in');
  });

  test('a server set up before 1.0.2 keeps it on, everywhere', async () => {
    const t = await house();
    delete t.state.settings.signInYes;
    await t.flush();
    const dir = t.dir;
    await stop(t);
    const t2 = await start({}, dir);
    assert.equal(t2.state.settings.signInYes, 'everywhere');
    await stop(t2);
  });

  test('turning it on: the passphrase, then a yes on an admin phone (the test); none yet: it says why', async () => {
    const t = await house();
    const none = await t.web.put('/api/v3/settings', { signInYes: 'away', confirm: await t.web.confirm() });
    assert.equal(none.status, 409);
    assert.equal(none.body.error, 'no-approvers');
    const a = await admin(t, "Declan's Pixel");
    // Without the passphrase again: no.
    assert.equal((await t.web.put('/api/v3/settings', { signInYes: 'away' })).status, 403);
    const first = await t.web.put('/api/v3/settings', { signInYes: 'away', confirm: await t.web.confirm() });
    assert.equal(first.status, 403);
    assert.equal(first.body.error, 'approve');
    await yesFrom(t, a, 'sign-in-yes');
    const st = await t.web.req('GET', '/api/v3/approve/' + first.body.approve.id);
    assert.equal(st.body.status, 'yes');
    assert.equal(st.body.by, "Declan's Pixel");
    const done = await t.web.put('/api/v3/settings', { signInYes: 'away', approved: first.body.approve.id });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.equal(done.body.signInYes, 'away');
    assert.equal((await t.web.put('/api/v3/settings', { signInYes: 'sometimes', confirm: await t.web.confirm() })).status, 400);
  });

  test('away from home only: at home straight in; from outside it waits for a phone; risky changes always wait', async () => {
    const t = await house();
    const a = await admin(t, "Declan's Pixel");
    t.state.settings.signInYes = 'away';
    const home = await t.web3({ ip: '192.168.1.50' }).login('admin', PASS, ITER);
    assert.equal(home.approve, undefined, 'at home: no yes');
    const away = await t.web3({ ip: '203.0.113.9' }).login('admin', PASS, ITER);
    assert.ok(away.approve, 'from outside: a yes');
    await yesFrom(t, a, 'sign-in');
    // A risky change at home still needs a yes.
    const key = await t.web.post('/api/v3/recovery', { confirm: await t.web.confirm() });
    assert.equal(key.status, 403);
    assert.equal(key.body.error, 'approve');
    // Everywhere: at home too.
    t.state.settings.signInYes = 'everywhere';
    assert.ok((await t.web3({ ip: '192.168.1.51' }).login('admin', PASS, ITER)).approve);
  });
});

describe('1.0.2: Test, and several admin phones', () => {
  test('Test asks the admin phones, changes nothing, and says which phone answered', async () => {
    const t = await house();
    const none = await t.web.post('/api/v3/approve/test', {});
    assert.equal(none.status, 409);
    const a = await admin(t, "Declan's Pixel");
    const b = await admin(t, "Sarah's iPhone");
    const before = (await t.web.get('/api/v3/settings')).body;
    const r = await t.web.post('/api/v3/approve/test', {});
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.approve.phones.sort(), ["Declan's Pixel", "Sarah's iPhone"]);
    // Both phones see the same request, with the same number.
    const la = (await sealed(t, a, 'GET', '/api/v3/approvals')).body.approvals;
    const lb = (await sealed(t, b, 'GET', '/api/v3/approvals')).body.approvals;
    assert.equal(la[0].id, lb[0].id);
    assert.equal(la[0].number, r.body.approve.number);
    assert.equal(la[0].what, 'test');
    // Sarah's phone answers first: that counts.
    assert.equal((await sealed(t, b, 'POST', '/api/v3/approvals/' + lb[0].id, { yes: true, number: lb[0].number })).status, 200);
    // Declan's phone, a moment later: told who answered, nothing changes.
    const late = await sealed(t, a, 'POST', '/api/v3/approvals/' + la[0].id, { yes: false });
    assert.equal(late.status, 409);
    assert.match(late.body.message, /already answered on Sarah's iPhone/);
    const st = await t.web.req('GET', '/api/v3/approve/' + r.body.approve.id);
    assert.equal(st.body.status, 'yes');
    assert.equal(st.body.by, "Sarah's iPhone");
    // A 1.0.2 phone asking for recent ones sees it answered, and by whom; an older phone's list is as before.
    const recent = (await sealed(t, a, 'GET', '/api/v3/approvals?recent=1')).body.approvals;
    assert.deepEqual(recent, [{ id: la[0].id, done: true, answer: 'yes', by: "Sarah's iPhone" }]);
    assert.deepEqual((await sealed(t, a, 'GET', '/api/v3/approvals')).body.approvals, []);
    const after = (await t.web.get('/api/v3/settings')).body;
    assert.equal(after.signInYes, before.signInYes, 'Test changed nothing');
  });

  test('two phones answering at the same moment: one counts, the other is told', async () => {
    const t = await house();
    const a = await admin(t, 'A');
    const b = await admin(t, 'B');
    const r = await t.web.post('/api/v3/approve/test', {});
    const { id, number } = (await sealed(t, a, 'GET', '/api/v3/approvals')).body.approvals[0];
    const [ya, nb] = await Promise.all([sealed(t, a, 'POST', '/api/v3/approvals/' + id, { yes: true, number }), sealed(t, b, 'POST', '/api/v3/approvals/' + id, { yes: false })]);
    assert.deepEqual([ya.status, nb.status].sort(), [200, 409]);
    const st = (await t.web.req('GET', '/api/v3/approve/' + r.body.approve.id)).body;
    assert.equal(st.status, ya.status === 200 ? 'yes' : 'no');
    assert.equal(st.by, ya.status === 200 ? 'A' : 'B');
  });

  test('a sign-in said yes to is used once', async () => {
    const t = await house();
    const a = await admin(t, 'A');
    t.state.settings.signInYes = 'everywhere';
    const w = t.web3();
    const l = await w.login('admin', PASS, ITER);
    await yesFrom(t, a, 'sign-in');
    assert.equal((await w.signInStatus()).body.status, 'yes');
    assert.equal((await w.get('/api/v3/phones')).status, 200);
  });
});
