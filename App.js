import React, { useEffect, useRef, useState } from "react";
import {
  SafeAreaView, View, Text, TextInput, TouchableOpacity, FlatList, Image,
  StyleSheet, KeyboardAvoidingView, Platform, ActivityIndicator, useWindowDimensions, Linking, PanResponder
} from "react-native";
import * as Speech from "expo-speech";
import { Pencil } from "lucide-react-native";
import * as Clipboard from "expo-clipboard";
import { Copy, Check, Volume2, VolumeX, Square, Plus, History, Mic, SendHorizontal, X, Paperclip, Trash2, ThumbsUp, ThumbsDown, MessageSquare,ArrowDown, LogOut, User, Venus, Mars, RefreshCw } from "lucide-react-native";
import * as DocumentPicker from "expo-document-picker";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { supabase } from "./supabase";
import AuthScreen, { ResetPasswordScreen } from "./AuthScreen";
import FeedbackScreen from "./FeedbackScreen";
import CodeBlock from "./CodeBlock";
import ProfileScreen from "./ProfileScreen";
import DocPanel, { DocCard } from "./DocPanel";
import { parseMessage, getDoc, speechText } from "./docs";
import { injectWebStyles } from "./webStyles";

// Browser on this PC: localhost works. For a phone, use your PC's LAN IP, e.g. http://192.168.1.20:3000
const API_URL =
  Platform.OS === "web" &&
  window.location.hostname === "localhost"
    ? "http://localhost:3000"
    : "https://izmar-ai.vercel.app";
const STORAGE_KEY = "zentrix_chats_v1";
const SIDEBAR_KEY = "zentrix_sidebar_w";
// chats from before accounts existed (last changed before this moment) are deleted for good
const LEGACY_CUTOFF = 1796590800000; // 2026-12-07 00:00 East Africa Time
const LINK_HASH = Platform.OS === "web" && typeof window !== "undefined" ? String(window.location.hash || "") : "";
const RECOVERY_LINK = /type=recovery/.test(LINK_HASH);
const LINK_EXPIRED = /error_code=otp_expired|error=access_denied/.test(LINK_HASH);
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

const rowToChat = r => ({ id: r.id, title: r.title, renamed: !!r.renamed, updatedAt: Number(r.updated_at), messages: r.messages || [] });
const chatToRow = (c, uid) => ({
  id: c.id, user_id: uid, title: c.title, renamed: !!c.renamed, updated_at: c.updatedAt,
  messages: c.messages.map(({ streaming, status, ...m }) => m)
});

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

