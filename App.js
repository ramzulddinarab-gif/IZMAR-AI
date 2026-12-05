import React, { useEffect, useRef, useState } from "react";
import {
  SafeAreaView, View, Text, TextInput, TouchableOpacity, FlatList, Image,
  StyleSheet, KeyboardAvoidingView, Platform, ActivityIndicator, useWindowDimensions, Linking
} from "react-native";
import * as Speech from "expo-speech";
import * as Clipboard from "expo-clipboard";
import { Copy, Check, Volume2, VolumeX, Square, Plus, History, Mic, SendHorizontal, X, Paperclip } from "lucide-react-native";
import * as DocumentPicker from "expo-document-picker";
import AsyncStorage from "@react-native-async-storage/async-storage";

// Browser on this PC: localhost works. For a phone, use your PC's LAN IP, e.g. http://192.168.1.20:3000
const API_URL =
  Platform.OS === "web" &&
  window.location.hostname === "localhost"
    ? "http://localhost:3000"
    : "https://izmar-ai.vercel.app";
const STORAGE_KEY = "zentrix_chats_v1";
const ACCESS_KEY = process.env.EXPO_PUBLIC_ACCESS_KEY || "";
const TEXT_EXT = /\.(txt|md|csv|json|js|jsx|ts|tsx|py|html|css|xml|yml|yaml|log|java|c|cpp|cs|go|rs|sql|sh)$/i;
const MAX_TEXT_CHARS = 200000;
const MAX_PDF_BYTES = 2.5 * 1024 * 1024;
const MAX_IMAGE_BYTES = 2.5 * 1024 * 1024;

async function shrinkImage(blob) {
  if (Platform.OS !== "web" || typeof createImageBitmap !== "function") return blob;
  if (blob.size < 800 * 1024) return blob;
  try {
    const bmp = await createImageBitmap(blob);
    const scale = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext("2d").drawImage(bmp, 0, 0, canvas.width, canvas.height);
    return await new Promise(res => canvas.toBlob(b => res(b || blob), "image/jpeg", 0.85));
  } catch (e) {
    return blob;
  }
}
const MAX_FILES = 3;

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

function loadPdfJs() {
  if (Platform.OS !== "web") return Promise.reject(new Error("web only"));
  if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js";
    s.onload = () => {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc =
        "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
      resolve(window.pdfjsLib);
    };
    s.onerror = () => reject(new Error("pdf.js failed to load"));
    document.head.appendChild(s);
  });
}

function textLooksReadable(text) {
  const tokens = text.split(/\s+/).filter(Boolean);
  if (tokens.length < 30) return true;
  const clean = tokens.filter(t => /^[A-Za-z]{3,}[.,;:!?)]?$/.test(t)).length;
  return clean / tokens.length >= 0.5;
}

// Returns null if the PDF has real text (server parses it), otherwise page images
async function pdfToImages(blob, name, maxPages = 2) {
  const pdfjs = await loadPdfJs();
  const doc = await pdfjs.getDocument({ data: await blob.arrayBuffer() }).promise;
  const pages = Math.min(doc.numPages, maxPages);
  let pageText = "";
  for (let p = 1; p <= pages; p++) {
    const tc = await (await doc.getPage(p)).getTextContent();
    pageText += tc.items.map(i => i.str).join(" ") + " ";
  }
  if (pageText.trim().length > 80 && textLooksReadable(pageText)) return null;
  const out = [];
  for (let p = 1; p <= pages; p++) {
    const page = await doc.getPage(p);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: 1600 / Math.max(base.width, base.height) });
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    await page.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
    let jpg = await new Promise(res => canvas.toBlob(res, "image/jpeg", 0.8));
    if (jpg && jpg.size > MAX_IMAGE_BYTES) {
      jpg = await new Promise(res => canvas.toBlob(res, "image/jpeg", 0.5));
    }
    if (!jpg) continue;
    out.push({ name: `${name} (page ${p})`, kind: "image", mime: "image/jpeg", data: await blobToBase64(jpg) });
  }
  return out;
}

