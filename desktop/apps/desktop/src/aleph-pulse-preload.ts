import { ipcRenderer } from "electron";
import { styleAlephPanel } from "./aleph-panel-theme.ts";
import type { AlephPulse, AlephPulseAction } from "@t3tools/contracts/ipc";
import { ALEPH_PULSE } from "./ipc/channels.ts";

// The isolated window has no app bridge, tokens, microphone or network. Its
// fixed icons and layout are the only markup. All project data is text.
const paths = {
  up: "m6 15 6-6 6 6",
  down: "m6 9 6 6 6-6",
  close: "m6 6 12 12M6 18 18 6",
  prev: "m14 6-6 6 6 6",
  next: "m10 6 6 6-6 6",
  arrow: "M6 18 18 6M7 6h11v11",
  send: "M12 19V5M5 12l7-7 7 7",
  mic: "M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0zM5 10v2a7 7 0 0 0 14 0v-2m-7 9v3",
  draft: "M5 18l1-5L17 2l5 5-11 11-6 1zM14 5l5 5M3 22h18",
  inbox: "m2 12 3-8h14l3 8v7a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1zM2 12h6a4 4 0 0 0 8 0h6",
  chat: "M9 19H6l-4 3v-16a3 3 0 0 1 3-3h14a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H9Z",
  pause: "M8 5v14M16 5v14",
};
function icon(kind: keyof typeof paths) {
  return (
    '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="' +
    paths[kind] +
    '"/></svg>'
  );
}

