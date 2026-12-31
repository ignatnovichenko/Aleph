// oxlint-disable effecttsgo/global-timers -- isolated Electron panel with a wall-clock expiry.
import type { AlephBarReview } from "@t3tools/contracts/ipc";

// The panel has no model or network access. The only possible decision is
// allow/decline for the exact pending ID. Treat app and action content as data.
export function showInputReview(
  review: AlephBarReview,
  ru: boolean,
  send: (value: string | { kind: "answer"; id: string; allow: boolean }) => void,
) {
  const title = document.createElement("header");
  const name = document.createElement("b");
  name.textContent = review.action;
  const timer = document.createElement("span");
  timer.style.cssText = "white-space:nowrap;margin-left:auto;font-variant-numeric:tabular-nums";
  title.append(name, timer);
  const target = document.createElement("div");
  target.style.cssText =
    "overflow:auto;max-height:40px;margin-bottom:8px;overflow-wrap:anywhere;line-height:18px";
  const exact = (value: string) =>
    value.replace(
      /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu,
      (s) => "\\u" + s.charCodeAt(0).toString(16).padStart(4, "0"),
    );
  target.textContent = exact([review.app, review.anchor].filter(Boolean).join(" · "));
  const parameters = document.createElement("pre");
  parameters.style.cssText =
    "white-space:pre-wrap;overflow-wrap:anywhere;font:12px/1.5 ui-monospace,monospace;overflow:auto;user-select:text;background:var(--shell);padding:10px;border-radius:8px;height:min(158px,47vh);margin:0 0 12px";
  parameters.tabIndex = 0;
  // Keep the full payload inspectable and render the main change in the owner's language.
  parameters.textContent = exact(review.preview);
  const human = document.createElement("section");
  human.style.cssText =
    "display:block;max-height:140px;overflow:auto;line-height:1.55;white-space:pre-wrap;overflow-wrap:anywhere;user-select:text;margin-bottom:8px";
  const add = (what: string, value: unknown) => {
    if (typeof value !== "string" && typeof value !== "number") return;
    const line = document.createElement("div"),
      key = document.createElement("span");
    key.style.color = "var(--sub)";
    key.textContent = what + " · ";
    const data = document.createElement("bdi");
    data.textContent = exact(String(value));
    line.append(key, data);
    human.append(line);
  };
  let simple = true;
  try {
    const fields = JSON.parse(review.preview) as Record<string, unknown>;
    for (const [key, value] of Object.entries(fields)) {
      switch (key) {
        case "elementIndex":
          add(ru ? "Элемент" : "Control", "#" + String(value));
          break;
        case "value":
          add(ru ? "Новое значение" : "New value", value);
          break;
        case "text":
          add(ru ? "Ввести" : "Type", value);
          break;
        case "key":
          add(
            ru ? "Клавиши" : "Press",
            Array.isArray(fields.modifiers) ? [...fields.modifiers, value].join(" + ") : value,
          );
          break;
        case "modifiers":
          if (!fields.key) simple = false;
          break;
        case "before":
          add(ru ? "В документе найдено" : "Document contains", value);
          break;
        case "expected":
          add(ru ? "Ожидаемый результат" : "Expected result", value);
          break;
        default:
          simple = false;
      }
    }
  } catch {
    simple = false;
  }
  const detail = document.createElement("details");
  const caption = document.createElement("summary");
  caption.textContent = ru ? "Точные параметры" : "Exact arguments";
  caption.style.cssText = "cursor:pointer;color:var(--sub);margin-bottom:10px";
  detail.append(caption, parameters);
  detail.open = !simple || !human.childElementCount;
  parameters.setAttribute("aria-label", ru ? "Параметры действия" : "Exact arguments");
  const buttons = document.createElement("footer");
  const link = document.createElement("button");
  link.textContent = ru ? "В чат" : "Open chat";
  link.onclick = () => send("conversation");
  link.style.marginRight = "auto";
  const pause = document.createElement("button");
  pause.textContent = ru ? "Пауза" : "Pause";
  pause.onclick = () => send("pause");
  const decline = document.createElement("button");
  decline.textContent = ru ? "Отклонить" : "Decline";
  const confirm = document.createElement("button");
  confirm.textContent = ru ? "Разрешить раз" : "Allow once";
  confirm.style.cssText = "background:var(--fg);color:var(--paper)";
  buttons.append(link, pause, decline, confirm);
  buttons.style.flexWrap = "wrap";
  document.body.replaceChildren(title, target, human, detail, buttons);
  const start = Date.now();
  let sent = false;
  const refresh = () => {
    const seconds = Math.ceil((review.until - Date.now()) / 1000);
    decline.disabled = sent || seconds <= 0;
    confirm.disabled = decline.disabled || Date.now() - start < 500;
    timer.textContent = sent
      ? "…"
      : seconds > 0
        ? seconds + (ru ? " с" : " s")
        : ru
          ? "Время вышло"
          : "Expired";
  };
  const submit = (allow: boolean) => {
    if (sent || Date.now() >= review.until || (allow && confirm.disabled)) return;
    sent = true;
    refresh();
    send({ kind: "answer", id: review.id, allow });
  };
  decline.onclick = () => submit(false);
  confirm.onclick = () => submit(true);
  refresh();
  const clock = setInterval(refresh, 250);
  return () => clearInterval(clock);
}
