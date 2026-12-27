// Splits a server.js that holds "=== FILE: name ===" blocks into real files
// Usage: node unpack.js "C:\path\to\server.js"
const fs = require('fs'), path = require('path');
const file = path.resolve(process.argv[2]), root = path.dirname(file);
const parts = fs.readFileSync(file, 'utf8').split(/^=== FILE: *(.+?) *===\s*$/m);
if (parts.length < 3) { console.log('Nothing to split.'); process.exit(); }
fs.copyFileSync(file, file + '.bak');
const put = (name, text) => { const full = path.resolve(root, name);
  if (!full.startsWith(root + path.sep) || (name === 'data.json' && fs.existsSync(full))) return;
  fs.mkdirSync(path.dirname(full), { recursive: true }); fs.writeFileSync(full, text.replace(/=== END ===[\s\S]*$/, '').trim() + '\n'); console.log('Wrote', name); };
put(path.basename(file), parts[0]);
for (let i = 1; i < parts.length; i += 2) put(parts[i], parts[i + 1]);
if (!fs.existsSync(path.join(root, 'package.json'))) put('package.json', JSON.stringify({ name: 'wedding', scripts: { start: 'node server.js' },
  dependencies: { express: '^4.21.0', 'body-parser': '^1.20.3', cors: '^2.8.5', 'fs-extra': '^11.2.0' } }, null, 2));
