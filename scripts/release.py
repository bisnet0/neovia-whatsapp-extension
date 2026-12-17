#!/usr/bin/env python3
"""
Release da extensão NEOVIA · WhatsApp Web.

Uso:
  python scripts/release.py --bump patch            # sobe a versão, empacota e gera docs/
  python scripts/release.py --notes "corrige X"     # mesma versão, novo pacote
  python scripts/release.py --bump patch --push     # empacota, commita e envia pro GitHub Pages

Saídas:
  dist/neovia-whatsapp-extension-v<versao>.zip
  docs/neovia-whatsapp-extension.crx          (assinado com keys/neovia-whatsapp-extension.pem)
  docs/neovia-whatsapp-extension-v<versao>.zip
  docs/updates.xml                            (update_url do manifesto)
  docs/version.json                           (checagem de versão do popup/background)
  docs/index.html                             (página de instalação/atualização)
"""
import argparse
import base64
import datetime
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import xml.sax.saxutils as saxutils
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DOCS = os.path.join(ROOT, "docs")
BUILD = os.path.join(ROOT, "build")
STAGE = os.path.join(BUILD, "stage")
DIST = os.path.join(ROOT, "dist")
KEY_PEM = os.path.join(ROOT, "keys", "neovia-whatsapp-extension.pem")
PUB_B64 = os.path.join(ROOT, "keys", "pubkey.b64")
NAME = "neovia-whatsapp-extension"
BASE_URL = "https://bisnet0.github.io/neovia-whatsapp-extension"

EXTENSION_FILES = [
    "manifest.json",
    "popup.html",
    "popup.css",
    "popup.js",
    "src/shared.js",
    "src/content.js",
    "src/background.js",
    "assets/logo.png",
    "assets/icon16.png",
    "assets/icon32.png",
    "assets/icon48.png",
    "assets/icon128.png",
]

BROWSERS = [
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
]


def fail(msg):
    print("ERRO:", msg, file=sys.stderr)
    sys.exit(1)


def run(cmd, **kw):
    return subprocess.run(cmd, capture_output=True, text=True, **kw)


def extension_id():
    der = base64.b64decode(open(PUB_B64).read().strip())
    hexd = hashlib.sha256(der).hexdigest()[:32]
    return "".join(chr(ord("a") + int(c, 16)) for c in hexd)


def read_version():
    return json.load(open(os.path.join(ROOT, "manifest.json"), encoding="utf-8"))["version"]


def bump_version(version, kind):
    major, minor, patch = (list(map(int, version.split("."))) + [0, 0, 0])[:3]
    if kind == "major":
        return f"{major + 1}.0.0"
    if kind == "minor":
        return f"{major}.{minor + 1}.0"
    if kind == "patch":
        return f"{major}.{minor}.{patch + 1}"
    return version


def set_version(new_version):
    manifest_path = os.path.join(ROOT, "manifest.json")
    manifest = json.load(open(manifest_path, encoding="utf-8"))
    manifest["version"] = new_version
    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2, ensure_ascii=False)
        f.write("\n")

    shared_path = os.path.join(ROOT, "src", "shared.js")
    shared = open(shared_path, encoding="utf-8").read()
    new_shared, n = re.subn(r'NS\.VERSION = "[^"]+";', f'NS.VERSION = "{new_version}";', shared, count=1)
    if n != 1:
        fail("não achei NS.VERSION em src/shared.js")
    with open(shared_path, "w", encoding="utf-8") as f:
        f.write(new_shared)


def verify_sources():
    for rel in EXTENSION_FILES:
        if not os.path.exists(os.path.join(ROOT, rel)):
            fail(f"arquivo ausente: {rel}")
    for js in ["src/shared.js", "src/content.js", "src/background.js", "popup.js"]:
        r = run(["node", "--check", os.path.join(ROOT, js)])
        if r.returncode != 0:
            fail(f"erro de sintaxe em {js}:\n{r.stderr}")
    manifest = json.load(open(os.path.join(ROOT, "manifest.json"), encoding="utf-8"))
    if manifest.get("key") != open(PUB_B64).read().strip():
        fail("manifest.key diferente de keys/pubkey.b64 — o ID da extensão mudaria")
    if manifest.get("update_url") != f"{BASE_URL}/updates.xml":
        fail("manifest.update_url fora do esperado")
    if manifest["version"] != read_version():
        fail("versão inconsistente")
    shared = open(os.path.join(ROOT, "src", "shared.js"), encoding="utf-8").read()
    if f'NS.VERSION = "{manifest["version"]}"' not in shared:
        fail("src/shared.js NS.VERSION diferente do manifest")


def stage_and_zip(version):
    if os.path.exists(STAGE):
        shutil.rmtree(STAGE)
    os.makedirs(STAGE, exist_ok=True)
    for rel in EXTENSION_FILES:
        dst = os.path.join(STAGE, rel)
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        shutil.copy2(os.path.join(ROOT, rel), dst)

    os.makedirs(DIST, exist_ok=True)
    zip_name = f"{NAME}-v{version}.zip"
    zip_path = os.path.join(DIST, zip_name)
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as z:
        for rel in EXTENSION_FILES:
            z.write(os.path.join(STAGE, rel), rel)
    return zip_path, zip_name


def pack_crx(version):
    if not os.path.exists(KEY_PEM):
        fail("chave de assinatura ausente: keys/neovia-whatsapp-extension.pem")
    crx_out = STAGE + ".crx"
    if os.path.exists(crx_out):
        os.remove(crx_out)
    errors = []
    for browser in BROWSERS:
        if not os.path.exists(browser):
            continue
        try:
            r = run(
                [browser, f"--pack-extension={STAGE}", f"--pack-extension-key={KEY_PEM}", "--no-message-box"],
                timeout=90,
            )
        except subprocess.TimeoutExpired:
            errors.append(f"{browser}: timeout")
            continue
        if os.path.exists(crx_out):
            break
        errors.append(f"{browser}: rc={r.returncode} {r.stderr.strip()[:200]}")
    if not os.path.exists(crx_out):
        fail("não consegui empacotar o .crx: " + " | ".join(errors))
    return crx_out


