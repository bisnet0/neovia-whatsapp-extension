/* Mock da API chrome.* para os testes locais (fora do pacote da extensão). */
(function () {
  const KEY = "__mock_chrome_storage__";
  function read() {
    try {
      return JSON.parse(localStorage.getItem(KEY) || "{}");
    } catch (_) {
      return {};
    }
  }
  function write(o) {
    localStorage.setItem(KEY, JSON.stringify(o));
  }
  const listeners = [];
  window.chrome = {
    storage: {
      local: {
        get(keys, cb) {
          const all = read();
          const out = {};
          const list = Array.isArray(keys) ? keys : keys && typeof keys === "object" ? Object.keys(keys) : [keys];
          for (const k of list) {
            if (k in all) out[k] = all[k];
            else if (keys && typeof keys === "object" && !Array.isArray(keys)) out[k] = keys[k];
          }
          if (cb) {
            setTimeout(() => cb(out), 0);
            return undefined;
          }
          return Promise.resolve(out);
        },
        set(obj, cb) {
          const all = read();
          const changes = {};
          for (const [k, v] of Object.entries(obj)) {
            changes[k] = { oldValue: all[k], newValue: v };
            all[k] = v;
          }
          write(all);
          const notify = () => {
            listeners.forEach((fn) => fn(changes, "local"));
            if (cb) cb();
          };
          if (cb) {
            setTimeout(notify, 0);
            return undefined;
          }
          return new Promise((resolve) => setTimeout(() => { notify(); resolve(); }, 0));
        },
      },
      onChanged: {
        addListener(fn) {
          listeners.push(fn);
        },
      },
    },
    runtime: {
      getURL(p) {
        return "/" + p;
      },
      lastError: null,
      sendMessage(msg, cb) {
        if (msg && msg.type === "neovia:checkUpdate") {
          let info = { latest: "1.2.0", current: "1.2.0", available: false, zip: "", page: "" };
          try {
            const raw = localStorage.getItem("__mock_update_info__");
            if (raw) info = JSON.parse(raw);
          } catch (_) {}
          setTimeout(() => cb && cb(info), 0);
          return;
        }
        cb && cb();
      },
    },
    tabs: {
      query(_q, cb) {
        setTimeout(() => cb([{ url: window.__mockTabUrl || "https://web.whatsapp.com/" }]), 0);
      },
    },
  };
  window.__mockStorageReset = function () {
    localStorage.removeItem(KEY);
  };
  window.__mockStorageSet = function (obj) {
    const all = read();
    Object.assign(all, obj);
    write(all);
  };
})();
