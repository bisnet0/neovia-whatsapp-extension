/*
 * Neovia WA — definições compartilhadas entre popup e content script.
 * Novas flags entram aqui (metadados) e ganham a lógica no content script.
 */
(function () {
  const NS = (globalThis.NeoViaWA = globalThis.NeoViaWA || {});

  NS.VERSION = "2.1.0";

  /** Servidor de atualização (GitHub Pages, grátis) — mesmo endereço do update_url do manifesto. */
  NS.UPDATE = {
    versionUrl: "https://bisnet0.github.io/neovia-whatsapp-extension/version.json",
    pageUrl: "https://bisnet0.github.io/neovia-whatsapp-extension/",
    storageKey: "neovia.update",
  };

  /**
   * Instalação gerenciada pela Chrome Web Store: o manifesto empacotado para a
   * loja não tem `update_url` (a loja cuida das atualizações). Nesse caso o
   * aviso de "nova versão" via GitHub Pages fica desligado.
   */
  NS.isStoreManaged = function () {
    try {
      return !chrome.runtime.getManifest().update_url;
    } catch (_) {
      return false;
    }
  };

  /** Compara versões "x.y.z": 1 se a > b, -1 se a < b, 0 se iguais. */
  NS.compareVersions = function (a, b) {
    const pa = String(a || "").split(".").map((n) => parseInt(n, 10) || 0);
    const pb = String(b || "").split(".").map((n) => parseInt(n, 10) || 0);
    const len = Math.max(pa.length, pb.length);
    for (let i = 0; i < len; i++) {
      const x = pa[i] || 0;
      const y = pb[i] || 0;
      if (x > y) return 1;
      if (x < y) return -1;
    }
    return 0;
  };

  NS.FLAGS = [
    {
      id: "signature",
      label: "Nome em toda mensagem",
      description:
        "Cada mensagem enviada começa com o seu nome em negrito e uma quebra de linha. O nome entra na hora do envio — o campo de mensagem fica livre para digitar.",
    },
  ];

  NS.DEFAULTS = {
    // A flag já vem ativa: na primeira abertura da extensão o colaborador só
    // informa o nome (modal) e a assinatura passa a valer para toda mensagem.
    flags: { signature: true },
    name: "",
  };

  NS.STORAGE_KEYS = {
    flags: "neovia.flags",
    name: "neovia.name",
  };

  NS.LS_KEYS = {
    flags: "neovia:flags",
    name: "neovia:collaboratorName",
  };

  /** Limpa o nome digitado: sem quebras de linha, sem marcadores do WhatsApp, máx. 60 caracteres. */
  NS.sanitizeName = function (raw) {
    return String(raw == null ? "" : raw)
      .replace(/[\r\n\t]+/g, " ")
      .replace(/[*_~`]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 60);
  };

  /** Texto que entra no compositor: *Nome* + quebra de linha. */
  NS.buildSignature = function (name) {
    const n = NS.sanitizeName(name);
    if (!n) return "";
    return `*${n}*\n`;
  };

  /** Garante que só existam flags conhecidas, todas booleanas. */
  NS.normalizeFlags = function (raw) {
    const out = {};
    for (const f of NS.FLAGS) {
      const def = !!(NS.DEFAULTS && NS.DEFAULTS.flags && NS.DEFAULTS.flags[f.id] === true);
      out[f.id] = raw && typeof raw[f.id] === "boolean" ? raw[f.id] : def;
    }
    return out;
  };
})();