def write_docs(version, zip_path, zip_name, crx_path, ext_id, notes):
    os.makedirs(DOCS, exist_ok=True)
    # limpa pacotes antigos
    for f in os.listdir(DOCS):
        if re.match(rf"^{NAME}-v.*\.zip$", f) or f == f"{NAME}.crx":
            os.remove(os.path.join(DOCS, f))

    shutil.copy2(zip_path, os.path.join(DOCS, zip_name))
    shutil.copy2(crx_path, os.path.join(DOCS, f"{NAME}.crx"))
    shutil.copy2(os.path.join(ROOT, "assets", "logo.png"), os.path.join(DOCS, "logo.png"))
    open(os.path.join(DOCS, ".nojekyll"), "w").close()

    zip_url = f"{BASE_URL}/{zip_name}"
    crx_url = f"{BASE_URL}/{NAME}.crx"
    updates_url = f"{BASE_URL}/updates.xml"
    version_url = f"{BASE_URL}/version.json"
    today = datetime.date.today().isoformat()

    updates_xml = (
        "<?xml version='1.0' encoding='UTF-8'?>\n"
        "<gupdate xmlns='http://www.google.com/update2/response' protocol='2.0'>\n"
        f"  <app appid='{ext_id}'>\n"
        f"    <updatecheck codebase='{crx_url}' version='{version}' />\n"
        "  </app>\n"
        "</gupdate>\n"
    )
    with open(os.path.join(DOCS, "updates.xml"), "w", encoding="utf-8", newline="\n") as f:
        f.write(updates_xml)

    info = {
        "version": version,
        "publishedAt": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "notes": notes or "",
        "zip": zip_url,
        "crx": crx_url,
        "page": f"{BASE_URL}/",
        "updates": updates_url,
        "extensionId": ext_id,
    }
    with open(os.path.join(DOCS, "version.json"), "w", encoding="utf-8", newline="\n") as f:
        json.dump(info, f, indent=2, ensure_ascii=False)
        f.write("\n")

    tpl = open(os.path.join(ROOT, "scripts", "page-template.html"), encoding="utf-8").read()
    html = (
        tpl.replace("{{VERSION}}", version)
        .replace("{{DATE}}", today)
        .replace("{{ZIP}}", zip_url)
        .replace("{{CRX}}", crx_url)
        .replace("{{UPDATES_URL}}", updates_url)
        .replace("{{VERSION_JSON}}", version_url)
        .replace("{{EXT_ID}}", ext_id)
    )
    with open(os.path.join(DOCS, "index.html"), "w", encoding="utf-8", newline="\n") as f:
        f.write(html)
    return {"zip_url": zip_url, "crx_url": crx_url, "updates_url": updates_url}


def build_store_zip(version):
    """Pacote para a Chrome Web Store: sem update_url e sem key (a loja gerencia ID/updates)."""
    store_dir = os.path.join(BUILD, "store-stage")
    if os.path.exists(store_dir):
        shutil.rmtree(store_dir)
    os.makedirs(store_dir, exist_ok=True)
    for rel in EXTENSION_FILES:
        dst = os.path.join(store_dir, rel)
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        shutil.copy2(os.path.join(ROOT, rel), dst)
    manifest_path = os.path.join(store_dir, "manifest.json")
    manifest = json.load(open(manifest_path, encoding="utf-8"))
    manifest.pop("update_url", None)
    manifest.pop("key", None)
    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2, ensure_ascii=False)
        f.write("\n")
    os.makedirs(DIST, exist_ok=True)
    out = os.path.join(DIST, f"{NAME}-webstore-v{version}.zip")
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for rel in EXTENSION_FILES:
            z.write(os.path.join(store_dir, rel), rel)
    return out


def git_publish(version):
    for args in (
        ["git", "add", "-A"],
        ["git", "commit", "-m", f"release v{version}"],
        ["git", "push", "origin", "HEAD"],
    ):
        r = run(args, cwd=ROOT)
        if r.returncode != 0 and "nothing to commit" not in (r.stdout + r.stderr):
            fail(f"{' '.join(args)} falhou:\n{r.stdout}\n{r.stderr}")
        print("git:", " ".join(args), "->", r.returncode)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--bump", choices=["patch", "minor", "major", "none"], default="none")
    ap.add_argument("--notes", default="")
    ap.add_argument("--push", action="store_true", help="git commit + push para o GitHub Pages")
    ap.add_argument("--store", action="store_true", help="gera também o zip para a Chrome Web Store")
    args = ap.parse_args()

    version = read_version()
    if args.bump != "none":
        version = bump_version(version, args.bump)
        set_version(version)
        print("nova versão:", version)
    verify_sources()

    zip_path, zip_name = stage_and_zip(version)
    crx_path = pack_crx(version)
    ext_id = extension_id()
    urls = write_docs(version, zip_path, zip_name, crx_path, ext_id, args.notes)

    print("id:", ext_id)
    print("zip:", zip_path)
    print("crx:", os.path.join(DOCS, f"{NAME}.crx"))
    print("updates:", urls["updates_url"])
    print("zip url:", urls["zip_url"])
    if args.store:
        store_zip = build_store_zip(version)
        print("webstore zip:", store_zip)

    if args.push:
        git_publish(version)
        print("pushed — GitHub Pages leva ~1 min para publicar")


if __name__ == "__main__":
    main()
