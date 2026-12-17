// Servidor estático dos testes: serve a extensão e injeta o mock da API chrome no popup.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const port = Number(process.env.PORT || 8787);
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
  ".json": "application/json; charset=utf-8",
};

http
  .createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    let rel = decodeURIComponent(url.pathname);
    if (rel === "/") rel = "/popup.html";
    const file = path.join(root, rel);
    if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404).end("not found");
      return;
    }
    const ext = path.extname(file);
    let body = fs.readFileSync(file);
    if (rel === "/popup.html" && url.searchParams.get("mock") === "1") {
      body = body
        .toString("utf8")
        .replace('<script src="src/shared.js"></script>', '<script src="/tests/mock-chrome.js"></script>\n    <script src="src/shared.js"></script>');
    }
    res.writeHead(200, { "content-type": types[ext] || "application/octet-stream", "cache-control": "no-store" });
    res.end(body);
  })
  .listen(port, "127.0.0.1", () => console.log(`test server on http://127.0.0.1:${port}`));
