/* ----------------------------------------------------------------------------
 * Admin alert e-mails (Worker cron, every 5 min) via Resend's free tier (https://resend.com/docs/api-reference/emails/send-email).
 * Sender onboarding@resend.dev (no domain): Resend only delivers it to the Resend account's own address
 * (hh09981960321@gmail.com). Batching / throttling / daily cap are decided in SQL (public.zp_srv_alerts_email).
 * Secret: RESEND_API_KEY (Worker secret, never in git). Unset = nothing is sent.
 * -------------------------------------------------------------------------- */

export type AlertItem = { id: number; at?: string; kind: string; severity: number; title: string; body?: string | null };

export const ALERT_FROM = 'Zaviye Penhan Alerts <onboarding@resend.dev>';
const KIND_FA: Record<string, string> = {
  purchase: 'خرید', purchase_failed: 'خرید ناموفق', flag: 'کاربر مشکوک', lock: 'قفل', gift_redeem: 'کد هدیه',
  signup: 'ثبت‌نام', error: 'خطای سرور', security: 'امنیتی',
};

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

const tehran = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Tehran', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
function at(v?: string): string {
  if (!v) return '';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? '' : tehran.format(d);
}

/** Subject + text + HTML for one batch (pure; unit-tested). */
export function alertEmail(items: AlertItem[], mode: 'digest' | 'urgent', unreadTotal?: number): { subject: string; text: string; html: string } {
  const hi = items.filter((i) => i.severity >= 3).length;
  const first = items[0];
  const subject = (items.length === 1
    ? `${mode === 'urgent' ? '🔴 ' : ''}زاویه پنهان: ${first.title}`
    : `${mode === 'urgent' ? '🔴 ' : ''}زاویه پنهان: ${items.length} هشدار${hi ? ` (${hi} مهم)` : ''}`).slice(0, 140);
  const counts = Object.entries(items.reduce<Record<string, number>>((m, i) => ((m[i.kind] = (m[i.kind] ?? 0) + 1), m), {}))
    .map(([k, n]) => `${KIND_FA[k] ?? k}: ${n}`).join(' · ');
  const lines = items.map((i) => `${i.severity >= 3 ? '[!] ' : ''}${at(i.at)} ${KIND_FA[i.kind] ?? i.kind} — ${i.title}${i.body ? ` | ${i.body}` : ''}`);
  const text = [counts, '', ...lines, '', unreadTotal != null ? `نخوانده در پنل: ${unreadTotal}` : '', 'جزئیات: اپ پنل مدیریت › اعلان‌ها'].join('\n');
  const rows = items.map((i) => `<tr><td style="padding:6px 8px;border-bottom:1px solid #eee;white-space:nowrap;color:#666;font-size:12px">${esc(at(i.at))}</td>`
    + `<td style="padding:6px 8px;border-bottom:1px solid #eee"><span style="font-size:11px;padding:1px 6px;border-radius:8px;background:${i.severity >= 3 ? '#fde2e4' : i.severity === 2 ? '#fff3cd' : '#eef'}">${esc(KIND_FA[i.kind] ?? i.kind)}</span> `
    + `<b>${esc(i.title)}</b>${i.body ? `<div style="color:#555;font-size:13px">${esc(i.body)}</div>` : ''}</td></tr>`).join('');
  const html = `<div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;max-width:640px">`
    + `<h3 style="margin:0 0 6px">زاویه پنهان — ${mode === 'urgent' ? 'هشدار فوری' : 'خلاصه هشدارها'}</h3>`
    + `<div style="color:#555;font-size:13px;margin-bottom:8px">${esc(counts)}</div>`
    + `<table style="border-collapse:collapse;width:100%">${rows}</table>`
    + `<p style="color:#777;font-size:12px">${unreadTotal != null ? `نخوانده در پنل: ${unreadTotal} · ` : ''}جزئیات در اپ پنل مدیریت › اعلان‌ها</p></div>`;
  return { subject, text, html };
}

export async function sendResend(apiKey: string, to: string, mail: { subject: string; text: string; html: string }, fetcher: typeof fetch = fetch): Promise<{ ok: boolean; status: number }> {
  try {
    const res = await fetcher('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: ALERT_FROM, to: [to], subject: mail.subject, text: mail.text, html: mail.html }),
    });
    return { ok: res.ok, status: res.status };
  } catch {
    return { ok: false, status: 0 };
  }
}
