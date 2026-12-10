/* ----------------------------------------------------------------------------
 * Outbound admin alerts (Worker cron, every 5 min) — DISABLED by default.
 * Turned on only when BOTH: reward_config.alerts.outbound.enabled = true (admin app) AND the channel's
 * secret exists (Telegram: TELEGRAM_BOT_TOKEN + chat id; SMS: SMS_PROVIDER + SMS_API_KEY + SMS_SENDER).
 * SMS adapters are written against the providers' public docs but were NOT exercised (no account / no credit).
 * -------------------------------------------------------------------------- */

export type OutboundItem = { id: number; kind: string; severity: number; title: string; body?: string | null };
export type SmsProvider = 'kavenegar' | 'ippanel' | 'smsir';

export function alertText(it: OutboundItem): string {
  const sev = it.severity >= 3 ? '🔴' : it.severity === 2 ? '🟠' : '⚪';
  return `${sev} زاویه پنهان — ${it.title}${it.body ? `\n${it.body}` : ''}`.slice(0, 600);
}

/** One SMS for a batch (cost: one message), newest first, trimmed to ~2 SMS pages of Persian text. */
export function smsText(items: OutboundItem[]): string {
  const head = items.length > 1 ? `زاویه پنهان: ${items.length} هشدار\n` : 'زاویه پنهان: ';
  return (head + items.slice(0, 4).map((i) => `• ${i.title}`).join('\n')).slice(0, 130);
}

export function normaliseIrMobile(v: string): string | null {
  const d = v.replace(/\s+/g, '');
  if (/^09\d{9}$/.test(d)) return d;
  if (/^\+989\d{9}$/.test(d)) return '0' + d.slice(3);
  return null;
}

/** Request for each provider (pure; unit-tested). */
export function smsRequest(provider: SmsProvider, apiKey: string, sender: string, to: string, text: string): { url: string; init: RequestInit } | null {
  const mobile = normaliseIrMobile(to);
  if (!mobile || !apiKey || !sender) return null;
  if (provider === 'kavenegar') {
    const q = new URLSearchParams({ receptor: mobile, sender, message: text });
    return { url: `https://api.kavenegar.com/v1/${encodeURIComponent(apiKey)}/sms/send.json`, init: { method: 'POST', body: q, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } } };
  }
  if (provider === 'ippanel') {
    return {
      url: 'https://api2.ippanel.com/api/v1/sms/send/webservice/single',
      init: { method: 'POST', headers: { apikey: apiKey, 'Content-Type': 'application/json' }, body: JSON.stringify({ recipient: [mobile], sender, message: text }) },
    };
  }
  if (provider === 'smsir') {
    return {
      url: 'https://api.sms.ir/v1/send/bulk',
      init: { method: 'POST', headers: { 'X-API-KEY': apiKey, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ lineNumber: Number(sender) || sender, messageText: text, mobiles: [mobile] }) },
    };
  }
  return null;
}

export function smsProvider(v: string | undefined): SmsProvider | null {
  return v === 'kavenegar' || v === 'ippanel' || v === 'smsir' ? v : null;
}
