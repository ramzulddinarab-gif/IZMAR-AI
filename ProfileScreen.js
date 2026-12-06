import React, { useEffect, useState } from "react";
import { View, Text, TextInput, TouchableOpacity, ScrollView, Image, StyleSheet, ActivityIndicator, Platform } from "react-native";
import * as Clipboard from "expo-clipboard";
import { Pencil, Copy, Check, LogOut, X } from "lucide-react-native";
import { supabase } from "./supabase";

const fmtDate = v => (v ? new Date(v).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" }) : "-");
const fmtTime = v => (v ? new Date(v).toLocaleString() : "-");

function Row({ label, children }) {
  return (
    <View style={s.row}>
      <Text style={s.label}>{label}</Text>
      {children}
    </View>
  );
}

export default function ProfileScreen({ user, api, chatCount, messageCount, onClose, onSignOut }) {
  const meta = user.user_metadata || {};
  const app = user.app_metadata || {};
  const providers = app.providers || [app.provider].filter(Boolean);
  const usesGoogle = providers.includes("google");
  const methods = [providers.includes("email") && "Email & password", usesGoogle && "Google"].filter(Boolean).join(" + ") || "Email";
  const name = meta.full_name || meta.name || String(user.email || "").split("@")[0];
  const avatar = meta.avatar_url || meta.picture;

  const [feedbackCount, setFeedbackCount] = useState(null);
  const [mode, setMode] = useState("view"); // view | enter | code
  const [newEmail, setNewEmail] = useState("");
  const [code, setCode] = useState("");
  const [token, setToken] = useState("");
  const [sentTo, setSentTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [info, setInfo] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    supabase.from("feedback").select("*", { count: "exact", head: true })
      .then(({ count, error }) => { if (!error) setFeedbackCount(count || 0); });
  }, []);

  function cancel() { setMode("view"); setNewEmail(""); setCode(""); setToken(""); setErr(""); }

  async function sendCode() {
    setErr(""); setInfo(""); setBusy(true);
    try {
      const r = await api("/api/email-change/start", { newEmail: newEmail.trim() });
      setToken(r.token); setSentTo(r.sentTo || user.email); setCode(""); setMode("code");
    } catch (e) { setErr(e.message); }
    finally { setBusy(false); }
  }

  async function confirm() {
    setErr(""); setBusy(true);
    try {
      const r = await api("/api/email-change/confirm", { token, code: code.trim() });
      setMode("view"); setNewEmail(""); setCode(""); setToken("");
      setInfo(`Your email is now ${r.email}.`);
      const { error } = await supabase.auth.refreshSession();
      if (error) onSignOut(); // old session no longer valid: sign in again with the new email
    } catch (e) { setErr(e.message); }
    finally { setBusy(false); }
  }

  async function copyId() {
    try { await Clipboard.setStringAsync(user.id); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch (e) {}
  }

  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={s.wrap}>
      <View style={s.card}>
        <View style={s.top}>
          {avatar ? <Image source={{ uri: avatar }} style={s.avatar} /> : (
            <View style={[s.avatar, s.avatarFallback]}><Text style={s.avatarText}>{(name[0] || "?").toUpperCase()}</Text></View>
          )}
          <View style={{ flex: 1 }}>
            <Text style={s.name} numberOfLines={1}>{name}</Text>
            <Text style={s.sub} numberOfLines={1}>{user.email}</Text>
          </View>
          <TouchableOpacity onPress={onClose} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
            <X size={20} color="#9BDFFF" strokeWidth={2.2} />
          </TouchableOpacity>
        </View>

        {!!info && <Text style={s.info}>{info}</Text>}

        <Row label="EMAIL">
          {mode === "view" ? (
            <View style={s.valueRow}>
              <Text style={s.value} numberOfLines={1}>{user.email}</Text>
              {usesGoogle ? (
                <Text style={s.hint}>Managed by Google</Text>
              ) : (
                <TouchableOpacity style={s.editBtn} onPress={() => { setInfo(""); setErr(""); setMode("enter"); }}>
                  <Pencil size={13} color="#9BDFFF" strokeWidth={2.2} />
                  <Text style={s.editText}>Edit</Text>
                </TouchableOpacity>
              )}
            </View>
          ) : mode === "enter" ? (
            <View>
              <TextInput
                style={s.input} value={newEmail} onChangeText={setNewEmail} placeholder="New email address"
                placeholderTextColor="#7893AB" autoCapitalize="none" keyboardType="email-address" autoComplete="off" autoFocus
              />
              <Text style={s.hint}>We will send a 6-digit code to your current email ({user.email}) to confirm it is you.</Text>
              <View style={s.btnRow}>
                <TouchableOpacity style={[s.primary, (busy || !newEmail.trim()) && s.dim]} onPress={sendCode} disabled={busy || !newEmail.trim()}>
                  {busy ? <ActivityIndicator color="#fff" size="small" /> : <Text style={s.primaryText}>Send code</Text>}
                </TouchableOpacity>
                <TouchableOpacity style={s.ghost} onPress={cancel}><Text style={s.ghostText}>Cancel</Text></TouchableOpacity>
              </View>
            </View>
          ) : (
            <View>
              <Text style={s.hint}>Enter the code we sent to {sentTo}. Your new email will be {newEmail.trim().toLowerCase()}.</Text>
              <TextInput
                style={[s.input, s.codeInput]} value={code} onChangeText={t => setCode(t.replace(/\D/g, "").slice(0, 6))}
                placeholder="000000" placeholderTextColor="#4B6A85" keyboardType="number-pad" maxLength={6}
                textContentType="oneTimeCode" autoComplete="off" autoFocus
              />
              <View style={s.btnRow}>
                <TouchableOpacity style={[s.primary, (busy || code.length !== 6) && s.dim]} onPress={confirm} disabled={busy || code.length !== 6}>
                  {busy ? <ActivityIndicator color="#fff" size="small" /> : <Text style={s.primaryText}>Confirm change</Text>}
                </TouchableOpacity>
                <TouchableOpacity style={s.ghost} onPress={sendCode} disabled={busy}><Text style={s.ghostText}>Resend</Text></TouchableOpacity>
                <TouchableOpacity style={s.ghost} onPress={cancel}><Text style={s.ghostText}>Cancel</Text></TouchableOpacity>
              </View>
            </View>
          )}
          {!!err && <Text style={s.err}>{err}</Text>}
        </Row>

        <Row label="SIGN-IN METHOD"><Text style={s.value}>{methods}</Text></Row>
        <Row label="MEMBER SINCE"><Text style={s.value}>{fmtDate(user.created_at)}</Text></Row>
        <Row label="LAST SIGN-IN"><Text style={s.value}>{fmtTime(user.last_sign_in_at)}</Text></Row>

        <View style={s.stats}>
          <View style={s.stat}><Text style={s.statNum}>{chatCount}</Text><Text style={s.statLabel}>Chats</Text></View>
          <View style={s.stat}><Text style={s.statNum}>{messageCount}</Text><Text style={s.statLabel}>Messages</Text></View>
          <View style={s.stat}><Text style={s.statNum}>{feedbackCount === null ? "-" : feedbackCount}</Text><Text style={s.statLabel}>Feedback</Text></View>
        </View>

        <Row label="ACCOUNT ID">
          <View style={s.valueRow}>
            <Text style={[s.value, { fontSize: 12 }]} numberOfLines={1}>{user.id}</Text>
            <TouchableOpacity onPress={copyId} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
              {copied ? <Check size={15} color="#9BDFFF" strokeWidth={2.4} /> : <Copy size={15} color="#7893AB" strokeWidth={2.2} />}
            </TouchableOpacity>
          </View>
        </Row>

        <TouchableOpacity style={s.signOut} onPress={onSignOut}>
          <LogOut size={15} color="#FF8A8A" strokeWidth={2.2} />
          <Text style={s.signOutText}>Sign out</Text>
        </TouchableOpacity>
      </View>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  wrap: { padding: 16, alignItems: "center" },
  card: { width: "100%", maxWidth: 560, backgroundColor: "#0D1A29", borderWidth: 1, borderColor: "#16466A", borderRadius: 18, padding: 18 },
  top: { flexDirection: "row", alignItems: "center", gap: 14, marginBottom: 14 },
  avatar: { width: 60, height: 60, borderRadius: 30, borderWidth: 1.5, borderColor: "#28B8FF" },
  avatarFallback: { backgroundColor: "#0D3150", alignItems: "center", justifyContent: "center" },
  avatarText: { color: "#9BDFFF", fontSize: 26, fontWeight: "800" },
  name: { color: "#E9F8FF", fontSize: 18, fontWeight: "800" },
  sub: { color: "#7893AB", fontSize: 12, marginTop: 2 },
  info: { color: "#7FE3A8", fontSize: 12, marginBottom: 8 },
  row: { borderTopWidth: 1, borderTopColor: "#123A5A", paddingVertical: 12 },
  label: { color: "#55BFFF", fontSize: 10, fontWeight: "800", letterSpacing: 1.2, marginBottom: 6 },
  valueRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  value: { flex: 1, color: "#E5F3FF", fontSize: 14 },
  hint: { color: "#7893AB", fontSize: 11, marginTop: 6 },
  editBtn: { flexDirection: "row", alignItems: "center", gap: 5, borderColor: "#1D5A80", borderWidth: 1, borderRadius: 12, paddingVertical: 4, paddingHorizontal: 10 },
  editText: { color: "#9BDFFF", fontSize: 11, fontWeight: "700" },
  input: { color: "#F0F8FF", fontSize: 14, borderWidth: 1, borderColor: "#1B5278", borderRadius: 12, paddingHorizontal: 12, paddingVertical: 9, backgroundColor: "#0B2540", ...Platform.select({ web: { outlineStyle: "none" } }) },
  codeInput: { marginTop: 8, letterSpacing: 8, fontSize: 20, textAlign: "center", fontWeight: "800" },
  btnRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 10 },
  primary: { backgroundColor: "#087FC2", borderRadius: 12, paddingVertical: 9, paddingHorizontal: 16, minWidth: 100, alignItems: "center" },
  primaryText: { color: "#fff", fontWeight: "800", fontSize: 13 },
  ghost: { borderColor: "#1D5A80", borderWidth: 1, borderRadius: 12, paddingVertical: 9, paddingHorizontal: 14 },
  ghostText: { color: "#9BDFFF", fontWeight: "700", fontSize: 13 },
  dim: { opacity: 0.4 },
  err: { color: "#FF8A8A", fontSize: 12, marginTop: 8 },
  stats: { flexDirection: "row", gap: 10, borderTopWidth: 1, borderTopColor: "#123A5A", paddingVertical: 14 },
  stat: { flex: 1, backgroundColor: "#0B2540", borderRadius: 12, paddingVertical: 12, alignItems: "center" },
  statNum: { color: "#E9F8FF", fontSize: 20, fontWeight: "800" },
  statLabel: { color: "#7893AB", fontSize: 11, marginTop: 2 },
  signOut: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, borderColor: "#5A2A2A", borderWidth: 1, borderRadius: 12, paddingVertical: 10, marginTop: 6 },
  signOutText: { color: "#FF8A8A", fontWeight: "800", fontSize: 13 }
});
