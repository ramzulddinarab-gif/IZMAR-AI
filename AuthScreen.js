import React, { useState } from "react";
import { SafeAreaView, View, Text, TextInput, TouchableOpacity, ActivityIndicator, StyleSheet, Image } from "react-native";
import { supabase } from "./supabase";

export default function AuthScreen() {
  const [mode, setMode] = useState("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  async function submit() {
    if (busy) return;
    const e = email.trim();
    if (!e || password.length < 6) { setMsg("Enter your email and a password of at least 6 characters."); return; }
    setBusy(true);
    setMsg("");
    try {
      if (mode === "signin") {
        const { error } = await supabase.auth.signInWithPassword({ email: e, password });
        if (error) throw error;
      } else {
        const { data, error } = await supabase.auth.signUp({ email: e, password });
        if (error) throw error;
        if (!data.session) setMsg("Account created. Check your email to confirm it, then sign in.");
      }
    } catch (err) {
      setMsg(err.message || "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }

  async function reset() {
    const e = email.trim();
    if (!e) { setMsg("Type your email first, then tap Forgot password."); return; }
    const { error } = await supabase.auth.resetPasswordForEmail(e);
    setMsg(error ? error.message : "Password reset email sent.");
  }

  return (
    <SafeAreaView style={s.safe}>
      <View style={s.card}>
        <Image source={require("./assets/z-icon.png")} style={s.logo} />
        <Text style={s.title}>ZENTRIX <Text style={s.accent}>AI</Text></Text>
        <Text style={s.sub}>{mode === "signin" ? "Sign in to your chats" : "Create your account"}</Text>
        <TextInput style={s.input} value={email} onChangeText={setEmail} placeholder="Email"
          placeholderTextColor="#7893AB" autoCapitalize="none" keyboardType="email-address" />
        <TextInput style={s.input} value={password} onChangeText={setPassword} placeholder="Password"
          placeholderTextColor="#7893AB" secureTextEntry onSubmitEditing={submit} />
        {msg ? <Text style={s.msg}>{msg}</Text> : null}
        <TouchableOpacity style={s.btn} onPress={submit} disabled={busy}>
          {busy ? <ActivityIndicator color="#fff" /> : <Text style={s.btnText}>{mode === "signin" ? "Sign in" : "Sign up"}</Text>}
        </TouchableOpacity>
        <TouchableOpacity onPress={() => { setMode(m => (m === "signin" ? "signup" : "signin")); setMsg(""); }}>
          <Text style={s.link}>{mode === "signin" ? "No account? Sign up" : "Have an account? Sign in"}</Text>
        </TouchableOpacity>
        {mode === "signin" && (
          <TouchableOpacity onPress={reset}><Text style={s.link}>Forgot password?</Text></TouchableOpacity>
        )}
      </View>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#050B16", alignItems: "center", justifyContent: "center" },
  card: { width: "100%", maxWidth: 380, padding: 24, gap: 12, alignItems: "stretch" },
  logo: { width: 64, height: 64, borderRadius: 32, alignSelf: "center", borderWidth: 1.5, borderColor: "#28B8FF" },
  title: { color: "#E9F8FF", fontSize: 24, fontWeight: "800", letterSpacing: 2, textAlign: "center" },
  accent: { color: "#32B8FF" },
  sub: { color: "#83CFFF", fontSize: 13, textAlign: "center", marginBottom: 6 },
  input: { backgroundColor: "#0D1A29", borderWidth: 1, borderColor: "#1B5278", borderRadius: 12, color: "#F0F8FF", paddingHorizontal: 14, paddingVertical: 11, fontSize: 14 },
  btn: { backgroundColor: "#087FC2", borderRadius: 12, paddingVertical: 12, alignItems: "center" },
  btnText: { color: "#fff", fontWeight: "700", fontSize: 15 },
  link: { color: "#5CC8FF", textAlign: "center", fontSize: 13, marginTop: 4 },
  msg: { color: "#FFB4B4", fontSize: 12, textAlign: "center" }
});