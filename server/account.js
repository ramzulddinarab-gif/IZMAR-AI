// Welcome email + email-change-with-code routes.
// Needs:  npm i nodemailer
// Env (backend only, e.g. Vercel project settings, never EXPO_PUBLIC_*):
//   SMTP_USER, SMTP_PASS            Gmail address + 16-char app password
//   SMTP_FROM_NAME                  optional, default "ZENTRIX AI"
//   SUPABASE_SECRET_KEY             Supabase secret / service_role key (used for the email change only)
//   EMAIL_CODE_SECRET               any long random string
//   APP_URL                         optional, default https://izmar-ai.vercel.app
const crypto = require("crypto");
const nodemailer = require("nodemailer");

const SB = () => process.env.SUPABASE_URL;
const APP_URL = () => process.env.APP_URL || "https://izmar-ai.vercel.app";
const SECRET_KEY = () => process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const CODE_SECRET = () => process.env.EMAIL_CODE_SECRET || SECRET_KEY();
const bearer = req => String(req.headers.authorization || "").replace(/^Bearer /i, "");
const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/* ---------- mail ---------- */
let transport = null;
function getTransport() {
  if (transport) return transport;
  if (!process.env.SMTP_USER || !process.env.SMTP_PASS) return null;
  const port = Number(process.env.SMTP_PORT || 465);
  transport = nodemailer.createTransport({
    host: process.env.SMTP_HOST || "smtp.gmail.com",
    port,
    secure: port === 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
  });
  return transport;
}

async function sendMail({ to, subject, html, text }) {
  const t = getTransport();
  if (!t) throw new Error("Email is not configured on the server");
  await t.sendMail({ from: `"${process.env.SMTP_FROM_NAME || "ZENTRIX AI"}" <${process.env.SMTP_USER}>`, to, subject, text, html });
}

function shell(title, inner) {
  return `<!doctype html><html><body style="margin:0;background:#050B16;padding:24px 12px;font-family:Segoe UI,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
<table role="presentation" width="100%" style="max-width:520px;background:#0D1A29;border:1px solid #16466A;border-radius:16px">
<tr><td style="padding:28px 28px 8px;text-align:center">
<div style="color:#E9F8FF;font-size:22px;font-weight:800;letter-spacing:2px">ZENTRIX <span style="color:#32B8FF">AI</span></div>
<div style="color:#55BFFF;font-size:9px;letter-spacing:1.4px;margin-top:4px">BEYOND INTELLIGENCE. BEYOND LIMITS.</div></td></tr>
<tr><td style="padding:12px 28px 28px;color:#CFE3F5;font-size:14px;line-height:22px">
<h2 style="color:#E9F8FF;font-size:18px;margin:16px 0 10px">${title}</h2>${inner}</td></tr>
</table>
<div style="color:#617D96;font-size:11px;margin-top:14px">Sent by ZENTRIX AI. Please do not reply to this email.</div>
</td></tr></table></body></html>`;
}

