/* Neovia WA — popup de flags */
(function () {
  const NS = globalThis.NeoViaWA;
  const state = { flags: NS.normalizeFlags(null), name: "" };
  const refs = {};
  const toggles = {};

  const els = {
    flags: document.getElementById("flags"),
    count: document.getElementById("flag-count"),
    status: document.getElementById("status"),
    statusText: document.getElementById("status-text"),
    hint: document.getElementById("hint"),
    version: document.getElementById("version"),
    updateBanner: document.getElementById("update-banner"),
    updateVersion: document.getElementById("update-version"),
    updateLink: document.getElementById("update-link"),
    updatePage: document.getElementById("update-page"),
  };

  els.version.textContent = "v" + NS.VERSION;

  /* ----------------------------- storage ----------------------------- */

  function storageGet(keys) {
    return new Promise((resolve) => {
      try {
        chrome.storage.local.get(keys, (v) => resolve(v || {}));
      } catch (_) {
        resolve({});
      }
    });
  }

  function storageSet(obj) {
    return new Promise((resolve) => {
      try {
        chrome.storage.local.set(obj, () => resolve());
      } catch (_) {
        resolve();
      }
    });
  }

  async function loadState() {
    const stored = await storageGet([NS.STORAGE_KEYS.flags, NS.STORAGE_KEYS.name]);
    state.flags = NS.normalizeFlags(stored[NS.STORAGE_KEYS.flags]);
    state.name = NS.sanitizeName(stored[NS.STORAGE_KEYS.name] || "");
    apply();
  }

  function saveFlags() {
    return storageSet({ [NS.STORAGE_KEYS.flags]: state.flags });
  }

  function saveNameSoon(value) {
    clearTimeout(saveNameSoon._t);
    saveNameSoon._t = setTimeout(() => persistName(value), 320);
  }

  async function persistName(value) {
    const clean = NS.sanitizeName(value);
    if (clean === state.name) return;
    state.name = clean;
    await storageSet({ [NS.STORAGE_KEYS.name]: clean });
    if (refs.nameInput && NS.sanitizeName(refs.nameInput.value) !== clean) refs.nameInput.value = clean;
    flashSaved();
  }

  function flashSaved() {
    if (!refs.saved) return;
    refs.saved.classList.add("show");
    clearTimeout(flashSaved._t);
    flashSaved._t = setTimeout(() => refs.saved.classList.remove("show"), 1300);
  }

  /* --------------------------- renderização -------------------------- */

  function el(tag, attrs, html) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (k === "class") node.className = v;
        else node.setAttribute(k, v);
      }
    }
    if (html != null) node.innerHTML = html;
    return node;
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function buildFlags() {
    els.flags.innerHTML = "";
    for (const flag of NS.FLAGS) {
      const card = el("section", { class: "flag", "data-flag": flag.id });
      const head = el("label", { class: "flag-head", for: "flag-" + flag.id });
      head.appendChild(el("div", { class: "flag-text" }, `<div class="flag-title">${escapeHtml(flag.label)}</div><div class="flag-desc">${escapeHtml(flag.description)}</div>`));
      head.appendChild(
        el(
          "span",
          { class: "switch" },
          `<input type="checkbox" id="flag-${flag.id}" role="switch" aria-label="${escapeHtml(flag.label)}" /><span class="track"></span>`
        )
      );
      card.appendChild(head);

      if (flag.id === "signature") {
        const body = el(
          "div",
          { class: "flag-body" },
          `<div class="flag-body-inner"><div class="flag-fields">
            <label class="field-label" for="neovia-name-input">Seu nome no WhatsApp</label>
            <div class="input-row">
              <input id="neovia-name-input" type="text" maxlength="60" placeholder="Ex.: João Silva" autocomplete="off" spellcheck="false" />
              <span class="saved" id="neovia-saved">Salvo</span>
            </div>
            <div class="preview">
              <div class="cap">Prévia da mensagem</div>
              <div class="line-name" id="neovia-pv-name">Seu nome</div>
              <div class="line-msg">oi tudo bem contigo</div>
            </div>
          </div></div>`
        );
        card.appendChild(body);
      }

      els.flags.appendChild(card);

      const toggle = card.querySelector("input[type=checkbox]");
      toggles[flag.id] = toggle;
      toggle.addEventListener("change", () => {
        state.flags[flag.id] = toggle.checked;
        apply();
        saveFlags();
      });

      if (flag.id === "signature") {
        refs.card = card;
        refs.toggle = toggle;
        refs.nameInput = card.querySelector("#neovia-name-input");
        refs.pvName = card.querySelector("#neovia-pv-name");
        refs.saved = card.querySelector("#neovia-saved");

        refs.nameInput.addEventListener("input", () => {
          updatePreview(refs.nameInput.value);
          saveNameSoon(refs.nameInput.value);
        });
        refs.nameInput.addEventListener("blur", () => persistName(refs.nameInput.value));
        refs.nameInput.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            persistName(refs.nameInput.value);
            refs.nameInput.blur();
          }
        });
      }
    }
  }

  function updatePreview(raw) {
    if (!refs.pvName) return;
    const name = NS.sanitizeName(raw);
    refs.pvName.textContent = name || "Seu nome";
    refs.pvName.style.color = name ? "" : "var(--faint)";
    refs.pvName.style.fontWeight = name ? "" : "400";
  }

  function apply() {
    let active = 0;
    for (const flag of NS.FLAGS) {
      const on = state.flags[flag.id] === true;
      if (on) active++;
      const card = els.flags.querySelector(`[data-flag="${flag.id}"]`);
      if (card) card.classList.toggle("is-on", on);
      if (toggles[flag.id]) toggles[flag.id].checked = on;
    }
    if (refs.nameInput && document.activeElement !== refs.nameInput) {
      refs.nameInput.value = state.name;
    }
    updatePreview(refs.nameInput ? refs.nameInput.value : state.name);
    els.count.textContent = `${active} de ${NS.FLAGS.length} ${NS.FLAGS.length === 1 ? "ativa" : "ativas"}`;
  }

  /* ------------------------------ status ----------------------------- */

  function setStatus(onWhats) {
    els.status.dataset.state = onWhats ? "connected" : "idle";
    els.statusText.textContent = onWhats ? "Conectado" : "WhatsApp fechado";
    els.hint.hidden = !onWhats;
  }

  function checkStatus() {
    try {
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        const url = (tabs && tabs[0] && tabs[0].url) || "";
        setStatus(url.startsWith("https://web.whatsapp.com"));
      });
    } catch (_) {
      setStatus(false);
    }
  }

  /* ------------------------- atualização ---------------------------- */

  function renderUpdate(info) {
    if (!els.updateBanner) return;
    if (!info || info.available !== true || !info.latest) {
      els.updateBanner.hidden = true;
      return;
    }
    els.updateBanner.hidden = false;
    els.updateVersion.textContent = "v" + info.latest;
    const page = info.page || NS.UPDATE.pageUrl;
    els.updateLink.href = info.zip || page;
    els.updatePage.href = page;
  }

  async function refreshUpdate() {
    if (NS.isStoreManaged && NS.isStoreManaged()) {
      renderUpdate(null);
      return;
    }
    try {
      const stored = await storageGet([NS.UPDATE.storageKey]);
      renderUpdate(stored && stored[NS.UPDATE.storageKey]);
    } catch (_) {}

    // Pede a checagem ao service worker (que também cuida do badge)...
    try {
      if (chrome.runtime && chrome.runtime.sendMessage) {
        chrome.runtime.sendMessage({ type: "neovia:checkUpdate" }, (info) => {
          if (chrome.runtime.lastError) {
            directVersionCheck();
            return;
          }
          if (info) renderUpdate(info);
        });
        return;
      }
    } catch (_) {}
    directVersionCheck();
  }

  async function directVersionCheck() {
    try {
      const res = await fetch(NS.UPDATE.versionUrl + "?t=" + Date.now(), { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      const latest = String((data && data.version) || "").trim();
      if (!latest) return;
      renderUpdate({
        latest,
        available: NS.compareVersions(latest, NS.VERSION) > 0,
        zip: String(data.zip || ""),
        page: String(data.page || NS.UPDATE.pageUrl),
      });
    } catch (_) {}
  }

  /* --------------------------- diagnóstico --------------------------- */

  const diagBtn = document.getElementById("diag-btn");
  if (diagBtn) {
    diagBtn.addEventListener("click", async () => {
      const original = diagBtn.textContent;
      try {
        const stored = await storageGet(["neovia.debug", NS.UPDATE.storageKey]);
        const payload = {
          version: NS.VERSION,
          when: new Date().toISOString(),
          userAgent: navigator.userAgent,
          update: (stored && stored[NS.UPDATE.storageKey]) || null,
          log: (stored && stored["neovia.debug"]) || [],
        };
        await navigator.clipboard.writeText(JSON.stringify(payload, null, 1));
        diagBtn.textContent = "Copiado";
      } catch (_) {
        diagBtn.textContent = "Falhou";
      }
      setTimeout(() => {
        diagBtn.textContent = original;
      }, 1500);
    });
  }

  /* ------------------------------- boot ------------------------------ */

  buildFlags();
  loadState().then(checkStatus);
  refreshUpdate();
})();
