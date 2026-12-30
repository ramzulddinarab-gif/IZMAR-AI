// Run once in your project folder: node update-panel.js
const fs = require('fs');
const original = fs.readFileSync('panel.html', 'utf8');
if (original.includes('// tick-to-save')) { console.log('panel.html is already updated.'); process.exit(); }
let page = original.replace(/\r\n/g, '\n');
const swap = (find, make) => {
  if (!page.includes(find)) { console.log('Could not find this, so nothing was changed:', find); process.exit(1); }
  page = page.replace(find, () => make);
};
// The pencil turns into a tick while renaming
swap('name.onclick = name.onkeydown = null; name.replaceChildren(input); input.focus(); input.select();',
  `name.onclick = name.onkeydown = null; name.replaceChildren(input); input.focus(); input.select();
        edit.textContent = '✓'; edit.title = 'Save name'; // tick-to-save
        edit.onclick = () => ask_({ do: 'rename', id: c.id, title: input.value });`);
// Folder names with spaces become one whole link
swap(String.raw`[A-Za-z0-9]{1,5}(?!\w)|[\w-]+))/)`, String.raw`[A-Za-z0-9]{1,5}(?!\w)|[^\\<>:"|?*\n]+?(?=\n|$)|[\w-]+))/)`);
fs.writeFileSync('panel.before-v10.html', original);
fs.writeFileSync('panel.html', page);
console.log('Panel updated. Your old one is saved as panel.before-v10.html');
