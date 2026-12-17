/*
 * Neovia WA — content script
 *
 * A flag "Nome em toda mensagem" age NO ENVIO: o campo de mensagem fica livre
 * (sem texto pré-inserido, sem rascunho, sem briga com o editor). Quando o
 * colaborador aperta Enter ou clica em Enviar, a extensão intercepta o envio,
 * coloca "*Nome do colaborador*" em negrito + quebra de linha na frente do que
 * foi digitado (no próprio estado do editor Lexical, quando disponível) e
 * dispara o envio. O nome é pedido uma única vez num modal com a identidade da
 * NEOVIA e fica salvo no localStorage (espelhado em chrome.storage.local).
 */
(function () {
  const NS = globalThis.NeoViaWA;
  if (!NS || globalThis.__neoviaWaInjected) return;
  globalThis.__neoviaWaInjected = true;

  const DEBUG = false;
  const log = (...a) => { if (DEBUG) console.log("[NEOVIA]", ...a); };

  /* ------------------------------------------------------------------ */
  /* Estado                                                              */
  /* ------------------------------------------------------------------ */

  const state = {
    flags: NS.normalizeFlags(null),
    name: "",
  };

  const view = {
    chatKey: null,
    promptSkippedFor: null,
    modalOpen: false,
  };

  let evalTimer = 0;
  let bypassSendTrigger = false;

  /* ------------------------------------------------------------------ */
  /* Persistência                                                        */
  /* ------------------------------------------------------------------ */

  function safeLocalStorage() {
    try {
      return window.localStorage;
    } catch (_) {
      return null;
    }
  }

  function mirrorToLocalStorage() {
    const ls = safeLocalStorage();
    if (!ls) return;
    try {
      ls.setItem(NS.LS_KEYS.name, state.name);
      ls.setItem(NS.LS_KEYS.flags, JSON.stringify(state.flags));
    } catch (_) { /* cota/privacidade: ignora */ }
  }

  async function loadState() {
    let stored = {};
    try {
      stored = (await chrome.storage.local.get([NS.STORAGE_KEYS.flags, NS.STORAGE_KEYS.name])) || {};
    } catch (_) { /* storage indisponível: segue com defaults */ }

    state.flags = NS.normalizeFlags(stored[NS.STORAGE_KEYS.flags]);
    state.name = NS.sanitizeName(stored[NS.STORAGE_KEYS.name] || "");

    const ls = safeLocalStorage();
    if (ls) {
      if (!state.name) {
        const lsName = NS.sanitizeName(ls.getItem(NS.LS_KEYS.name) || "");
        if (lsName) {
          state.name = lsName;
          try {
            await chrome.storage.local.set({ [NS.STORAGE_KEYS.name]: lsName });
          } catch (_) {}
        }
      }
      mirrorToLocalStorage();
    }
    log("estado carregado", state);
  }

  async function saveName(raw) {
    const name = NS.sanitizeName(raw);
    state.name = name;
    mirrorToLocalStorage();
    try {
      await chrome.storage.local.set({ [NS.STORAGE_KEYS.name]: name });
    } catch (_) {}
  }

  function onStorageChanged(changes, area) {
    if (area !== "local") return;
    let touched = false;
    if (changes[NS.STORAGE_KEYS.flags]) {
      state.flags = NS.normalizeFlags(changes[NS.STORAGE_KEYS.flags].newValue);
      touched = true;
    }
    if (changes[NS.STORAGE_KEYS.name]) {
      state.name = NS.sanitizeName(changes[NS.STORAGE_KEYS.name].newValue || "");
      touched = true;
    }
    if (!touched) return;
    mirrorToLocalStorage();
    if (!state.flags.signature) closeModal();
    if (modalOpen()) syncModalWithState();
    scheduleEvaluate(60);
  }

  /* ------------------------------------------------------------------ */
  /* Leitura do DOM do WhatsApp Web                                      */
  /* ------------------------------------------------------------------ */

  function norm(text) {
    return String(text == null ? "" : text).replace(/\u200b/g, "").replace(/\u00a0/g, " ");
  }

  function getMain() {
    return document.querySelector("#main");
  }

  function getEditor() {
    const main = getMain();
    if (!main) return null;
    return (
      main.querySelector('footer div[contenteditable="true"][data-lexical-editor="true"]') ||
      main.querySelector('footer div[contenteditable="true"]') ||
      main.querySelector('div[contenteditable="true"][data-lexical-editor="true"]') ||
      null
    );
  }

  function getChatKey() {
    const main = getMain();
    if (!main) return null;
    const header = main.querySelector("header");
    if (!header) return null;
    const titleEl = header.querySelector("span[title]") || header.querySelector('span[dir="auto"]');
    if (!titleEl) return null;
    const title = String(titleEl.getAttribute("title") || titleEl.textContent || "").trim();
    return title || null;
  }

  /**
   * Texto do compositor com quebras de linha visíveis: innerText reflete <br> e
   * parágrafos do Lexical (textContent ignora <br> e "cola" as linhas). Cai
   * para textContent se innerText vier vazio.
   */
  function editorText(editor) {
    let it = "";
    try { it = norm(editor.innerText); } catch (_) {}
    if (it.trim() !== "") return it;
    return norm(editor.textContent);
  }

  /** O Lexical expõe o editor no próprio elemento raiz (rootElement.__lexicalEditor). */
  function getLexicalEditor(hint, editor) {
    try {
      const seen = new Set();
      const check = (el) => {
        if (!el || el.nodeType !== 1 || seen.has(el)) return null;
        seen.add(el);
        try {
          if (el.__lexicalEditor && typeof el.__lexicalEditor.getEditorState === "function") return el.__lexicalEditor;
          for (const k of Object.keys(el)) {
            if (k.toLowerCase().indexOf("lexical") === -1) continue;
            const v = el[k];
            if (v && typeof v.getEditorState === "function" && typeof v.setEditorState === "function") return v;
          }
        } catch (_) {}
        return null;
      };
      const roots = [];
      const ae = document.activeElement;
      if (ae) roots.push(ae);
      if (hint) roots.push(hint);
      if (editor && editor !== hint) roots.push(editor);
      const isEd = (v) => !!(v && typeof v.getEditorState === "function" && typeof v.setEditorState === "function" && typeof v.parseEditorState === "function");
      const viaFiber = (el) => {
        try {
          let node = el;
          for (let d = 0; d < 3 && node; d++, node = node.parentElement) {
            const fk = Object.keys(node).find((k) => k.indexOf("__reactFiber$") === 0 || k.indexOf("__reactInternalInstance$") === 0);
            if (!fk) continue;
            let fiber = node[fk];
            let steps = 0;
            while (fiber && steps < 80) {
              const mp = (() => { try { return fiber.memoizedProps; } catch (_) { return null; } })();
              if (mp && typeof mp === "object") {
                const vals = [mp.editor, mp.lexicalEditor, mp.value, mp.editorState];
                for (const v of vals) {
                  if (isEd(v)) return v;
                  if (v && typeof v === "object") {
                    try { for (const k of Object.keys(v)) if (isEd(v[k])) return v[k]; } catch (_) {}
                  }
                }
              }
              let hook = null;
              try { hook = fiber.memoizedState; } catch (_) {}
              let hs = 0;
              while (hook && hs < 30) {
                let v = null;
                try { v = hook.memoizedState; } catch (_) {}
                if (isEd(v)) return v;
                if (v && typeof v === "object") {
                  try { for (const k of Object.keys(v)) if (isEd(v[k])) return v[k]; } catch (_) {}
                }
                try { hook = hook.next; } catch (_) { hook = null; }
                hs++;
              }
              try { fiber = fiber.return; } catch (_) { fiber = null; }
              steps++;
            }
          }
        } catch (_) {}
        return null;
      };
      for (const root of roots) {
        let found = check(root);
        if (found) return found;
        found = viaFiber(root);
        if (found) {
          logDebug("lexical-via-fiber", {});
          return found;
        }
        let up = root.parentElement;
        for (let i = 0; i < 6 && up && up.id !== "main"; i++) {
          found = check(up);
          if (found) return found;
          up = up.parentElement;
        }
        const queue = [[root, 0]];
        while (queue.length) {
          const [node, depth] = queue.shift();
          if (depth > 6 || !node) continue;
          found = check(node);
          if (found) return found;
          const kids = node.children || [];
          for (let i = 0; i < kids.length; i++) queue.push([kids[i], depth + 1]);
        }
      }
    } catch (_) {}
    return null;
  }

  /** O compositor parece ser o editor Lexical do WhatsApp? */
  function isLexicalLike(editor) {
    try {
      if (!editor) return false;
      if (editor.getAttribute && editor.getAttribute("data-lexical-editor") === "true") return true;
      if (editor.closest && editor.closest("[data-lexical-editor]")) return true;
      if (editor.querySelector && editor.querySelector("[data-lexical-editor], [data-lexical-text]")) return true;
    } catch (_) {}
    return false;
  }

  /** Alvos prováveis para eventos sintéticos (foco atual, wrapper, editor interno). */
  function inputTargets(hint, editor) {
    const list = [];
    const add = (el) => {
      if (el && el.nodeType === 1 && list.indexOf(el) === -1) list.push(el);
    };
    add(document.activeElement);
    add(hint);
    add(editor);
    try {
      if (editor) {
        for (const el of editor.querySelectorAll("[data-lexical-editor], [contenteditable]")) add(el);
      }
    } catch (_) {}
    // só alvos dentro do compositor
    return list.filter((el) => el === editor || (editor && editor.contains(el)));
  }

  function describeEditor(el) {
    if (!el) return null;
    try {
      const html = (el.outerHTML || "").replace(/\s+/g, " ").slice(0, 300);
      return {
        tag: el.tagName,
        id: el.id || "",
        cls: String(el.className || "").slice(0, 60),
        ce: el.getAttribute && el.getAttribute("contenteditable"),
        lexAttr: el.getAttribute ? el.getAttribute("data-lexical-editor") : null,
        html,
      };
    } catch (_) {
      return { tag: el.tagName };
    }
  }

  function isMainComposer(editor) {
    try {
      if (!editor) return false;
      const main = getMain();
      const footer = main && main.querySelector("footer");
      if (footer && footer.contains(editor)) return true;
      const tid = editor.getAttribute && editor.getAttribute("data-testid");
      return tid === "conversation-compose-box-input";
    } catch (_) {
      return false;
    }
  }

  /** Contenteditable mais próximo de um nó (composer principal, legenda de mídia, etc.). */
  function nearestEditable(node) {
    try {
      let el = node && node.nodeType === 1 ? node : node && node.parentElement;
      for (let i = 0; i < 10 && el && el !== document.documentElement; i++, el = el.parentElement) {
        if (el.isContentEditable && el.getAttribute && el.getAttribute("contenteditable") !== "false") return el;
      }
    } catch (_) {}
    return null;
  }

  /** Contenteditable dentro do mesmo container de um botão (ex.: legenda no preview de mídia). */
  function findEditorNear(el) {
    try {
      let scope = el && el.parentElement;
      for (let i = 0; i < 8 && scope && scope !== document.body && scope !== document.documentElement; i++, scope = scope.parentElement) {
        const ed = scope.querySelector('div[contenteditable="true"][data-lexical-editor="true"], div[contenteditable="true"]');
        if (ed) return ed;
      }
    } catch (_) {}
    return null;
  }

  /**
   * Botão "Enviar" associado a um editor. Para o compositor principal procura no
   * #main; para outros (legenda de mídia no preview de anexo) procura no
   * container próximo, sem vazar para o rodapé do chat.
   */
  function findSendButtonNear(editor, isMain) {
    try {
      const btnIsSend = (b) => {
        const label = String(b.getAttribute("aria-label") || b.getAttribute("title") || "").toLowerCase();
        return label.indexOf("enviar") !== -1 || label.indexOf("send") !== -1;
      };
      const searchIn = (scope) => {
        const icon = scope.querySelector("[data-icon='send'], [data-icon*='send']");
        if (icon) {
          const b = icon.closest("button, [role='button']");
          if (b) return b;
        }
        for (const b of scope.querySelectorAll("button, [role='button']")) {
          if (btnIsSend(b)) return b;
        }
        return null;
      };
      if (isMain) {
        const main = getMain();
        if (!main) return null;
        return searchIn(main.querySelector("footer") || main);
      }
      const main = getMain();
      const footer = main && main.querySelector("footer");
      let scope = editor && editor.parentElement;
      for (let i = 0; i < 8 && scope && scope !== document.documentElement; i++, scope = scope.parentElement) {
        if (footer && scope.contains(footer)) break; // não pega o botão do compositor principal
        const b = searchIn(scope);
        if (b) return b;
      }
    } catch (_) {}
    return null;
  }

  function findSendButton() {
    return findSendButtonNear(getEditor(), true);
  }

  /** O elemento clicado é (ou está dentro de) um botão de enviar? */
  function findSendControlFromTarget(target) {
    try {
      if (!target || target.nodeType !== 1) return null;
      const icon = target.closest("[data-icon='send'], [data-icon*='send']");
      if (icon) {
        const b = icon.closest("button, [role='button']");
        if (b) return b;
      }
      const b = target.closest("button, [role='button']");
      if (b) {
        const label = String(b.getAttribute("aria-label") || b.getAttribute("title") || "").toLowerCase();
        if (label.indexOf("enviar") !== -1 || label.indexOf("send") !== -1) return b;
      }
    } catch (_) {}
    return null;
  }

  /* ------------------------------------------------------------------ */
  /* Diagnóstico (ring buffer copiável pelo popup)                       */
  /* ------------------------------------------------------------------ */

  const debugLog = [];
  function logDebug(ev, extra) {
    try {
      debugLog.push(Object.assign({ t: new Date().toISOString(), ev, v: NS.VERSION }, extra || {}));
      if (debugLog.length > 40) debugLog.shift();
      clearTimeout(logDebug._t);
      logDebug._t = setTimeout(() => {
        try {
          chrome.storage.local.set({ "neovia.debug": debugLog.slice() });
        } catch (_) {}
      }, 150);
    } catch (_) {}
  }

  /* ------------------------------------------------------------------ */
  /* Assinatura no envio                                                 */
  /* ------------------------------------------------------------------ */

  function shouldPrefix(editor, allowEmpty) {
    if (!state.flags.signature || !state.name || !editor) return false;
    const text = editorText(editor).trim();
    const first = `*${state.name}*`;
    if (!text) return !!allowEmpty; // legenda de mídia vazia ainda recebe só o nome
    if (text.indexOf(first) === 0) return false; // já veio com a assinatura (ex.: colada)
    return true;
  }

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  async function waitUntil(pred, timeout) {
    const start = Date.now();
    for (;;) {
      let ok = false;
      try { ok = !!pred(); } catch (_) {}
      if (ok) return true;
      if (Date.now() - start >= timeout) return false;
      await sleep(30);
    }
  }

  function startsWithSignature(text) {
    if (!state.name) return false;
    return norm(text).replace(/^\s+/, "").indexOf(`*${state.name}*`) === 0;
  }

  /**
   * (1) Estado do Lexical: coloca "*Nome*" + LineBreak no início do primeiro
   * parágrafo via getEditorState/parseEditorState/setEditorState.
   */
  function prefixViaLexical(hint, editor, first, hasText) {
    const lex = getLexicalEditor(hint, editor);
    if (!lex) return false;
    if (typeof lex.getEditorState !== "function" || typeof lex.parseEditorState !== "function" || typeof lex.setEditorState !== "function") {
      logDebug("lexical-incomplete", {});
      return false;
    }
    let data;
    try {
      data = lex.getEditorState().toJSON();
    } catch (err) {
      logDebug("lexical-error", { stage: "toJSON", msg: String(err).slice(0, 140) });
      return false;
    }
    const root = data && data.root;
    if (!root || !Array.isArray(root.children)) {
      logDebug("lexical-error", { stage: "root", msg: "sem root.children" });
      return false;
    }
    const sigNode = { type: "text", version: 1, detail: 0, format: 0, mode: "normal", style: "", text: first };
    const brNode = { type: "linebreak", version: 1 };
    const firstChild = root.children[0];
    if (firstChild && firstChild.type === "paragraph" && Array.isArray(firstChild.children)) {
      firstChild.children = hasText ? [sigNode, brNode, ...firstChild.children] : [sigNode];
    } else if (hasText) {
      root.children.unshift({ type: "paragraph", version: 1, direction: null, format: "", indent: 0, children: [sigNode, brNode] });
    } else {
      root.children.unshift({ type: "paragraph", version: 1, direction: null, format: "", indent: 0, children: [sigNode] });
    }
    try {
      lex.setEditorState(lex.parseEditorState(JSON.stringify(data)));
    } catch (err) {
      logDebug("lexical-error", { stage: "setEditorState", msg: String(err).slice(0, 140) });
      return false;
    }
    logDebug("prefix-lexical", { before: editorText(editor).slice(0, 80) });
    return true;
  }

  function dispatchPasteText(target, text) {
    try {
      const dt = new DataTransfer();
      dt.setData("text/plain", text);
      target.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: dt }));
    } catch (_) {}
  }

  /**
   * Seleciona TODO o conteúdo do compositor pela Selection do DOM. O Lexical
   * escuta `selectionchange` no document e sincroniza a seleção interna dele
   * com a seleção do DOM (assíncrono, ~1 frame).
   */
  function setDomSelectionAll(editor) {
    try {
      const sel = window.getSelection();
      if (!sel) return false;
      const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
      const texts = [];
      let n;
      while ((n = walker.nextNode())) {
        if (n.nodeValue && n.nodeValue.length) texts.push(n);
      }
      const range = document.createRange();
      if (texts.length) {
        range.setStart(texts[0], 0);
        const last = texts[texts.length - 1];
        range.setEnd(last, last.nodeValue.length);
      } else {
        range.selectNodeContents(editor);
      }
      sel.removeAllRanges();
      sel.addRange(range);
      return true;
    } catch (_) {
      return false;
    }
  }

  /**
   * Substitui o conteúdo do compositor por `text`: seleciona tudo no DOM,
   * espera o Lexical sincronizar a seleção interna e dispara um paste
   * sintético (o handler de paste do Lexical cria TextNode + LineBreakNodes).
   * Retorna true só se o compositor ficar exatamente igual a `text`.
   */
  async function syncedPasteReplace(hint, editor, text) {
    const targets = inputTargets(hint, editor);
    const want = norm(text).trim();
    for (const target of targets) {
      try {
        try { target.focus({ preventScroll: true }); } catch (_) {}
        if (!setDomSelectionAll(editor)) continue;
        await sleep(110);
        dispatchPasteText(target, text);
        await sleep(90);
        const now = norm(editorText(editor)).trim();
        const eq = now === want || now.replace(/\s+/g, " ") === want.replace(/\s+/g, " ");
        logDebug("synced-paste", { tag: target.tagName, eq, now: now.slice(0, 60) });
        if (eq) return true;
      } catch (_) {}
    }
    return false;
  }

  async function prefixViaSelectionPaste(hint, editor, first, rawText) {
    const desired = rawText.trim() === "" ? first : `${first}\n${rawText}`;
    if (await syncedPasteReplace(hint, editor, desired)) return true;
    // não ficou como esperado: restaura o texto original pelo mesmo caminho
    await syncedPasteReplace(hint, editor, rawText);
    return false;
  }

  /** (3) Inserção DOM: só para compositores que não são Lexical (evita lixo no Lexical). */
  function prefixViaDom(editor, first, hasText) {
    try {
      if (isLexicalLike(editor)) {
        logDebug("dom-skipped", { reason: "lexical-like" });
        return false;
      }
      try { editor.focus({ preventScroll: true }); } catch (_) {}
      const sel = window.getSelection();
      if (!sel) return false;
      const range = document.createRange();
      const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
      const firstText = walker.nextNode();
      if (firstText) range.setStart(firstText, 0);
      else {
        range.selectNodeContents(editor);
        range.collapse(true);
      }
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
      try { document.execCommand("insertText", false, hasText ? `${first}\n` : first); } catch (_) {}
      const ok = startsWithSignature(editorText(editor));
      logDebug("prefix-dom", { ok, text: editorText(editor).slice(0, 80) });
      return ok;
    } catch (_) {
      return false;
    }
  }

  let composerHideTimer = 0;
  let composerHidden = null;

  /** Esconde o texto do compositor enquanto a assinatura é aplicada e a mensagem sai. */
  function hideComposer(editor) {
    try {
      if (!editor) return;
      if (!composerHidden) {
        composerHidden = { el: editor, opacity: editor.style.opacity, visibility: editor.style.visibility };
      }
      editor.style.opacity = "0";
      clearTimeout(composerHideTimer);
      composerHideTimer = setTimeout(showComposer, 1200);
    } catch (_) {}
  }

  function showComposer() {
    clearTimeout(composerHideTimer);
    composerHideTimer = 0;
    try {
      if (composerHidden && composerHidden.el) {
        composerHidden.el.style.opacity = composerHidden.opacity || "";
        composerHidden.el.style.visibility = composerHidden.visibility || "";
      }
    } catch (_) {}
    composerHidden = null;
  }

  function dispatchSyntheticEnter(editor) {
    bypassSendTrigger = true;
    try {
      editor.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true })
      );
    } catch (_) {} finally {
      bypassSendTrigger = false;
    }
  }

  /** Dispara o envio nativo do WhatsApp: botão Enviar (preferido) ou Enter sintético. */
  function triggerSend(editor, first) {
    const isMain = isMainComposer(editor);
    const findBtn = () => findSendButtonNear(editor, isMain);
    const btn = findBtn();
    const label = btn ? (btn.getAttribute("aria-label") || btn.getAttribute("data-icon") || btn.tagName) : null;
    logDebug("trigger", { via: btn ? "click" : "enter", label, scoped: isMain ? "main" : "media" });
    if (btn) {
      bypassSendTrigger = true;
      try { btn.click(); } catch (_) {} finally { bypassSendTrigger = false; }
    } else {
      dispatchSyntheticEnter(editor);
    }
    let attempt = 0;
    const check = () => {
      const ed = editor && editor.isConnected ? editor : getEditor();
      if (!ed) return;
      const txt = editorText(ed);
      if (txt.trim() === "") {
        if (!check._ok) {
          check._ok = true;
          logDebug("sent-ok", {});
          showComposer();
        }
        return; // enviou
      }
      const ours = first && norm(txt).replace(/^\s+/, "").indexOf(first) === 0;
      if (!ours) return;
      if (attempt >= 3) {
        logDebug("send-failed", { text: txt.slice(0, 80) });
        showComposer();
        return;
      }
      attempt++;
      logDebug("send-retry", { attempt, text: txt.slice(0, 60) });
      if (attempt === 1) {
        dispatchSyntheticEnter(ed);
      } else {
        const b2 = findSendButtonNear(ed, isMainComposer(ed));
        if (b2) {
          bypassSendTrigger = true;
          try { b2.click(); } catch (_) {} finally { bypassSendTrigger = false; }
        } else {
          dispatchSyntheticEnter(ed);
        }
      }
      setTimeout(check, 450);
    };
    setTimeout(check, 130);
  }

  /**
   * Coloca a assinatura no início da mensagem e dispara o envio.
   * Ordem: (1) estado do Lexical → (2) Ctrl+A + paste nativos do Lexical →
   * (3) inserção DOM só se não for Lexical. Valida que o campo começa com a
   * assinatura antes de enviar; se nada funcionar, restaura o texto digitado e
   * envia sem assinatura (fail-open), nunca deixando lixo no campo.
   */
  async function prefixAndTriggerSend(hint, editor, first, allowEmpty) {
    const rawText = editorText(editor);
    const hasText = rawText.trim() !== "";
    let ok = false;
    let how = "";
    hideComposer(editor);

    if (prefixViaLexical(hint, editor, first, hasText)) {
      ok = await waitUntil(() => startsWithSignature(editorText(editor)), 450);
      how = "state";
      logDebug("prefix-state", { ok });
    }
    if (!ok) {
      ok = await prefixViaSelectionPaste(hint, editor, first, rawText);
      how = "paste";
      logDebug("prefix-paste", { ok });
    }
    if (!ok) {
      ok = prefixViaDom(editor, first, hasText);
      how = "dom";
    }

    if (!ok) {
      const changed = norm(editorText(editor)).trim() !== norm(rawText).trim();
      logDebug("prefix-failed", { changed, text: editorText(editor).slice(0, 80) });
      if (changed) await syncedPasteReplace(hint, editor, rawText);
      triggerSend(editor, "");
      setTimeout(showComposer, 450);
      return false;
    }

    logDebug("prefix-applied", { how, media: !isMainComposer(editor), text: editorText(editor).slice(0, 80) });
    triggerSend(editor, first);
    return true;
  }

  /* ------------------------------------------------------------------ */
  /* Interceptação do envio                                              */
  /* ------------------------------------------------------------------ */

  function inEditor(target, editor) {
    return !!(target && editor && (target === editor || editor.contains(target)));
  }

  function pickHint(eventTarget, editor) {
    if (eventTarget && eventTarget.nodeType === 1 && inEditor(eventTarget, editor)) return eventTarget;
    const ae = document.activeElement;
    if (ae && ae.nodeType === 1 && inEditor(ae, editor)) return ae;
    return editor;
  }

  /**
   * Enter sem Shift num compositor = envio no WhatsApp Web. Vale para o
   * compositor do chat e para a legenda do preview de anexo (mídia).
   */
  function onKeyDown(e) {
    if (!e || e.defaultPrevented || bypassSendTrigger) return;
    if (e.key !== "Enter" || e.shiftKey || e.altKey || e.isComposing) return;
    const editor = nearestEditable(e.target);
    if (!editor) return;
    const main = isMainComposer(editor);
    if (!shouldPrefix(editor, !main)) return;
    if (!main && !findSendButtonNear(editor, false)) return; // só intercepta dentro do preview de envio

    e.preventDefault();
    e.stopImmediatePropagation();
    const hint = editor;
    logDebug(main ? "intercept-enter" : "intercept-enter-media", { text: editorText(editor).slice(0, 80), src: describeEditor(hint) });
    prefixAndTriggerSend(hint, editor, `*${state.name}*`, !main);
  }

  /** Clique em qualquer botão de enviar (chat ou preview de anexo). */
  function onDocClick(e) {
    if (!e || e.defaultPrevented || bypassSendTrigger) return;
    const target = e.target;
    if (!target || target.nodeType !== 1) return;
    const btn = findSendControlFromTarget(target);
    if (!btn) return;

    let editor = findEditorNear(btn);
    if (!editor) {
      // sem contenteditable no container do botão: só aceita se for o botão do compositor principal
      const footerEd = getEditor();
      if (!footerEd) return;
      const footerBtn = findSendButtonNear(footerEd, true);
      const ae = document.activeElement;
      const activeInFooter = !!(ae && inEditor(ae, footerEd));
      if (footerBtn === btn || activeInFooter) editor = footerEd;
      else return;
    }
    if (isMainComposer(editor)) editor = getEditor() || editor;
    const main = isMainComposer(editor);
    if (!shouldPrefix(editor, !main)) return;

    e.preventDefault();
    e.stopImmediatePropagation();
    logDebug(main ? "intercept-click" : "intercept-click-media", { text: editorText(editor).slice(0, 80), src: describeEditor(editor) });
    prefixAndTriggerSend(editor, editor, `*${state.name}*`, !main);
  }

  /* ------------------------------------------------------------------ */
  /* Modal de identificação (shadow DOM, estilo NEOVIA)                  */
  /* ------------------------------------------------------------------ */

  const MODAL_TAG = "neovia-signature-modal";
  let modalHost = null;
  let modalShadow = null;
  let modalRefs = null;

  const MODAL_CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; }
    .overlay {
      position: fixed; inset: 0; z-index: 2147483000;
      display: flex; align-items: center; justify-content: center;
      background: rgba(15, 17, 19, 0.55);
      -webkit-backdrop-filter: blur(3px); backdrop-filter: blur(3px);
      padding: 20px;
      animation: neovia-fade 160ms ease-out;
    }
    .card {
      width: 100%; max-width: 400px;
      background: #ffffff; color: #1a1c1e;
      border-radius: 18px;
      padding: 24px 24px 20px;
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.35), 0 2px 6px rgba(0, 0, 0, 0.12);
      animation: neovia-rise 200ms cubic-bezier(0.2, 0.8, 0.2, 1);
    }
    .top { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 18px; }
    .logo { height: 28px; width: auto; display: block; }
    .pill {
      font-size: 10.5px; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase;
      color: #5d6369; background: #f7f6f4; border: 1px solid #e2ded9;
      border-radius: 999px; padding: 4px 10px; white-space: nowrap;
    }
    h2 { margin: 0 0 6px; font-size: 19px; line-height: 1.25; font-weight: 700; letter-spacing: -0.01em; color: #1a1c1e; }
    p.lead { margin: 0 0 18px; font-size: 13.5px; line-height: 1.5; color: #5d6369; }
    label.field { display: block; font-size: 10.5px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: #5d6369; margin-bottom: 6px; }
    input {
      width: 100%; height: 44px; padding: 0 13px;
      font-size: 15px; color: #1a1c1e;
      background: #ffffff; border: 1px solid #e2ded9; border-radius: 11px;
      outline: none; transition: border-color 120ms ease, box-shadow 120ms ease;
    }
    input::placeholder { color: #9aa0a6; }
    input:focus { border-color: #c3411e; box-shadow: 0 0 0 3px rgba(195, 65, 30, 0.22); }
    .preview {
      margin-top: 14px; padding: 12px 14px;
      background: #f7f6f4; border: 1px solid #efedea; border-radius: 12px;
    }
    .preview .cap { font-size: 10px; font-weight: 700; letter-spacing: 0.09em; text-transform: uppercase; color: #8a9096; margin-bottom: 7px; }
    .preview .name { font-size: 13.5px; font-weight: 700; color: #1a1c1e; line-height: 1.35; word-break: break-word; }
    .preview .msg { font-size: 13.5px; color: #5d6369; line-height: 1.45; }
    .preview .name.empty, .preview .msg.empty { color: #9aa0a6; font-weight: 400; }
    .error { display: none; margin-top: 8px; font-size: 12.5px; color: #b42318; }
    .error.show { display: block; }
    .actions { display: flex; align-items: center; gap: 10px; margin-top: 18px; }
    button { font: inherit; cursor: pointer; border-radius: 11px; height: 44px; transition: background 120ms ease, border-color 120ms ease, opacity 120ms ease; }
    button:focus-visible { outline: 2px solid #c3411e; outline-offset: 2px; }
    .ghost { flex: 0 0 auto; padding: 0 16px; background: transparent; border: 1px solid #e2ded9; color: #5d6369; font-size: 13.5px; font-weight: 600; }
    .ghost:hover { background: #f7f6f4; color: #1a1c1e; }
    .primary { flex: 1 1 auto; padding: 0 18px; background: #c3411e; border: 1px solid #c3411e; color: #ffffff; font-size: 14px; font-weight: 700; }
    .primary:hover { background: #a63516; border-color: #a63516; }
    .primary:disabled { opacity: 0.45; cursor: not-allowed; }
    .foot { margin-top: 14px; font-size: 11px; color: #9aa0a6; display: flex; justify-content: space-between; gap: 10px; }
    @keyframes neovia-fade { from { opacity: 0; } to { opacity: 1; } }
    @keyframes neovia-rise { from { opacity: 0; transform: translateY(10px) scale(0.985); } to { opacity: 1; transform: none; } }
  `;

  function ensureModal() {
    if (modalHost && modalHost.isConnected) return true;
    if (!document.body) return false;

    modalHost = document.createElement(MODAL_TAG);
    modalHost.style.cssText = "position:fixed;inset:0;z-index:2147483000;";
    modalShadow = modalHost.attachShadow({ mode: "open" });

    let logoUrl = "";
    try {
      logoUrl = chrome.runtime.getURL("assets/logo.png");
    } catch (_) {}

    modalShadow.innerHTML = `
      <style>${MODAL_CSS}</style>
      <div class="overlay" part="overlay">
        <div class="card" role="dialog" aria-modal="true" aria-labelledby="neovia-title">
          <div class="top">
            <img class="logo" src="${logoUrl}" alt="NEOVIA Engenharia" />
            <span class="pill">WhatsApp Web</span>
          </div>
          <h2 id="neovia-title">Como você aparece nas conversas?</h2>
          <p class="lead">Digite seu nome uma única vez. Ele fica salvo neste navegador e é adicionado automaticamente no início de cada mensagem que você enviar.</p>
          <label class="field" for="neovia-name-input">Seu nome</label>
          <input id="neovia-name-input" type="text" maxlength="60" autocomplete="off" spellcheck="false" placeholder="Ex.: João Silva" />
          <div class="error" id="neovia-name-error">Digite seu nome para continuar.</div>
          <div class="preview">
            <div class="cap">Prévia da mensagem</div>
            <div class="name empty" id="neovia-preview-name">Seu nome</div>
            <div class="msg" id="neovia-preview-msg">oi tudo bem contigo</div>
          </div>
          <div class="actions">
            <button type="button" class="ghost" id="neovia-btn-skip">Agora não</button>
            <button type="button" class="primary" id="neovia-btn-save" disabled>Salvar nome</button>
          </div>
          <div class="foot"><span>NEOVIA · Engenharia</span><span>Flag: Nome em toda mensagem</span></div>
        </div>
      </div>
    `;

    modalRefs = {
      input: modalShadow.getElementById("neovia-name-input"),
      error: modalShadow.getElementById("neovia-name-error"),
      previewName: modalShadow.getElementById("neovia-preview-name"),
      save: modalShadow.getElementById("neovia-btn-save"),
      skip: modalShadow.getElementById("neovia-btn-skip"),
    };

    modalRefs.input.addEventListener("input", () => {
      modalRefs.error.classList.remove("show");
      updateModalPreview(NS.sanitizeName(modalRefs.input.value));
    });
    modalRefs.input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        submitModal();
      } else if (e.key === "Escape") {
        e.preventDefault();
        skipModal();
      }
      e.stopPropagation();
    });
    modalRefs.save.addEventListener("click", submitModal);
    modalRefs.skip.addEventListener("click", skipModal);

    document.body.appendChild(modalHost);
    return true;
  }

  function modalOpen() {
    return view.modalOpen && modalHost && modalHost.isConnected;
  }

  function updateModalPreview(name) {
    if (!modalRefs) return;
    if (name) {
      modalRefs.previewName.textContent = name;
      modalRefs.previewName.classList.remove("empty");
    } else {
      modalRefs.previewName.textContent = "Seu nome";
      modalRefs.previewName.classList.add("empty");
    }
    modalRefs.save.disabled = !name;
  }

  function syncModalWithState() {
    if (!modalOpen() || !modalRefs) return;
    if (document.activeElement === modalRefs.input || modalShadow.activeElement === modalRefs.input) return;
    if (modalRefs.input.value !== state.name) modalRefs.input.value = state.name;
    updateModalPreview(NS.sanitizeName(modalRefs.input.value));
  }

  function openModal() {
    if (view.modalOpen && modalHost && modalHost.isConnected) return;
    view.modalOpen = false;
    if (!state.flags.signature) return;
    if (!ensureModal()) return;
    view.modalOpen = true;
    if (modalRefs.input.value !== state.name) modalRefs.input.value = state.name;
    modalRefs.error.classList.remove("show");
    updateModalPreview(NS.sanitizeName(modalRefs.input.value));
    const input = modalRefs.input;
    setTimeout(() => {
      try {
        input.focus({ preventScroll: true });
        input.select();
      } catch (_) {}
    }, 30);
  }

  function closeModal() {
    if (modalHost && modalHost.isConnected) modalHost.remove();
    view.modalOpen = false;
  }

  async function submitModal() {
    const name = NS.sanitizeName(modalRefs.input.value);
    if (!name) {
      modalRefs.error.classList.add("show");
      modalRefs.input.focus();
      return;
    }
    await saveName(name);
    closeModal();
    scheduleEvaluate(0);
  }

  function skipModal() {
    view.promptSkippedFor = view.chatKey;
    closeModal();
  }

  /* ------------------------------------------------------------------ */
  /* Ciclo principal: só cuida do modal de nome                          */
  /* ------------------------------------------------------------------ */

  function resetView(chatKey) {
    if (view.chatKey !== chatKey) closeModal();
    view.chatKey = chatKey;
    view.promptSkippedFor = null;
  }

  function scheduleEvaluate(delay) {
    if (evalTimer) return;
    evalTimer = setTimeout(() => {
      evalTimer = 0;
      try {
        evaluate();
      } catch (err) {
        log("erro no evaluate", err);
      }
    }, typeof delay === "number" ? delay : 220);
  }

  function evaluate() {
    const main = getMain();
    const chatKey = getChatKey();
    const editor = getEditor();

    if (!main || !chatKey) {
      if (view.chatKey !== null) resetView(null);
      return;
    }
    if (chatKey !== view.chatKey) resetView(chatKey);

    if (!state.flags.signature) {
      if (view.modalOpen) closeModal();
      return;
    }
    if (!editor) return;

    if (!state.name) {
      if (view.promptSkippedFor === chatKey) return;
      openModal();
      return;
    }
    if (view.modalOpen) closeModal();
  }

  /* ------------------------------------------------------------------ */
  /* Boot                                                                */
  /* ------------------------------------------------------------------ */

  function start() {
    const observer = new MutationObserver(() => scheduleEvaluate(180));
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });

    window.addEventListener("hashchange", () => scheduleEvaluate(120));
    window.addEventListener("focus", () => scheduleEvaluate(120));

    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("click", onDocClick, true);

    if (chrome && chrome.storage && chrome.storage.onChanged) {
      chrome.storage.onChanged.addListener(onStorageChanged);
    }

    scheduleEvaluate(80);
    log("content script iniciado");
  }

  loadState().then(start, start);
})();
