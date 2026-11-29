// Envío de correos de MSJ (boletas y facturas). Usa la API de Gmail si están sus 4 secretos; si no, Resend.
//
// Gmail (recomendado si no tienes dominio propio: envía desde tu cuenta, a cualquier destinatario):
//   supabase secrets set GMAIL_CLIENT_ID=xxx.apps.googleusercontent.com GMAIL_CLIENT_SECRET=xxx \
//     GMAIL_REFRESH_TOKEN=1//xxx GMAIL_SENDER=tucorreo@gmail.com
//   Cómo obtenerlos: docs/correo-gmail.md (Google Cloud → API de Gmail → OAuth con el permiso gmail.send).
// Resend (alternativa): RESEND_API_KEY y COMPROBANTE_FROM con un dominio verificado en Resend.

export type Correo = { to: string; subject: string; html: string; text: string };

// Base64 de texto UTF-8 (por partes, para no desbordar la pila con correos grandes).
function base64Utf8(value: string) {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(binary);
}
const base64url = (value: string) => base64Utf8(value).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
// Partes en base64 de 76 caracteres por línea, como pide el formato MIME.
const mimeBody = (value: string) => base64Utf8(value).replace(/.{76}/g, "$&\r\n");
const header = (value: string) => `=?UTF-8?B?${base64Utf8(value)}?=`;
const cleanHeader = (value: string) => value.replace(/[\r\n]+/g, " ").trim();

function gmailConfig() {
  const clientId = Deno.env.get("GMAIL_CLIENT_ID") || "";
  const clientSecret = Deno.env.get("GMAIL_CLIENT_SECRET") || "";
  const refreshToken = Deno.env.get("GMAIL_REFRESH_TOKEN") || "";
  const sender = Deno.env.get("GMAIL_SENDER") || "";
  return { clientId, clientSecret, refreshToken, sender, ready: Boolean(clientId && clientSecret && refreshToken && sender) };
}

export function correoConfigurado() {
  return gmailConfig().ready || Boolean(Deno.env.get("RESEND_API_KEY"));
}

async function sendGmail(mail: Correo): Promise<{ ok: boolean; error?: string }> {
  const { clientId, clientSecret, refreshToken, sender } = gmailConfig();
  const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: "refresh_token" }),
  }).catch(() => null);
  const token = await tokenResponse?.json().catch(() => ({})) as Record<string, string> | undefined;
  if (!tokenResponse?.ok || !token?.access_token) {
    const expired = token?.error === "invalid_grant";
    return { ok: false, error: expired ? "el permiso de Gmail venció o se revocó: genera un nuevo GMAIL_REFRESH_TOKEN." : "no se pudo autorizar con Gmail." };
  }
  const boundary = `msj-${crypto.randomUUID()}`;
  const raw = [
    `From: ${header("MSJ Fashion Store")} <${cleanHeader(sender)}>`,
    `To: <${cleanHeader(mail.to)}>`,
    `Subject: ${header(cleanHeader(mail.subject))}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
    `--${boundary}`, "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "", mimeBody(mail.text),
    `--${boundary}`, "Content-Type: text/html; charset=UTF-8", "Content-Transfer-Encoding: base64", "", mimeBody(mail.html),
    `--${boundary}--`, "",
  ].join("\r\n");
  const sent = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST",
    headers: { Authorization: `Bearer ${token.access_token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ raw: base64url(raw) }),
  }).catch(() => null);
  if (!sent) return { ok: false, error: "no se pudo conectar con Gmail." };
  if (!sent.ok) {
    const detail = await sent.json().catch(() => ({})) as { error?: { message?: string } };
    return { ok: false, error: `Gmail rechazó el envío${detail.error?.message ? `: ${detail.error.message}` : "."}` };
  }
  return { ok: true };
}

async function sendResend(mail: Correo): Promise<{ ok: boolean; error?: string }> {
  const sent = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${Deno.env.get("RESEND_API_KEY")}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: Deno.env.get("COMPROBANTE_FROM") || "MSJ Fashion Store <onboarding@resend.dev>",
      to: [mail.to], subject: mail.subject, html: mail.html, text: mail.text,
    }),
  }).catch(() => null);
  if (!sent) return { ok: false, error: "no se pudo conectar con el servicio de correo." };
  if (!sent.ok) {
    const detail = await sent.json().catch(() => ({})) as { message?: string };
    return { ok: false, error: `el servicio de correo rechazó el envío${detail.message ? `: ${detail.message}` : "."}` };
  }
  return { ok: true };
}

export async function sendEmail(mail: Correo): Promise<{ ok: boolean; error?: string }> {
  if (gmailConfig().ready) return sendGmail(mail);
  if (Deno.env.get("RESEND_API_KEY")) return sendResend(mail);
  return { ok: false, error: "falta configurar el correo (Gmail o Resend)." };
}
