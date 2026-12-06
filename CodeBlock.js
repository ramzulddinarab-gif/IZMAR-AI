import React, { useState } from "react";
import { View, Text, TouchableOpacity, StyleSheet, Platform } from "react-native";
import * as Clipboard from "expo-clipboard";
import { Copy, Check } from "lucide-react-native";

const MONO = Platform.select({ ios: "Menlo", android: "monospace", default: "monospace" });

export default function CodeBlock({ code }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await Clipboard.setStringAsync(String(code));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch (e) {}
  }

  return (
    <View style={styles.box}>
      <View style={styles.bar}>
        <TouchableOpacity style={styles.btn} onPress={copy} activeOpacity={0.7}>
          {copied ? <Check size={13} color="#9BDFFF" strokeWidth={2.4} /> : <Copy size={13} color="#9BDFFF" strokeWidth={2.2} />}
          <Text style={styles.btnText}>{copied ? "Copied" : "Copy"}</Text>
        </TouchableOpacity>
      </View>
      <Text style={styles.code} selectable>{code}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { backgroundColor: "#07121F", borderColor: "#16466A", borderWidth: 1, borderRadius: 10, marginBottom: 8, overflow: "hidden" },
  bar: { flexDirection: "row", justifyContent: "flex-end", paddingHorizontal: 8, paddingTop: 6, paddingBottom: 2, borderBottomWidth: 1, borderBottomColor: "#0F2B44" },
  btn: { flexDirection: "row", alignItems: "center", gap: 5, paddingVertical: 3, paddingHorizontal: 8, borderRadius: 8 },
  btnText: { color: "#9BDFFF", fontSize: 11, fontWeight: "700" },
  code: { color: "#CFE9FF", fontFamily: MONO, fontSize: 13, lineHeight: 19, padding: 10 }
});
