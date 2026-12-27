// Uses your own key files if this laptop has them; otherwise goes through your server with the user's sign-in
const fs = require('fs'), os = require('os'), path = require('path');
const SITE = 'https://izmar-ai.vercel.app';
const URLS = { groq: 'https://api.groq.com/openai/v1/chat/completions', gemini: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions' };
const ownKey = (p = 'groq') => { try { return fs.readFileSync(path.join(os.homedir(), `zentrix-${p}-key.txt`), 'utf8').trim(); } catch { return ''; } };
let getWindow = null;
// The signed-in ZENTRIX window keeps this token fresh
const token = async () => {
  try {
    return await getWindow().webContents.executeJavaScript(`(() => { const k = Object.keys(localStorage).find((k) => /^sb-.*-auth-token$/.test(k));
      return (k && JSON.parse(localStorage.getItem(k)).access_token) || ''; })()`);
  } catch { return ''; }
};
async function server(route, type, body, signal) {
  return fetch(SITE + route, { method: 'POST', headers: { Authorization: 'Bearer ' + await token(), 'Content-Type': type }, body, signal });
}
const ai = (provider, body, signal) => {
  const key = ownKey(provider);
  return key ? fetch(URLS[provider], { method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, body, signal })
    : server('/api/relay/' + provider, 'application/json', body, signal);
};
module.exports = { ai, server, token, ownKey, setWindow: (get) => { getWindow = get; } };
