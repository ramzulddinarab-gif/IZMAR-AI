// What ZENTRIX says it can do. Set passed: true only after it works on your laptop.
const LIST = [
  { say: 'open and close apps and websites', passed: true },
  { say: 'remember things you tell me', passed: true },
  { say: 'create, rename, copy, move and delete files and folders', passed: false },
  { say: 'press keyboard shortcuts and run cmd commands', passed: false },
  { say: 'take screenshots and record the screen', passed: false },
  { say: 'play songs and mixes on YouTube', passed: false },
  { say: 'write and format Word documents', passed: false },
  { say: 'work on Excel data, formulas, sorting and charts', passed: false },
  { say: 'build PowerPoint slides', passed: false },
  { say: 'create Access databases', passed: false },
  { say: 'open a specific chat on WhatsApp or Instagram', passed: false },
  { say: 'make voice and video calls on WhatsApp and Instagram', passed: false },
  { say: 'turn the microphone or camera on or off in a call, end it, and enlarge the call window', passed: false },
  { say: 'read attached pictures', passed: false },
];
const join = (a) => a.map((x) => x.say).join('; ');
module.exports = () => {
  const ok = LIST.filter((x) => x.passed), testing = LIST.filter((x) => !x.passed);
  return `I can ${join(ok)}.` + (testing.length ? ` Still being tested: ${join(testing)}.` : '');
};
