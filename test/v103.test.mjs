// 1.0.3: "Is this you?" asks for the number the page shows, typed on the phone: a tap alone can't
// say yes. A wrong number gets two more tries, then it's blocked as No; No needs no number. A 1.0.3
// phone isn't sent the number (it has to come from the page).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { house, addPhone, core, PASS, ITER } from './helpers.mjs';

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
async function withAdmin() {
  const t = await house();
  const a = await addPhone(t, "Declan's Pixel");
  a.headers['X-Restock-App'] = '1.0.3';
  assert.equal((await t.web.req('PATCH', '/api/v3/phones/' + a.device, { json: { role: 'admin' } })).status, 200);
  assert.equal((await sealed(t, a, 'GET', '/api/v3/me')).status, 200);
  t.state.settings.signInYes = 'everywhere';
  return { t, a };
}

describe('1.0.3: type the number', () => {
  test('a 1.0.3 phone is not sent the number; yes needs the one the page shows', async () => {
    const { t, a } = await withAdmin();
    const w = t.web3();
    const l = await w.login('admin', PASS, ITER);
    const shown = l.approve.number;
    const list = (await sealed(t, a, 'GET', '/api/v3/approvals?recent=1&typed=1')).body.approvals;
    assert.equal(list.length, 1);
    assert.equal(list[0].number, undefined, 'the number only comes from the page');
    // A tap with no number: turned away (an older Restock), in words.
    const bare = await sealed(t, a, 'POST', '/api/v3/approvals/' + list[0].id, { yes: true });
    assert.equal(bare.status, 400);
    assert.match(bare.body.message, /1\.0\.3/);
    // The right number: in.
    assert.equal((await sealed(t, a, 'POST', '/api/v3/approvals/' + list[0].id, { yes: true, number: shown })).status, 200);
    assert.equal((await w.signInStatus()).body.status, 'yes');
  });

  test('a wrong number: two more tries, then blocked as No (the sign-in signed out)', async () => {
    const { t, a } = await withAdmin();
    const w = t.web3();
    const l = await w.login('admin', PASS, ITER);
    const wrong = l.approve.number === '42' ? '43' : '42';
    const id = (await sealed(t, a, 'GET', '/api/v3/approvals?recent=1&typed=1')).body.approvals[0].id;
    const one = await sealed(t, a, 'POST', '/api/v3/approvals/' + id, { yes: true, number: wrong });
    assert.equal(one.status, 400);
    assert.equal(one.body.error, 'wrong-number');
    assert.match(one.body.message, /Try again/);
    assert.equal((await w.signInStatus()).body.status, 'waiting', 'still waiting after a wrong number');
    const two = await sealed(t, a, 'POST', '/api/v3/approvals/' + id, { yes: true, number: wrong });
    assert.match(two.body.message, /One more try/);
    const three = await sealed(t, a, 'POST', '/api/v3/approvals/' + id, { yes: true, number: wrong });
    assert.equal(three.status, 200);
    const st = await w.signInStatus();
    assert.equal(st.status, 401, 'blocked: the sign-in is signed out, as with No');
    // And the right number after that: already answered.
    assert.equal((await sealed(t, a, 'POST', '/api/v3/approvals/' + id, { yes: true, number: l.approve.number })).status, 409);
  });

  test('No needs no number; nonsense in place of a number is turned away', async () => {
    const { t, a } = await withAdmin();
    const w = t.web3();
    await w.login('admin', PASS, ITER);
    const id = (await sealed(t, a, 'GET', '/api/v3/approvals?recent=1&typed=1')).body.approvals[0].id;
    assert.equal((await sealed(t, a, 'POST', '/api/v3/approvals/' + id, { yes: true, number: 'forty-two' })).status, 400);
    assert.equal((await sealed(t, a, 'POST', '/api/v3/approvals/' + id, { yes: false })).status, 200);
  });
});