const MONO = Platform.select({ ios: "Menlo", android: "monospace", default: "monospace" });
const FENCE = "\u0060\u0060\u0060";
const INLINE_RE = /(\*\*[^*\n]+\*\*|\u0060[^\u0060\n]+\u0060|https?:\/\/[^\s)]*[^\s).,;:!?])/g;
const LIST_RE = /^(\s*)([-•*]|\d{1,3}[.)]|[ivxIVX]{2,5}[.)]|[a-zA-Z][.)])\s+(\S.*)$/;
const HEAD_RE = /^(#{1,4})\s+(.+)$/;
const HR_RE = /^\s*([-_*])\1{2,}\s*$/;
const QUOTE_RE = /^\s*>\s?(.*)$/;

function Inline({ text, style }) {
  const parts = String(text).split(INLINE_RE).filter(p => p !== "");
  return (
    <Text style={style} selectable>
      {parts.map((p, i) => {
        if (/^\*\*[^*\n]+\*\*$/.test(p)) return <Text key={i} style={styles.bold}>{p.slice(2, -2)}</Text>;
        if (p.length > 2 && p[0] === "\u0060" && p[p.length - 1] === "\u0060") {
          return <Text key={i} style={styles.inlineCode}>{p.slice(1, -1)}</Text>;
        }
        if (/^https?:\/\//.test(p)) return <Text key={i} style={styles.link} onPress={() => openLink(p)}>{p}</Text>;
        return p;
      })}
    </Text>
  );
}

function FormattedText({ text }) {
  const blocks = [];
  let para = [];
  let code = null;
  const flush = () => {
    if (para.length) { blocks.push({ t: "p", v: para.join("\n") }); para = []; }
  };
  for (const raw of String(text).replace(/<br\s*\/?>/gi, "\n").split("\n")) {
    if (raw.trim().startsWith(FENCE)) {
      if (code) { blocks.push({ t: "code", v: code.join("\n") }); code = null; }
      else { flush(); code = []; }
      continue;
    }
    if (code) { code.push(raw); continue; }
    if (!raw.trim()) { flush(); continue; }
    let m;
    if (HR_RE.test(raw)) { flush(); blocks.push({ t: "hr" }); }
    else if ((m = raw.match(HEAD_RE))) { flush(); blocks.push({ t: "h", level: Math.min(m[1].length, 3), v: m[2] }); }
    else if ((m = raw.match(QUOTE_RE))) { flush(); blocks.push({ t: "quote", v: m[1] }); }
    else if ((m = raw.match(LIST_RE))) {
      flush();
      blocks.push({ t: "li", indent: Math.min(3, Math.floor(m[1].replace(/\t/g, "  ").length / 2)), marker: m[2], v: m[3] });
    }
    else para.push(raw);
  }
  flush();
  if (code) blocks.push({ t: "code", v: code.join("\n") });
  return (
    <View>
      {blocks.map((b, i) => {
        if (b.t === "h") {
          return <Inline key={i} text={b.v} style={[styles.h, b.level === 1 ? styles.h1 : b.level === 2 ? styles.h2 : styles.h3]} />;
        }
        if (b.t === "p") return <Inline key={i} text={b.v} style={[styles.message, styles.para]} />;
        if (b.t === "li") {
          const glyph = /^[-•*]$/.test(b.marker) ? ["•", "◦", "▪", "▪"][b.indent] : b.marker;
          return (
            <View key={i} style={[styles.liRow, { paddingLeft: b.indent * 18 }]}>
              <Text style={[styles.message, styles.marker]}>{glyph}</Text>
              <Inline text={b.v} style={[styles.message, styles.liText]} />
            </View>
          );
        }
        if (b.t === "quote") {
          return (
            <View key={i} style={styles.quoteBox}>
              <Inline text={b.v} style={[styles.message, styles.quoteText]} />
            </View>
          );
        }
        if (b.t === "hr") return <View key={i} style={styles.hrLine} />;
        return <CodeBlock key={i} code={b.v} />;
      })}
    </View>
  );
}

function AssistantBody({ item, onOpenDoc, activeKey }) {
  const segs = parseMessage(item.content || "", !!item.streaming);
  return (
    <View>
      {segs.map((s, i) => {
        if (s.type === "doc") {
          return <DocCard key={i} title={s.title} writing={!s.complete} active={activeKey === `${item.id}:${s.n}`} onPress={() => onOpenDoc(item.id, s.n)} />;
        }
        if (!s.v.trim()) return null;
        const last = i === segs.length - 1;
        return <FormattedText key={i} text={s.v + (item.streaming && last ? " ▍" : "")} />;
      })}
    </View>
  );
}

function FeedbackBox({ initial, onSave, onCancel }) {
  const [text, setText] = useState(initial || "");
  return (
    <View style={styles.feedbackBox}>
      <TextInput
        style={styles.feedbackInput}
        value={text}
        onChangeText={setText}
        placeholder="Tell us how this answer could be better..."
        placeholderTextColor="#7893AB"
        multiline
        maxLength={1000}
        autoFocus
      />
      <View style={styles.feedbackRow}>
        <TouchableOpacity style={styles.feedbackBtn} onPress={() => onSave(text.trim())}>
          <Text style={styles.speakBtnText}>Submit</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.feedbackBtn} onPress={onCancel}>
          <Text style={styles.speakBtnText}>Cancel</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const isRenamed = (list, id) => !!(list.find(c => c.id === id) || {}).renamed;
const keepTitle = (list, id, auto) => {
  const c = list.find(x => x.id === id);
  return c && c.renamed ? c.title : auto;
};

function RenameInput({ initial, onDone }) {
  const [t, setT] = useState(initial);
  return (
    <TextInput
      style={styles.stripRename}
      value={t}
      onChangeText={setT}
      autoFocus
      selectTextOnFocus
      maxLength={60}
      onSubmitEditing={() => onDone(t)}
      onBlur={() => onDone(t)}
    />
  );
}

const WELCOME = { id: "welcome", role: "assistant", content: "Hello! I am ZENTRIX AI. How can I help you today?" };
const newId = () => String(Date.now()) + Math.random().toString(36).slice(2, 7);
const cleanText = t => String(t)
  .replace(/^[ \t]*\[\[(DOC:[^\]\n]*|\/DOC)\]\][ \t]*\n?/gm, "")
  .replace(/<br\s*\/?>/gi, "\n")
  .replace(/^\s{0,3}#{1,6}\s+/gm, "")
  .replace(/^\s*(-{3,}|_{3,}|={3,})\s*$/gm, "")
  .replace(/\*\*/g, "")
  .replace(/\u0060{3}[a-z]*/gi, "")
  .replace(/\u0060([^\u0060\n]+)\u0060/g, "$1")
  .replace(/^\s*>\s?/gm, "")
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

async function callApi(path, body) {
  const { data: { session } } = await supabase.auth.getSession();
  const res = await fetch(`${API_URL}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(ACCESS_KEY ? { "x-access-key": ACCESS_KEY } : {}),
      ...(session ? { Authorization: `Bearer ${session.access_token}` } : {})
    },
    body: JSON.stringify(body || {})
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Server returned ${res.status}`);
  return data;
}

const VOICE_LANG = "en-US"; // try "en-KE" (Kenyan English) or "sw-KE" (Swahili)

// spoken word -> [symbol, kind]. kinds: end (hugs left word), open, close, glue, brk, dotcom
const CMDS = {
  "full stop": [".", "end"], "period": [".", "end"], "comma": [",", "end"],
  "question mark": ["?", "end"], "exclamation mark": ["!", "end"], "exclamation point": ["!", "end"],
  "colon": [":", "end"], "semicolon": [";", "end"], "semi colon": [";", "end"],
  "ellipsis": ["…", "end"], "dot dot dot": ["…", "end"], "percent sign": ["%", "close"],
  "open quote": ["“", "open"], "close quote": ["”", "close"], "end quote": ["”", "close"],
  "open bracket": ["(", "open"], "close bracket": [")", "close"],
  "open parenthesis": ["(", "open"], "close parenthesis": [")", "close"],
  "new line": ["\n", "brk"], "new paragraph": ["\n\n", "brk"],
  "hyphen": ["-", "glue"], "dash": [" – ", "glue"], "slash": ["/", "glue"],
  "at sign": ["@", "glue"], "underscore": ["_", "glue"],
  "dot com": [".com", "dotcom"], "dot org": [".org", "dotcom"], "dot net": [".net", "dotcom"], "dot ke": [".ke", "dotcom"]
};

// spoken actions at the end of a phrase
const ACTIONS = [
  [/\b(scratch that|delete that|undo that)\b[\s.,]*$/i, "undo"],
  [/\b(clear all|clear everything)\b[\s.,]*$/i, "clear"],
  [/\b(send message|send it now)\b[\s.,]*$/i, "send"],
  [/\b(stop listening|stop dictation)\b[\s.,]*$/i, "stop"]
];

// turns raw speech into properly spaced, capitalised text that continues after `prev`
function formatSpoken(raw, prev) {
  const words = raw.trim().split(/\s+/).filter(Boolean);
  let out = "";
  let tight = !prev || /[\s(\[“"]$/.test(prev);
  let cap = !prev.trim() || /([.!?…]|\n)\s*$/.test(prev);
  for (let i = 0; i < words.length;) {
    let hit = null, used = 1;
    for (let n = Math.min(3, words.length - i); n >= 1; n--) {
      const key = words.slice(i, i + n).join(" ").toLowerCase().replace(/[.,!?]+$/, "");
      if (CMDS[key]) { hit = CMDS[key]; used = n; break; }
    }
    if (hit) {
      const [sym, kind] = hit;
      if (kind === "open") { out += (tight ? "" : " ") + sym; tight = true; }
      else if (kind === "glue" || kind === "brk") { out += sym; tight = true; }
      else { out += sym; tight = false; }
      if ((kind === "end" && /[.!?…]/.test(sym)) || kind === "brk") cap = true;
      i += used;
      continue;
    }
    let w = words[i++];
    if (w === "i" || /^i'(m|ll|ve|d)$/.test(w)) w = "I" + w.slice(1);
    if (cap) { w = w[0].toUpperCase() + w.slice(1); cap = false; }
    out += (tight ? "" : " ") + w;
    tight = false;
  }
  return out;
}

function ChatApp({ user }) {
  const [messages, setMessages] = useState([WELCOME]);
  const [chatId, setChatId] = useState(newId);
  const [chats, setChats] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const { width } = useWindowDimensions();
  const isWide = width >= 800;
  const [showHistory, setShowHistory] = useState(() => width >= 800);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const recogRef = useRef(null);
  const SpeechRec = Platform.OS === "web" && typeof window !== "undefined"
    ? (window.SpeechRecognition || window.webkitSpeechRecognition) : null;
  const manualStopRef = useRef(true);
  const baseRef = useRef("");
  const segsRef = useRef([]);
  const textRef = useRef(""); textRef.current = input;
  const sendRef = useRef(null);
  const [speakReplies, setSpeakReplies] = useState(true);
  const [voiceChoice, setVoiceChoice] = useState("female");
  const [availableVoices, setAvailableVoices] = useState([]);
  const [speakingId, setSpeakingId] = useState(null);
  const [copiedId, setCopiedId] = useState(null);
  const [files, setFiles] = useState([]);
  const [fileError, setFileError] = useState("");
    const listRef = useRef(null);
    const [sidebarW, setSidebarW] = useState(280);
    const sidebarWRef = useRef(280);
    const dragStartW = useRef(280);
    const [renamingId, setRenamingId] = useState(null);
    const resizer = useRef(
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: () => { dragStartW.current = sidebarWRef.current; },
        onPanResponderMove: (_e, g) => {
          const w = Math.max(200, Math.min(480, dragStartW.current + g.dx));
          sidebarWRef.current = w;
          setSidebarW(w);
        },
        onPanResponderRelease: () => {
          AsyncStorage.setItem(SIDEBAR_KEY, String(Math.round(sidebarWRef.current))).catch(() => {});
        }
      })
    ).current;
      const abortRef = useRef(null);
      const stoppedRef = useRef(false);
        const inputRef = useRef(null);
        const [commentFor, setCommentFor] = useState(null);
          const [editingId, setEditingId] = useState(null);
        const [showFeedback, setShowFeedback] = useState(false);
        const [cloudError, setCloudError] = useState("");
        const speakRef = useRef(true);
        const stickRef = useRef(true);
        const [showDown, setShowDown] = useState(false);
        const skipPushRef = useRef(false);
        const pushTimers = useRef({});
        const chatsRef = useRef(chats); chatsRef.current = chats;
        const busyRef = useRef(false); busyRef.current = busy;
        const chatIdRef = useRef(chatId); chatIdRef.current = chatId;
        const storageKey = `${STORAGE_KEY}_${user.id}`;

        const [docRef, setDocRef] = useState(null);
        const [showProfile, setShowProfile] = useState(false);
        const docMsg = docRef ? messages.find(m => m.id === docRef.msgId) : null;
        const doc = docMsg ? getDoc(docMsg.content, !!docMsg.streaming, docRef.n) : null;
        const docWidth = Math.min(560, Math.max(340, Math.round(width * 0.4)));
        function toggleDoc(msgId, n) {
          setDocRef(cur => (cur && cur.msgId === msgId && cur.n === n ? null : { msgId, n }));
        }

        // send the welcome email once (the server decides if it is still needed)
        useEffect(() => {
          (async () => {
            try {
              const { data } = await supabase.from("profiles").select("welcomed").eq("id", user.id).maybeSingle();
              if (data && data.welcomed === false) await callApi("/api/welcome");
            } catch (e) {}
          })();
        }, []);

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

    // tab icon (web)
  useEffect(() => {
    if (Platform.OS !== "web") return;
    try {
      const uri = Image.resolveAssetSource(require("./assets/favicon.png")).uri;
      let link = document.querySelector("link[rel~='icon']");
      if (!link) {
        link = document.createElement("link");
        link.rel = "icon";
        document.head.appendChild(link);
      }
      link.type = "image/png";
      link.href = uri;
    } catch (e) {}
  }, []);

  // restore the saved sidebar width
  useEffect(() => {
    AsyncStorage.getItem(SIDEBAR_KEY)
      .then(v => {
        const n = Number(v);
        if (n >= 200 && n <= 480) { sidebarWRef.current = n; setSidebarW(n); }
      })
      .catch(() => {});
  }, []);

  // load saved chats: this account's copy on this device, then merge with the cloud
  useEffect(() => {
    let dead = false;
    (async () => {
      // the shared pre-login chat list: destroy it so it can never be imported again
      AsyncStorage.removeItem(STORAGE_KEY).catch(() => {});
      let local = [];
      try {
        const raw = await AsyncStorage.getItem(storageKey);
        if (raw) local = JSON.parse(raw);
      } catch (e) {}
      local = local.filter(c => Number(c.updatedAt) >= LEGACY_CUTOFF);
      if (dead) return;
      setChats(local);
      setLoaded(true);
      try {
        await supabase.from("chats").delete().lt("updated_at", LEGACY_CUTOFF); // old chats, gone from the cloud too
        const { data, error } = await supabase.from("chats").select("*").order("updated_at", { ascending: false });
        if (error) throw error;
        if (dead) return;
        const cloud = (data || []).map(rowToChat).filter(c => c.updatedAt >= LEGACY_CUTOFF);
        setChats(prev => {
          const byId = new Map(prev.map(c => [c.id, c]));
          for (const c of cloud) {
            const mine = byId.get(c.id);
            if (!mine || c.updatedAt >= mine.updatedAt) byId.set(c.id, c);
          }
          return [...byId.values()].sort((a, b) => b.updatedAt - a.updatedAt);
        });
        const cloudAt = new Map(cloud.map(c => [c.id, c.updatedAt]));
        const toPush = local.filter(c => !cloudAt.has(c.id) || c.updatedAt > cloudAt.get(c.id));
        if (toPush.length) {
          const { error: pushErr } = await supabase.from("chats").upsert(toPush.map(c => chatToRow(c, user.id)));
          if (pushErr) throw pushErr;
        }
        setCloudError("");
      } catch (e) {
        setCloudError(`chats: ${e.message}`);
      }
    })();
    return () => { dead = true; };
  }, []);

  // save chats on this device whenever they change
  useEffect(() => {
    if (!loaded) return;
    AsyncStorage.setItem(storageKey, JSON.stringify(chats)).catch(() => {});
  }, [chats, loaded]);

  // real time: chats changed on another device show up instantly
  useEffect(() => {
    const channel = supabase
      .channel(`chats-${user.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "chats", filter: `user_id=eq.${user.id}` }, payload => {
        if (payload.eventType === "DELETE") {
          const id = payload.old && payload.old.id;
          if (!id) return;
          setChats(prev => prev.filter(c => c.id !== id));
          if (id === chatIdRef.current && !busyRef.current) {
            skipPushRef.current = false;
            setMessages([WELCOME]);
            setChatId(newId());
          }
          return;
        }
        const chat = rowToChat(payload.new);
        const mine = chatsRef.current.find(c => c.id === chat.id);
        if (mine && mine.updatedAt >= chat.updatedAt) return; // our own echo
        setChats(prev => [chat, ...prev.filter(c => c.id !== chat.id)].sort((a, b) => b.updatedAt - a.updatedAt));
        if (chat.id === chatIdRef.current && !busyRef.current) {
          skipPushRef.current = true; // don't send it straight back
          setMessages(chat.messages);
        }
      })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [user.id]);

  useEffect(() => {
    if (skipPushRef.current) { skipPushRef.current = false; return; }
    if (messages.length <= 1) return;
    const stored = chatsRef.current.find(c => c.id === chatId);
    if (stored && stored.messages === messages) return; // just opened, nothing changed
    const firstUser = messages.find(m => m.role === "user");
    const title = (firstUser ? (firstUser.auto && firstUser.fileNames && firstUser.fileNames.length ? "📎 " + firstUser.fileNames.join(", ") : firstUser.content) : "New chat").replace(/\s+/g, " ").slice(0, 60);
    const updatedAt = Date.now();
    setChats(prev => {
      const existing = prev.find(c => c.id === chatId);
      return [
        { id: chatId, title: existing ? existing.title : title, renamed: !!(existing && existing.renamed), updatedAt, messages },
        ...prev.filter(c => c.id !== chatId)
      ];
    });
    clearTimeout(pushTimers.current[chatId]);
    pushTimers.current[chatId] = setTimeout(() => pushChat(chatId), 800);
  }, [messages]);

  async function pushChat(id) {
    const c = chatsRef.current.find(x => x.id === id);
    if (!c) return;
    const { error } = await supabase.from("chats").upsert(chatToRow(c, user.id));
    setCloudError(error ? `chats: ${error.message}` : "");
  }

  function handleScroll(e) {
    const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
    const atBottom = contentSize.height - (contentOffset.y + layoutMeasurement.height) < 60;
    stickRef.current = atBottom;
    setShowDown(prev => (prev === !atBottom ? prev : !atBottom));
  }

  function scrollToBottom() {
    stickRef.current = true;
    setShowDown(false);
    if (listRef.current) listRef.current.scrollToEnd({ animated: false });
  }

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
    } finally {
      focusInput();
    }
  }

  function focusInput() {
    setTimeout(() => {
      const el = inputRef.current;
      if (el && el.focus) el.focus();
    }, 60);
  }

  useEffect(() => { focusInput(); }, []);

  // Ready to be linked to Supabase later: insert this payload into a feedback table
  function sendFeedback(msg, rating, comment) {
    const report = ({ error }) => setCloudError(error ? `feedback: ${error.message}` : "");
    if (!rating && !comment) {
      supabase.from("feedback").delete().eq("user_id", user.id).eq("message_id", msg.id).then(report);
      return;
    }
    const idx = messages.findIndex(m => m.id === msg.id);
    const prevUser = idx > 0 ? [...messages.slice(0, idx)].reverse().find(m => m.role === "user") : null;
    const payload = {
      chat_id: chatId,
      message_id: msg.id,
      rating,
      comment,
      question: String((prevUser && prevUser.content) || "").slice(0, 2000),
      reply: String(msg.content || "").slice(0, 4000),
      created_at: new Date().toISOString()
    };
    supabase.from("feedback")
      .upsert({ user_id: user.id, ...payload }, { onConflict: "user_id,message_id" })
      .then(report);
  }

  function rateMessage(id, value) {
    const msg = messages.find(m => m.id === id);
    if (!msg) return;
    const rating = msg.rating === value ? null : value;
    setMessages(cur => cur.map(m => (m.id === id ? { ...m, rating } : m)));
    sendFeedback(msg, rating, msg.comment || "");
  }

  function saveComment(id, text) {
    const msg = messages.find(m => m.id === id);
    setMessages(cur => cur.map(m => (m.id === id ? { ...m, comment: text } : m)));
    setCommentFor(null);
    if (msg) sendFeedback(msg, msg.rating || null, text);
  }

    // removing a row in the Feedback screen also clears the 👍/👎 and comment on that reply
  function clearFeedback(row) {
    const strip = m => (m.id === row.message_id ? { ...m, rating: null, comment: "" } : m);
    if (row.chat_id === chatId) {
      setMessages(cur => cur.map(strip));
    } else {
      setChats(prev => prev.map(c => (c.id === row.chat_id ? { ...c, messages: c.messages.map(strip), updatedAt: Date.now() } : c)));
      setTimeout(() => pushChat(row.chat_id), 300);
    }
  }

  function closeFeedback() {
    stickRef.current = true;
    setShowDown(false);
    setShowFeedback(false);
    focusInput();
  }

  function openFromFeedback(id) {
    const c = chatsRef.current.find(x => x.id === id);
    if (!c || busy) return;
    setShowFeedback(false);
    openChat(c);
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

  function regenerate(id) {
    if (busy) return;
    const idx = messages.findIndex(m => m.id === id);
    if (idx < 0) return;
    const draft = input;
    sendMessage(messages[idx].content, messages.slice(0, idx));
    setInput(draft);
  }

  function editMessage(id) {
    if (busy) return;
    const m = messages.find(x => x.id === id);
    if (!m) return;
    setEditingId(id);
    setInput(m.content);
    focusInput();
  }

  function cancelEdit() {
    setEditingId(null);
    setInput("");
  }

  function deleteExchange(id) {
    if (busy) return;
    const idx = messages.findIndex(m => m.id === id);
    if (idx < 0) return;
    let end = idx + 1;
    while (end < messages.length && messages[end].role !== "user") end++;
    const rest = [...messages.slice(0, idx), ...messages.slice(end)];
    Speech.stop();
    setSpeakingId(null);
    if (rest.length <= 1) { deleteChat(chatId); return; }
    setMessages(rest);
  }

  function stopGenerating() {
    stoppedRef.current = true;
    Speech.stop();
    if (abortRef.current) abortRef.current.abort();
  }

  async function sendMessage(override, baseMessages) {
    stopListening(true);
    focusInput();
    const thisChat = chatId;
    const attached = typeof override === "string" ? [] : files;
    const fileContext = Object.values(
      messages.flatMap(m => m.files || []).reduce((acc, f) => ({ ...acc, [f.name]: f }), {})
    ).filter(f => !attached.some(a => a.name === f.name)).slice(-3);
    const typed = (typeof override === "string" ? override : input).trim();
      const text = typed || (files.length ? "Please read the attached file(s) and summarize them." : "");
    if (!text || busy) return;
    let base = baseMessages || messages;
    if (!baseMessages && typeof override !== "string" && editingId) {
      const at = messages.findIndex(m => m.id === editingId);
      if (at > 0) base = messages.slice(0, at);
    }
    setEditingId(null);
    const next = [...base, { id: newId(), role: "user", content: text, auto: !typed, fileNames: attached.map(f => f.name) }];
    setMessages(next);
    stickRef.current = true;
    setShowDown(false);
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
      const { data: { session } } = await supabase.auth.getSession();
      const response = await fetch(`${API_URL}/api/chat`, {
        signal: controller.signal,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(ACCESS_KEY ? { "x-access-key": ACCESS_KEY } : {}),
          ...(session ? { Authorization: `Bearer ${session.access_token}` } : {})
        },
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
      const userCount = next.filter(m => m.role === "user" && !m.auto).length;
      if (userCount === 1 && !data.truncated) autoTitle(thisChat, text, reply);
      if (speakRef.current && !stoppedRef.current) {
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
        Speech.speak(cleanText(speechText(reply)).split("\n\nSources:")[0], {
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
      focusInput();
      setTimeout(() => pushChat(thisChat), 700);
    }
  }

  sendRef.current = sendMessage;

  function handleKeyPress(e) {
    // Enter sends, Shift+Enter makes a new line (web)
    if (Platform.OS === "web" && e.nativeEvent.key === "Enter" && !e.nativeEvent.shiftKey) {
      if (e.preventDefault) e.preventDefault();
      sendMessage();
    }
  }

  function startRename(chat) {
    setRenamingId(chat.id);
  }

  async function autoTitle(id, question, answer) {
    try {
      const { title } = await callApi("/api/title", { question, answer });
      if (!title) return;
      setChats(prev => {
        const c = prev.find(x => x.id === id);
        if (!c || c.renamed) return prev; // never overwrite a name the user chose
        return prev.map(x => (x.id === id ? { ...x, title, titled: true, updatedAt: Date.now() } : x));
      });
      setTimeout(() => pushChat(id), 300);
    } catch (e) {}
  }

  function commitRename(id, text) {
    setRenamingId(null);
    const t = String(text || "").replace(/\s+/g, " ").trim().slice(0, 60);
    if (!t) return;
    setChats(prev => prev.map(c => (c.id === id ? { ...c, title: t, renamed: true, updatedAt: Date.now() } : c)));
    setTimeout(() => pushChat(id), 300);
  }

  function newChat() {
    setEditingId(null);
    focusInput();
    if (busy) return;
    setDocRef(null);
    setShowProfile(false);
    Speech.stop();
    setShowFeedback(false);
    stickRef.current = true; setShowDown(false);
    setMessages([WELCOME]);
    setChatId(newId());
    setInput("");
    if (!isWide) setShowHistory(false);
  }

  function openChat(chat) {
    setEditingId(null);
    if (busy) return;
    setDocRef(null);
    setShowProfile(false);
    Speech.stop();
    stickRef.current = true; setShowDown(false);
    focusInput();
    setMessages(chat.messages);
    setChatId(chat.id);
    if (!isWide) setShowHistory(false);
  }

  function deleteChat(id) {
    if (busy) return;
    supabase.from("chats").delete().eq("id", id).then(() => {});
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
      Speech.speak(cleanText(speechText(msg.content)).split("\n\nSources:")[0], {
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
      const next = !speakRef.current;
      speakRef.current = next;
      if (!next) stopSpeaking();
      setSpeakReplies(next);
    }

    function stopListening(discard) {
      manualStopRef.current = true;
      const r = recogRef.current;
      if (r) {
        if (discard) r.onresult = null;
        try { r.stop(); } catch (e) {}
      }
      setListening(false);
    }

    function toggleListening() {
      if (!SpeechRec || busy) return;
      if (listening) { stopListening(false); return; }
      Speech.stop();
      const rec = new SpeechRec();
      rec.lang = VOICE_LANG;
      rec.interimResults = true;
      rec.continuous = true;
      manualStopRef.current = false;
      baseRef.current = textRef.current;
      segsRef.current = [];

      const render = interim => {
        const raw = [...segsRef.current, interim].filter(Boolean).join(" ");
        const out = baseRef.current + formatSpoken(raw, baseRef.current);
        textRef.current = out;
        setInput(out);
      };

      rec.onresult = e => {
        let interim = "";
        let action = null;
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const res = e.results[i];
          const t = res[0].transcript;
          if (!res.isFinal) { interim += t; continue; }
          let seg = t.trim();
          for (const [re, name] of ACTIONS) {
            if (re.test(seg)) { seg = seg.replace(re, "").trim(); action = name; break; }
          }
          if (action === "undo") { if (!seg) segsRef.current.pop(); seg = ""; }
          if (seg) segsRef.current.push(seg);
        }
        if (action === "clear") { baseRef.current = ""; segsRef.current = []; interim = ""; }
        render(interim);
        if (action === "stop") stopListening(false);
        if (action === "send") {
          stopListening(true);
          setTimeout(() => sendRef.current && sendRef.current(), 150);
        }
      };

      rec.onerror = ev => {
        if (ev.error === "no-speech" || ev.error === "aborted") return;
        manualStopRef.current = true;
        setListening(false);
        setFileError(
          ev.error === "not-allowed" || ev.error === "service-not-allowed"
            ? "Microphone access was blocked. Allow it in your browser's address bar."
            : `Voice input stopped (${ev.error}). Check your internet connection.`
        );
      };

      rec.onend = () => {
        if (!manualStopRef.current) { // the browser ends it after a pause, so keep going
          baseRef.current = textRef.current; // also picks up anything you typed meanwhile
          segsRef.current = [];
          try { rec.start(); return; } catch (e) {}
        }
        setListening(false);
        focusInput();
      };

      recogRef.current = rec;
      try { rec.start(); setListening(true); } catch (e) { setListening(false); }
    }

  const renderMessage = ({ item }) => {
    const mine = item.role === "user";
    return (
      <View style={[styles.bubble, mine ? styles.userBubble : styles.aiBubble]}>
        <Text style={styles.role}>{mine ? "YOU" : "ZENTRIX AI"}</Text>
                {item.status ? <Text style={styles.statusNote}>{item.status}</Text> : null}
                {!item.auto && (!!item.content || !item.streaming) && (
                  mine
                    ? <RichText text={cleanText(item.content)} />
                    : <AssistantBody item={item} onOpenDoc={toggleDoc} activeKey={docRef ? `${docRef.msgId}:${docRef.n}` : ""} />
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
              label={isWide ? (speakingId === item.id ? "Stop" : "Listen") : undefined}
              onPress={() => (speakingId === item.id ? stopSpeaking() : speakMessage(item))}
            />
          )}
          {mine && (
            <IconButton icon={RefreshCw} label={isWide ? "Retry" : undefined} onPress={() => regenerate(item.id)} disabled={busy} />
          )}
          {mine && !item.auto && (
            <IconButton icon={Pencil} label={isWide ? "Edit" : undefined} onPress={() => editMessage(item.id)} disabled={busy} active={editingId === item.id} />
          )}
          {item.id !== "welcome" && (
            <IconButton
              icon={copiedId === item.id ? Check : Copy}
              label={isWide ? (copiedId === item.id ? "Copied" : "Copy") : undefined}
              onPress={() => copyMessage(item)}
            />
          )}
          {mine && (
            <IconButton icon={Trash2} label={isWide ? "Delete" : undefined} onPress={() => deleteExchange(item.id)} disabled={busy} />
          )}
          {!mine && item.id !== "welcome" && !item.streaming && (
            <>
              <IconButton icon={ThumbsUp} onPress={() => rateMessage(item.id, "up")} active={item.rating === "up"} />
              <IconButton icon={ThumbsDown} onPress={() => rateMessage(item.id, "down")} active={item.rating === "down"} />
              <IconButton icon={MessageSquare} label={isWide ? "Feedback" : undefined} onPress={() => setCommentFor(item.id)} active={!!item.comment} />
            </>
          )}
        </View>
        {!mine && commentFor === item.id && (
          <FeedbackBox
            initial={item.comment}
            onSave={text => saveComment(item.id, text)}
            onCancel={() => setCommentFor(null)}
          />
        )}
        {!mine && !!item.comment && commentFor !== item.id && (
          <Text style={styles.feedbackNote}>Your feedback: {item.comment}</Text>
        )}
      </View>
    );
  };

  const renderStrip = ({ item }) => (
    <TouchableOpacity
      style={[styles.strip, item.id === chatId && styles.stripActive]}
      onPress={() => (renamingId === item.id ? null : openChat(item))}
      activeOpacity={0.7}
    >
      <View style={{ flex: 1 }}>
        {renamingId === item.id ? (
          <RenameInput initial={item.title} onDone={text => commitRename(item.id, text)} />
        ) : (
          <Text style={styles.stripTitle} numberOfLines={1}>{item.title}</Text>
        )}
        <Text style={styles.stripMeta}>
          {item.messages.length - 1} messages • {new Date(item.updatedAt).toLocaleString()}
        </Text>
      </View>
      <TouchableOpacity onPress={() => startRename(item)} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
        <Pencil size={16} color="#7893AB" strokeWidth={2} />
      </TouchableOpacity>
      <TouchableOpacity onPress={() => deleteChat(item.id)} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
        <Trash2 size={17} color="#7893AB" strokeWidth={2} />
      </TouchableOpacity>
    </TouchableOpacity>
  );

    const historyList = (
    <FlatList
      style={styles.chat}
      contentContainerStyle={styles.sidebarContent}
      data={chats}
      keyExtractor={c => c.id}
      extraData={`${chatId}-${renamingId}`}
      renderItem={renderStrip}
      ListHeaderComponent={<Text style={styles.historyTitle}>CHAT HISTORY</Text>}
      ListEmptyComponent={<Text style={styles.emptyText}>No saved chats yet. Start chatting and they will show up here.</Text>}
    />
  );

  const chatPanel = (
    <View style={styles.main}>
      <View style={{ flex: 1 }}>
        <FlatList
          ref={listRef}
          style={styles.chat}
          contentContainerStyle={styles.chatContent}
          data={messages}
          keyExtractor={item => item.id}
          renderItem={renderMessage}
          extraData={`${speakingId}-${copiedId}-${busy}-${commentFor}-${docRef ? docRef.msgId + docRef.n : ""}`}
          onScroll={handleScroll}
          scrollEventThrottle={16}
          onContentSizeChange={() => {
            if (stickRef.current && listRef.current) listRef.current.scrollToEnd({ animated: false });
          }}
          ListHeaderComponent={
            messages.length === 1
              ? <Image source={require("./assets/logo.jpeg")} style={styles.banner} resizeMode="contain" />
              : null
          }
        />
        {showDown && (
          <TouchableOpacity style={styles.toBottom} onPress={scrollToBottom} activeOpacity={0.8}>
            <ArrowDown size={18} color="#9BDFFF" strokeWidth={2.4} />
          </TouchableOpacity>
        )}
      </View>
            <View style={styles.inner}>
        {busy && !messages.some(m => m.streaming && m.content) && (
          <View style={styles.loading}>
            <ActivityIndicator color="#32B8FF" />
            <Text style={styles.loadingText}>ZENTRIX AI is thinking...</Text>
          </View>
        )}

        <View style={styles.controls}>
          <TouchableOpacity style={[styles.voiceButton, speakReplies && styles.voiceActive]} onPress={toggleVoice}>
            {isWide ? (
              <Text style={styles.voiceButtonText}>{speakReplies ? "🔊 Voice ON" : "🔇 Voice OFF"}</Text>
            ) : (
              <View style={styles.voiceInner}>
                {speakReplies
                  ? <Volume2 size={14} color="#9BDFFF" strokeWidth={2.2} />
                  : <VolumeX size={14} color="#9BDFFF" strokeWidth={2.2} />}
                <Text style={styles.voiceButtonText}>{speakReplies ? "Voice ON" : "Voice OFF"}</Text>
              </View>
            )}
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.voiceButton}
            onPress={() => setVoiceChoice(v => (v === "female" ? "male" : "female"))}
          >
            {isWide ? (
              <Text style={styles.voiceButtonText}>🎙 {voiceChoice === "female" ? "Female" : "Male"}</Text>
            ) : (
              <View style={styles.voiceInner}>
                {voiceChoice === "female"
                  ? <Venus size={14} color="#9BDFFF" strokeWidth={2.2} />
                  : <Mars size={14} color="#9BDFFF" strokeWidth={2.2} />}
                <Text style={styles.voiceButtonText}>{voiceChoice === "female" ? "Female" : "Male"}</Text>
              </View>
            )}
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

        {editingId ? (
          <View style={styles.editBar}>
            <Pencil size={12} color="#9BDFFF" strokeWidth={2.2} />
            <Text style={styles.editBarText}>Editing message. Send to replace it and redo the reply.</Text>
            <TouchableOpacity onPress={cancelEdit} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
              <X size={14} color="#9BDFFF" strokeWidth={2.2} />
            </TouchableOpacity>
          </View>
        ) : null}
        <View style={styles.composer}>
          <TouchableOpacity style={styles.attachBtn} onPress={pickFiles} disabled={busy}>
            <Paperclip size={18} color="#9BDFFF" strokeWidth={2.2} />
          </TouchableOpacity>
          <TextInput
            style={styles.input}
            ref={inputRef}
            value={input}
            onChangeText={v => { if (listening) stopListening(true); setInput(v); }}
            placeholder={listening ? 'Listening... say "comma", "full stop", "new line" or "send message"' : (isWide ? "Ask ZENTRIX AI anything... (paste images with Ctrl+V)" : "Ask ZENTRIX AI...")}
            placeholderTextColor="#7893AB"
            multiline
            numberOfLines={1}
            maxLength={4000}
            onKeyPress={handleKeyPress}
          />
          {SpeechRec && (
            <TouchableOpacity style={[styles.attachBtn, listening && styles.micOn]} onPress={toggleListening} disabled={busy}>
              {listening ? <Square size={16} color="#FF8A8A" strokeWidth={2.2} /> : <Mic size={18} color="#9BDFFF" strokeWidth={2.2} />}
            </TouchableOpacity>
          )}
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
        <View style={[styles.header, !isWide && styles.headerNarrow]}>
          <Image source={require("./assets/z-icon.png")} style={styles.logo} resizeMode="cover" />
          <View style={styles.titleBox}>
            <Text style={[styles.title, !isWide && styles.titleNarrow]} numberOfLines={1}>ZENTRIX <Text style={styles.titleAccent}>AI</Text></Text>
            {isWide ? <Text style={styles.subtitle}>BEYOND INTELLIGENCE. BEYOND LIMITS.</Text> : null}
          </View>
          <TouchableOpacity style={[styles.headerBtn, busy && styles.dim]} onPress={newChat} disabled={busy}>
            {isWide ? <Text style={styles.headerBtnText}>＋ New</Text> : <Plus size={14} color="#9BDFFF" strokeWidth={2.2} />}
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.headerBtn, showHistory && !showFeedback && styles.headerBtnActive]}
            onPress={() => { setShowFeedback(false); setShowProfile(false); setShowHistory(v => !v); }}
          >
            {isWide ? <Text style={styles.headerBtnText}>History</Text> : <History size={14} color="#9BDFFF" strokeWidth={2.2} />}
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.headerBtn, showFeedback && styles.headerBtnActive]}
            onPress={() => { setShowProfile(false); setShowFeedback(v => !v); }}
          >
            {isWide ? <Text style={styles.headerBtnText}>Feedback</Text> : <MessageSquare size={14} color="#9BDFFF" strokeWidth={2.2} />}
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.headerBtn, showProfile && styles.headerBtnActive]}
            onPress={() => { setShowFeedback(false); setShowProfile(v => !v); }}
          >
            <User size={14} color="#9BDFFF" strokeWidth={2.2} />
          </TouchableOpacity>
          <TouchableOpacity style={styles.headerBtn} onPress={() => supabase.auth.signOut()}>
            <LogOut size={14} color="#9BDFFF" strokeWidth={2.2} />
          </TouchableOpacity>
        </View>

        <View style={styles.body}>
          {showProfile ? (
            <ProfileScreen
              user={user}
              api={callApi}
              chatCount={chats.length}
              messageCount={chats.reduce((n, c) => n + Math.max(0, c.messages.length - 1), 0)}
              onClose={() => { setShowProfile(false); focusInput(); }}
              onSignOut={() => supabase.auth.signOut()}
            />
          ) : showFeedback ? (
            <FeedbackScreen
              user={user}
              hasChat={id => chats.some(c => c.id === id)}
              onOpenChat={openFromFeedback}
              onRemoved={clearFeedback}
              onClose={closeFeedback}
            />
          ) : (
            <>
              {showHistory && !(doc && !isWide) && (
                <View style={isWide ? [styles.sidebar, { width: sidebarW }] : styles.sidebarFull}>
                  {historyList}
                  {isWide && <View {...resizer.panHandlers} style={styles.resizeHandle} />}
                </View>
              )}
              {!(doc && !isWide) && (isWide || !showHistory) && chatPanel}
              {doc && (
                <DocPanel doc={doc} width={docWidth} isWide={isWide} onClose={() => setDocRef(null)}>
                  <FormattedText text={doc.body} />
                </DocPanel>
              )}
            </>
          )}
        </View>

        {cloudError ? (
          <TouchableOpacity onPress={() => pushChat(chatId)}>
            <Text style={styles.cloudError}>Could not save to your account ({cloudError}). Tap to retry.</Text>
          </TouchableOpacity>
        ) : null}

        <Text style={styles.footer}>Created by Ramzi • AI responses can be wrong. Verify important information.</Text>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export default function Root() {
  const [session, setSession] = useState(undefined);
  const [recovering, setRecovering] = useState(RECOVERY_LINK);
  useEffect(() => injectWebStyles(), []);
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      if (!data.session) setRecovering(false); // expired or used link
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      if (event === "PASSWORD_RECOVERY") setRecovering(true);
      setSession(s);
    });
    return () => sub.subscription.unsubscribe();
  }, []);
  if (session === undefined) {
    return <View style={{ flex: 1, backgroundColor: "#050B16", alignItems: "center", justifyContent: "center" }}><ActivityIndicator color="#32B8FF" /></View>;
  }
  if (recovering && session) return <ResetPasswordScreen onDone={() => setRecovering(false)} />;
  if (!session) return <AuthScreen expired={LINK_EXPIRED} />;
  return <ChatApp key={session.user.id} user={session.user} />;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#050B16" },
  cloudError: { color: "#FF8A8A", fontSize: 11, textAlign: "center", paddingVertical: 4 },
  micOn: { backgroundColor: "#3A1620", borderRadius: 12 },
  toBottom: { position: "absolute", bottom: 10, left: "50%", marginLeft: -20, width: 40, height: 40, borderRadius: 20, backgroundColor: "#0D3150", borderWidth: 1, borderColor: "#32B8FF", alignItems: "center", justifyContent: "center" },
  container: { flex: 1 },
  header: { flexDirection: "row", alignItems: "center", gap: 10, paddingTop: 10, paddingBottom: 8, paddingHorizontal: 14, borderBottomWidth: 1, borderBottomColor: "#123A5A" },
  logo: { width: 40, height: 40, borderRadius: 20, borderWidth: 1.5, borderColor: "#28B8FF" },
  titleBox: { flex: 1, minWidth: 0 },
  headerNarrow: { gap: 6, paddingHorizontal: 10 },
  titleNarrow: { fontSize: 15, letterSpacing: 1 },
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
  voiceInner: { flexDirection: "row", alignItems: "center", gap: 6 },
  editBar: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: "#0B2540", borderColor: "#1D5A80", borderWidth: 1, borderRadius: 12, paddingVertical: 6, paddingHorizontal: 10, marginBottom: 6 },
  editBarText: { flex: 1, color: "#7FD4FF", fontSize: 11 },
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
  resizeHandle: { position: "absolute", right: 0, top: 0, bottom: 0, width: 8, ...Platform.select({ web: { cursor: "col-resize", userSelect: "none" } }) },
  stripRename: { color: "#E5F3FF", fontSize: 14, fontWeight: "600", paddingVertical: 0, borderBottomWidth: 1, borderBottomColor: "#32B8FF", ...Platform.select({ web: { outlineStyle: "none" } }) },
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
  statusNote: { color: "#7FD4FF", fontSize: 12, fontStyle: "italic", marginBottom: 4 },
  para: { marginBottom: 8 },
  h: { color: "#F2FAFF", fontWeight: "800", textDecorationLine: "underline", textDecorationColor: "#32B8FF", marginTop: 10, marginBottom: 6 },
  h1: { fontSize: 22, lineHeight: 30 },
  h2: { fontSize: 18, lineHeight: 26 },
  h3: { fontSize: 16, lineHeight: 24, textDecorationLine: "none", color: "#9BDFFF" },
  bold: { fontWeight: "800", color: "#FFFFFF" },
  inlineCode: { fontFamily: MONO, fontSize: 13, color: "#9BDFFF", backgroundColor: "#0B2540" },
  liRow: { flexDirection: "row", marginBottom: 4 },
  liText: { flex: 1 },
  marker: { color: "#55BFFF", minWidth: 26 },
  quoteBox: { borderLeftWidth: 3, borderLeftColor: "#32B8FF", paddingLeft: 10, marginBottom: 8 },
  quoteText: { fontStyle: "italic", color: "#B7D6EC" },
  hrLine: { height: 1, backgroundColor: "#16466A", marginVertical: 10 },
  codeBox: { backgroundColor: "#07121F", borderColor: "#16466A", borderWidth: 1, borderRadius: 10, padding: 10, marginBottom: 8 },
  codeText: { color: "#CFE9FF", fontFamily: MONO, fontSize: 13, lineHeight: 19 },
  feedbackBox: { marginTop: 8, borderColor: "#1D5A80", borderWidth: 1, borderRadius: 12, padding: 8, backgroundColor: "#0B2540" },
  feedbackInput: { color: "#F0F8FF", minHeight: 50, maxHeight: 120, fontSize: 13, ...Platform.select({ web: { outlineStyle: "none" } }) },
  feedbackRow: { flexDirection: "row", gap: 8, marginTop: 6 },
  feedbackBtn: { borderColor: "#1D5A80", borderWidth: 1, borderRadius: 12, paddingVertical: 5, paddingHorizontal: 12 },
  feedbackNote: { color: "#7FD4FF", fontSize: 11, fontStyle: "italic", marginTop: 6 }
});