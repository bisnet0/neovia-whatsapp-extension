# Neovia WA

Extensão do Chrome (Manifest V3) da NEOVIA Engenharia para o WhatsApp Web. Ela expõe **flags** que cada colaborador liga ou desliga no popup da extensão.

## Flag disponível

| Flag | O que faz |
| --- | --- |
| **Nome em toda mensagem** (ativa por padrão) | Cada mensagem **enviada** sai com `*Seu nome*` em negrito + quebra de linha na frente do que foi digitado:<br>`*João*`<br>`oi tudo bem contigo` |

### Como a flag funciona (assinatura no envio)

Também vale para **anexos** (arquivo, foto, áudio, vídeo): no preview de envio, a legenda sai como `*Nome*` + quebra + legenda; se a legenda estiver vazia, ela é preenchida só com `*Nome*`. Funciona pelo Enter na legenda e pelo botão **Enviar** do preview (o botão é procurado no container do preview, sem confundir com o botão do chat).

O campo de mensagem fica **livre**: nada é pré-inserido, então não há rascunho, texto travado, nome apagado por Shift+Enter nem digitação antes da quebra. O nome entra **na hora do envio**:

1. A flag já vem ligada. Na primeira vez que abrir o WhatsApp, informe seu nome no modal NEOVIA (dá para desligar/religar no popup). O nome fica salvo em `localStorage` (`neovia:collaboratorName`) e espelhado em `chrome.storage.local`.
2. O colaborador digita a mensagem normalmente e aperta **Enter** ou clica em **Enviar**.
3. A extensão intercepta o envio (captura no `document`, antes dos handlers do WhatsApp):
   - pega o estado do editor Lexical pelo `rootElement.__lexicalEditor` → `getEditorState().toJSON()`, insere um nó de texto `*Nome*` + `linebreak` no início do primeiro parágrafo e aplica com `parseEditorState` + `setEditorState`;
   - espera o prefixo aparecer no compositor (até ~360 ms) e dispara o envio nativo: clique no botão **Enviar** do rodapé (fallback: Enter sintético se a mensagem continuar no campo).
4. Se a página não tiver Lexical (ou o editor interno não estiver exposto), a inserção cai para `execCommand("insertText")` no início do campo antes de disparar o envio.
5. Mensagem que já começa com `*Nome*` (colada manualmente) não é duplicada. Flag desligada, sem nome ou campo vazio → envio normal, sem interferência. **Shift+Enter** (quebra de linha) nunca é interceptado.

### Chaves de storage

| Onde | Chave | Conteúdo |
| --- | --- | --- |
| `chrome.storage.local` | `neovia.flags` | `{ "signature": true \| false }` |
| `chrome.storage.local` | `neovia.name` | nome sanitizado do colaborador |
| `localStorage` (web.whatsapp.com) | `neovia:collaboratorName` | espelho do nome |
| `localStorage` (web.whatsapp.com) | `neovia:flags` | espelho das flags |

### Adicionar uma nova flag

1. Em `src/shared.js`, adicione `{ id, label, description }` em `NS.FLAGS` e o default em `NS.DEFAULTS.flags`.
2. Em `popup.js`, o card e o switch são gerados automaticamente a partir de `NS.FLAGS`. Campos próprios entram no `if (flag.id === "...")` de `buildFlags()`.
3. Em `src/content.js`, implemente o comportamento e registre os listeners em `start()`.

## Servidor de atualização (grátis, GitHub Pages)

O site fica em **https://bisnet0.github.io/neovia-whatsapp-extension/** (pasta `docs/` na branch `main`):

| Arquivo | Para que serve |
| --- | --- |
| `updates.xml` | `update_url` do manifesto: o Chrome lê para atualizar instalações via CRX |
| `version.json` | Checagem leve usada pelo service worker e pelo popup (badge + aviso "Nova versão") |
| `neovia-whatsapp-extension.crx` | Pacote assinado (ID fixo `npdhnhggnogjgabbfeffgjgieddjhgbb`) |
| `neovia-whatsapp-extension-v<versao>.zip` | Pacote para instalação sem compactação |
| `index.html` / `privacy.html` | Página com download/instruções e política de privacidade |

### Publicar uma nova versão

```bash
python scripts/release.py --bump patch --store --notes "o que mudou" --push
```

