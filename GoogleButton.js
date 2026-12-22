import React, { useState } from "react";
import { Text, TouchableOpacity, View, StyleSheet, Platform, ActivityIndicator } from "react-native";
import { supabase } from "./supabase";

// Drop this under the Sign in / Sign up button in AuthScreen:
//   <GoogleButton onError={setError} />
// `onError` should be whatever function you already use to show an error message there.
export default function GoogleButton({ label = "Continue with Google", onError }) {
  const [busy, setBusy] = useState(false);

  async function go() {
    if (busy) return;
    setBusy(true);
    if (onError) onError("");
    try {
      if (Platform.OS === "web" && window.desktop) {
        // Desktop app: sign in through the normal browser
        const { data, error } = await supabase.auth.signInWithOAuth({
          provider: "google",
          options: { redirectTo: "http://127.0.0.1:54321/callback", skipBrowserRedirect: true }
        });
        if (error) throw error;
        const tokens = await window.desktop.googleSignIn(data.url);
        const { error: sessionError } = await supabase.auth.setSession(tokens);
        if (sessionError) throw sessionError;
        setBusy(false);
        return;
      }
      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: Platform.OS === "web" ? { redirectTo: window.location.origin } : {}
      });
      if (error) throw error;
      // the browser now leaves for Google, then returns signed in
    } catch (e) {
      setBusy(false);
      if (onError) onError(e.message || "Could not start Google sign-in.");
    }
  }

  return (
    <View>
      <View style={s.divider}>
        <View style={s.line} />
        <Text style={s.or}>OR</Text>
        <View style={s.line} />
      </View>
      <TouchableOpacity style={[s.btn, busy && { opacity: 0.6 }]} onPress={go} disabled={busy} activeOpacity={0.8}>
        {busy ? <ActivityIndicator color="#9BDFFF" size="small" /> : <Text style={s.g}>G</Text>}
        <Text style={s.text}>{label}</Text>
      </TouchableOpacity>
    </View>
  );
}

const s = StyleSheet.create({
  divider: { flexDirection: "row", alignItems: "center", gap: 10, marginVertical: 14 },
  line: { flex: 1, height: 1, backgroundColor: "#123A5A" },
  or: { color: "#7893AB", fontSize: 11, fontWeight: "700", letterSpacing: 1 },
  btn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10, borderColor: "#1D5A80", borderWidth: 1, borderRadius: 14, paddingVertical: 12, backgroundColor: "#0B2540" },
  g: { color: "#4DA3FF", fontSize: 18, fontWeight: "900" },
  text: { color: "#E5F3FF", fontSize: 14, fontWeight: "700" }
});
