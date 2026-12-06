import { Platform } from "react-native";

// Chrome / Windows Hello paint a white-blue box behind autofilled inputs.
// This keeps the dark look on EVERY input in the app (sign in, chat, feedback, profile).
// If you still see a faint box on some browser, set USE_SHADOW_FALLBACK = true
// and set AUTOFILL_BG to the colour behind the field.
const USE_SHADOW_FALLBACK = false;
const AUTOFILL_BG = "#0D1A29";

export function injectWebStyles() {
  if (Platform.OS !== "web" || typeof document === "undefined") return () => {};
  const sel = ["input", "textarea", "select"]
    .flatMap(t => [":-webkit-autofill", ":-webkit-autofill:hover", ":-webkit-autofill:focus", ":-webkit-autofill:active", ":autofill"].map(s => t + s))
    .join(",\n");
  const el = document.createElement("style");
  el.setAttribute("data-zentrix", "autofill");
  el.textContent = `
${sel} {
  -webkit-text-fill-color: #F0F8FF !important;
  caret-color: #F0F8FF !important;
  transition: background-color 600000s 0s, color 600000s 0s !important;
  ${USE_SHADOW_FALLBACK ? `-webkit-box-shadow: 0 0 0 1000px ${AUTOFILL_BG} inset !important; box-shadow: 0 0 0 1000px ${AUTOFILL_BG} inset !important;` : ""}
}
input, textarea { background-color: transparent; }
`;
  document.head.appendChild(el);
  return () => { if (el.parentNode) el.parentNode.removeChild(el); };
}