const styleText = `
  body{margin:0;color:var(--text);user-select:none;overflow:hidden;padding:2px;-webkit-font-smoothing:antialiased}
  main{background:var(--panel);height:40px;padding:0 6px;border:1px solid var(--edge);border-radius:22px;overflow:hidden;box-shadow:var(--shadow)}
  .open{height:calc(100vh - 4px);overflow-y:auto;border-radius:20px;padding:0 12px;scrollbar-width:thin}
  header,footer,#ask,#source,#pager,#route,#track,#drafts header,#exit{display:flex;align-items:center;gap:4px}
  header{height:38px}
  #handle{padding:10px 6px 10px 9px;-webkit-app-region:drag;cursor:grab}
  #handle span{display:block;width:8px;height:8px;border-radius:50%;background:var(--dim);box-shadow:0 0 0 4px color-mix(in srgb,var(--dim) 10%,transparent)}
  [data-state=work] #handle span{background:var(--green);box-shadow:0 0 0 4px color-mix(in srgb,var(--green) 12%,transparent)}
  [data-state=wait] #handle span{background:var(--amber);box-shadow:0 0 0 4px color-mix(in srgb,var(--amber) 14%,transparent)}
  [data-state=mic] #handle span{background:#ff7164}
  button,textarea{font:inherit;color:inherit;outline:none;border:none}
  button{display:inline-flex;align-items:center;justify-content:center;gap:5px;font-size:12px;padding:6px 9px;border-radius:9px;background:none;cursor:pointer;line-height:16px;flex-shrink:0;white-space:nowrap}
  button:not(:disabled):hover{background:var(--wash);color:var(--text)}
  button:focus-visible,textarea:focus-visible{outline:2px solid var(--ring);outline-offset:-2px}
  button:disabled{opacity:.42;cursor:default}
  svg{width:15px;height:15px;flex-shrink:0}
  #source{height:26px;margin:0 0 4px 5px}
  #project{flex:1}
  #pager{font-size:11px;line-height:20px;font-variant-numeric:tabular-nums;color:var(--dim)}
  #pager button{height:22px;width:24px;padding:0}
  #pager span{min-width:32px;text-align:center}
  #summary,#project,#note,#drafts button span,#source button span,#exit span{min-width:0;white-space:nowrap;text-overflow:ellipsis;overflow:hidden}
  #summary{display:block;text-align:left;flex:1;padding-left:4px;font-weight:550;font-variant-numeric:tabular-nums;letter-spacing:-.15px}
  #summary:hover{background:none;color:var(--dim)}
  #close,#toggle,#library{height:26px;min-width:26px;padding:0 4px;color:var(--dim)}
  #library{font-size:11px}
  #panel,#exit{display:none}.open #panel{display:block}
  #open{position:relative;display:flex;flex-direction:column;justify-content:center;align-items:start;gap:4px;text-align:left;padding:9px 13px;width:100%;border-radius:12px;background:var(--paper);height:91px;box-shadow:var(--shadow);border:1px solid var(--edge);white-space:normal;overflow:hidden}
  #open svg{position:absolute;inset:10px 10px auto auto;color:var(--dim)}
  #open b,#open span{display:-webkit-box;-webkit-box-orient:vertical;overflow-wrap:anywhere;overflow:hidden}
  #open b{font-size:13px;font-weight:550;line-height:17px;-webkit-line-clamp:2;padding-right:20px}
  #open span{font-size:12px;color:var(--dim);line-height:16px;white-space:pre-wrap;user-select:text;-webkit-line-clamp:2}
  #open:disabled{opacity:1}
  #project,#note{color:var(--dim);font-size:11.5px;line-height:17px}
  #track{margin:10px 0 7px;gap:6px}
  #route{border-radius:10px;background:var(--wash);padding:2px;gap:0;min-width:0}
  #route button{display:block;flex:1 1 auto;padding:4px 9px;color:var(--dim);font-weight:500;min-width:0;max-width:175px;text-overflow:ellipsis;overflow:hidden}
  #route button[aria-pressed=true]{color:var(--text);box-shadow:0 1px 3px #0001;background:var(--paper);border-radius:8px}
  #current{margin-left:auto;color:var(--hint);padding:4px}
  #entry{border-radius:14px;border:1px solid var(--edge);background:var(--paper);padding:7px 8px;box-shadow:var(--shadow)}
  #entry:focus-within{border-color:color-mix(in srgb,var(--ring) 55%,var(--edge))}
  #ask{min-height:28px}
  #send{margin-left:auto;border-radius:8px;background:var(--send);color:var(--on-send);font-weight:550;padding:6px 10px}
  #send:hover:not(:disabled){opacity:.82}
  textarea{padding:2px 4px;line-height:18px;height:48px;background:transparent;resize:none;width:100%;display:block;scrollbar-width:thin;user-select:text}
  textarea:focus-visible{outline:none}
  textarea::placeholder{color:var(--dim)}
  #note{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;white-space:normal;height:36px;padding:3px 4px 0;overflow-wrap:anywhere}
  footer{margin:0 -4px 4px;color:var(--dim)} #pause{color:var(--amber);margin-left:auto}
  #mic{color:var(--dim)}
  #meter{display:flex;gap:2px;align-items:center;height:20px;overflow:hidden}
  i{display:block;width:2px;border-radius:3px;background:#ff948b;flex-shrink:0}
  #drafts{padding:0 2px 5px;overflow:auto;scrollbar-width:thin;max-height:calc(100vh - 53px)}
  #drafts button{display:flex;align-items:flex-start;flex-direction:column;gap:2px;width:100%;margin-bottom:4px;border:1px solid var(--edge);background:var(--paper);padding:9px 12px}
  #drafts button span{display:block;width:100%;text-align:left}
  #drafts button span+span{color:var(--dim)}
  .open #exit{display:flex;height:42px}
  #exit span{flex:1;font-size:12px}
  #discard{color:var(--amber)}
  [hidden]{display:none!important}
  @media(forced-colors:active){main{border:1px solid ButtonBorder}}
  @media(prefers-reduced-motion:no-preference){
    button{transition:background-color .15s ease, box-shadow .15s ease, scale .14s}
    button:not(:disabled):active{scale:.97}
    .open #panel,#drafts{animation:appear .14s ease-out}
    @keyframes appear{from{opacity:0;translate:0 3px}to{opacity:1;translate:0 0}}
  }
`;
type Recipient = {
  address: string;
  mode: "issue" | "lead";
  title: string;
  description: string;
  issue: AlephPulse["issue"];
};
type Draft = { recipient: Recipient; text: string; begin: number; end: number };

