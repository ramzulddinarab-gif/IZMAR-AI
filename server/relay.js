// Installed copies of ZENTRIX call Groq and Gemini through here, so the keys stay on the server.
// Vercel env: GROQ_API_KEY, GEMINI_API_KEY. Optional: RELAY_PER_MIN, RELAY_PER_DAY
const express = require("express");
const PER_MIN = Number(process.env.RELAY_PER_MIN || 40);
const PER_DAY = Number(process.env.RELAY_PER_DAY || 600);
const URLS = {
  groq: "https://api.groq.com/openai/v1/chat/completions",
  gemini: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions"
};
const MODELS = ["openai/gpt-oss-120b", "openai/gpt-oss-20b", "qwen/qwen3.8-27b", "groq/compound-mini", "gemini-3.8-flash"];
const VOICE = ["whisper-large-v3", "whisper-large-v3-turbo"];
const memory = new Map();

module.exports = function relay(app, { requireUser, dbHit }) {
  async function limit(req, res, next) {
    if (!req.user || !req.user.id) return res.status(401).json({ error: "Please sign in." }); // never an open relay
    const min = `relay-min:${Math.floor(Date.now() / 60000)}`;
    const day = `relay-day:${new Date().toISOString().slice(0, 10)}`;
    const count = async bucket => {
      if (process.env.SUPABASE_SERVICE_ROLE_KEY) {
        try { return await dbHit(req.user.id, bucket); } catch (e) { console.error("Relay limit:", e.message); }
      }
      const key = `${req.user.id}:${bucket}`;
      if (memory.size > 5000) memory.clear();
      memory.set(key, (memory.get(key) || 0) + 1);
      return memory.get(key);
    };
    if ((await count(min)) > PER_MIN || (await count(day)) > PER_DAY) {
      res.setHeader("Retry-After", "30");
      return res.status(429).json({ error: "Message limit reached. Please wait and try again." });
    }
    next();
  }

  async function forward(res, url, options) {
    try {
      const r = await fetch(url, { ...options, signal: AbortSignal.timeout(55000) });
      if (r.headers.get("retry-after")) res.setHeader("Retry-After", r.headers.get("retry-after"));
      res.status(r.status).type("application/json").send(await r.text());
    } catch (e) {
      console.error("Relay failed:", e.message);
      res.status(502).json({ error: "The AI service did not answer." });
    }
  }

  app.post("/api/relay/transcribe", requireUser, limit, express.raw({ type: "audio/wav", limit: "4mb" }), (req, res) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: "audio required" });
    const form = new FormData();
    form.append("file", new Blob([req.body], { type: "audio/wav" }), "command.wav");
    form.append("model", VOICE.includes(req.query.model) ? req.query.model : VOICE[0]);
    form.append("language", "en");
    form.append("temperature", "0");
    form.append("response_format", "verbose_json");
    form.append("prompt", String(req.query.prompt || "").slice(0, 700));
    return forward(res, "https://api.groq.com/openai/v1/audio/transcriptions",
      { method: "POST", headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY}` }, body: form });
  });

  app.post("/api/relay/:provider", requireUser, limit, (req, res) => {
    const url = URLS[req.params.provider];
    const body = req.body || {};
    if (!url || !MODELS.includes(body.model) || !Array.isArray(body.messages)) return res.status(400).json({ error: "bad request" });
    for (const k of ["max_tokens", "max_completion_tokens"]) if (body[k]) body[k] = Math.min(Number(body[k]) || 1500, 12000);
    delete body.stream;
    delete body.n;
    const key = req.params.provider === "gemini" ? process.env.GEMINI_API_KEY : process.env.GROQ_API_KEY;
    return forward(res, url, { method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  });
};