async function blobToAttachments(blob, name, mime) {
  const isPdf = /\.pdf$/i.test(name) || mime === "application/pdf";
  const isImage = mime.startsWith("image/") || /\.(png|jpe?g|webp)$/i.test(name);
  const isText = TEXT_EXT.test(name) || mime.startsWith("text/") || mime === "application/json";
  if (isImage) {
    const small = await shrinkImage(blob);
    if (small.size > MAX_IMAGE_BYTES) return { problem: `${name}: over 2.5 MB, use a smaller image` };
    const okMime = /^image\/(png|jpe?g|webp)$/i;
    const imgMime = okMime.test(small.type) ? small.type : (okMime.test(mime) ? mime : "");
    if (!imgMime) return { problem: `${name}: unsupported image type (use png, jpg or webp)` };
    return { items: [{ name, kind: "image", mime: imgMime, data: await blobToBase64(small) }] };
  }
  if (isPdf) {
    if (blob.size > MAX_PDF_BYTES) return { problem: `${name}: over 2.5 MB` };
    let scanned = null;
    try { scanned = await pdfToImages(blob, name); } catch (e) { scanned = null; }
    if (scanned && scanned.length) return { items: scanned };
    return { items: [{ name, kind: "pdf", data: await blobToBase64(blob) }] };
  }
  if (isText) {
    const content = await blob.text();
    if (content.length > MAX_TEXT_CHARS) return { problem: `${name}: too large` };
    return { items: [{ name, kind: "text", content }] };
  }
  return { problem: `${name}: unsupported file type (use text, PDF or images)` };
}

async function readReplyStream(response, onUpdate) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let text = "";
  let status = "";
  let final = null;
  let last = 0;
  const push = force => {
    const now = Date.now();
    if (force || now - last > 90) { last = now; onUpdate(text, status); }
  };
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let nl;
    while ((nl = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line) continue;
      let evt;
      try { evt = JSON.parse(line); } catch (e) { continue; }
      if (evt.t === "delta") { text += evt.v; status = ""; push(false); }
      else if (evt.t === "status") { status = evt.v; push(true); }
      else if (evt.t === "done") { final = evt; }
      else if (evt.t === "error") { throw new Error(evt.v || "stream error"); }
    }
  }
  if (final) return final;
  if (text) return { reply: text };
  throw new Error("the server closed the connection before replying");
}

const looksCut = t => {
  const s = String(t || "").trim();
  return s.length > 800 && !/[.!?…"'”’)\]:;]$/.test(s);
};

const WELCOME = { id: "welcome", role: "assistant", content: "Hello! I am ZENTRIX AI. How can I help you today?" };
const newId = () => String(Date.now()) + Math.random().toString(36).slice(2, 7);
const cleanText = t => String(t)
  .replace(/<br\s*\/?>/gi, "\n")
  .replace(/^\s{0,3}#{1,6}\s+/gm, "")
  .replace(/^\s*(-{3,}|_{3,}|={3,})\s*$/gm, "")
  .replace(/\*\*/g, "")
  .replace(/^(\s*)\*\s+/gm, "$1- ")
  .replace(/\*([^*\n]+)\*/g, "$1")
  .replace(/\n{3,}/g, "\n\n")
  .trim();

function IconButton({ icon: Icon, label, onPress, active, disabled }) {
  return (
    <TouchableOpacity
      style={[styles.speakBtn, active && styles.speakBtnActive, disabled && styles.dim]}
      onPress={onPress}
      disabled={disabled}
      activeOpacity={0.7}
    >
      <Icon size={14} color="#9BDFFF" strokeWidth={2.2} />
      {label ? <Text style={styles.speakBtnText}>{label}</Text> : null}
    </TouchableOpacity>
  );
}

const URL_RE = /(https?:\/\/[^\s)]*[^\s).,;:!?])/g;

function openLink(url) {
  Linking.openURL(url).catch(() => {});
}

function RichText({ text }) {
  const parts = String(text).split(URL_RE);
  return (
    <Text style={styles.message} selectable>
      {parts.map((part, i) =>
        /^https?:\/\//.test(part)
          ? <Text key={i} style={styles.link} onPress={() => openLink(part)}>{part}</Text>
          : part
      )}
    </Text>
  );
}

