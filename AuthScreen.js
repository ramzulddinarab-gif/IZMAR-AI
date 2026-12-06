import React, { useState } from "react";
import { SafeAreaView, View, Text, TextInput, TouchableOpacity, ActivityIndicator, StyleSheet, Image, ScrollView, Platform } from "react-native";
import { Mail, Lock, Eye, EyeOff, ArrowLeft } from "lucide-react-native";
import { supabase } from "./supabase";
import GoogleButton from "./GoogleButton";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PW = 6;
const webOrigin = () => (Platform.OS === "web" && typeof window !== "undefined" ? window.location.origin : undefined);
const cleanUrl = () => {
  if (Platform.OS === "web" && typeof window !== "undefined" && window.history) {
    window.history.replaceState(null, "", window.location.pathname);
  }
};

function friendly(message) {
  const m = String(message || "");
  if (/invalid login credentials/i.test(m)) return "Wrong email or password.";
  if (/email not confirmed/i.test(m)) return "Please confirm your email first. Check your inbox.";
  if (/rate limit|too many|security purposes/i.test(m)) return "Too many attempts. Please wait a minute and try again.";
  if (/different from the old|same password/i.test(m)) return "Choose a password you have not used before.";
  return m || "Something went wrong. Please try again.";
}

function Field({ icon: Icon, secure, invalid, onSubmit, ...input }) {
  const [show, setShow] = useState(false);
  const [focus, setFocus] = useState(false);
  return (
    <View style={[s.field, focus && s.fieldFocus, invalid && s.fieldInvalid]}>
      <Icon size={17} color={invalid ? "#FF8A8A" : focus ? "#32B8FF" : "#7893AB"} strokeWidth={2} />
      <TextInput
        {...input}
        style={s.fieldInput}
        placeholderTextColor="#617D96"
        secureTextEntry={secure && !show}
        autoCapitalize="none"
        autoCorrect={false}
        onFocus={() => setFocus(true)}
        onBlur={() => setFocus(false)}
        onSubmitEditing={onSubmit}
      />
      {secure ? (
        <TouchableOpacity
          onPress={() => setShow(v => !v)}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          accessibilityLabel={show ? "Hide password" : "Show password"}
        >
          {show ? <EyeOff size={18} color="#9BDFFF" strokeWidth={2} /> : <Eye size={18} color="#9BDFFF" strokeWidth={2} />}
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

function Primary({ label, busy, onPress }) {
  return (
    <TouchableOpacity style={[s.btn, busy && s.btnBusy]} onPress={onPress} disabled={busy} activeOpacity={0.85}>
      {busy ? <ActivityIndicator color="#fff" /> : <Text style={s.btnText}>{label}</Text>}
    </TouchableOpacity>
  );
}

function Note({ msg }) {
  if (!msg) return null;
  const ok = msg.type === "ok";
  return (
    <View style={[s.note, ok ? s.noteOk : s.noteErr]}>
      <Text style={[s.noteText, ok ? s.noteTextOk : s.noteTextErr]}>{msg.text}</Text>
    </View>
  );
}

function Shell({ children }) {
  return (
    <SafeAreaView style={s.safe}>
      <ScrollView contentContainerStyle={s.scroll} keyboardShouldPersistTaps="handled">
        <View style={s.card}>
          <Image source={require("./assets/z-icon.png")} style={s.logo} />
          <Text style={s.title}>ZENTRIX <Text style={s.accent}>AI</Text></Text>
          <Text style={s.tag}>BEYOND INTELLIGENCE. BEYOND LIMITS.</Text>
          {children}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

export default function AuthScreen({ expired }) {
  const [mode, setMode] = useState(expired ? "forgot" : "signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [msg, setMsg] = useState(
    expired ? { type: "err", text: "That reset link has expired or was already used. Enter your email to get a new one." } : null
  );

  const mismatch = mode === "signup" && confirm.length > 0 && confirm !== password;

  function switchMode(next) {
    setMode(next);
    setMsg(null);
    setSent(false);
    setPassword("");
    setConfirm("");
  }

  const fail = text => setMsg({ type: "err", text });

  async function signIn() {
    if (busy) return;
    const e = email.trim();
    if (!EMAIL_RE.test(e)) return fail("Enter a valid email address.");
    if (!password) return fail("Enter your password.");
    setBusy(true);
    setMsg(null);
    try {
      const { error } = await supabase.auth.signInWithPassword({ email: e, password });
      if (error) throw error;
    } catch (err) {
      fail(friendly(err.message));
    } finally {
      setBusy(false);
    }
  }

  async function signUp() {
    if (busy) return;
    const e = email.trim();
    if (!EMAIL_RE.test(e)) return fail("Enter a valid email address.");
    if (password.length < MIN_PW) return fail(`Your password needs at least ${MIN_PW} characters.`);
    if (password !== confirm) return fail("The two passwords do not match.");
    setBusy(true);
    setMsg(null);
    try {
      const { data, error } = await supabase.auth.signUp({ email: e, password });
      if (error) throw error;
      if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
        fail("This email already has an account. Sign in instead.");
      } else if (!data.session) {
        setMsg({ type: "ok", text: "Account created. Check your email to confirm it, then sign in." });
      }
    } catch (err) {
      fail(friendly(err.message));
    } finally {
      setBusy(false);
    }
  }

  async function sendReset() {
    if (busy) return;
    const e = email.trim();
    if (!EMAIL_RE.test(e)) return fail("Enter a valid email address.");
    setBusy(true);
    setMsg(null);
    try {
      const redirectTo = webOrigin();
      const { error } = await supabase.auth.resetPasswordForEmail(e, redirectTo ? { redirectTo } : undefined);
      if (error) throw error;
      setSent(true);
    } catch (err) {
      fail(friendly(err.message));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Shell>
      {mode === "forgot" ? (
        <>
          <TouchableOpacity style={s.back} onPress={() => switchMode("signin")}>
            <ArrowLeft size={16} color="#9BDFFF" strokeWidth={2.2} />
            <Text style={s.backText}>Back to sign in</Text>
          </TouchableOpacity>
          {sent ? (
            <View style={s.sentBox}>
              <View style={s.sentIcon}><Text style={s.sentTick}>✓</Text></View>
              <Text style={s.h}>Check your inbox</Text>
              <Text style={s.p}>
                If an account exists for <Text style={s.strong}>{email.trim()}</Text>, a reset link is on its way. It can take a minute and may land in spam.
              </Text>
              <TouchableOpacity onPress={() => setSent(false)}>
                <Text style={s.link}>Use a different email or send again</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <>
              <Text style={s.h}>Forgot your password?</Text>
              <Text style={s.p}>Enter the email you signed up with and we will send you a link to choose a new password.</Text>
              <Field icon={Mail} value={email} onChangeText={setEmail} placeholder="Email" keyboardType="email-address" autoComplete="email" onSubmit={sendReset} />
              <Note msg={msg} />
              <Primary label="Send reset link" busy={busy} onPress={sendReset} />
            </>
          )}
        </>
      ) : (
        <>
          <View style={s.tabs}>
            {[["signin", "Sign in"], ["signup", "Sign up"]].map(([key, label]) => (
              <TouchableOpacity key={key} style={[s.tab, mode === key && s.tabActive]} onPress={() => switchMode(key)}>
                <Text style={[s.tabText, mode === key && s.tabTextActive]}>{label}</Text>
              </TouchableOpacity>
            ))}
          </View>
          <Text style={s.sub}>{mode === "signin" ? "Welcome back. Sign in to your chats." : "Create an account to save your chats."}</Text>

          <Field icon={Mail} value={email} onChangeText={setEmail} placeholder="Email" keyboardType="email-address" autoComplete="email" />
          <Field
            icon={Lock}
            secure
            value={password}
            onChangeText={setPassword}
            placeholder={mode === "signin" ? "Password" : `Password (at least ${MIN_PW} characters)`}
            autoComplete={mode === "signin" ? "current-password" : "new-password"}
            onSubmit={mode === "signin" ? signIn : undefined}
          />
          {mode === "signup" && (
            <Field
              icon={Lock}
              secure
              invalid={mismatch}
              value={confirm}
              onChangeText={setConfirm}
              placeholder="Confirm password"
              autoComplete="new-password"
              onSubmit={signUp}
            />
          )}
          {mismatch ? <Text style={s.hint}>The passwords do not match yet.</Text> : null}
          {mode === "signin" && (
            <TouchableOpacity style={s.forgot} onPress={() => switchMode("forgot")}>
              <Text style={s.link}>Forgot password?</Text>
            </TouchableOpacity>
          )}
          <Note msg={msg} />
          <Primary label={mode === "signin" ? "Sign in" : "Create account"} busy={busy} onPress={mode === "signin" ? signIn : signUp} />
          <GoogleButton onError={text => setMsg(text ? { type: "err", text } : null)} />
        </>
      )}
    </Shell>
  );
}

export function ResetPasswordScreen({ onDone }) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [msg, setMsg] = useState(null);
  const mismatch = confirm.length > 0 && confirm !== password;

  async function save() {
    if (busy || done) return;
    if (password.length < MIN_PW) return setMsg({ type: "err", text: `Your password needs at least ${MIN_PW} characters.` });
    if (password !== confirm) return setMsg({ type: "err", text: "The two passwords do not match." });
    setBusy(true);
    setMsg(null);
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
      setDone(true);
      cleanUrl();
      setTimeout(onDone, 1400);
    } catch (err) {
      setMsg({ type: "err", text: friendly(err.message) });
    } finally {
      setBusy(false);
    }
  }

  async function cancel() {
    await supabase.auth.signOut();
    cleanUrl();
    onDone();
  }

  return (
    <Shell>
      {done ? (
        <View style={s.sentBox}>
          <View style={s.sentIcon}><Text style={s.sentTick}>✓</Text></View>
          <Text style={s.h}>Password updated</Text>
          <Text style={s.p}>Taking you to your chats...</Text>
        </View>
      ) : (
        <>
          <Text style={s.h}>Choose a new password</Text>
          <Text style={s.p}>Pick something you have not used before. You will stay signed in afterwards.</Text>
          <Field icon={Lock} secure value={password} onChangeText={setPassword} placeholder={`New password (at least ${MIN_PW} characters)`} autoComplete="new-password" />
          <Field icon={Lock} secure invalid={mismatch} value={confirm} onChangeText={setConfirm} placeholder="Confirm new password" autoComplete="new-password" onSubmit={save} />
          {mismatch ? <Text style={s.hint}>The passwords do not match yet.</Text> : null}
          <Note msg={msg} />
          <Primary label="Update password" busy={busy} onPress={save} />
          <TouchableOpacity onPress={cancel}><Text style={s.link}>Cancel</Text></TouchableOpacity>
        </>
      )}
    </Shell>
  );
}

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#050B16" },
  scroll: { flexGrow: 1, alignItems: "center", justifyContent: "center", padding: 18 },
  card: {
    width: "100%", maxWidth: 410, backgroundColor: "#0A1624", borderWidth: 1, borderColor: "#16466A",
    borderRadius: 22, padding: 26, gap: 12,
    ...Platform.select({ web: { boxShadow: "0 12px 48px rgba(8,127,194,0.18)" } })
  },
  logo: { width: 64, height: 64, borderRadius: 32, alignSelf: "center", borderWidth: 1.5, borderColor: "#28B8FF" },
  title: { color: "#E9F8FF", fontSize: 24, fontWeight: "800", letterSpacing: 2, textAlign: "center" },
  accent: { color: "#32B8FF" },
  tag: { color: "#55BFFF", fontSize: 8, letterSpacing: 1.4, textAlign: "center", marginTop: -6, marginBottom: 6 },
  tabs: { flexDirection: "row", backgroundColor: "#0D1A29", borderRadius: 14, padding: 4, gap: 4, borderWidth: 1, borderColor: "#123A5A" },
  tab: { flex: 1, alignItems: "center", paddingVertical: 9, borderRadius: 10 },
  tabActive: { backgroundColor: "#0D3150" },
  tabText: { color: "#7893AB", fontWeight: "700", fontSize: 13 },
  tabTextActive: { color: "#E9F8FF" },
  sub: { color: "#83CFFF", fontSize: 13, textAlign: "center", marginBottom: 2 },
  field: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: "#0D1A29", borderWidth: 1, borderColor: "#1B5278", borderRadius: 14, paddingHorizontal: 14, height: 50 },
  fieldFocus: { borderColor: "#32B8FF", backgroundColor: "#0B2238" },
  fieldInvalid: { borderColor: "#FF8A8A" },
  fieldInput: { flex: 1, color: "#F0F8FF", fontSize: 14, paddingVertical: 0, ...Platform.select({ web: { outlineStyle: "none" } }) },
  btn: { backgroundColor: "#087FC2", borderRadius: 14, height: 50, alignItems: "center", justifyContent: "center", marginTop: 2 },
  btnBusy: { opacity: 0.7 },
  btnText: { color: "#fff", fontWeight: "800", fontSize: 15, letterSpacing: 0.5 },
  link: { color: "#5CC8FF", textAlign: "center", fontSize: 13, fontWeight: "600" },
  forgot: { alignSelf: "flex-end", marginTop: -2 },
  hint: { color: "#FF8A8A", fontSize: 12, marginTop: -4 },
  note: { borderRadius: 12, borderWidth: 1, paddingVertical: 9, paddingHorizontal: 12 },
  noteErr: { backgroundColor: "#2A1218", borderColor: "#6B2A35" },
  noteOk: { backgroundColor: "#0E2A1F", borderColor: "#1F6B4A" },
  noteText: { fontSize: 12.5, lineHeight: 18, textAlign: "center" },
  noteTextErr: { color: "#FFB4B4" },
  noteTextOk: { color: "#8FF0C0" },
  back: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start" },
  backText: { color: "#9BDFFF", fontSize: 13, fontWeight: "700" },
  h: { color: "#E9F8FF", fontSize: 18, fontWeight: "800", textAlign: "center" },
  p: { color: "#9FB8CC", fontSize: 13, lineHeight: 19, textAlign: "center" },
  strong: { color: "#E9F8FF", fontWeight: "700" },
  sentBox: { alignItems: "center", gap: 10, paddingVertical: 8 },
  sentIcon: { width: 56, height: 56, borderRadius: 28, backgroundColor: "#0E2A1F", borderWidth: 1, borderColor: "#1F6B4A", alignItems: "center", justifyContent: "center" },
  sentTick: { color: "#8FF0C0", fontSize: 26, fontWeight: "800" }
});