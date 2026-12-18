/** Envoi du code de connexion via Resend (https://resend.com/docs/api-reference/emails/send-email). */
export async function sendLoginCode(env: Env, to: string, code: string): Promise<void> {
  const apiKey = (env as { RESEND_API_KEY?: string }).RESEND_API_KEY;
  if (!apiKey) {
    if (new URL(env.MCP_RESOURCE).hostname === "localhost") {
      console.log(`[dev] Code de connexion pour ${to} : ${code}`);
      return;
    }
    throw new Error("RESEND_API_KEY n'est pas configurée sur le Worker.");
  }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: env.MAIL_FROM,
      to: [to],
      subject: `${code} est ton code Finish it`,
      text: `Ton code de connexion Finish it : ${code}\n\nIl est valable 10 minutes. Si tu n'as rien demandé, ignore ce mail.`,
      html: `<div style="font-family:system-ui,sans-serif;max-width:420px;margin:auto;padding:24px">
<p style="font-size:16px">Ton code de connexion <strong>Finish it</strong> :</p>
<p style="font-size:32px;font-weight:700;letter-spacing:6px;margin:16px 0">${code}</p>
<p style="color:#77746c;font-size:14px">Il est valable 10 minutes. Si tu n'as rien demandé, ignore ce mail.</p></div>`,
    }),
  });
  if (!res.ok) {
    const body = await res.text();
    console.error("Resend", res.status, body);
    throw new Error(`Resend a refusé l'envoi (${res.status}).`);
  }
}
