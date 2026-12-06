import { Platform } from "react-native";

const OPEN = "[[DOC:";
const CLOSE = "[[/DOC]]";
const FENCE = "```";
const LIST_RE = /^(\s*)([-•*]|\d{1,3}[.)]|[ivxIVX]{2,5}[.)]|[a-zA-Z][.)])\s+(\S.*)$/;
const HEAD_RE = /^(#{1,4})\s+(.+)$/;
const HR_RE = /^\s*([-_*])\1{2,}\s*$/;
const QUOTE_RE = /^\s*>\s?(.*)$/;
const INLINE = /(\*\*[^*\n]+\*\*|`[^`\n]+`)/g;

/* ---------- finding documents inside an AI reply ---------- */

// Splits a reply into text parts and document parts. Works while the reply is still streaming.
export function parseMessage(content, streaming) {
  const text = String(content || "");
  const out = [];
  let pos = 0;
  let n = 0;
  const clean = s => (streaming ? s.replace(/\[\[[^\]]{0,60}$/, "") : s);
  while (pos < text.length) {
    const s = text.indexOf(OPEN, pos);
    if (s < 0) { out.push({ type: "text", v: clean(text.slice(pos)) }); break; }
    if (s > pos) out.push({ type: "text", v: text.slice(pos, s) });
    const hEnd = text.indexOf("]]", s);
    if (hEnd < 0) break; // the title is still arriving
    const title = text.slice(s + OPEN.length, hEnd).trim() || "Document";
    const start = hEnd + 2;
    const e = text.indexOf(CLOSE, start);
    if (e < 0) {
      out.push({ type: "doc", n: n++, title, body: text.slice(start).replace(/^[ \t]*\n/, ""), complete: !streaming });
      break;
    }
    out.push({ type: "doc", n: n++, title, body: text.slice(start, e).replace(/^[ \t]*\n/, "").trimEnd(), complete: true });
    pos = e + CLOSE.length;
  }
  return out;
}

export function getDoc(content, streaming, n) {
  return parseMessage(content, streaming).filter(s => s.type === "doc")[n] || null;
}

// remove only the marker lines (keeps the document text), used for copy
export function stripMarkers(t) {
  return String(t).replace(/^[ \t]*\[\[(DOC:[^\]\n]*|\/DOC)\]\][ \t]*\n?/gm, "");
}

// text to read aloud: skips the document body
export function speechText(t) {
  const txt = parseMessage(t, false).filter(s => s.type === "text").map(s => s.v).join("\n\n").trim();
  return txt || "Your document is ready.";
}

/* ---------- turning the document body into blocks ---------- */

export function parseBlocks(text) {
  const blocks = [];
  let para = [];
  let code = null;
  const flush = () => { if (para.length) { blocks.push({ t: "p", v: para.join("\n") }); para = []; } };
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
      blocks.push({ t: "li", indent: Math.min(3, Math.floor(m[1].replace(/\t/g, "  ").length / 2)), marker: m[2], bullet: /^[-•*]$/.test(m[2]), v: m[3] });
    } else para.push(raw);
  }
  flush();
  if (code) blocks.push({ t: "code", v: code.join("\n") });
  return blocks;
}

export function plainText(body) {
  return String(body)
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/\*\*/g, "")
    .replace(/```[a-z]*/gi, "")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/^\s*>\s?/gm, "")
    .replace(/^\s*([-_*])\1{2,}\s*$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/* ---------- downloads (web) ---------- */

const safeName = title => String(title || "document").replace(/[^\w\- ]+/g, "").trim().slice(0, 60) || "document";

function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function downloadTxt(title, body) {
  saveBlob(new Blob([plainText(body)], { type: "text/plain;charset=utf-8" }), safeName(title) + ".txt");
}

export async function downloadDocx(title, body) {
  const { Document, Packer, Paragraph, TextRun, HeadingLevel, BorderStyle } = await import("docx");
  const runs = (text, extra = {}) => String(text).split(INLINE).filter(Boolean).map(p => {
    if (/^\*\*[^*\n]+\*\*$/.test(p)) return new TextRun({ ...extra, text: p.slice(2, -2), bold: true });
    if (p.length > 2 && p[0] === "`" && p.endsWith("`")) return new TextRun({ ...extra, text: p.slice(1, -1), font: "Consolas" });
    return new TextRun({ ...extra, text: p });
  });
  const H = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3];
  const kids = [];
  for (const b of parseBlocks(body)) {
    if (b.t === "h") {
      kids.push(new Paragraph({ heading: H[b.level - 1], children: runs(b.v), spacing: { before: 240, after: 120 } }));
    } else if (b.t === "p") {
      const lines = b.v.split("\n");
      lines.forEach((ln, i) => kids.push(new Paragraph({ children: runs(ln), spacing: { after: i === lines.length - 1 ? 160 : 0 } })));
    } else if (b.t === "li") {
      kids.push(b.bullet
        ? new Paragraph({ children: runs(b.v), bullet: { level: b.indent } })
        : new Paragraph({ children: runs(`${b.marker} ${b.v}`), indent: { left: 360 + b.indent * 360 } }));
    } else if (b.t === "quote") {
      kids.push(new Paragraph({ children: runs(b.v, { italics: true }), indent: { left: 480 }, spacing: { after: 120 } }));
    } else if (b.t === "hr") {
      kids.push(new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: "999999", space: 1 } }, spacing: { after: 160 } }));
    } else if (b.t === "code") {
      b.v.split("\n").forEach(ln => kids.push(new Paragraph({ children: [new TextRun({ text: ln || " ", font: "Consolas", size: 20 })] })));
    }
  }
  const doc = new Document({ title: String(title), sections: [{ children: kids }] });
  saveBlob(await Packer.toBlob(doc), safeName(title) + ".docx");
}

