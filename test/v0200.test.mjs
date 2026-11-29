// 0.20.0: what Restock 0.20.0 newly sends through the server arrives and is passed on: a shopping
// trip the household can see (a household_settings row 'trip:<list>'), and a price's online-only
// price beside its shelf price (prices.online_price).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { house, addPhone, ent, rows, SHARE_PANTRY } from './helpers.mjs';

describe('0.20.0: the shared shopping trip and online-only prices', () => {
  test('a trip row and a price with its online price are kept, and go to the other phone', async () => {
    const t = await house();
    const a = await addPhone(t, 'A');
    const b = await addPhone(t, 'B');
    const now = Date.now();
    const day = new Date(now).toISOString();
    const trip = { v: 1, by: a.device, name: 'Sam', section: 'pantry', chosen: ['woolworths', 'coles'], skip: [], at: 'woolworths', doneAt: [], gotAt: [], open: true, saved: now };
    await a.putOwn(
      a.file(
        [
          ent('household_settings', 'trip:pantry', now, a.device, { k: 'trip:pantry', v: JSON.stringify(trip) }),
          ent('products', 'p1', now, a.device, { id: 'p1', chain: 'woolworths', name: 'Coffee pods', created_at: 'x' }),
          ent('prices', `p1|${day}`, now, a.device, { product_id: 'p1', date: day, price: 8.5, is_special: 0, source: 'auto', online_price: 4.25 }),
        ],
        { shares: SHARE_PANTRY },
      ),
    );
    t.settle();
    assert.deepEqual(rows(t, "SELECT k FROM household_settings WHERE k LIKE 'trip:%'").map((r) => r.k), ['trip:pantry']);
    assert.deepEqual(rows(t, 'SELECT price, online_price FROM prices'), [{ price: 8.5, online_price: 4.25 }]);
    // The other phone gets both in the server's file.
    const got = (await b.serverFile(t.sid)).entries;
    const row = got.find((x) => x.tbl === 'household_settings' && x.pk === 'trip:pantry');
    assert.equal(JSON.parse(row.row.v).name, 'Sam');
    const price = got.find((x) => x.tbl === 'prices');
    assert.equal(price.row.price, 8.5);
    assert.equal(price.row.online_price, 4.25);
    // The trip ends: the row goes for everyone.
    await a.putOwn(a.file([ent('household_settings', 'trip:pantry', now + 1000, a.device, null)], { shares: SHARE_PANTRY }));
    t.settle();
    assert.deepEqual(rows(t, "SELECT k FROM household_settings WHERE k LIKE 'trip:%'"), []);
  });
});