export default function App() {
  const [messages, setMessages] = useState([WELCOME]);
  const [chatId, setChatId] = useState(newId);
  const [chats, setChats] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const { width } = useWindowDimensions();
  const isWide = width >= 800;
  const [showHistory, setShowHistory] = useState(() => width >= 800);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [speakReplies, setSpeakReplies] = useState(true);
  const [voiceChoice, setVoiceChoice] = useState("female");
  const [availableVoices, setAvailableVoices] = useState([]);
  const [speakingId, setSpeakingId] = useState(null);
  const [copiedId, setCopiedId] = useState(null);
  const [files, setFiles] = useState([]);
  const [fileError, setFileError] = useState("");
    const listRef = useRef(null);
      const abortRef = useRef(null);
      const stoppedRef = useRef(false);

    useEffect(() => {
      if (Platform.OS !== "web") return;
      const style = document.createElement("style");
      style.textContent = `
        div { scrollbar-width: thin; scrollbar-color: rgba(50,184,255,0.4) transparent; }
        @supports not (scrollbar-width: thin) {
          ::-webkit-scrollbar { width: 8px; background: transparent; }
          ::-webkit-scrollbar-track { background: transparent; }
          ::-webkit-scrollbar-thumb { background: rgba(50,184,255,0.4); border-radius: 8px; }
        }
      `;
      document.head.appendChild(style);
      return () => document.head.removeChild(style);
    }, []);

  useEffect(() => {
    Speech.getAvailableVoicesAsync()
      .then(voices => setAvailableVoices(voices || []))
      .catch(() => setAvailableVoices([]));
  }, []);

    // paste images or files into the chat (web only)
  useEffect(() => {
    if (Platform.OS !== "web") return;
    const onPaste = async e => {
      const list = Array.from((e.clipboardData && e.clipboardData.files) || []);
      if (!list.length) return;
      e.preventDefault();
      if (busy) return;
      const added = [];
      const problems = [];
      for (const file of list) {
        const stamp = new Date().toTimeString().slice(0, 8).replace(/:/g, "");
        const ext = (file.type.split("/")[1] || "png").replace("jpeg", "jpg");
        const name = !file.name || /^image\.\w+$/i.test(file.name) ? `pasted-image-${stamp}.${ext}` : file.name;
        try {
          const res = await blobToAttachments(file, name, file.type || "");
          if (res.items) added.push(...res.items);
          if (res.problem) problems.push(res.problem);
        } catch (err) {
          problems.push(`${name}: could not read it`);
        }
      }
      setFiles(prev => [...prev, ...added].slice(0, MAX_FILES));
      setFileError(problems.join(" | "));
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [busy]);

  // load saved chats once
  useEffect(() => {
    AsyncStorage.getItem(STORAGE_KEY)
      .then(raw => { if (raw) setChats(JSON.parse(raw)); })
      .catch(() => {})
      .finally(() => setLoaded(true));
  }, []);

  // save chats whenever they change
  useEffect(() => {
    if (!loaded) return;
    AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(chats)).catch(() => {});
  }, [chats, loaded]);

  // keep the current chat in the history list
  useEffect(() => {
    if (messages.length <= 1) return;
    const firstUser = messages.find(m => m.role === "user");
    const title = (firstUser ? (firstUser.auto && firstUser.fileNames && firstUser.fileNames.length ? "📎 " + firstUser.fileNames.join(", ") : firstUser.content) : "New chat").replace(/\s+/g, " ").slice(0, 60);
    setChats(prev => [
      { id: chatId, title, updatedAt: Date.now(), messages },
      ...prev.filter(c => c.id !== chatId)
    ]);
  }, [messages]);

  async function pickFiles() {
    if (busy) return;
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ["text/*", "application/pdf", "application/json", "image/*"],
        multiple: true,
        copyToCacheDirectory: true
      });
      if (result.canceled) return;
      const added = [];
      const problems = [];
      for (const asset of result.assets) {
        const name = asset.name || "file";
        const mime = asset.mimeType || "";
        const isPdf = /\.pdf$/i.test(name) || mime === "application/pdf";
        const isText = TEXT_EXT.test(name) || mime.startsWith("text/") || mime === "application/json";
        const isImage = mime.startsWith("image/") || /\.(png|jpe?g|webp)$/i.test(name);
        if (isImage) {
          const blob = await (await fetch(asset.uri)).blob();
          const small = await shrinkImage(blob);
          if (small.size > MAX_IMAGE_BYTES) { problems.push(`${name}: over 2.5 MB, use a smaller photo`); continue; }
          const imgMime = /^image\/(png|jpe?g|webp)$/i.test(mime)
            ? mime
            : (/\.png$/i.test(name) ? "image/png" : /\.webp$/i.test(name) ? "image/webp" : "image/jpeg");
          added.push({ name, kind: "image", mime: /^image\/(png|jpe?g|webp)$/i.test(small.type) ? small.type : imgMime, data: await blobToBase64(small) });
          continue;
        }
        if (!isPdf && !isText) {
          problems.push(
            mime.startsWith("video/") || /\.(mp4|mov|avi|mkv|webm)$/i.test(name)
              ? `${name}: videos are not supported yet, attach a photo or screenshot instead`
              : `${name}: unsupported file type (use text, PDF or images)`
          );
          continue;
        }
        if (isPdf) {
          const blob = await (await fetch(asset.uri)).blob();
          if (blob.size > MAX_PDF_BYTES) { problems.push(`${name}: over 2.5 MB`); continue; }
          let scanned = null;
          try { scanned = await pdfToImages(blob, name); } catch (e) { scanned = null; }
          if (scanned && scanned.length) added.push(...scanned);
          else added.push({ name, kind: "pdf", data: await blobToBase64(blob) });
        } else {
          const content = await (await fetch(asset.uri)).text();
          if (content.length > MAX_TEXT_CHARS) { problems.push(`${name}: too large`); continue; }
          added.push({ name, kind: "text", content });
        }
      }
      setFiles(prev => [...prev, ...added].slice(0, MAX_FILES)); 
      setFileError(problems.join(" | "));
    } catch (e) {
      setFileError("Could not read that file.");
    }
  }

  const upsertReply = (id, patch) =>
    setMessages(current =>
      current.some(m => m.id === id)
        ? current.map(m => (m.id === id ? { ...m, ...patch } : m))
        : [...current, { id, role: "assistant", content: "", ...patch }]
    );

  function continueReply() {
    if (busy) return;
    const draft = input;
    sendMessage("continue");
    setInput(draft);
  }

  function stopGenerating() {
    stoppedRef.current = true;
    Speech.stop();
    if (abortRef.current) abortRef.current.abort();
  }

  async function sendMessage(override) {
    const attached = typeof override === "string" ? [] : files;
    const fileContext = Object.values(
      messages.flatMap(m => m.files || []).reduce((acc, f) => ({ ...acc, [f.name]: f }), {})
    ).filter(f => !attached.some(a => a.name === f.name)).slice(-3);
    const typed = (typeof override === "string" ? override : input).trim();
      const text = typed || (files.length ? "Please read the attached file(s) and summarize them." : "");
    if (!text || busy) return;
    const next = [...messages, { id: newId(), role: "user", content: text, auto: !typed, fileNames: attached.map(f => f.name) }];
    setMessages(next);
    setInput("");
    if (typeof override !== "string") setFiles([]);
      setFileError("");
      setBusy(true);
    try {
      const canStream = Platform.OS === "web" && typeof ReadableStream !== "undefined";
      const controller = new AbortController();
      abortRef.current = controller;
      stoppedRef.current = false;
      const timer = setTimeout(() => controller.abort(), 90000);
      const response = await fetch(`${API_URL}/api/chat`, {
        signal: controller.signal,
        method: "POST",
        headers: { "Content-Type": "application/json", ...(ACCESS_KEY ? { "x-access-key": ACCESS_KEY } : {}) },
        body: JSON.stringify({
          message: text,
          stream: canStream,
          attachments: attached,
          fileContext,
          history: next
            .filter(m => m.id !== "welcome")
            .slice(-13, -1)
            .map(({ role, content }) => ({ role, content }))
        })
      });
      clearTimeout(timer);
      if (!response.ok) {
        let serverMsg = "";
        try { serverMsg = (await response.json()).error || ""; } catch (e) {}
        const err = new Error(
          response.status === 504
            ? "the server ran out of time reading the file, please try again"
            : (serverMsg || `Server returned ${response.status}`)
        );
        if (response.status === 429 || response.status === 401) err.friendly = true;
        throw err;
      }
      const replyId = newId();
      let data;
      if (canStream && response.body && response.body.getReader) {
        data = await readReplyStream(response, (text, status) =>
          upsertReply(replyId, { content: text, status, streaming: true })
        );
      } else {
        data = await response.json();
      }
      const reply = data.reply || "I couldn't generate a response. Please try again.";
      upsertReply(replyId, {
        content: reply,
        status: "",
        streaming: false,
        truncated: !!data.truncated,
        sources: Array.isArray(data.sources) ? data.sources : [],
        files: Array.isArray(data.files) ? data.files : []
      });
      if (speakReplies) {
        const preferred = availableVoices.find(v => {
          const label = `${v.name || ""} ${v.identifier || ""}`.toLowerCase();
          const genderMatch = voiceChoice === "female"
            ? /female|woman|samantha|victoria|zira/.test(label)
            : /male|man|david|daniel|alex/.test(label);
          return genderMatch && (v.language || "").toLowerCase().startsWith("en");
        });
                Speech.stop();
        setSpeakingId(replyId);
        const finish = () => setSpeakingId(cur => (cur === replyId ? null : cur));
        Speech.speak(cleanText(reply).split("\n\nSources:")[0], {
          onDone: finish,
          onStopped: finish,
          onError: finish,
          language: "en-US",
          ...(preferred ? { voice: preferred.identifier } : {
            pitch: voiceChoice === "female" ? 1.08 : 0.88
          }),
          rate: 0.94
        });
      }
    } catch (error) {
      setMessages(current => current.map(m => (m.streaming ? { ...m, streaming: false, status: "" } : m)));
      if (stoppedRef.current) return;
      setMessages(current => [...current, {
        id: newId(),
        role: "assistant",
          content: error.name === "AbortError"
          ? "The AI took too long to answer. Please try again."
          : error.friendly ? error.message : `I couldn't reach my AI server. Check your internet connection and backend URL. (${error.message})`
      }]);
    } finally {
      setBusy(false);
    }
  }

  function handleKeyPress(e) {
    // Enter sends, Shift+Enter makes a new line (web)
    if (Platform.OS === "web" && e.nativeEvent.key === "Enter" && !e.nativeEvent.shiftKey) {
      if (e.preventDefault) e.preventDefault();
      sendMessage();
    }
  }

  function newChat() {
    if (busy) return;
    Speech.stop();
    setMessages([WELCOME]);
    setChatId(newId());
    setInput("");
    if (!isWide) setShowHistory(false);
  }

  function openChat(chat) {
    if (busy) return;
    Speech.stop();
    setMessages(chat.messages);
    setChatId(chat.id);
    if (!isWide) setShowHistory(false);
  }

  function deleteChat(id) {
    if (busy) return;
    setChats(prev => prev.filter(c => c.id !== id));
    if (id === chatId) {
      setMessages([WELCOME]);
      setChatId(newId());
    }
  }

    function stopSpeaking() {
      Speech.stop();
      setSpeakingId(null);
    }

    function speakMessage(msg) {
      Speech.stop();
      setSpeakingId(msg.id);
      const preferred = availableVoices.find(v => {
        const label = `${v.name || ""} ${v.identifier || ""}`.toLowerCase();
        const genderMatch = voiceChoice === "female"
          ? /female|woman|samantha|victoria|zira/.test(label)
          : /male|man|david|daniel|alex/.test(label);
        return genderMatch && (v.language || "").toLowerCase().startsWith("en");
      });
      const done = () => setSpeakingId(cur => (cur === msg.id ? null : cur));
      Speech.speak(cleanText(msg.content).split("\n\nSources:")[0], {
        language: "en-US",
        ...(preferred ? { voice: preferred.identifier } : {
          pitch: voiceChoice === "female" ? 1.08 : 0.88
        }),
        rate: 0.94,
        onDone: done,
        onStopped: done,
        onError: done
      });
    }

    async function copyMessage(msg) {
      try {
        await Clipboard.setStringAsync(cleanText(msg.content));
        setCopiedId(msg.id);
        setTimeout(() => setCopiedId(cur => (cur === msg.id ? null : cur)), 1500);
      } catch (e) {}
    }

    function toggleVoice() {
      if (speakReplies) stopSpeaking();
      setSpeakReplies(value => !value);
    }

  const renderMessage = ({ item }) => {
    const mine = item.role === "user";
    return (
      <View style={[styles.bubble, mine ? styles.userBubble : styles.aiBubble]}>
        <Text style={styles.role}>{mine ? "YOU" : "ZENTRIX AI"}</Text>
                {item.status ? <Text style={styles.statusNote}>{item.status}</Text> : null}
                {!item.auto && (!!item.content || !item.streaming) && (
                  <RichText text={cleanText(item.content) + (item.streaming ? " ▍" : "")} />
                )}
                {item.fileNames && item.fileNames.length > 0 && (
                  <Text style={styles.fileNote}>{"📎 " + item.fileNames.join(", ")}</Text>
                )}
        {!mine && item.sources && item.sources.length > 0 && (
          <View style={styles.sourceRow}>
            <Text style={styles.sourceLabel}>Sources:</Text>
            {item.sources.map(s => (
              <TouchableOpacity key={s.url} style={styles.sourceChip} onPress={() => openLink(s.url)}>
                <Text style={styles.sourceChipText} numberOfLines={1}>{s.host} ↗</Text>
              </TouchableOpacity>
            ))}
          </View>
        )}
        <View style={styles.actionRow}>
          {!mine && (item.truncated || looksCut(item.content)) && !busy && item.id === messages[messages.length - 1].id && (
            <IconButton icon={SendHorizontal} label="Continue" onPress={continueReply} />
          )}
          {!mine && item.id !== "welcome" && (
            <IconButton
              icon={speakingId === item.id ? Square : Volume2}
              label={speakingId === item.id ? "Stop" : "Listen"}
              onPress={() => (speakingId === item.id ? stopSpeaking() : speakMessage(item))}
            />
          )}
          {item.id !== "welcome" && (
            <IconButton
              icon={copiedId === item.id ? Check : Copy}
              label={copiedId === item.id ? "Copied" : "Copy"}
              onPress={() => copyMessage(item)}
            />
          )}
        </View>
      </View>
    );
  };

  const renderStrip = ({ item }) => (
    <TouchableOpacity
      style={[styles.strip, item.id === chatId && styles.stripActive]}
      onPress={() => openChat(item)}
      activeOpacity={0.7}
    >
      <View style={{ flex: 1 }}>
        <Text style={styles.stripTitle} numberOfLines={1}>{item.title}</Text>
        <Text style={styles.stripMeta}>
          {item.messages.length - 1} messages • {new Date(item.updatedAt).toLocaleString()}
        </Text>
      </View>
      <TouchableOpacity onPress={() => deleteChat(item.id)} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
        <Text style={styles.stripDelete}>✕</Text>
      </TouchableOpacity>
    </TouchableOpacity>
  );

    const historyList = (
    <FlatList
      style={styles.chat}
      contentContainerStyle={styles.sidebarContent}
      data={chats}
      keyExtractor={c => c.id}
      renderItem={renderStrip}
      ListHeaderComponent={<Text style={styles.historyTitle}>CHAT HISTORY</Text>}
      ListEmptyComponent={<Text style={styles.emptyText}>No saved chats yet. Start chatting and they will show up here.</Text>}
    />
  );

  const chatPanel = (
    <View style={styles.main}>
      <FlatList
        ref={listRef}
        style={styles.chat}
        contentContainerStyle={styles.chatContent}
        data={messages}
        keyExtractor={item => item.id}
        renderItem={renderMessage}
        extraData={`${speakingId}-${copiedId}-${busy}`}
        onContentSizeChange={() => listRef.current && listRef.current.scrollToEnd({ animated: true })}
        ListHeaderComponent={
          messages.length === 1
            ? <Image source={require("./assets/logo.jpeg")} style={styles.banner} resizeMode="contain" />
            : null
        }
      />

      <View style={styles.inner}>
        {busy && !messages.some(m => m.streaming && m.content) && <View style={styles.loading}><ActivityIndicator color="#32B8FF"/><Text style={styles.loadingText}>ZENTRIX AI is thinking...</Text></View>}

        <View style={styles.controls}>
          <TouchableOpacity style={[styles.voiceButton, speakReplies && styles.voiceActive]} onPress={toggleVoice}>
            <Text style={styles.voiceButtonText}>{speakReplies ? "🔊 Voice ON" : "🔇 Voice OFF"}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.voiceButton}
            onPress={() => setVoiceChoice(v => (v === "female" ? "male" : "female"))}
          >
            <Text style={styles.voiceButtonText}>🎙 {voiceChoice === "female" ? "Female" : "Male"}</Text>
          </TouchableOpacity>
        </View>

        {(files.length > 0 || fileError) ? (
          <View style={styles.fileRow}>
            {files.map((f, i) => (
              <View key={f.name + i} style={styles.fileChip}>
                <Text style={styles.fileChipText} numberOfLines={1}>📎 {f.name}</Text>
                <TouchableOpacity onPress={() => setFiles(prev => prev.filter((_, idx) => idx !== i))}>
                  <Text style={styles.stripDelete}>✕</Text>
                </TouchableOpacity>
              </View>
            ))}
            {fileError ? <Text style={styles.fileError}>{fileError}</Text> : null}
          </View>
        ) : null}

        <View style={styles.composer}>
          <TouchableOpacity style={styles.attachBtn} onPress={pickFiles} disabled={busy}>
            <Paperclip size={18} color="#9BDFFF" strokeWidth={2.2} />
          </TouchableOpacity>
          <TextInput
            style={styles.input}
            value={input}
            onChangeText={setInput}
            placeholder="Ask ZENTRIX AI anything... (you can paste attachments)"
            placeholderTextColor="#7893AB"
            multiline
            numberOfLines={1}
            maxLength={4000}
            onKeyPress={handleKeyPress}
          />
          {busy ? (
            <TouchableOpacity style={styles.send} onPress={stopGenerating}>
              <Text style={styles.sendText}>■</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity style={styles.send} onPress={sendMessage} disabled={!input.trim() && !files.length}>
              <Text style={styles.sendText}>➤</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>
    </View>
  );

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView style={styles.container} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <View style={styles.header}>
          <Image source={require("./assets/logo.jpeg")} style={styles.logo} resizeMode="cover" />
          <View style={styles.titleBox}>
            <Text style={styles.title}>ZENTRIX <Text style={styles.titleAccent}>AI</Text></Text>
            <Text style={styles.subtitle}>BEYOND INTELLIGENCE. BEYOND LIMITS.</Text>
          </View>
          <TouchableOpacity style={[styles.headerBtn, busy && styles.dim]} onPress={newChat} disabled={busy}>
            <Text style={styles.headerBtnText}>＋ New</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.headerBtn, showHistory && styles.headerBtnActive]}
            onPress={() => setShowHistory(v => !v)}
          >
            <Text style={styles.headerBtnText}>🕘 History</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.body}>
          {showHistory && (
            <View style={isWide ? styles.sidebar : styles.sidebarFull}>{historyList}</View>
          )}
          {(isWide || !showHistory) && chatPanel}
        </View>

        <Text style={styles.footer}>Created by Ramzi • AI responses can be wrong. Verify important information.</Text>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#050B16" },
    container: { flex: 1 },
  header: { flexDirection: "row", alignItems: "center", gap: 10, paddingTop: 10, paddingBottom: 8, paddingHorizontal: 14, borderBottomWidth: 1, borderBottomColor: "#123A5A" },
  logo: { width: 40, height: 40, borderRadius: 20, borderWidth: 1.5, borderColor: "#28B8FF" },
  titleBox: { flex: 1 },
  title: { color: "#E9F8FF", fontSize: 18, fontWeight: "800", letterSpacing: 2 },
  titleAccent: { color: "#32B8FF" },
  subtitle: { color: "#55BFFF", fontSize: 8, letterSpacing: 1.2, marginTop: 2 },
  headerBtn: { borderColor: "#1D5A80", borderWidth: 1, borderRadius: 14, paddingVertical: 6, paddingHorizontal: 10 },
  headerBtnActive: { backgroundColor: "#0D3150", borderColor: "#32B8FF" },
  headerBtnText: { color: "#9BDFFF", fontSize: 12, fontWeight: "700" },
  dim: { opacity: 0.4 },
  banner: { width: 280, height: 224, alignSelf: "center", marginBottom: 8, borderRadius: 14 },
  chat: { flex: 1 },
  chatContent: { width: "100%", maxWidth: 860, alignSelf: "center", paddingHorizontal: 14, paddingVertical: 12, gap: 10 },
  bubble: { maxWidth: "88%", borderRadius: 16, padding: 12 },
  userBubble: { alignSelf: "flex-end", backgroundColor: "#123D63", borderBottomRightRadius: 4 },
  aiBubble: { alignSelf: "flex-start", backgroundColor: "#101F31", borderWidth: 1, borderColor: "#16466A", borderBottomLeftRadius: 4 },
  role: { color: "#55BFFF", fontSize: 9, fontWeight: "800", letterSpacing: 1, marginBottom: 4 },
  message: { color: "#E5F3FF", fontSize: 15, lineHeight: 22 },
  loading: { flexDirection: "row", alignItems: "center", gap: 9, paddingVertical: 6 },
  loadingText: { color: "#83CFFF", fontSize: 12 },
  controls: { flexDirection: "row", gap: 8, paddingVertical: 5 },
  voiceButton: { borderColor: "#1D5A80", borderWidth: 1, borderRadius: 16, paddingVertical: 5, paddingHorizontal: 11 },
  voiceActive: { backgroundColor: "#0D3150" },
  voiceButtonText: { color: "#9BDFFF", fontSize: 11, fontWeight: "600" },
  composer: { flexDirection: "row", alignItems: "center", backgroundColor: "#0D1A29", borderWidth: 1, borderColor: "#1B5278", borderRadius: 16, paddingLeft: 12, paddingRight: 5, paddingVertical: 3 },
  input: {
    flex: 1, color: "#F0F8FF", minHeight: 34, maxHeight: 90, fontSize: 14, paddingVertical: 7,
    ...Platform.select({ web: { outlineStyle: "none" } })
  },
  send: { width: 34, height: 34, borderRadius: 12, backgroundColor: "#087FC2", alignItems: "center", justifyContent: "center" },
  sendText: { color: "white", fontSize: 18, fontWeight: "700" },
  footer: { color: "#617D96", fontSize: 9, textAlign: "center", paddingVertical: 6 },
  historyTitle: { color: "#55BFFF", fontSize: 11, fontWeight: "800", letterSpacing: 2, marginBottom: 4 },
  body: { flex: 1, flexDirection: "row" },
  sidebar: { width: 280, borderRightWidth: 1, borderRightColor: "#123A5A" },
  sidebarFull: { flex: 1 },
  sidebarContent: { padding: 12, gap: 8 },
  main: { flex: 1 },
  inner: { width: "100%", maxWidth: 860, alignSelf: "center", paddingHorizontal: 14 },
  emptyText: { color: "#7893AB", fontSize: 13, marginTop: 10 },
  strip: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: "#0D1A29", borderWidth: 1, borderColor: "#16466A", borderRadius: 14, paddingVertical: 11, paddingHorizontal: 14 },
  stripActive: { borderColor: "#32B8FF", backgroundColor: "#0D3150" },
  stripTitle: { color: "#E5F3FF", fontSize: 14, fontWeight: "600" },
  stripMeta: { color: "#7893AB", fontSize: 11, marginTop: 3 },
  stripDelete: { color: "#7893AB", fontSize: 16 },
  speakBtn: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", marginTop: 8, borderColor: "#1D5A80", borderWidth: 1, borderRadius: 12, paddingVertical: 5, paddingHorizontal: 10 },
  speakBtnActive: { backgroundColor: "#0D3150", borderColor: "#32B8FF" },
  speakBtnText: { color: "#9BDFFF", fontSize: 11, fontWeight: "700" },
  actionRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  link: { color: "#5CC8FF", textDecorationLine: "underline" },
  sourceRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6, marginTop: 10 },
  sourceLabel: { color: "#7893AB", fontSize: 11, fontWeight: "700" },
  sourceChip: { borderColor: "#1D5A80", borderWidth: 1, borderRadius: 10, paddingVertical: 3, paddingHorizontal: 8, backgroundColor: "#0B2540" },
  sourceChipText: { color: "#7FD4FF", fontSize: 11, fontWeight: "600" },
  attachBtn: { width: 34, height: 34, alignItems: "center", justifyContent: "center" },
  fileRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6, paddingBottom: 6 },
  fileChip: { flexDirection: "row", alignItems: "center", gap: 8, maxWidth: 260, borderColor: "#1D5A80", borderWidth: 1, borderRadius: 10, paddingVertical: 4, paddingHorizontal: 8, backgroundColor: "#0B2540" },
  fileChipText: { color: "#7FD4FF", fontSize: 11, fontWeight: "600", flexShrink: 1 },
  fileError: { color: "#FF8A8A", fontSize: 11 },
  fileNote: { color: "#7FD4FF", fontSize: 11, marginTop: 6 },
  statusNote: { color: "#7FD4FF", fontSize: 12, fontStyle: "italic", marginBottom: 4 }
});