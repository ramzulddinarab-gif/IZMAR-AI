// Run once in your project folder: node add-lens.js
const fs = require('fs');
const main = fs.readFileSync('main.js', 'utf8');
if (main.includes("require('./lens')")) { console.log('Lens is already added.'); process.exit(); }
const line = /^([ \t]*)const setListening = startAssistant\(.*$/m;
if (!line.test(main)) { console.log("Nothing changed. Add this line yourself inside app.whenReady in main.js:  require('./lens')();"); process.exit(1); }
fs.writeFileSync('main.before-lens.js', main);
fs.writeFileSync('main.js', main.replace(line, (all, indent) => `${all}\n${indent}require('./lens')();`));
console.log('Lens added. Your old file is saved as main.before-lens.js');