O script: sobe a versão no `manifest.json` e no `src/shared.js` → valida sintaxe → monta o pacote → assina o `.crx` com `keys/neovia-whatsapp-extension.pem` → reescreve `docs/` → gera também o zip da Chrome Web Store em `dist/` (sem `update_url`/`key`) → commita e faz push. O Pages publica em ~1 min.

### Como cada instalação recebe a atualização

- **Sem compactação (pasta):** o Chrome não atualiza sozinho. O service worker checa `version.json` a cada 6h e põe um selo `1` no ícone; o popup mostra "Nova versão disponível" com o link do zip. Extraia por cima da pasta e clique em **Recarregar** em `chrome://extensions`.
- **Chrome Web Store:** cada versão nova é enviada no dashboard (Pacote → Fazer upload de novo pacote) e atualiza sozinha após aprovação. O pacote da loja não tem `update_url`; nesse caso o aviso via GitHub Pages fica desligado (`NS.isStoreManaged()`).
- **CRX + política:** `ExtensionInstallForcelist` com `npdhnhggnogjgabbfeffgjgieddjhgbb;https://bisnet0.github.io/neovia-whatsapp-extension/updates.xml` → o Chrome instala e atualiza sozinho.

> Guarde `keys/neovia-whatsapp-extension.pem` com cuidado: é a chave que assina o CRX.

## Instalação (modo desenvolvedor)

1. Abra `chrome://extensions`.
2. Ative **Modo do desenvolvedor** e clique em **Carregar sem compactação**; selecione esta pasta.
3. Fixe o ícone da NEOVIA e abra `https://web.whatsapp.com` (recarregue a aba uma vez após instalar).
4. Clique no ícone, ligue a flag e informe seu nome.

## Estrutura

```
manifest.json          Manifest V3 (storage, activeTab, alarms; update_url do Pages)
popup.html/css/js      Popup de flags (identidade NEOVIA), aviso de nova versão e Diagnóstico
src/shared.js          Flags, defaults, storage keys, sanitização, versão, isStoreManaged
src/content.js         Interceptação do envio + assinatura no estado do Lexical + modal do nome
src/background.js      Service worker: checa version.json a cada 6h e marca o badge
assets/                Logo e ícones 16/32/48/128
scripts/release.py     Empacota zip + crx + zip da loja, gera docs/ e faz push
scripts/page-template.html  Template da página pública
keys/                  Chaves de assinatura (o .pem fica fora do git; o .b64 é a chave pública)
docs/                  Site do GitHub Pages (updates.xml, version.json, crx, zip, index, privacy)
store-assets/          Ícone, screenshots 1280x800, tile 440x280, ficha da Chrome Web Store
tests/                 Harness local (não vai no zip)
```

## Testes locais

```bash
node tests/server.mjs
# harness do content script:       http://127.0.0.1:8787/tests/content-harness.html
# emulando o Lexical do WhatsApp:  ...content-harness.html?lexical=1
# popup com API chrome simulada:   http://127.0.0.1:8787/popup.html?mock=1
```

O harness simula o WhatsApp: botão Enviar, Enter envia, `?lexical=1` emula o editor Lexical (`__lexicalEditor` com `getEditorState`/`parseEditorState`/`setEditorState`) e `harness.sent` guarda as mensagens enviadas. Cobre: campo vazio ao abrir, envio por Enter e por botão (com nome + quebra no início, multi-linha preservado), Shift+Enter sem envio, mensagem já assinada sem duplicar, flag desligada, fallback DOM sem Lexical, modal de nome e "Agora não".

## Observações

- Seletores usados no WhatsApp Web: `#main`, `#main header span[title]` (contato), `#main footer div[contenteditable="true"]` (compositor Lexical) e o botão de enviar detectado por `[data-icon='send']` ou `aria-label` "Enviar"/"Send". Se o WhatsApp mudar o DOM, ajuste `getEditor`, `getChatKey` e `findSendButton` em `src/content.js`.
- A assinatura é montada no **estado do Lexical** (nó `text` + `linebreak` no início do primeiro parágrafo), o mesmo estado que o WhatsApp serializa e envia — por isso não depende de `execCommand`, seleção, caret ou quebra de linha no DOM.
- Diagnóstico: o popup tem o link **Diagnóstico** no rodapé, que copia um JSON com versão, user-agent e o log das últimas operações (`neovia.debug`: `intercept-enter`, `intercept-click`, `prefix-lexical`, `prefix-dom`, `prefix-applied`, `trigger-click`, `trigger-enter`).
