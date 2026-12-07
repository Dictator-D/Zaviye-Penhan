import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MYKET_BROWSER_UNAVAILABLE_TOAST_FA,
  MYKET_COIN_BUNDLES,
  initiateMyketBundlePurchase,
} from './myketBilling';
import {
  buildCloudSaveSnapshot,
  maskIranianMobile,
  mergeCloudSnapshotIntoPlayerState,
  normalizePhoneDigits,
  validateAccountPassword,
  validateIranianMobile,
} from './cloudAccount';
import { createInitialPlayerState } from '../logic/gameRules';

test('Myket coin bundles expose exact 4 real-money Toman SKUs and keys', () => {
  assert.equal(MYKET_COIN_BUNDLES.length, 4);
  assert.deepEqual(
    MYKET_COIN_BUNDLES.map((b) => [b.productKey, b.coins, b.priceToman, b.badge ?? null]),
    [
      ['coins_500', 500, 19000, null],
      ['coins_1500', 1500, 49000, 'محبوب'],
      ['coins_4000', 4000, 119000, 'پرفروش'],
      ['coins_10000', 10000, 249000, 'ارزشمند'],
    ]
  );
});

test('Myket billing returns clean Android-only notice in browser preview when unattached', async () => {
  const res = await initiateMyketBundlePurchase('coins_500', {
    nativeBridgeOverride: null,
    simulateSuccess: false,
  });
  assert.equal(res.status, 'unavailable_in_browser');
  if (res.status === 'unavailable_in_browser') {
    assert.equal(res.message, MYKET_BROWSER_UNAVAILABLE_TOAST_FA);
  }
});

test('Myket billing requires verified=true && purchased=true on native bridge', async () => {
  const unverified = await initiateMyketBundlePurchase('coins_1500', {
    nativeBridgeOverride: {
      purchaseProduct: async () => ({ purchased: true, verified: false }),
    },
  });
  assert.equal(unverified.status, 'failed');

  const verified = await initiateMyketBundlePurchase('coins_1500', {
    nativeBridgeOverride: {
      purchaseProduct: async (key) => ({
        purchased: true,
        verified: true,
        orderId: `MK-${key}`,
      }),
    },
  });
  assert.equal(verified.status, 'verified');
  if (verified.status === 'verified') {
    assert.equal(verified.mode, 'native');
    assert.equal(verified.bundle.coins, 1500);
  }
});

test('Myket billing supports Creator Test Panel simulated verified purchase', async () => {
  const sim = await initiateMyketBundlePurchase('coins_4000', {
    nativeBridgeOverride: null,
    simulateSuccess: true,
    simulatedDelayMs: 0,
  });
  assert.equal(sim.status, 'verified');
  if (sim.status === 'verified') {
    assert.equal(sim.mode, 'simulated');
    assert.equal(sim.bundle.coins, 4000);
  }
});

test('Iranian mobile normalization, validation, password check, and masking', () => {
  assert.equal(normalizePhoneDigits('۰۹۱۲-۳۴۵ ۶۷۸۹'), '09123456789');

  const valid = validateIranianMobile('۰۹۱۲۳۴۵۶۷۸۹');
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.phone, '09123456789');
  }

  assert.equal(validateIranianMobile('0912345678').ok, false);
  assert.equal(validateIranianMobile('08123456789').ok, false);
  assert.equal(validateIranianMobile('').ok, false);

  assert.equal(validateAccountPassword('12345').ok, false);
  assert.equal(validateAccountPassword('secret6').ok, true);

  assert.equal(maskIranianMobile('09123456789'), '۰۹۱۲***۶۷۸۹');
});

test('Cloud save snapshot includes full player progression and merges cleanly', () => {
  const base = createInitialPlayerState(1700000000000);
  base.coins = 770;
  base.xp = 420;
  base.hearts = 4;
  base.freeClueVouchers = 2;
  base.bonusWheelTickets = 1;
  base.activeCaseId = 3;
  base.accountLinkBonusClaimed = true;
  base.cases[1] = { ...base.cases[1], solved: true, stars: 3 };
  base.cases[2] = { ...base.cases[2], solved: true, stars: 2 };

  const snap = buildCloudSaveSnapshot(base, 1700000050000);
  assert.equal(snap.coins, 770);
  assert.equal(snap.xp, 420);
  assert.equal(snap.level, 2);
  assert.deepEqual(snap.solvedStages, [1, 2]);
  assert.deepEqual(snap.stars, { 1: 3, 2: 2 });
  assert.equal(snap.activeCaseId, 3);
  assert.equal(snap.hearts, 4);
  assert.equal(snap.freeClueVouchers, 2);
  assert.equal(snap.bonusWheelTickets, 1);
  assert.equal(snap.dailyChest.currentDay, 1);

  const freshGuest = createInitialPlayerState(1700000090000);
  const restored = mergeCloudSnapshotIntoPlayerState(freshGuest, snap);
  assert.equal(restored.coins, 770);
  assert.equal(restored.xp, 420);
  assert.equal(restored.activeCaseId, 3);
  assert.equal(restored.freeClueVouchers, 2);
  assert.equal(restored.bonusWheelTickets, 1);
  assert.equal(restored.cases[1].solved, true);
  assert.equal(restored.cases[2].stars, 2);
  assert.equal(restored.accountLinkBonusClaimed, true);
});