function pulse(first: AlephPulse) {
  let ru = first.ru;
  styleAlephPanel(styleText);
  document.body.innerHTML = `
    <main>
      <header><div id="handle"><span></span></div><button id="summary"></button>
        <button id="library" hidden>${icon("draft")}<span></span></button>
        <button id="toggle"></button><button id="close">${icon("close")}</button>
      </header>
      <div id="exit" hidden><span></span><button id="stay"></button><button id="discard"></button></div>
      <div id="drafts" hidden></div>
      <div id="panel">
        <div id="source"><div id="project"></div><div id="pager"><button id="prev">${icon("prev")}</button><span aria-live="polite"></span><button id="next">${icon("next")}</button></div></div>
        <button id="open"><b></b><span></span>${icon("arrow")}</button>
        <div id="track"><div id="route" role="group"><button id="issue"></button><button id="toLead"></button></div><button id="current" hidden></button></div>
        <div id="entry"><textarea rows="2" maxlength="8000" spellcheck="true" dir="auto"></textarea>
          <div id="ask"><button id="mic">${icon("mic")}<span></span></button><div id="meter"></div><button id="cancel"></button><button id="send"><span></span></button></div>
        </div>
        <div id="note" role="status"></div>
        <footer><button id="lead">${icon("chat")}<span></span></button><button id="inbox">${icon("inbox")}<span></span></button><button id="pause">${icon("pause")}<span></span></button></footer>
      </div>
    </main>`;
  const el = (id: string) => document.getElementById(id)!;
  const btn = (id: string) => el(id) as HTMLButtonElement;
  const span = (id: string) => el(id).querySelector("span")!;
  const field = document.querySelector("textarea")!;
  const main = document.querySelector("main")!;
  const bars = Array.from({ length: 16 }, () => document.createElement("i"));
  el("meter").append(...bars);
  const local = (r: string, en: string) => (ru ? r : en);
  let live = first;
  const recipient = (mode: Recipient["mode"]): Recipient =>
    mode === "issue"
      ? {
          mode,
          address: live.item,
          title: live.title,
          description: live.preview,
          issue: live.issue,
        }
      : { mode, address: live.leadAddress, title: live.lead, description: "", issue: "none" };
  // No persistent disk state or per-keystroke IPC. Restoring a saved fragment
  // requires its exact versioned address. No "send to whoever came next".
  const drafts = new Map<string, Draft>();
  const notices = new Map<string, string>();
  let selected = recipient(first.leadAddress ? "lead" : "issue");
  let expanded = false;
  let closing = false;
  let paging = false;
  let browsing = false;
  let last = 0;
  let pending: { id: string; text: string; voice: boolean; direct: boolean } | undefined;
  const stale = () => selected.address !== recipient(selected.mode).address;
  const speaking = () => live.voice === "recording" || live.voice === "busy";
  const act = (action: AlephPulseAction["action"]) => {
    const cmd: AlephPulseAction = {
      scope: first.scope,
      action,
      item: live.item,
      address: selected.address,
      text: action === "voice" || action === "message" ? field.value : "",
    };
    ipcRenderer.send(ALEPH_PULSE, cmd);
  };
  const label = (id: string, text: string) => {
    const node = el(id);
    node.title = text;
    node.setAttribute("aria-label", text);
  };
  function stash() {
    if (!selected.address) return;
    if (!field.value) drafts.delete(selected.address);
    else
      drafts.set(selected.address, {
        recipient: selected,
        text: field.value,
        begin: field.selectionStart,
        end: field.selectionEnd,
      });
  }
  function swap(dest: Recipient) {
    if (selected.address !== dest.address || selected.mode !== dest.mode) {
      stash();
      const saved = drafts.get(dest.address);
      field.value = saved?.text ?? "";
      field.setSelectionRange(saved?.begin ?? 0, saved?.end ?? 0);
      field.scrollTop = 0;
    }
    selected = dest;
  }
  function showLibrary() {
    const library = el("drafts");
    library.replaceChildren();
    for (const entry of [...drafts.values()].reverse()) {
      const row = document.createElement("button");
      const title = document.createElement("span");
      const text = document.createElement("span");
      title.textContent = entry.recipient.title || live.project;
      text.textContent = entry.text;
      row.append(title, text);
      row.title = title.textContent + "\n" + entry.text;
      row.onclick = () => {
        browsing = false;
        swap(entry.recipient);
        refresh();
        field.focus();
      };
      library.append(row);
    }
  }
  function expand(value: boolean) {
    expanded = value;
    browsing = false;
    closing = false;
    main.classList.toggle("open", value);
    btn("toggle").innerHTML = icon(value ? "up" : "down");
    btn("summary").setAttribute("aria-expanded", String(value));
    label("toggle", value ? local("Свернуть", "Collapse") : local("Развернуть", "Expand"));
    ipcRenderer.send(ALEPH_PULSE, { scope: first.scope, expanded: value });
    refresh();
  }
  function sync() {
    btn("send").disabled =
      !!pending ||
      live.busy ||
      field.readOnly ||
      !field.value.trim() ||
      !selected.address ||
      stale() ||
      (live.paused && selected.mode === "lead");
    btn("library").hidden = !drafts.size && !browsing;
    span("library").textContent = String(drafts.size);
    btn("library").disabled = !!pending || speaking() || live.busy;
  }
  function refresh() {
    const { lead, project, waiting, working, paused, voice, busy, note } = live;
    const rec = voice === "recording";
    const locked = !!pending || speaking() || busy;
    const old = stale();
    const direct = selected.mode === "lead";
    const original = !direct && selected.issue === "original";
    const answer = !direct && selected.issue === "answer";
    const progress = local("В работе · ", "Working · ") + working;
    const count = local("Ждут решения · ", "Needs you · ") + waiting;
    const both = expanded
      ? count + "  /  " + progress
      : local("Ждут ", "Waiting ") + waiting + local(" · В работе ", " · Active ") + working;
    const caption = rec
      ? local("Идёт запись", "Recording")
      : voice === "busy"
        ? local("Обработка речи…", "Processing voice…")
        : paused
          ? local("Работа на паузе", "Work paused")
          : waiting
            ? working
              ? both
              : count
            : working
              ? progress + "  ·  " + project
              : "Aleph  ·  " + project;
    main.dataset.state = rec ? "mic" : paused || waiting ? "wait" : working ? "work" : "";
    btn("summary").textContent = caption;
    label("summary", project + " · " + progress + " · " + count);
    label("library", local("Черновики в панели", "Panel drafts") + " · " + drafts.size);
    btn("library").setAttribute("aria-expanded", String(browsing));
    el("exit").hidden = !closing;
    el("drafts").hidden = !browsing || closing;
    el("panel").hidden = closing || browsing;
    el("project").textContent = old
      ? local("Предыдущая версия · черновик", "Earlier version · draft")
      : project;
    el("project").title = el("project").textContent;
    el("pager").hidden = live.total < 2 || old;
    span("pager").textContent = live.position + " / " + live.total;
    btn("prev").disabled = btn("next").disabled = locked;
    const title = old ? selected.title : live.title;
    const preview = old ? selected.description : live.preview;
    btn("open").disabled = old || !live.item;
    btn("open").querySelector("b")!.textContent = title;
    span("open").textContent = preview.replace(/\s+/gu, " ").trim();
    btn("open").title = [title, preview].filter(Boolean).join("\n");
    btn("current").hidden = !old;
    btn("current").disabled = locked;
    btn("current").textContent = local("К актуальному", "View latest");
    btn("toLead").textContent = lead || local("Главному", "Lead");
    btn("toLead").title = btn("toLead").textContent;
    btn("issue").textContent = local("По вопросу", "This item");
    btn("issue").disabled = locked || !live.item;
    btn("toLead").disabled = locked || !live.leadAddress;
    btn("issue").setAttribute("aria-pressed", String(!direct));
    btn("toLead").setAttribute("aria-pressed", String(direct));
    field.placeholder = old
      ? local("Черновик предыдущей версии", "Draft for an earlier version")
      : direct
        ? lead
          ? local(
              lead === "Aleph" ? "Написать Aleph…" : "Что поручить главному агенту?",
              "Message " + lead,
            )
          : local("Выберите главного агента", "Choose a lead in Aleph")
        : !live.item
          ? local("Выберите вопрос", "Select an item")
          : original
            ? local("Откройте вопрос в чате", "Open this question in chat")
            : answer
              ? local("Ваш ответ…", "Your answer…")
              : local("Что хотите обсудить?", "What would you like to discuss?");
    field.setAttribute("aria-label", field.placeholder);
    field.readOnly = locked || !selected.address || original;
    el("meter").hidden = !rec;
    btn("mic").hidden = voice === "off" || !selected.address || (old && !rec) || original;
    span("mic").textContent = rec
      ? local("Закончить", "Stop")
      : voice === "busy"
        ? "…"
        : local("Диктовать", "Dictate");
    btn("mic").disabled = busy || voice === "busy" || (!!pending && !rec);
    btn("lead").disabled = !lead;
    btn("cancel").hidden = !speaking();
    btn("pause").hidden = !live.allowPause;
    btn("pause").disabled = paused;
    span("send").textContent = direct
      ? local("Отправить", "Send")
      : answer
        ? local("К ответу", "Review answer")
        : local("В обсуждение", "Discuss");
    const arrow = direct ? "send" : "arrow";
    if (btn("send").dataset.icon !== arrow) {
      btn("send").querySelector("svg")?.remove();
      btn("send").insertAdjacentHTML("beforeend", icon(arrow));
      btn("send").dataset.icon = arrow;
    }
    const hint = old
      ? local(
          "Вопрос или адресат изменился. Текст сохранён в панели. Его можно выделить и скопировать.",
          "This item or recipient changed. Your draft is still available to copy.",
        )
      : original
        ? local(
            "Ответьте в исходном чате с доступными вариантами.",
            "Answer in the original chat with the available options.",
          )
        : direct
          ? local(
              "Отдельное сообщение. Вопрос сверху не прикладывается.",
              "A standalone message without the item shown above.",
            )
          : answer
            ? local(
                "Проверьте и отправьте ответ в исходном чате.",
                "Review and send your answer in the original chat.",
              )
            : local(
                "Откроется черновик в отдельном чате. Решение останется за вами.",
                "Opens a draft in a separate chat. No decision is made.",
              );
    const feedback =
      note ||
      (busy
        ? local("Отправляю…", "Sending…")
        : rec
          ? local("Запись появится в этом черновике", "The transcript goes to this draft")
          : notices.get(selected.address) || hint);
    if (el("note").textContent !== feedback) el("note").textContent = feedback;
    el("note").title = feedback;
    sync();
  }
  function render(next: AlephPulse) {
    if (next.scope !== first.scope) return;
    const previous = live;
    live = next;
    ru = live.ru;
    document.documentElement.lang = ru ? "ru" : "en";
    document.documentElement.dataset.theme = live.dark ? "dark" : "light";
    const update = live.update;
    if (update && last !== update.id) {
      last = update.id;
      const job = pending;
      if (job && job.id === update.address) {
        pending = undefined;
        const id = job.id;
        const saved = drafts.get(id);
        const here = id === selected.address;
        if (update.text !== undefined && (here ? field.value : (saved?.text ?? "")) === job.text) {
          if (here) {
            field.value = update.text;
            stash();
          } else if (!update.text) drafts.delete(id);
          else if (saved)
            drafts.set(id, {
              ...saved,
              text: update.text,
              begin: update.text.length,
              end: update.text.length,
            });
        }
        if (!job.voice && update.text === "" && !job.direct) act("focus");
        notices.set(id, update.note);
        if (notices.size > 32) notices.delete(notices.keys().next().value!);
      }
    }
    if (live.note && live.voice !== "recording" && live.voice !== "busy" && pending?.voice)
      pending = undefined;
    const changed = previous.item !== live.item;
    if (!pending && !live.busy && !speaking() && (!field.value || (paging && changed))) {
      swap(recipient(!live.leadAddress ? "issue" : !live.item ? "lead" : selected.mode));
    }
    if (changed) paging = false;
    if (
      changed &&
      !stale() &&
      expanded &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      btn("open").animate([{ opacity: 0.55 }, { opacity: 1 }], { duration: 160 });
    }
    refresh();
  }

  function close() {
    if (!drafts.size && !pending && !speaking()) {
      act("close");
      return;
    }
    if (!expanded) expand(true);
    closing = true;
    span("exit").textContent = local("Закрыть и удалить черновики?", "Close and discard drafts?");
    btn("stay").textContent = local("Назад", "Back");
    btn("discard").textContent = local("Закрыть", "Close");
    refresh();
    btn("stay").focus();
  }
  function page(direction: "previous" | "next") {
    if (btn("next").disabled || el("pager").hidden || closing || browsing) return;
    stash();
    paging = true;
    act(direction);
  }
  function target(mode: Recipient["mode"]) {
    if (!!pending || speaking() || live.busy) return;
    swap(recipient(mode));
    refresh();
    field.focus();
  }
  btn("close").onclick = close;
  btn("stay").onclick = () => {
    closing = false;
    refresh();
  };
  btn("discard").onclick = () => act("close");
  btn("library").onclick = () => {
    if (!expanded) expand(true);
    closing = false;
    browsing = !browsing;
    if (browsing) {
      stash();
      showLibrary();
    }
    refresh();
  };
  label("close", local("Закрыть панель", "Unpin panel"));
  el("handle").title = local("Перетащите панель", "Drag to move");
  btn("summary").onclick = btn("toggle").onclick = () => expand(!expanded);
  label("prev", local("Назад", "Previous"));
  label("next", local("Дальше", "Next"));
  btn("prev").onclick = () => page("previous");
  btn("next").onclick = () => page("next");
  btn("open").onclick = () => act("view");
  span("lead").textContent = local("В чат", "Chat");
  btn("lead").onclick = () => act("lead");
  span("inbox").textContent = local("Входящие", "Inbox");
  btn("inbox").onclick = () => act("inbox");
  label("route", local("Куда написать", "Destination"));
  btn("issue").onclick = () => target("issue");
  btn("toLead").onclick = () => target("lead");
  btn("current").onclick = () => target(live.item ? "issue" : "lead");
  btn("cancel").textContent = local("Отмена", "Cancel");
  btn("cancel").onclick = () => {
    pending = undefined;
    act("cancel");
    refresh();
  };
  function submit(voice: boolean) {
    if (voice && live.voice === "recording") {
      act("voice");
      return;
    }
    if (
      pending ||
      speaking() ||
      stale() ||
      live.busy ||
      !selected.address ||
      (!voice && btn("send").disabled)
    )
      return;
    notices.delete(selected.address);
    stash();
    pending = { id: selected.address, text: field.value, voice, direct: selected.mode === "lead" };
    act(voice ? "voice" : "message");
    refresh();
  }
  btn("mic").onclick = () => submit(true);
  btn("send").onclick = () => submit(false);
  span("pause").textContent = local("Пауза для всех", "Pause all");
  btn("pause").onclick = () => act("pause");
  field.oninput = () => {
    paging = false;
    notices.delete(selected.address);
    stash();
    refresh();
  };
  field.onkeydown = (e) => {
    if (
      !e.isComposing &&
      e.key === "Enter" &&
      !e.shiftKey &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey
    ) {
      e.preventDefault();
      if (!e.repeat) submit(false);
    }
  };
  document.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    if (
      expanded &&
      event.target !== field &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      !event.shiftKey &&
      (event.key === "ArrowLeft" || event.key === "ArrowRight")
    ) {
      event.preventDefault();
      page(event.key === "ArrowLeft" ? "previous" : "next");
    }
    if (event.key === "Escape") {
      if (closing || browsing) {
        closing = false;
        browsing = false;
        refresh();
      } else if (speaking()) btn("cancel").click();
      else if (expanded) expand(false);
    }
  });
  let levels = bars.map(() => 0);
  expand(false);
  render(first);
  return (value: AlephPulse | number) => {
    if (typeof value !== "number") {
      render(value);
      return;
    }
    levels = [...levels.slice(1), value];
    bars.forEach((b, i) => {
      b.style.height = 2 + Math.round(17 * (levels[i] ?? 0)) + "px";
    });
  };
}
let paint: ReturnType<typeof pulse> | undefined;
ipcRenderer.on(ALEPH_PULSE, (_event, state: AlephPulse | number) => {
  if (paint) paint(state);
  else if (state && typeof state === "object") paint = pulse(state);
});
