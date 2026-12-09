import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import {
  FRESH_WINDOW_MS,
  botReplyFor,
  channelChatId,
  checkFreshHeaders,
  constantTimeEqual,
  deriveWebhookSecret,
  generateGiftCode,
  isChannelMemberStatus,
  normaliseGiftCode,
  parseMyketPurchase,
  parseStartCode,
  validBotUsername,
  validChannelUsername,
  verifyMyketSignature,
} from './rewards';

const subtle = webcrypto.subtle as unknown as SubtleCrypto;

function b64(bytes: ArrayBuffer): string {
  return Buffer.from(new Uint8Array(bytes)).toString('base64');
}

async function makeKeyPair() {
  const pair = (await subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 1024, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-1' },
    true,
    ['sign', 'verify']
  )) as CryptoKeyPair;
  const spki = await subtle.exportKey('spki', pair.publicKey);
  return { pair, pub: b64(spki as ArrayBuffer) };
}

const purchaseJson = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    orderId: 'ORD-1',
    packageName: 'ir.zaviyepenhan.game',
    productId: 'coins_500',
    purchaseTime: 1765000000000,
    purchaseState: 0,
    developerPayload: 'p',
    purchaseToken: 'tok-abc',
    ...over,
  });

test('freshness: timestamp window and nonce format', () => {
  const now = 1_800_000_000_000;
  assert.deepEqual(checkFreshHeaders(String(now), 'abcdefgh12345678', now), { ok: true, nonce: 'abcdefgh12345678' });
  assert.equal(checkFreshHeaders(String(now - FRESH_WINDOW_MS - 1), 'abcdefgh12345678', now).ok, false);
  assert.equal(checkFreshHeaders(String(now + FRESH_WINDOW_MS + 1), 'abcdefgh12345678', now).ok, false);
  assert.equal(checkFreshHeaders(null, 'abcdefgh12345678', now).ok, false);
  assert.deepEqual(checkFreshHeaders(String(now), 'short', now), { ok: false, error: 'bad_nonce' });
  assert.deepEqual(checkFreshHeaders(String(now), 'has space in it 123', now), { ok: false, error: 'bad_nonce' });
});

test('gift code normalisation matches SQL (Persian digits, separators, case)', () => {
  assert.equal(normaliseGiftCode('zp-۱۲۳۴-abcd'), 'ZP1234ABCD');
  assert.equal(normaliseGiftCode(' Zp 7kq4 '), 'ZP7KQ4');
  assert.equal(normaliseGiftCode('٠١٢'), '012');
  assert.equal(normaliseGiftCode(''), '');
});

test('generated gift codes are 14 unambiguous chars and never look like a 6-char invite code', () => {
  const code = generateGiftCode(new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 250]));
  assert.match(code, /^ZP-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.equal(normaliseGiftCode(code).length, 14);
  assert.doesNotMatch(code, /[01IOL]/);
});

test('myket purchase payload checks', () => {
  assert.equal(parseMyketPurchase(purchaseJson(), 'coins_500').ok, true);
  assert.deepEqual(parseMyketPurchase(purchaseJson(), 'coins_1500'), { ok: false, error: 'wrong_sku' });
  assert.deepEqual(parseMyketPurchase(purchaseJson({ packageName: 'evil.app' }), 'coins_500'), { ok: false, error: 'wrong_package' });
  assert.deepEqual(parseMyketPurchase(purchaseJson({ purchaseState: 1 }), 'coins_500'), { ok: false, error: 'not_purchased' });
  assert.deepEqual(parseMyketPurchase(purchaseJson({ purchaseToken: '' }), 'coins_500'), { ok: false, error: 'bad_token' });
  assert.deepEqual(parseMyketPurchase('{nope', 'coins_500'), { ok: false, error: 'bad_payload' });
  assert.deepEqual(parseMyketPurchase(purchaseJson({ productId: 'coins_999999' }), 'coins_999999'), { ok: false, error: 'wrong_sku' });
});

test('myket RSA SHA1 signature: valid passes, tampered payload / other key / garbage fail', async () => {
  const { pair, pub } = await makeKeyPair();
  const other = await makeKeyPair();
  const data = purchaseJson();
  const sig = b64(await subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(data)));
  assert.equal(await verifyMyketSignature(pub, data, sig, subtle), true);
  assert.equal(await verifyMyketSignature(pub, purchaseJson({ productId: 'coins_10000' }), sig, subtle), false);
  assert.equal(await verifyMyketSignature(other.pub, data, sig, subtle), false);
  assert.equal(await verifyMyketSignature(pub, data, 'not-base64!!', subtle), false);
  assert.equal(await verifyMyketSignature('', data, sig, subtle), false);
  assert.equal(await verifyMyketSignature('MIIBnotakey', data, sig, subtle), false);
});

test('telegram /start code parsing', () => {
  const code = 'zp' + 'a'.repeat(24);
  assert.equal(parseStartCode(`/start ${code}`), code);
  assert.equal(parseStartCode(`/start@ZaviyeBot ${code}`), code);
  assert.equal(parseStartCode('/start'), null);
  assert.equal(parseStartCode('/start zpNOTHEX'), null);
  assert.equal(parseStartCode(`/start ${code} extra`), null);
  assert.equal(parseStartCode(42), null);
});

test('channel membership statuses', () => {
  assert.equal(isChannelMemberStatus({ status: 'member' }), true);
  assert.equal(isChannelMemberStatus({ status: 'administrator' }), true);
  assert.equal(isChannelMemberStatus({ status: 'creator' }), true);
  assert.equal(isChannelMemberStatus({ status: 'restricted', is_member: true }), true);
  assert.equal(isChannelMemberStatus({ status: 'restricted', is_member: false }), false);
  assert.equal(isChannelMemberStatus({ status: 'left' }), false);
  assert.equal(isChannelMemberStatus({ status: 'kicked' }), false);
  assert.equal(isChannelMemberStatus(null), false);
});

test('channel / bot usernames and chat ids', () => {
  assert.equal(channelChatId('@zaviye_news'), '@zaviye_news');
  assert.equal(channelChatId('https://t.me/zaviye_news'), '@zaviye_news');
  assert.equal(channelChatId('-1001234567890'), '-1001234567890');
  assert.equal(validChannelUsername('zaviye_news'), true);
  assert.equal(validChannelUsername('a b'), false);
  assert.equal(validBotUsername('ZaviyePenhanBot'), true);
  assert.equal(validBotUsername('zaviye_penhan'), false);
});

test('webhook secret is stable, token-specific and Telegram-safe', async () => {
  const a = await deriveWebhookSecret('123:ABC', subtle);
  const b = await deriveWebhookSecret('123:ABC', subtle);
  const c = await deriveWebhookSecret('123:XYZ', subtle);
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.match(a, /^[0-9a-f]{48}$/);
  assert.equal(constantTimeEqual(a, b), true);
  assert.equal(constantTimeEqual(a, c), false);
  assert.equal(constantTimeEqual(a, a.slice(1)), false);
});

test('bot replies map server results', () => {
  assert.match(botReplyFor({ ok: true }), /وصل شد/);
  assert.match(botReplyFor({ ok: false, error: 'invalid_code' }), /معتبر نیست/);
  assert.match(botReplyFor({ ok: false, error: 'tg_already_used' }), /حساب دیگری/);
  assert.match(botReplyFor(null), /دوباره/);
});