const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const inl = t => esc(t).replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>").replace(/`([^`\n]+)`/g, "<code>$1</code>");

function toHtml(body) {
  return parseBlocks(body).map(b => {
    if (b.t === "h") return `<h${b.level}>${inl(b.v)}</h${b.level}>`;
    if (b.t === "p") return `<p>${inl(b.v).replace(/\n/g, "<br>")}</p>`;
    if (b.t === "li") return `<div class="li" style="margin-left:${b.indent * 22}px"><span>${b.bullet ? "•" : esc(b.marker)}</span><div>${inl(b.v)}</div></div>`;
    if (b.t === "quote") return `<blockquote>${inl(b.v)}</blockquote>`;
    if (b.t === "hr") return "<hr>";
    return `<pre>${esc(b.v)}</pre>`;
  }).join("\n");
}

// Opens the browser's print dialog on a clean page: choose "Save as PDF"
export function downloadPdf(title, body) {
  const w = window.open("", "_blank");
  if (!w) throw new Error("Allow pop-ups for this site to save as PDF.");
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(safeName(title))}</title><style>
    body{font-family:Georgia,'Times New Roman',serif;font-size:12pt;line-height:1.55;color:#111;max-width:760px;margin:0 auto;padding:28px}
    h1{font-size:22pt;margin:0 0 12px}h2{font-size:16pt;margin:22px 0 8px}h3{font-size:13pt;margin:16px 0 6px}
    p{margin:0 0 10px}.li{display:flex;gap:8px;margin-bottom:4px}blockquote{border-left:3px solid #999;margin:8px 0;padding-left:12px;color:#444;font-style:italic}
    pre{background:#f4f4f4;padding:10px;border-radius:6px;white-space:pre-wrap;font-size:10pt}code{font-family:Consolas,monospace;background:#f4f4f4}hr{border:0;border-top:1px solid #bbb;margin:16px 0}
  </style></head><body>${toHtml(body)}</body></html>`);
  w.document.close();
  w.focus();
  setTimeout(() => w.print(), 350);
}

export const canDownload = Platform.OS === "web";
