// electron-builder needs "electron" under devDependencies; the version stays the same
const fs = require('fs');
for (const need of ['models', 'icon.ico']) if (!fs.existsSync(need)) { console.log('Missing: ' + need + (need === 'models' ? ' (run get-models.cmd first)' : '')); process.exit(1); }
const p = JSON.parse(fs.readFileSync('package.json', 'utf8'));
if (p.dependencies?.electron) { p.devDependencies = { ...p.devDependencies, electron: p.dependencies.electron }; delete p.dependencies.electron; }
p.main ||= 'main.js';
fs.writeFileSync('package.json', JSON.stringify(p, null, 2));
