// Envío de correos de MSJ (boletas y facturas), desde tu Gmail o con Resend. Se usa el primero que esté configurado:
//
// 1) Gmail con contraseña de aplicación (lo más simple, sin Google Cloud). Guía: docs/correo-gmail.md
//      supabase secrets set GMAIL_SENDER=tucorreo@gmail.com GMAIL_APP_PASSWORD=xxxxxxxxxxxxxxxx
// 2) API de Gmail con OAuth (necesita un proyecto de Google Cloud que permita configurar OAuth):
//      supabase secrets set GMAIL_SENDER=... GMAIL_CLIENT_ID=... GMAIL_CLIENT_SECRET=... GMAIL_REFRESH_TOKEN=...
// 3) Resend: RESEND_API_KEY y COMPROBANTE_FROM con un dominio verificado en Resend.

export type Correo = { to: string; subject: string; html: string; text: string };
type Resultado = { ok: boolean; error?: string };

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

// Correo completo (texto y HTML) en formato MIME, enviado como «MSJ Fashion Store <tu Gmail>».
function mimeMessage(sender: string, mail: Correo) {
  const boundary = `msj-${crypto.randomUUID()}`;
  return [
    `From: ${header("MSJ Fashion Store")} <${cleanHeader(sender)}>`,
    `To: <${cleanHeader(mail.to)}>`,
    `Subject: ${header(cleanHeader(mail.subject))}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${crypto.randomUUID()}@${cleanHeader(sender).split("@")[1] || "msj.local"}>`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
    `--${boundary}`, "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "", mimeBody(mail.text),
    `--${boundary}`, "Content-Type: text/html; charset=UTF-8", "Content-Transfer-Encoding: base64", "", mimeBody(mail.html),
    `--${boundary}--`, "",
  ].join("\r\n");
}

function config() {
  const env = (name: string) => (Deno.env.get(name) || "").trim();
  const sender = env("GMAIL_SENDER");
  const appPassword = env("GMAIL_APP_PASSWORD").replace(/\s+/g, ""); // Google la muestra en 4 grupos con espacios
  const oauth = { clientId: env("GMAIL_CLIENT_ID"), clientSecret: env("GMAIL_CLIENT_SECRET"), refreshToken: env("GMAIL_REFRESH_TOKEN") };
  return {
    sender, appPassword, oauth,
    smtp: Boolean(sender && appPassword),
    gmailApi: Boolean(sender && oauth.clientId && oauth.clientSecret && oauth.refreshToken),
    resend: Boolean(env("RESEND_API_KEY")),
  };
}

export function correoConfigurado() {
  const { smtp, gmailApi, resend } = config();
  return smtp || gmailApi || resend;
}

// ---------- 1) Gmail por SMTP seguro (smtp.gmail.com:465, TLS desde el inicio) ----------
async function sendSmtp(mail: Correo): Promise<Resultado> {
  const { sender, appPassword } = config();
  let conn: Deno.TlsConn;
  try {
    conn = await Deno.connectTls({ hostname: "smtp.gmail.com", port: 465 });
  } catch {
    return { ok: false, error: "no se pudo conectar con el servidor de Gmail." };
  }
  const encoder = new TextEncoder(), decoder = new TextDecoder();
  let pending = "";
  const writeAll = async (text: string) => {
    const data = encoder.encode(text);
    for (let offset = 0; offset < data.length;) offset += await conn.write(data.subarray(offset));
  };
  // Lee una respuesta completa (las de varias líneas usan «250-…» y terminan con «250 …»).
  const reply = async () => {
    const chunk = new Uint8Array(4096);
    while (true) {
      const lines = pending.split("\r\n");
      const last = lines.slice(0, -1).findIndex((line) => /^\d{3}(?: |$)/.test(line));
      if (last >= 0) {
        pending = lines.slice(last + 1).join("\r\n");
        return { code: Number(lines[last].slice(0, 3)), text: lines.slice(0, last + 1).join(" ").slice(0, 300) };
      }
      const read = await conn.read(chunk);
      if (read === null) throw new Error("Gmail cerró la conexión.");
      pending += decoder.decode(chunk.subarray(0, read));
    }
  };
  const step = async (line: string | null, expected: number[]) => {
    if (line !== null) await writeAll(`${line}\r\n`);
    const answer = await reply();
    if (!expected.includes(answer.code)) {
      if (answer.code === 535 || answer.code === 534) throw new Error("Gmail no aceptó la contraseña de aplicación: revisa GMAIL_SENDER y GMAIL_APP_PASSWORD.");
      throw new Error(`Gmail respondió ${answer.code}: ${answer.text}`);
    }
  };
  const session = (async () => {
    await step(null, [220]);
    await step("EHLO msj-fashion-store", [250]);
    await step("AUTH LOGIN", [334]);
    await step(btoa(sender), [334]);
    await step(btoa(appPassword), [235]);
    await step(`MAIL FROM:<${cleanHeader(sender)}>`, [250]);
    await step(`RCPT TO:<${cleanHeader(mail.to)}>`, [250, 251]);
    await step("DATA", [354]);
    // Una línea que empieza con «.» se duplica para no confundirla con el fin del mensaje.
    await step(`${mimeMessage(sender, mail).replace(/\r\n\./g, "\r\n..")}\r\n.`, [250]);
    await writeAll("QUIT\r\n").catch(() => {});
  })();
  let timer: number | undefined;
  const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("Gmail tardó demasiado en responder.")), 20000); });
  try {
    await Promise.race([session, timeout]);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: (error as Error).message };
  } finally {
    clearTimeout(timer);
    try { conn.close(); } catch { /* ya cerrada */ }
  }
}

// ---------- 2) API de Gmail con OAuth ----------
async function sendGmailApi(mail: Correo): Promise<Resultado> {
  const { sender, oauth } = config();
  const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: oauth.clientId, client_secret: oauth.clientSecret, refresh_token: oauth.refreshToken, grant_type: "refresh_token" }),
  }).catch(() => null);
  const token = await tokenResponse?.json().catch(() => ({})) as Record<string, string> | undefined;
  if (!tokenResponse?.ok || !token?.access_token) {
    const expired = token?.error === "invalid_grant";
    return { ok: false, error: expired ? "el permiso de Gmail venció o se revocó: genera un nuevo GMAIL_REFRESH_TOKEN." : "no se pudo autorizar con Gmail." };
  }
  const sent = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST",
    headers: { Authorization: `Bearer ${token.access_token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ raw: base64url(mimeMessage(sender, mail)) }),
  }).catch(() => null);
  if (!sent) return { ok: false, error: "no se pudo conectar con Gmail." };
  if (!sent.ok) {
    const detail = await sent.json().catch(() => ({})) as { error?: { message?: string } };
    return { ok: false, error: `Gmail rechazó el envío${detail.error?.message ? `: ${detail.error.message}` : "."}` };
  }
  return { ok: true };
}

// ---------- 3) Resend ----------
async function sendResend(mail: Correo): Promise<Resultado> {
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

export async function sendEmail(mail: Correo): Promise<Resultado> {
  const { smtp, gmailApi, resend } = config();
  if (smtp) return sendSmtp(mail);
  if (gmailApi) return sendGmailApi(mail);
  if (resend) return sendResend(mail);
  return { ok: false, error: "falta configurar el correo (Gmail o Resend)." };
}
