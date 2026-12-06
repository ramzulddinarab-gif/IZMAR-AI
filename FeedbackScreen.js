import React, { useCallback, useEffect, useState } from "react";
import { View, Text, TouchableOpacity, FlatList, ActivityIndicator, StyleSheet, useWindowDimensions } from "react-native";
import { ThumbsUp, ThumbsDown, MessageSquare, Trash2 } from "lucide-react-native";
import { supabase } from "./supabase";

const plain = t => String(t || "")
  .replace(/<br\s*\/?>/gi, "\n")
  .replace(/[*#>`]/g, "")
  .replace(/\n{2,}/g, "\n")
  .trim();

const META = {
  up: { Icon: ThumbsUp, label: "Liked", color: "#6EE7A8" },
  down: { Icon: ThumbsDown, label: "Disliked", color: "#FF9A9A" },
  none: { Icon: MessageSquare, label: "Comment only", color: "#9BDFFF" }
};

function Badge({ rating }) {
  const m = META[rating] || META.none;
  return (
    <View style={[s.badge, { borderColor: m.color }]}>
      <m.Icon size={13} color={m.color} strokeWidth={2.2} />
      <Text style={[s.badgeText, { color: m.color }]}>{m.label}</Text>
    </View>
  );
}

function Cell({ label, wide, style, children }) {
  return (
    <View style={[wide ? null : s.cellNarrow, style]}>
      {!wide && <Text style={s.cellLabel}>{label}</Text>}
      {children}
    </View>
  );
}

export default function FeedbackScreen({ user, hasChat, onOpenChat, onRemoved, onClose }) {
  const { width } = useWindowDimensions();
  const wide = width >= 800;
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tab, setTab] = useState("all");
  const [open, setOpen] = useState(null);

  const load = useCallback(async () => {
    const { data, error: err } = await supabase
      .from("feedback")
      .select("*")
      .order("created_at", { ascending: false });
    if (err) setError(err.message);
    else { setError(""); setRows(data || []); }
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
    const channel = supabase
      .channel(`feedback-${user.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "feedback" }, () => load())
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [load, user.id]);

  async function remove(row) {
    setRows(prev => prev.filter(r => r.id !== row.id));
    const { error: err } = await supabase.from("feedback").delete().eq("id", row.id);
    if (err) { setError(err.message); load(); return; }
    onRemoved(row);
  }

  const liked = rows.filter(r => r.rating === "up");
  const disliked = rows.filter(r => r.rating === "down");
  const commented = rows.filter(r => !!r.comment);
  const shown = tab === "up" ? liked : tab === "down" ? disliked : tab === "comment" ? commented : rows;

  const tabs = [
    ["all", `All (${rows.length})`],
    ["up", `👍 Liked (${liked.length})`],
    ["down", `👎 Disliked (${disliked.length})`],
    ["comment", `💬 With comments (${commented.length})`]
  ];

  const renderRow = ({ item }) => {
    const expanded = open === item.id;
    const canOpen = hasChat(item.chat_id);
    return (
      <View style={[s.row, wide ? s.rowWide : s.rowNarrow]}>
        <Cell wide={wide} label="Rating" style={wide ? s.cRating : null}>
          <Badge rating={item.rating} />
        </Cell>
        <Cell wide={wide} label="You asked" style={wide ? s.cQuestion : null}>
          <Text style={s.cellText} numberOfLines={expanded ? undefined : 3}>{plain(item.question) || "—"}</Text>
        </Cell>
        <Cell wide={wide} label="Reply" style={wide ? s.cReply : null}>
          <TouchableOpacity onPress={() => setOpen(expanded ? null : item.id)} activeOpacity={0.7}>
            <Text style={s.cellText} numberOfLines={expanded ? undefined : 4}>{plain(item.reply) || "—"}</Text>
            <Text style={s.more}>{expanded ? "Show less" : "Show more"}</Text>
          </TouchableOpacity>
        </Cell>
        <Cell wide={wide} label="Your comment" style={wide ? s.cComment : null}>
          <Text style={item.comment ? s.cellText : s.cellMuted}>{item.comment || "No comment"}</Text>
        </Cell>
        <Cell wide={wide} label="Date" style={wide ? s.cDate : null}>
          <Text style={s.cellMuted}>{new Date(item.created_at).toLocaleString()}</Text>
          <View style={s.actions}>
            <TouchableOpacity
              style={[s.smallBtn, !canOpen && s.dim]}
              disabled={!canOpen}
              onPress={() => onOpenChat(item.chat_id)}
            >
              <Text style={s.smallBtnText}>Open chat</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => remove(item)} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
              <Trash2 size={16} color="#7893AB" strokeWidth={2} />
            </TouchableOpacity>
          </View>
        </Cell>
      </View>
    );
  };

  return (
    <View style={s.root}>
      <View style={s.wrap}>
        <View style={s.top}>
          <Text style={s.title}>MY FEEDBACK</Text>
          <TouchableOpacity style={s.smallBtn} onPress={onClose}>
            <Text style={s.smallBtnText}>✕ Back to chat</Text>
          </TouchableOpacity>
        </View>

        <View style={s.tabs}>
          {tabs.map(([key, label]) => (
            <TouchableOpacity key={key} style={[s.tab, tab === key && s.tabActive]} onPress={() => setTab(key)}>
              <Text style={s.tabText}>{label}</Text>
            </TouchableOpacity>
          ))}
        </View>

        {error ? <Text style={s.error}>{error}</Text> : null}

        {wide && (
          <View style={[s.row, s.rowWide, s.headRow]}>
            <Text style={[s.headText, s.cRating]}>RATING</Text>
            <Text style={[s.headText, s.cQuestion]}>YOU ASKED</Text>
            <Text style={[s.headText, s.cReply]}>REPLY</Text>
            <Text style={[s.headText, s.cComment]}>YOUR COMMENT</Text>
            <Text style={[s.headText, s.cDate]}>DATE</Text>
          </View>
        )}

        {loading ? (
          <ActivityIndicator color="#32B8FF" style={{ marginTop: 30 }} />
        ) : (
          <FlatList
            data={shown}
            keyExtractor={r => String(r.id)}
            renderItem={renderRow}
            contentContainerStyle={{ gap: 8, paddingBottom: 20 }}
            ListEmptyComponent={
              <Text style={s.empty}>Nothing here yet. Tap 👍 or 👎 on a reply, or leave a comment, and it will show up here.</Text>
            }
          />
        )}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1 },
  wrap: { flex: 1, width: "100%", maxWidth: 1100, alignSelf: "center", paddingHorizontal: 14, paddingTop: 12 },
  top: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 10 },
  title: { color: "#55BFFF", fontSize: 12, fontWeight: "800", letterSpacing: 2 },
  tabs: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 12 },
  tab: { borderColor: "#1D5A80", borderWidth: 1, borderRadius: 14, paddingVertical: 6, paddingHorizontal: 12 },
  tabActive: { backgroundColor: "#0D3150", borderColor: "#32B8FF" },
  tabText: { color: "#9BDFFF", fontSize: 12, fontWeight: "700" },
  error: { color: "#FF8A8A", fontSize: 12, marginBottom: 8 },
  row: { backgroundColor: "#0D1A29", borderWidth: 1, borderColor: "#16466A", borderRadius: 14, padding: 12 },
  rowWide: { flexDirection: "row", gap: 14, alignItems: "flex-start" },
  rowNarrow: { gap: 10 },
  headRow: { backgroundColor: "transparent", borderWidth: 0, paddingVertical: 4, marginBottom: 6 },
  headText: { color: "#7893AB", fontSize: 10, fontWeight: "800", letterSpacing: 1 },
  cRating: { width: 120 },
  cQuestion: { flex: 1 },
  cReply: { flex: 1.6 },
  cComment: { flex: 1.1 },
  cDate: { width: 150 },
  cellNarrow: { gap: 3 },
  cellLabel: { color: "#7893AB", fontSize: 10, fontWeight: "800", letterSpacing: 1 },
  cellText: { color: "#E5F3FF", fontSize: 13, lineHeight: 19 },
  cellMuted: { color: "#7893AB", fontSize: 12, lineHeight: 18 },
  more: { color: "#5CC8FF", fontSize: 11, marginTop: 4 },
  badge: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", borderWidth: 1, borderRadius: 10, paddingVertical: 4, paddingHorizontal: 8 },
  badgeText: { fontSize: 11, fontWeight: "700" },
  actions: { flexDirection: "row", alignItems: "center", gap: 12, marginTop: 8 },
  smallBtn: { borderColor: "#1D5A80", borderWidth: 1, borderRadius: 12, paddingVertical: 5, paddingHorizontal: 10 },
  smallBtnText: { color: "#9BDFFF", fontSize: 11, fontWeight: "700" },
  dim: { opacity: 0.4 },
  empty: { color: "#7893AB", fontSize: 13, marginTop: 20 }
});