function welcomeEmail(email) {
  const url = APP_URL();
  const html = shell("Welcome aboard", `
<p>Your ZENTRIX AI account <b style="color:#E9F8FF">${esc(email)}</b> has been created. You can start chatting right away.</p>
<p style="margin:14px 0 6px;color:#E9F8FF"><b>What you can do</b></p>
<ul style="padding-left:18px;margin:0 0 14px">
<li>Ask questions, write, brainstorm and get help with code (with one-tap copy).</li>
<li>Attach PDFs, text files and images and ask about them.</li>
<li>Get live answers with web search and source links.</li>
<li>Ask for a document and download it as Word, PDF or text.</li>
<li>Listen to replies, and rate answers with Feedback.</li>
</ul>
<p style="margin:14px 0 6px;color:#E9F8FF"><b>Good to know</b></p>
<ul style="padding-left:18px;margin:0 0 18px">
<li>Your chats are saved to your account and sync across your devices.</li>
<li>Open the Profile button to see your details or change your email.</li>
<li>AI replies can be wrong, so verify anything important.</li>
<li>Forgot your password? Use "Forgot password?" on the sign-in page.</li>
</ul>
<p style="text-align:center;margin:22px 0 6px"><a href="${esc(url)}" style="background:#087FC2;color:#fff;text-decoration:none;font-weight:800;padding:12px 26px;border-radius:12px;display:inline-block">Open ZENTRIX AI</a></p>
<p style="color:#7893AB;font-size:12px;margin-top:18px">If you did not create this account, you can ignore this email or reset the password from the sign-in page.</p>`);
  const text = `Welcome to ZENTRIX AI!\n\nYour account ${email} has been created. Open the app: ${url}\n\nYou can chat, attach files, get web answers with sources, create downloadable documents, and see your details under Profile. AI replies can be wrong, so verify important information.\n\nIf you did not create this account, ignore this email.`;
  return { subject: "Welcome to ZENTRIX AI", html, text };
}

function codeEmail(code, newEmail) {
  const html = shell("Confirm your email change", `
<p>Someone asked to change the email on your ZENTRIX AI account to <b style="color:#E9F8FF">${esc(newEmail)}</b>. Enter this code in the app to confirm it was you:</p>
<p style="text-align:center;margin:20px 0"><span style="display:inline-block;background:#0B2540;border:1px solid #1D5A80;border-radius:12px;padding:12px 24px;color:#E9F8FF;font-size:30px;font-weight:800;letter-spacing:8px">${code}</span></p>
<p>The code expires in 10 minutes.</p>
<p style="color:#7893AB;font-size:12px">If this was not you, ignore this email and consider changing your password.</p>`);
  const text = `Your ZENTRIX AI email change code is ${code}. It expires in 10 minutes. It will change your email to ${newEmail}. If this was not you, ignore this email.`;
  return { subject: `Your ZENTRIX AI code: ${code}`, html, text };
}

