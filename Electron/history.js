// Chat history: answers the history button in panel.html
const { app } = require('electron');

module.exports = function history(handle) {
  app.on('web-contents-created', (event, wc) => {
    wc.on('console-message', (e, level, message) => {
      const text = String(e.message ?? message ?? '');
      if (!text.startsWith('ZXH|')) return;
      // Only the app's own local pages may manage history, never a website
      if (!wc.getURL().startsWith('file:')) return;
      const data = handle(JSON.parse(text.slice(4)));
      if (data) wc.executeJavaScript(`window.zxShow(${JSON.stringify(data)})`).catch((x) => console.log(x.message));
    });
  });
};
