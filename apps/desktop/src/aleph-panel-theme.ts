import { graphite, opal } from "@t3tools/shared/alephPalette";
import fold from "../../web/public/aleph/lab-one-fold.woff2?inline";

// Both utility windows are isolated data documents. Use the same embedded
// bytes as the main window, without a network request or a broader CSP.
function registerFont() {
  const bytes = Uint8Array.fromBase64(fold.slice(fold.indexOf(",") + 1));
  const face = new FontFace("Lab One Fold", bytes, { weight: "100 900", display: "swap" });
  document.fonts.add(face);
}

function surface(colors: typeof opal | typeof graphite) {
  const dark = colors === graphite;
  return `
    color-scheme: ${dark ? "dark" : "light"};
    --text: ${colors.text};
    --dim: ${colors.textMuted};
    --edge: ${colors.border};
    --panel: ${colors.canvas};
    --paper: ${colors.surfaceRaised};
    --wash: ${colors.muted};
    --green: ${colors.update};
    --amber: ${colors.warningForeground};
    --hint: ${colors.accent};
    --ring: ${colors.focus};
    --send: ${dark ? "#d58363" : "#c36242"};
    --on-send: ${dark ? "#251e1a" : "#fff"};
    --shadow: 0 1px 3px ${dark ? "#0003" : "#392b1e14"};
  `;
}

export function styleAlephPanel(rules: string) {
  registerFont();
  const css = document.createElement("style");
  css.textContent = `
    * {box-sizing:border-box}
    :root {
      font:425 13px "Lab One Fold",system-ui,sans-serif;
      font-optical-sizing:none;
      font-variation-settings:"opsz" 14;
      letter-spacing:-.015em;
      ${surface(opal)}
    }
    :root[data-theme=dark] {${surface(graphite)}}
    @media(prefers-color-scheme:dark) { :root:not([data-theme]) {${surface(graphite)}} }
    button,select,input,textarea {letter-spacing:inherit}
    #send:disabled {
      background:var(--wash); color:var(--dim); opacity:1;
      box-shadow:inset 0 0 0 1px var(--edge);
    }
    ${rules}
    header b, #summary, #open b {font-variation-settings:"opsz" 23}
    header > span, body > section > div > b {font-weight:615;font-variation-settings:"opsz" 23;letter-spacing:-.037em}
    textarea, article {
      font-family:system-ui,sans-serif;
      font-weight:400;
      font-optical-sizing:auto;
      font-variation-settings:normal;
      letter-spacing:normal;
    }
  `;
  document.head.append(css);
}