/* ---------- supabase helpers ---------- */
const userHeaders = token => ({ apikey: process.env.SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${token}`, "Content-Type": "application/json" });
function adminHeaders() {
  const k = SECRET_KEY();
  const h = { apikey: k, "Content-Type": "application/json" };
  if (k.startsWith("eyJ")) h.Authorization = `Bearer ${k}`; // legacy JWT-style key; new sb_secret_ keys go in apikey only
  return h;
}

const sign = (payload, code) => crypto.createHmac("sha256", CODE_SECRET()).update(`${payload}.${code}`).digest("hex");
const mask = e => String(e).replace(/^(.).*(@.*)$/, "$1***$2");

module.exports = function registerAccountRoutes(app, { requireUser, guard }) {
  // sends the welcome email once per account (works for email sign-ups and Google sign-ups)
  app.post(["/welcome", "/api/welcome"], requireUser, guard, async (req, res) => {
    if (!req.user) return res.json({ sent: false });
    const token = bearer(req);
    let claimed = false;
    try {
      // claim the flag first so two tabs can never send two emails
      const claim = await fetch(`${SB()}/rest/v1/profiles?id=eq.${req.user.id}&welcomed=eq.false`, {
        method: "PATCH",
        headers: { ...userHeaders(token), Prefer: "return=representation" },
        body: JSON.stringify({ welcomed: true }),
        signal: AbortSignal.timeout(8000)
      });
      if (!claim.ok) throw new Error(`profiles returned ${claim.status}`);
      const rows = await claim.json();
      if (!Array.isArray(rows) || !rows.length) return res.json({ sent: false });
      claimed = true;
      await sendMail({ to: req.user.email, ...welcomeEmail(req.user.email) });
      res.json({ sent: true });
    } catch (e) {
      console.error("Welcome email failed:", e.message);
      if (claimed) {
        fetch(`${SB()}/rest/v1/profiles?id=eq.${req.user.id}`, {
          method: "PATCH", headers: userHeaders(token), body: JSON.stringify({ welcomed: false })
        }).catch(() => {});
      }
      res.status(500).json({ error: "Could not send the welcome email." });
    }
  });

  // step 1: send a 6-digit code to the CURRENT email
  app.post(["/email-change/start", "/api/email-change/start"], requireUser, guard, async (req, res) => {
    try {
      if (!req.user) return res.status(401).json({ error: "Please sign in." });
      if (!SECRET_KEY() || !CODE_SECRET()) return res.status(500).json({ error: "Email change is not set up on the server yet." });
      const providers = (req.user.app_metadata && req.user.app_metadata.providers) || [];
      if (providers.includes("google")) return res.status(400).json({ error: "Your email is managed by Google." });
      const newEmail = String((req.body || {}).newEmail || "").trim().toLowerCase();
      if (newEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail)) return res.status(400).json({ error: "Enter a valid email address." });
      if (newEmail === String(req.user.email).toLowerCase()) return res.status(400).json({ error: "That is already your email." });
      const code = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
      const payload = Buffer.from(JSON.stringify({ u: req.user.id, e: newEmail, x: Date.now() + 10 * 60 * 1000 })).toString("base64url");
      await sendMail({ to: req.user.email, ...codeEmail(code, newEmail) });
      res.json({ token: `${payload}.${sign(payload, code)}`, sentTo: mask(req.user.email) });
    } catch (e) {
      console.error("Email change start failed:", e.message);
      res.status(500).json({ error: "Could not send the code. Please try again." });
    }
  });

  // step 2: check the code, then change the email in Auth and in the profiles table
  app.post(["/email-change/confirm", "/api/email-change/confirm"], requireUser, guard, async (req, res) => {
    try {
      if (!req.user) return res.status(401).json({ error: "Please sign in." });
      const { token, code } = req.body || {};
      const [payload, sig] = String(token || "").split(".");
      if (!payload || !sig || !/^\d{6}$/.test(String(code || ""))) return res.status(400).json({ error: "Enter the 6-digit code." });
      let data;
      try { data = JSON.parse(Buffer.from(payload, "base64url").toString()); } catch (e) { return res.status(400).json({ error: "Invalid request. Start again." }); }
      if (data.u !== req.user.id) return res.status(403).json({ error: "This code belongs to a different account." });
      if (Date.now() > data.x) return res.status(400).json({ error: "That code has expired. Request a new one." });
      const a = Buffer.from(sig);
      const b = Buffer.from(sign(payload, String(code)));
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.status(400).json({ error: "Wrong code. Please check and try again." });

      const upd = await fetch(`${SB()}/auth/v1/admin/users/${req.user.id}`, {
        method: "PUT", headers: adminHeaders(), body: JSON.stringify({ email: data.e, email_confirm: true }), signal: AbortSignal.timeout(10000)
      });
      if (!upd.ok) {
        const body = await upd.json().catch(() => ({}));
        const taken = upd.status === 422 || body.error_code === "email_exists" || /already|registered/i.test(body.msg || body.message || "");
        console.error("Admin email update failed:", upd.status, body.msg || body.message || "");
        return res.status(taken ? 409 : 500).json({ error: taken ? "That email is already used by another account." : "Could not change the email. Please try again." });
      }
      await fetch(`${SB()}/rest/v1/profiles?id=eq.${req.user.id}`, {
        method: "PATCH", headers: { ...adminHeaders(), Prefer: "return=minimal" }, body: JSON.stringify({ email: data.e }), signal: AbortSignal.timeout(8000)
      }).catch(e => console.error("profiles email update failed:", e.message));
      res.json({ ok: true, email: data.e });
    } catch (e) {
      console.error("Email change confirm failed:", e.message);
      res.status(500).json({ error: "Could not change the email. Please try again." });
    }
  });
};
