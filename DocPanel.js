import React, { useState } from "react";
import { View, Text, TouchableOpacity, ScrollView, StyleSheet, ActivityIndicator } from "react-native";
import * as Clipboard from "expo-clipboard";
import { X, Copy, Check, Download, FileText } from "lucide-react-native";
import { downloadDocx, downloadPdf, downloadTxt, plainText, canDownload } from "./docs";

// the clickable card shown inside the chat bubble
export function DocCard({ title, writing, active, onPress }) {
  return (
    <TouchableOpacity style={[s.card, active && s.cardActive]} onPress={onPress} activeOpacity={0.8}>
      <View style={s.cardIcon}><FileText size={20} color="#9BDFFF" strokeWidth={2} /></View>
      <View style={{ flex: 1 }}>
        <Text style={s.cardTitle} numberOfLines={1}>{title}</Text>
        <Text style={s.cardMeta}>{writing ? "Writing document..." : active ? "Open in side panel" : "Document • tap to open"}</Text>
      </View>
      {writing ? <ActivityIndicator size="small" color="#32B8FF" /> : <Text style={s.cardAction}>{active ? "Close" : "Open"}</Text>}
    </TouchableOpacity>
  );
}

function Btn({ icon: Icon, label, onPress, disabled }) {
  return (
    <TouchableOpacity style={[s.btn, disabled && { opacity: 0.4 }]} onPress={onPress} disabled={disabled} activeOpacity={0.7}>
      <Icon size={14} color="#9BDFFF" strokeWidth={2.2} />
      <Text style={s.btnText}>{label}</Text>
    </TouchableOpacity>
  );
}

// the right panel. `children` is the formatted document body.
export default function DocPanel({ doc, width, isWide, onClose, children }) {
  const [copied, setCopied] = useState(false);
  const [err, setErr] = useState("");
  const [working, setWorking] = useState("");
  const ready = doc.complete;

  async function copy() {
    try {
      await Clipboard.setStringAsync(plainText(doc.body));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch (e) {}
  }

  async function run(kind, fn) {
    setErr("");
    setWorking(kind);
    try { await fn(doc.title, doc.body); }
    catch (e) { setErr(e.message || "Could not create the file."); }
    finally { setWorking(""); }
  }

  return (
    <View style={[s.panel, isWide ? { width } : { flex: 1 }]}>
      <View style={s.head}>
        <FileText size={16} color="#55BFFF" strokeWidth={2.2} />
        <Text style={s.title} numberOfLines={1}>{doc.title}</Text>
        <TouchableOpacity onPress={onClose} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
          <X size={20} color="#9BDFFF" strokeWidth={2.2} />
        </TouchableOpacity>
      </View>
      <View style={s.tools}>
        <Btn icon={copied ? Check : Copy} label={copied ? "Copied" : "Copy"} onPress={copy} disabled={!doc.body} />
        {canDownload && (
          <>
            <Btn icon={Download} label={working === "docx" ? "..." : "Word"} onPress={() => run("docx", downloadDocx)} disabled={!ready || !!working} />
            <Btn icon={Download} label="PDF" onPress={() => run("pdf", downloadPdf)} disabled={!ready || !!working} />
            <Btn icon={Download} label="Text" onPress={() => run("txt", downloadTxt)} disabled={!ready || !!working} />
          </>
        )}
      </View>
      {!!err && <Text style={s.err}>{err}</Text>}
      {!ready && <Text style={s.writing}>Writing...</Text>}
      <ScrollView style={{ flex: 1 }} contentContainerStyle={s.body}>{children}</ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  card: { flexDirection: "row", alignItems: "center", gap: 12, backgroundColor: "#0B2540", borderWidth: 1, borderColor: "#1D5A80", borderRadius: 12, padding: 12, marginVertical: 6 },
  cardActive: { borderColor: "#32B8FF", backgroundColor: "#0D3150" },
  cardIcon: { width: 38, height: 38, borderRadius: 10, backgroundColor: "#07121F", alignItems: "center", justifyContent: "center" },
  cardTitle: { color: "#E5F3FF", fontSize: 14, fontWeight: "700" },
  cardMeta: { color: "#7893AB", fontSize: 11, marginTop: 2 },
  cardAction: { color: "#32B8FF", fontSize: 12, fontWeight: "800" },
  panel: { backgroundColor: "#0A1523", borderLeftWidth: 1, borderLeftColor: "#123A5A" },
  head: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 14, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: "#123A5A" },
  title: { flex: 1, color: "#E9F8FF", fontSize: 14, fontWeight: "800" },
  tools: { flexDirection: "row", flexWrap: "wrap", gap: 8, paddingHorizontal: 14, paddingVertical: 10 },
  btn: { flexDirection: "row", alignItems: "center", gap: 6, borderColor: "#1D5A80", borderWidth: 1, borderRadius: 12, paddingVertical: 5, paddingHorizontal: 10 },
  btnText: { color: "#9BDFFF", fontSize: 11, fontWeight: "700" },
  err: { color: "#FF8A8A", fontSize: 11, paddingHorizontal: 14, paddingBottom: 6 },
  writing: { color: "#7FD4FF", fontSize: 11, fontStyle: "italic", paddingHorizontal: 14, paddingBottom: 6 },
  body: { padding: 16, paddingBottom: 40 }
});
