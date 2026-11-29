// 0.20.1: Beta testing features for the household. Server settings has one switch: on, the
// household's `beta` row is true (a phone on 0.20.1 turns its own switch on and can't turn it off).
// It counts as on, and can't be turned off, while the household uses a custom tab or a shop besides
// Coles, Woolworths and Aldi (rows any version of the phone writes).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { house, addPhone, ent, rows, SHARE_PANTRY } from './helpers.mjs';

describe('0.20.1: Beta testing features on the server', () => {
  test('off to start with; turned on, the beta row goes to the phones; off again', async () => {
    const t = await house();
    const a = await addPhone(t, 'A');
    let r = await t.web.get('/api/v3/settings');
    assert.equal(r.body.beta, false);
    assert.equal(r.body.betaInUse, false);
    r = await t.web.put('/api/v3/settings', { beta: true });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.beta, true);
    assert.deepEqual(rows(t, "SELECT v FROM household_settings WHERE k = 'beta'"), [{ v: 'true' }]);
    t.settle();
    const got = (await a.serverFile(t.sid)).entries.find((x) => x.tbl === 'household_settings' && x.pk === 'beta');
    assert.equal(got?.row.v, 'true');
    r = await t.web.put('/api/v3/settings', { beta: false });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.beta, false);
    assert.deepEqual(rows(t, "SELECT v FROM household_settings WHERE k = 'beta'"), [{ v: 'false' }]);
    assert.equal((await t.web.put('/api/v3/settings', { beta: 'yes' })).status, 400);
  });

  test('a household already using a custom tab or another shop has it on, and it can’t be turned off', async () => {
    const t = await house();
    const a = await addPhone(t, 'A');
    const now = Date.now();
    await a.putOwn(
      a.file(
        [
          ent('household_settings', 'shop:coles', now, a.device, { k: 'shop:coles', v: JSON.stringify({ on: true }) }),
          ent('household_settings', 'shop:iga', now, a.device, { k: 'shop:iga', v: JSON.stringify({ on: false }) }),
        ],
        { shares: SHARE_PANTRY },
      ),
    );
    t.settle();
    // the three supermarkets, and a shop that's un-picked, aren't beta features
    assert.equal((await t.web.get('/api/v3/settings')).body.beta, false);
    await a.putOwn(a.file([ent('household_settings', 'tab:c1', now + 1, a.device, { k: 'tab:c1', v: 'true' })], { shares: SHARE_PANTRY }));
    t.settle();
    let r = await t.web.get('/api/v3/settings');
    assert.equal(r.body.beta, true);
    assert.equal(r.body.betaInUse, true);
    r = await t.web.put('/api/v3/settings', { beta: false });
    assert.equal(r.status, 409);
    assert.equal(r.body.error, 'beta-in-use');
    // the tab is deleted on a phone: now it can be
    await a.putOwn(a.file([ent('household_settings', 'tab:c1', now + 2, a.device, { k: 'tab:c1', v: 'false' })], { shares: SHARE_PANTRY }));
    t.settle();
    assert.equal((await t.web.get('/api/v3/settings')).body.beta, false);
    await a.putOwn(a.file([ent('household_settings', 'shop:iga', now + 3, a.device, { k: 'shop:iga', v: JSON.stringify({ on: true }) })], { shares: SHARE_PANTRY }));
    t.settle();
    assert.equal((await t.web.get('/api/v3/settings')).body.betaInUse, true);
  });
});
