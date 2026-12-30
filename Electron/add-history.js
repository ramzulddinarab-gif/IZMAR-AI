// Run once in your project folder: node add-history.js
const fs = require('fs');
const original = fs.readFileSync('panel.html', 'utf8');
if (original.includes('id="history"')) { console.log('History is already in panel.html.'); process.exit(); }
let page = original.replace(/\r\n/g, '\n');
const add = (find, make) => {
  if (!page.includes(find)) { console.log('Could not find this line, so nothing was changed:', find); process.exit(1); }
  page = page.replace(find, () => make);
};

add('  .copy{display:block;', `  #history{display:none;flex:1;overflow-y:auto;padding:12px;flex-direction:column;gap:8px}
  #p.past #history{display:flex} #p.past #log,#p.past footer{display:none}
  .chat{display:flex;gap:6px;align-items:center;padding:8px 10px;border-radius:12px;background:#0d1a29;border:1px solid #16466a}
  .chat.now{border-color:#32b8ff}
  .name{flex:1;min-width:0;cursor:pointer}
  .name b{display:block;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
  .name small{color:#7893ab}
  .name input{width:100%;background:#030a14;color:#e5f3ff;border:1px solid #32b8ff;border-radius:6px;padding:4px;font:inherit}
  .copy{display:block;`);

add('<button id="min" aria-label="Minimize">', '<button id="past" aria-label="Chat history" title="Chat history"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-3px"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/></svg></button> <button id="min" aria-label="Minimize">');

add('  <div id="grip"', '  <div id="history"></div>\n  <div id="grip"');

add('  let held = null;', `  // Chat history. Switching waits until the current request is finished
  const HINT = log.firstElementChild.cloneNode(true);
  const ask_ = (m) => console.log('ZXH|' + JSON.stringify(m));
  const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
  $('past').onclick = () => {
    if ($('p').classList.contains('past')) return $('p').classList.remove('past');
    if (!busy) ask_({ do: 'list' });
  };
  window.zxShow = (data) => {
    if (busy) return;
    if (data.messages) {
      $('p').classList.remove('past');
      log.replaceChildren();
      for (const m of data.messages) {
        const d = add(m.role === 'user' ? 'you' : 'ai', m.content);
        if (m.role !== 'user') link(d, m.content);
        copyable(d, m.content);
      }
      if (!data.messages.length) log.append(HINT.cloneNode(true));
      log.scrollTop = log.scrollHeight;
      return box.focus();
    }
    $('p').classList.add('past');
    const fresh = make('button', '', '+ New chat');
    fresh.onclick = () => ask_({ do: 'new' });
    $('history').replaceChildren(fresh, ...data.list.map((c) => {
      const row = make('div', c.current ? 'chat now' : 'chat'), name = make('div', 'name');
      name.tabIndex = 0;
      name.append(make('b', '', c.title), make('small', '', c.when));
      name.onclick = () => ask_({ do: 'open', id: c.id });
      name.onkeydown = (e) => { if (e.key === 'Enter') name.click(); };
      const edit = make('button', '', '✎'), drop = make('button', '', '🗑');
      edit.title = 'Rename'; drop.title = 'Delete';
      edit.onclick = () => {
        const input = make('input'); input.value = c.title; input.maxLength = 60;
        name.onclick = name.onkeydown = null; name.replaceChildren(input); input.focus(); input.select();
        input.onkeydown = (e) => {
          e.stopPropagation();
          if (e.key === 'Enter') ask_({ do: 'rename', id: c.id, title: input.value });
          if (e.key === 'Escape') ask_({ do: 'list' });
        };
      };
      drop.onclick = () => { if (drop.textContent === 'Sure?') ask_({ do: 'delete', id: c.id }); else drop.textContent = 'Sure?'; };
      row.append(name, edit, drop);
      return row;
    }));
  };
  let held = null;`);

add('busy = true; box.value = \'\';', '$(\'p\').classList.remove(\'past\'); busy = true; box.value = \'\';');

fs.writeFileSync('panel.before-history.html', original);
fs.writeFileSync('panel.html', page);
console.log('History button added. Your old panel is saved as panel.before-history.html');
