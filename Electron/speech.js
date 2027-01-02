const path = require('path');
const fs = require('fs');
const os = require('os');

// Your Groq key lives outside the project, so it never reaches GitHub or the installer
const KEY_FILE = path.join(os.homedir(), 'zentrix-groq-key.txt');

let vocabulary = '';
async function online(samples) {
  const key = fs.existsSync(KEY_FILE) && fs.readFileSync(KEY_FILE, 'utf8').trim();
  const wav = Buffer.alloc(44 + samples.length * 2);
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + samples.length * 2, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(16000, 24); wav.writeUInt32LE(32000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write('data', 36); wav.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((v, i) => wav.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), 44 + i * 2));
  const form = new FormData();
  form.append('file', new Blob([wav], { type: 'audio/wav' }), 'command.wav');
  form.append('model', 'whisper-large-v3');
  form.append('language', 'en');
  form.append('temperature', '0');
  form.append('response_format', 'verbose_json');
  form.append('prompt', ('Hi Zentrix. Increase the volume by 20%. Close Notepad. Search instagram.com in Chrome. Leave. Chama manager database. Open Claude AI. Ramzulddin profile. Open VS Code, close Chrome, turn on Bluetooth, turn off Wi-Fi. ' + vocabulary).slice(0, 700));
  let res;
  for (const model of ['whisper-large-v3', 'whisper-large-v3-turbo']) { // the second has its own limit
  form.set('model', model);
  res = key ? await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
    method: 'POST', headers: { Authorization: 'Bearer ' + key }, body: form, signal: AbortSignal.timeout(45000),
  }) : await require('./cloud').server('/api/relay/transcribe?' + new URLSearchParams({ model, prompt: form.get('prompt') }), 'audio/wav', wav, AbortSignal.timeout(45000));
  if (res.status !== 429) break;
  }
  if (!res.ok) throw new Error('Groq ' + res.status);
  // Drop the parts Whisper itself thinks are not speech (stops invented "thank you")
  const data = await res.json();
  return (data.segments || []).filter((x) => !(x.no_speech_prob > 0.6)).map((x) => x.text).join('').trim();
}
const sherpa = require('sherpa-onnx-node');

module.exports = function createSpeech(dir) {
  const k = path.join(dir, 'sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01');
  const w = path.join(dir, 'sherpa-onnx-whisper-tiny.en');
  const part = (n) => path.join(k, `${n}-epoch-12-avg-2-chunk-16-left-64.int8.onnx`);
  const kws = new sherpa.KeywordSpotter({
    featConfig: { sampleRate: 16000, featureDim: 80 },
    modelConfig: {
      transducer: { encoder: part('encoder'), decoder: part('decoder'), joiner: part('joiner') },
      tokens: path.join(k, 'tokens.txt'), numThreads: 1,
    },
    keywordsFile: path.join(__dirname.replace('app.asar', 'app.asar.unpacked'), 'keywords.txt'),
    keywordsScore: 3.0,
    keywordsThreshold: 0.05, // lower = hears you more easily, but more false alarms
  });
  const asr = new sherpa.OfflineRecognizer({
    featConfig: { sampleRate: 16000, featureDim: 80 },
    modelConfig: {
      whisper: { encoder: path.join(w, 'tiny.en-encoder.int8.onnx'), decoder: path.join(w, 'tiny.en-decoder.int8.onnx') },
      tokens: path.join(w, 'tiny.en-tokens.txt'), numThreads: 2,
    },
  });
  let stream = kws.createStream();
  return (module.exports.current = { // shared with the screen lens
    setVocabulary(names) { vocabulary = names.filter((n) => n.length < 25 && !/uninstall|help|readme/i.test(n)).join(', '); },
    heardWakeWord(samples) {
      stream.acceptWaveform({ sampleRate: 16000, samples });
      let hit = false;
      while (kws.isReady(stream)) {
        kws.decode(stream);
        if (kws.getResult(stream).keyword) { hit = true; kws.reset(stream); }
      }
      return hit;
    },
    async transcribe(samples, useOnline) {
      if (useOnline) {
        try {
          const text = await online(samples);
          if (text !== null) return text;
        } catch (e) { console.log('Online transcription failed, using offline:', e.message); }
      }
      const s = asr.createStream();
      s.acceptWaveform({ sampleRate: 16000, samples });
      await asr.decodeAsync(s);
      return asr.getResult(s).text.trim();
    },
  });
};
