/*
 * Neovia WA — content script
 *
 * Flag "signature": ao abrir uma conversa nova (sem mensagens), preenche o
 * compositor com "*Nome do colaborador*" + quebra de linha. O nome é pedido
 * uma única vez num modal com a identidade da NEOVIA e fica salvo no
 * localStorage (espelhado em chrome.storage.local para o popup).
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
    prefilled: false,
    userCleared: false,
    emptySince: 0,
    promptSkippedFor: null,
    modalOpen: false,
    inserting: false,
    sentSig: "0",
    msgChangedAt: 0,
    insertStep: 0,
    nextAttemptAt: 0,
    breakAttempts: 0,
    nextBreakAt: 0,
    repairAttempts: 0,
    nextRepairAt: 0,
    repairing: false,
    awaitingSend: false,
    sendIntentAt: 0,
    parked: false,
    restoreAfterDelete: false,
  };

  let evalTimer = 0;
  let retryTimer = 0;
  let verifyTimer = 0;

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
      // migração: nome só no localStorage (instalação anterior / storage limpo)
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

  /** Linhas de mensagem reais (o aviso de criptografia de conversa nova não tem "@"). */
  function messageRows() {
    const main = getMain();
    if (!main) return [];
    const rows = main.querySelectorAll('[data-id*="@"]');
    if (rows.length) return rows;
    return main.querySelectorAll(".message-in, .message-out");
  }

  /** "2|false_5511...@c.us_ABC" — muda a cada mensagem nova recebida ou enviada. */
  function getMessageSignature() {
    const rows = messageRows();
    if (!rows.length) return "0";
    const last = rows[rows.length - 1];
    const id = last.getAttribute("data-id") || String(last.textContent || "").slice(0, 40);
    return rows.length + "|" + id;
  }

  function norm(text) {
    return String(text == null ? "" : text).replace(/\u200b/g, "").replace(/\u00a0/g, " ");
  }

  /** Texto do compositor via textContent (confiável mesmo sem layout); innerText como reserva. */
  function editorText(editor) {
    const tc = norm(editor.textContent);
    if (tc.trim() !== "") return tc;
    return norm(editor.innerText);
  }

  function countOccurrences(hay, needle) {
    if (!needle) return 0;
    let n = 0;
    let i = 0;
    while ((i = hay.indexOf(needle, i)) !== -1) {
      n++;
      i += needle.length;
    }
    return n;
  }

  /** O compositor tem só assinaturas repetidas (ex.: "*Nome**Nome*") e mais nada? */
  function isOnlySignatures(text, first) {
    const squash = (s) => norm(s).replace(/\s+/g, "");
    const rest = squash(text);
    const needle = squash(first);
    if (!rest || !needle) return false;
    let leftover = rest;
    let count = 0;
    while (leftover.startsWith(needle)) {
      leftover = leftover.slice(needle.length);
      count++;
    }
    return count >= 1 && leftover === "";
  }

  /** Há quebra de linha depois da primeira linha (a que contém a assinatura)? */
  function hasBreakAfterFirstLine(editor, firstLine) {
    const inner = norm(editor.innerText);
    const start = inner.replace(/^\s+/, "");
    // A linha 2 pode estar vazia: innerText devolve "A\n" para "A<br>" e
    // "A\n\n" para "A<div><br></div>".
    if (start.startsWith(firstLine) && /^[\r\n]/.test(start.slice(firstLine.length))) return true;
    const lines = inner.replace(/\n+$/, "").split("\n");
    if (lines.length >= 2 && lines[0].trim().startsWith(firstLine)) return true;
    // Blocos "folha" (linhas de verdade, sem wrappers) — 2+ linhas.
    const blocks = Array.from(editor.querySelectorAll("p, div")).filter((el) => !el.querySelector("p, div"));
    if (blocks.length >= 2) return true;
    if (editor.querySelectorAll("br").length > 0 && editorText(editor).trim() !== "") return true;
    return false;
  }

  function placeCaret(editor, atEnd) {
    try {
      editor.focus({ preventScroll: true });
    } catch (_) {
      try { editor.focus(); } catch (_) {}
    }
    const sel = window.getSelection();
    if (!sel) return;
    const range = document.createRange();
    // Prefere o primeiro/último nó de texto: o Lexical mapeia melhor que um
    // range no elemento raiz.
    const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
    let firstText = null;
    let lastText = null;
    let node;
    while ((node = walker.nextNode())) {
      if (!firstText) firstText = node;
      lastText = node;
    }
    if (firstText && lastText) {
      if (atEnd) range.setStart(lastText, lastText.nodeValue.length);
      else range.setStart(firstText, 0);
      range.collapse(true);
    } else {
      range.selectNodeContents(editor);
      range.collapse(!atEnd);
    }
    sel.removeAllRanges();
    sel.addRange(range);
  }

  function placeCaretAtStart(editor) {
    placeCaret(editor, false);
  }

  function placeCaretAtEnd(editor) {
    placeCaret(editor, true);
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
  /* Inserção da assinatura                                              */
  /* ------------------------------------------------------------------ */

  const INSERT_RETRY_MS = 450;

  /**
   * Executa UM passo de inserção e agenda a verificação para depois que o DOM
   * assentar. No compositor do WhatsApp (Lexical) o efeito do execCommand pode
   * não aparecer de forma síncrona no DOM — por isso nunca encadeamos passos
   * lendo o texto na hora (era isso que triplicava a assinatura).
   */
  function attemptInsert(editor) {
    const name = state.name;
    const first = `*${name}*`;
    const sig = NS.buildSignature(name);
    if (!sig) return;

    if (countOccurrences(editorText(editor), first) >= 1) return; // já entrou

    const step = view.insertStep;
    if (step === 0) {
      // Só o nome, sem "\n": no Lexical do WhatsApp o newline dentro do insertText
      // vira um caractere solto no TextNode e não uma quebra de linha de verdade.
      view.insertStep = 1;
      placeCaretAtStart(editor);
      try { document.execCommand("insertText", false, first); } catch (_) {}
      logDebug("insert-text", { text: editorText(editor).slice(0, 120) });
    } else if (step === 1) {
      // Fallback: colar o texto com quebra (o paste do Lexical cria LineBreakNode).
      view.insertStep = 2;
      if (norm(editor.textContent).trim() === "") {
        try {
          const dt = new DataTransfer();
          dt.setData("text/plain", sig);
          editor.dispatchEvent(
            new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: dt })
          );
        } catch (_) {}
      }
      logDebug("paste", { text: editorText(editor).slice(0, 120) });
    } else {
      // Esgotou os passos: só volta a tentar depois de um tempo (DOM pode ter mudado).
      view.insertStep = 0;
      view.nextAttemptAt = Date.now() + 10000;
      return;
    }
    view.nextAttemptAt = Date.now() + INSERT_RETRY_MS;
    scheduleVerify();
  }

  function scheduleVerify() {
    if (verifyTimer) return;
    verifyTimer = setTimeout(() => {
      verifyTimer = 0;
      scheduleEvaluate(0);
    }, INSERT_RETRY_MS);
  }

  /** Shift+Enter sintético: é o atalho nativo de quebra de linha do WhatsApp Web. */
  function pressShiftEnter(editor) {
    placeCaretAtEnd(editor);
    let ev;
    try {
      ev = new KeyboardEvent("keydown", {
        key: "Enter",
        code: "Enter",
        keyCode: 13,
        which: 13,
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      });
    } catch (_) {
      ev = new Event("keydown", { bubbles: true, cancelable: true });
    }
    editor.dispatchEvent(ev);
  }

  /**
   * Completa a quebra de linha: no máximo 2 tentativas, uma por vez.
   * Nunca usa insertHTML "<br>" (no Lexical ele substitui a seleção e já comeu
   * o "*" final da assinatura).
   */
  function ensureBreakStep(editor, first) {
    if (view.breakAttempts >= 2) return;
    if (Date.now() < view.nextBreakAt) {
      scheduleRetry(Math.max(20, view.nextBreakAt - Date.now()));
      return;
    }
    const attempt = view.breakAttempts;
    view.breakAttempts++;
    view.nextBreakAt = Date.now() + INSERT_RETRY_MS;
    if (attempt === 0) {
      pressShiftEnter(editor);
    } else {
      placeCaretAtEnd(editor);
      try { document.execCommand("insertLineBreak"); } catch (_) {}
    }
    logDebug("line-break", { attempt, text: editorText(editor).slice(0, 120) });
    scheduleVerify();
  }

  /** Compositor com assinatura "quase certa": "*Nome" sem o fechamento. */
  function isBrokenSignature(text, name) {
    const squash = (s) => norm(s).replace(/\s+/g, "");
    const rest = squash(text);
    const needle = squash("*" + name);
    if (!rest || !needle) return false;
    let leftover = rest;
    let count = 0;
    while (leftover.startsWith(needle) && leftover[needle.length] !== "*") {
      leftover = leftover.slice(needle.length);
      count++;
    }
    return count >= 1 && (leftover === "" || leftover === "*");
  }

  /** Compositor tem somente o nome no início e nada mais (sem mensagem digitada). */
  function isOnlyOurSignature(editor) {
    if (!state.name) return false;
    const first = `*${state.name}*`;
    const text = editorText(editor).trim();
    if (!text) return false;
    if (countOccurrences(text, first) >= 1 && isOnlySignatures(text, first)) return true;
    return isBrokenSignature(text, state.name);
  }

  function clearViaLexical(editor) {
    try {
      // O Lexical expõe o editor no elemento raiz (rootElement.__lexicalEditor).
      let lex = editor.__lexicalEditor || null;
      if (!lex && editor.parentElement) lex = editor.parentElement.__lexicalEditor || null;
      if (!lex || typeof lex.parseEditorState !== "function" || typeof lex.setEditorState !== "function") return false;
      let json = JSON.stringify({
        root: { children: [], direction: null, format: "", indent: 0, type: "root", version: 1 },
      });
      try {
        const cur = typeof lex.getEditorState === "function" ? lex.getEditorState() : null;
        if (cur && typeof cur.toJSON === "function") {
          const data = cur.toJSON();
          if (data && data.root && Array.isArray(data.root.children)) {
            data.root.children = [];
            json = JSON.stringify(data);
          }
        }
      } catch (_) {}
      lex.setEditorState(lex.parseEditorState(json));
      logDebug("clear-lexical", { text: editorText(editor).slice(0, 60) });
      return true;
    } catch (_) {
      return false;
    }
  }

  function clearComposer(editor) {
    protectBypass++;
    try {
      // Caminho confiável no WhatsApp (Lexical): zera o estado do editor.
      if (clearViaLexical(editor)) return true;
      try {
        editor.focus({ preventScroll: true });
      } catch (_) {}
      const sel = window.getSelection();
      if (!sel) return false;
      const range = document.createRange();
      range.selectNodeContents(editor);
      sel.removeAllRanges();
      sel.addRange(range);
      try { return document.execCommand("delete"); } catch (_) { return false; }
    } finally {
      protectBypass--;
    }
  }

  /**
   * Corrige duplicata/broken ("*Nome**Nome*" ou "*Nome"): seleciona tudo e apaga;
   * a próxima verificação (depois do DOM assentar) re-insere uma única assinatura.
   * Só é chamado quando o compositor tem apenas assinaturas.
   */
  function repairDuplicateStep(editor) {
    if (view.repairAttempts >= 3) return;
    if (Date.now() < view.nextRepairAt) {
      scheduleRetry(Math.max(20, view.nextRepairAt - Date.now()));
      return;
    }
    view.repairAttempts++;
    view.nextRepairAt = Date.now() + INSERT_RETRY_MS;
    view.repairing = true;
    clearComposer(editor);
    logDebug("repair", { text: editorText(editor).slice(0, 120) });
    view.insertStep = 0;
    view.nextAttemptAt = Date.now() + INSERT_RETRY_MS;
    scheduleVerify();
  }

  /* ------------------------------------------------------------------ */
  /* Rascunho: sair da conversa sem digitar nada                          */
  /* ------------------------------------------------------------------ */

  /**
   * O WhatsApp salva o conteúdo do compositor como rascunho ao trocar de
   * conversa. Se o campo só tem a nossa assinatura (o usuário não digitou
   * nada), apagamos antes do clique em outra conversa — assim não fica rascunho.
   */
  function parkSignatureForLeave() {
    if (view.parked) return;
    const editor = getEditor();
    if (!editor) return;
    if (!state.flags.signature) return;
    if (!isOnlyOurSignature(editor)) return; // usuário digitou algo: preserva o rascunho dele
    view.parked = true;
    view.prefilled = false;
    view.userCleared = false;
    view.emptySince = 0;
    view.insertStep = 0;
    clearComposer(editor);
    try { editor.blur(); } catch (_) {}
    logDebug("park", { text: editorText(editor).slice(0, 80) });
    scheduleEvaluate(40);
  }

  function unparkSignature() {
    if (!view.parked) return;
    view.parked = false;
    view.insertStep = 0;
    view.nextAttemptAt = 0;
    scheduleEvaluate(0);
  }

  function isComposerFocused(editor) {
    const active = document.activeElement;
    return !!(active && (active === editor || editor.contains(active)));
  }

  function onPointerDown(e) {
    const target = e.target;
    if (!target || target.nodeType !== 1) return;
    if (target.closest(MODAL_TAG)) return;
    if (target.closest("#main")) {
      const editor = getEditor();
      // Clique dentro da conversa (ex.: no compositor): se estava estacionada, reativa.
      if (view.parked && editor && (editor === target || editor.contains(target) || target.closest("footer"))) {
        unparkSignature();
      }
      // Clique em botões do rodapé (enviar, emoji, anexo...): possivel envio.
      if (target.closest("footer") && editor && !editor.contains(target)) {
        markSendIntent("send-click");
      }
      return;
    }
    parkSignatureForLeave();
  }

  function markSendIntent(source) {
    view.sendIntentAt = Date.now();
    const editor = getEditor();
    logDebug(source, { text: editor ? editorText(editor).slice(0, 80) : "" });
  }

  function onKeyDown(e) {
    if (view.parked) {
      setTimeout(onFocusIn, 0);
    }
    if (!e) return;
    const t = e.target;
    // Enter sem Shift no compositor = envio no WhatsApp Web.
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      const editor = getEditor();
      if (editor && t && (t === editor || editor.contains(t))) markSendIntent("send-key");
    }

    // Proteção da assinatura: o Lexical (WhatsApp) trata Backspace/Delete no
    // keydown e chama preventDefault antes de qualquer beforeinput — então a
    // interceptação tem que acontecer aqui, em captura no document.
    if (e.altKey || e.isComposing) return;
    const key = e.key;
    const isBackspace = key === "Backspace";
    const isDelete = key === "Delete";
    const isCut = (key === "x" || key === "X") && (e.ctrlKey || e.metaKey);
    if (!isBackspace && !isDelete && !isCut) return;
    if (protectBypass > 0 || !protectionActive()) return;
    const editor = getEditor();
    if (!editor || !t || !(t === editor || editor.contains(t))) return;
    protect(e, isCut ? "cut" : isBackspace ? "backward" : "forward", e.ctrlKey || e.metaKey || e.altKey);
  }

  function onFocusIn() {
    if (!view.parked) return;
    const editor = getEditor();
    if (editor && isComposerFocused(editor)) unparkSignature();
  }

  /** Se o compositor perdeu o foco para fora da conversa com só a assinatura, estaciona. */
  function onFocusOut(e) {
    const editor = getEditor();
    if (!editor) return;
    const t = e.target;
    if (!(t === editor || (t && editor.contains(t)))) return;
    setTimeout(() => {
      if (view.parked) return;
      const ed = getEditor();
      if (!ed || isComposerFocused(ed)) return;
      const ae = document.activeElement;
      if (ae && ae.closest && ae.closest("#main")) return;
      parkSignatureForLeave();
    }, 0);
  }

  /* ------------------------------------------------------------------ */
  /* Flag "Proteger o nome contra exclusão"                              */
  /* ------------------------------------------------------------------ */

  let protectBypass = 0;

  function protectionActive() {
    return !!(state.flags.signature && state.flags.protect && state.name);
  }

  function textOffsetInEditor(editor, container, offset) {
    try {
      const r = document.createRange();
      r.selectNodeContents(editor);
      r.setEnd(container, offset);
      return norm(r.toString()).length;
    } catch (_) {
      return -1;
    }
  }

  function blockInput(e, inputType) {
    e.preventDefault();
    e.stopImmediatePropagation();
    logDebug("protect-block", { inputType });
  }

  /**
   * Decide se a operação atual (Backspace/Delete/cut/paste/beforeinput) atinge
   * a assinatura. Se atingir:
   * - seleção que cobre tudo → deixa apagar e a assinatura volta em seguida;
   * - qualquer outro caso → bloqueia (preventDefault + stopImmediatePropagation).
   * Devolve true quando bloqueou.
   */
  function protect(e, mode, wordish) {
    const editor = getEditor();
    if (!editor) return false;
    const first = `*${state.name}*`;
    const text = norm(editor.textContent || editor.innerText || "");
    const sigIndex = text.indexOf(first);
    if (sigIndex === -1) return false;
    let protectedEnd = sigIndex + first.length;
    if (text[protectedEnd] === "\n" || text[protectedEnd] === "\r") protectedEnd += 1;

    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return false;
    const range = sel.getRangeAt(0);
    if (!editor.contains(range.startContainer) && range.startContainer !== editor) return false;
    const startOff = textOffsetInEditor(editor, range.startContainer, range.startOffset);
    if (startOff < 0) return false;

    if (range.collapsed) {
      if (mode === "backward") {
        const targetOff = startOff - 1;
        const hits = targetOff >= sigIndex && targetOff < protectedEnd;
        const wordHits = !!wordish && startOff > sigIndex && startOff <= protectedEnd;
        if (hits || wordHits) {
          blockInput(e, "key-backward");
          return true;
        }
      } else if (mode === "forward") {
        if (startOff >= sigIndex && startOff < protectedEnd) {
          blockInput(e, "key-forward");
          return true;
        }
      }
      return false;
    }

    const selText = norm(range.toString());
    const endOff = startOff + selText.length;
    const intersects = startOff < protectedEnd && endOff > sigIndex;
    if (!intersects) return false;

    const coversAll = startOff <= sigIndex && endOff >= text.replace(/\s+$/, "").length;
    if (coversAll && mode !== "paste") {
      view.restoreAfterDelete = true;
      logDebug("protect-allow-all", { mode });
      scheduleEvaluate(80);
      return false;
    }
    blockInput(e, "key-" + mode);
    return true;
  }

  function onBeforeInput(e) {
    if (protectBypass > 0 || !protectionActive()) return;
    const inputType = String(e.inputType || "");
    const isDelete = inputType.indexOf("delete") === 0;
    const isInsert = inputType.indexOf("insert") === 0;
    if (!isDelete && !isInsert) return;

    const editor = getEditor();
    if (!editor) return;
    const target = e.target;
    if (!target || !(target === editor || editor.contains(target))) return;

    if (isDelete) {
      const lower = inputType.toLowerCase();
      const forward = lower.indexOf("forward") !== -1;
      const wordish = lower.indexOf("word") !== -1 || lower.indexOf("line") !== -1;
      protect(e, forward ? "forward" : "backward", wordish);
    } else {
      const sel = window.getSelection();
      if (sel && sel.rangeCount && !sel.getRangeAt(0).collapsed) protect(e, "paste");
    }
  }

  function onCut(e) {
    if (protectBypass > 0 || !protectionActive()) return;
    protect(e, "cut");
  }

  function onPaste(e) {
    if (protectBypass > 0 || !protectionActive()) return;
    protect(e, "paste");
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
          <p class="lead">Digite seu nome uma única vez. Ele fica salvo neste navegador e entra automaticamente no início de todas as suas mensagens.</p>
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
  /* Ciclo principal                                                     */
  /* ------------------------------------------------------------------ */

  function resetView(chatKey) {
    if (view.chatKey !== chatKey) closeModal();
    view.chatKey = chatKey;
    view.prefilled = false;
    view.userCleared = false;
    view.emptySince = 0;
    view.promptSkippedFor = null;
    view.msgChangedAt = 0;
    view.insertStep = 0;
    view.nextAttemptAt = 0;
    view.breakAttempts = 0;
    view.nextBreakAt = 0;
    view.repairAttempts = 0;
    view.nextRepairAt = 0;
    view.repairing = false;
    view.awaitingSend = false;
    view.sendIntentAt = 0;
    view.parked = false;
    view.restoreAfterDelete = false;
    view.sentSig = chatKey ? getMessageSignature() : "0";
  }

  function scheduleRetry(delay) {
    if (retryTimer) return;
    retryTimer = setTimeout(() => {
      retryTimer = 0;
      scheduleEvaluate(0);
    }, delay);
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
    if (view.inserting) return;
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

    // A assinatura entra em toda mensagem: a conversa pode ter histórico.
    // O compositor vazio é o gatilho — ao abrir o chat, depois de enviar, etc.
    const text = editorText(editor).trim();
    const first = state.name ? `*${state.name}*` : "";

    // Envio ou recebimento de mensagem: libera uma nova assinatura. Se o envio
    // foi nosso, o compositor esvaziou; a janela de tempo cobre a ordem em que
    // a linha da mensagem e o compositor limpo aparecem no DOM.
    const sigNow = getMessageSignature();
    if (sigNow !== view.sentSig) {
      view.sentSig = sigNow;
      view.msgChangedAt = Date.now();
      view.userCleared = false;
      view.emptySince = 0;
    }

    // Envio recente com o compositor vazio libera nova assinatura mesmo que o
    // usuário tenha apagado a anterior manualmente (userCleared).
    if (view.userCleared && text === "" && view.sendIntentAt && Date.now() - view.sendIntentAt < 8000) {
      view.userCleared = false;
      view.awaitingSend = true;
      view.prefilled = false;
      view.emptySince = 0;
      logDebug("send-after-manual-delete", {});
    }

    // Selecionar tudo + apagar com a proteção ligada: o texto foi apagado,
    // então a assinatura volta imediatamente.
    if (view.restoreAfterDelete && text === "") {
      view.restoreAfterDelete = false;
      view.prefilled = false;
      view.userCleared = false;
      view.emptySince = 0;
      view.repairing = false;
      view.insertStep = 0;
      view.nextAttemptAt = 0;
      view.breakAttempts = 0;
      logDebug("restore-after-delete", {});
    }

    // 0) Assinatura "estacionada" para não virar rascunho ao sair da conversa:
    // fica fora do compositor até o foco/click voltar para ele (ou trocar de conversa).
    if (view.parked) {
      if (!isComposerFocused(editor)) return;
      unparkSignature();
    }

    // 1) A assinatura já está no compositor?
    if (first) {
      const count = countOccurrences(text, first);
      if (count >= 1) {
        view.insertStep = 0;
        view.nextAttemptAt = 0;
        view.prefilled = true;
        view.userCleared = false;
        view.emptySince = 0;

        if (count > 1 && isOnlySignatures(text, first)) {
          // "*Nome**Nome*" (ou mais): reduz para uma assinatura.
          repairDuplicateStep(editor);
          return;
        }
        if (count === 1) {
          view.repairAttempts = 0;
          view.repairing = false;
          if (!hasBreakAfterFirstLine(editor, first)) ensureBreakStep(editor, first);
          else {
            view.breakAttempts = 0;
            if (view.awaitingSend) {
              view.awaitingSend = false;
              view.msgChangedAt = 0;
              view.sendIntentAt = 0;
              logDebug("reinserted-after-send", { text: text.slice(0, 80) });
            }
          }
        }
        return;
      }
    }

    // 1b) Assinatura quebrada (ex.: "*Nome" sem o "*" final): repara.
    if (first && text && isBrokenSignature(text, state.name)) {
      repairDuplicateStep(editor);
      return;
    }

    // 2) Sem assinatura no compositor.
    if (view.prefilled) {
      if (text === "") {
        if (view.repairing) {
          // Apagamos a duplicata de propósito: segue para reinserir uma única.
          view.prefilled = false;
          view.emptySince = 0;
          view.userCleared = false;
        } else {
          // Pode ser o envio (compositor limpo) ou o usuário apagando a assinatura.
          // Confirma depois de um tempo: se houve envio (Enter/clique no enviar ou
          // mensagem nova na lista) a assinatura volta; senão, foi o usuário e
          // não insistimos.
          if (!view.emptySince) {
            view.emptySince = Date.now();
            logDebug("composer-empty", {
              sinceMsg: view.msgChangedAt ? Date.now() - view.msgChangedAt : -1,
              sinceSend: view.sendIntentAt ? Date.now() - view.sendIntentAt : -1,
            });
            setTimeout(() => scheduleEvaluate(0), 800);
            return;
          }
          if (Date.now() - view.emptySince < 600) return;
          const recentMessage = view.msgChangedAt && Date.now() - view.msgChangedAt < 6000;
          const recentSendIntent = view.sendIntentAt && Date.now() - view.sendIntentAt < 8000;
          const wasSend = !!(recentMessage || recentSendIntent);
          logDebug("empty-confirm", { recentMessage: !!recentMessage, recentSendIntent: !!recentSendIntent, wasSend });
          view.prefilled = false;
          view.emptySince = 0;
          if (!wasSend) {
            view.userCleared = true;
            return;
          }
          view.userCleared = false;
          view.awaitingSend = true;
        }
      } else {
        // Tem texto sem a assinatura: rascunho do usuário (ou assinatura editada).
        view.emptySince = 0;
        return;
      }
    }

    if (view.userCleared) return;
    if (text !== "") return; // rascunho do usuário: não mexe

    if (!state.name) {
      if (view.promptSkippedFor === chatKey) return;
      openModal();
      return;
    }

    if (view.modalOpen) closeModal();

    if (Date.now() < view.nextAttemptAt) {
      scheduleRetry(Math.max(20, view.nextAttemptAt - Date.now()));
      return;
    }
    attemptInsert(editor);
  }

  /* ------------------------------------------------------------------ */
  /* Observação do DOM e boot                                            */
  /* ------------------------------------------------------------------ */

  function start() {
    const observer = new MutationObserver(() => scheduleEvaluate(180));
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });

    // Fallbacks para troca de conversa sem mutação relevante (hash/history).
    window.addEventListener("hashchange", () => scheduleEvaluate(120));
    window.addEventListener("focus", () => scheduleEvaluate(120));

    // Sair da conversa sem digitar nada não deve virar rascunho.
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("focusin", onFocusIn, true);
    document.addEventListener("focusout", onFocusOut, true);
    document.addEventListener("focus", onFocusIn, true);
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("beforeinput", onBeforeInput, true);
    document.addEventListener("cut", onCut, true);
    document.addEventListener("paste", onPaste, true);

    if (chrome && chrome.storage && chrome.storage.onChanged) {
      chrome.storage.onChanged.addListener(onStorageChanged);
    }

    scheduleEvaluate(80);
    log("content script iniciado");
  }

  loadState().then(start, start);
})();
