# Neovia WA

Extensão do Chrome (Manifest V3) do time NEOVIA para o WhatsApp Web. Ela expõe **flags** que cada colaborador liga ou desliga no popup da extensão.

## Flags disponíveis

| Flag | O que faz |
| --- | --- |
| **Nome em toda mensagem** | Toda mensagem começa com `*Seu nome*` em negrito + quebra de linha, com o cursor já na linha da mensagem: <br>`*João*`<br>`oi tudo bem contigo` |
| **Proteger o nome contra exclusão** | Impede apagar a assinatura do campo de mensagem. Backspace/Delete dentro ou colado no nome, seleção parcial do nome e Ctrl+X são bloqueados; **selecionar tudo + apagar** apaga o texto do usuário e a assinatura volta em seguida. |

### Como a flag de assinatura funciona

1. Ligue a flag no popup (ícone da extensão na barra do Chrome).
2. Na primeira vez que abrir uma conversa, aparece um modal NEOVIA pedindo o nome do colaborador. Ele digita **uma única vez**.
3. O nome fica salvo em `localStorage` (`neovia:collaboratorName`) e espelhado em `chrome.storage.local` para o popup.
4. **Sempre que o compositor fica vazio** — ao abrir qualquer conversa (nova ou com histórico) e logo após enviar uma mensagem — a assinatura `*Nome*` + quebra de linha entra automaticamente, para a próxima mensagem.
5. Não sobrescreve rascunho existente. Se o colaborador apagar a assinatura manualmente (sem enviar), ela não é re-inserida; volta na próxima mensagem enviada/recebida ou ao trocar de conversa. "Agora não" no modal vale só para aquela conversa.
6. **Sair da conversa sem digitar nada apaga a assinatura** antes da troca (ela não vira rascunho). Se o colaborador clicar de volta no campo de mensagem, ela reaparece; se houver texto digitado, o rascunho dele é preservado.
7. Se o colaborador apagar tudo manualmente e enviar uma mensagem sem a assinatura, a mensagem seguinte já volta com `*Nome*` + quebra (a flag de proteção evita esse caminho: com ela ligada a assinatura é restaurada assim que o campo é esvaziado).

### Flag "Proteger o nome contra exclusão"

Atua em captura no `document`, antes dos handlers do editor (Lexical), só quando `signature` e `protect` estão ligadas e o nome está salvo:

- **`keydown`** (o ponto crítico): o Lexical do WhatsApp trata Backspace/Delete no `keydown` e chama `preventDefault` — o `beforeinput` nem chega a existir. Por isso a interceptação acontece aqui: Backspace/Delete cujo alvo é um caractere da assinatura ou a quebra de linha após ela → `preventDefault` + `stopImmediatePropagation` (o handler do editor nem roda). Ctrl+X sobre a assinatura também é bloqueado. Ctrl+Backspace/Delete (exclusão por palavra) é tratado com margem extra.
- **`beforeinput`** (complemento, para exclusões que não vêm de teclado, ex.: menu de contexto): mesma regra de interseção.
- **`cut`/`paste`**: seleção que cobre parte da assinatura → bloqueado (colar por cima da assinatura também).
- Seleção que cobre tudo (Ctrl+A + Backspace/Delete) → a exclusão é permitida (o texto do usuário some) e a assinatura é reinserida em seguida.
- Texto do usuário depois da assinatura continua livre para editar/apagar.
- Operações internas da extensão (`clearComposer` em reparo/park) passam por `protectBypass` para não serem bloqueadas.
- O harness tem o modo `?lexical=1` que emula o Lexical (Backspace/Delete por keydown, sem beforeinput) para testar isso.

## Instalação (modo desenvolvedor)

1. Abra `chrome://extensions`.
2. Ative **Modo do desenvolvedor** (canto superior direito).
3. Clique em **Carregar sem compactação** e selecione esta pasta.
4. Fixe o ícone da NEOVIA na barra e abra `https://web.whatsapp.com`.
5. Clique no ícone, ligue a flag e informe o nome.

> Na primeira instalação, recarregue a aba do WhatsApp Web uma vez. Depois disso, mudanças de flag/nome valem na hora.

Para distribuir, use o zip em `dist/` (sem a pasta `tests/`).

## Estrutura

```
manifest.json          Manifest V3 (permissões: storage, activeTab, alarms; update_url do Pages)
popup.html/css/js      Popup de flags com a identidade NEOVIA + aviso de nova versão
src/shared.js          Metadados das flags, defaults, chaves de storage, sanitização, versão
src/content.js         Lógica no WhatsApp Web (assinatura em toda mensagem, modal, reparo)
src/background.js      Service worker: checa version.json a cada 6h e marca o badge quando há update
assets/                Logo e ícones 16/32/48/128
scripts/release.py     Empacota zip + crx, gera docs/ (GitHub Pages) e opcionalmente faz push
scripts/page-template.html  Template da página pública de instalação/atualização
keys/                  Par de chaves de assinatura (o .pem fica fora do git; o .b64 é a chave pública)
docs/                  Site publicado no GitHub Pages (updates.xml, version.json, crx, zip, index.html)
tests/                 Harness local (não vai no zip)
```

## Servidor de atualização (grátis, GitHub Pages)

O site fica em **https://bisnet0.github.io/neovia-whatsapp-extension/** (pasta `docs/` na branch `main`):

| Arquivo | Para que serve |
| --- | --- |
| `updates.xml` | `update_url` do manifesto: o Chrome lê para atualizar instalações via CRX |
| `version.json` | Checagem leve usada pelo service worker e pelo popup (badge + aviso "Nova versão") |
| `neovia-whatsapp-extension.crx` | Pacote assinado (sempre o mesmo ID: `npdhnhggnogjgabbfeffgjgieddjhgbb`) |
| `neovia-whatsapp-extension-v<versao>.zip` | Pacote para instalação sem compactação |
| `index.html` | Página com download e instruções de instalação/atualização |

### Como publicar uma nova versão

```bash
python scripts/release.py --bump patch --notes "o que mudou" --push
```

O script: sobe a versão no `manifest.json` e no `src/shared.js` → valida sintaxe → monta o pacote →
assina o `.crx` com `keys/neovia-whatsapp-extension.pem` → reescreve `docs/` (`updates.xml`,
`version.json`, `index.html`, zip, crx) → commita e faz push. O Pages publica em ~1 min.

### Como cada instalação recebe a atualização

- **Sem compactação (pasta):** o Chrome não atualiza sozinho. O service worker checa `version.json`
  a cada 6h e põe um selo `1` no ícone; o popup mostra "Nova versão disponível" com o link do zip.
  Basta extrair por cima da pasta e clicar em **Recarregar** em `chrome://extensions`.
- **Automática (CRX + política):** com `ExtensionInstallForcelist` apontando para o `updates.xml`,
  o Chrome instala e atualiza sozinho a cada release:
  `reg add "HKLM\Software\Policies\Google\Chrome\ExtensionInstallForcelist" /v 1 /t REG_SZ /d "npdhnhggnogjgabbfeffgjgieddjhgbb;https://bisnet0.github.io/neovia-whatsapp-extension/updates.xml" /f`
  (sem admin: mesma chave em `HKCU\Software\Policies\Google\Chrome\...`).
- **Chrome Web Store (não listada):** única forma de atualização automática sem política; custa US$ 5
  uma vez e passa por revisão.

> Guarde `keys/neovia-whatsapp-extension.pem` com cuidado: é a chave que assina o CRX. Sem ela não é
> possível publicar atualizações automáticas para quem já instalou o CRX (o ID mudaria).

### Chaves de storage

| Onde | Chave | Conteúdo |
| --- | --- | --- |
| `chrome.storage.local` | `neovia.flags` | `{ "signature": true \| false }` |
| `chrome.storage.local` | `neovia.name` | nome sanitizado do colaborador |
| `localStorage` (web.whatsapp.com) | `neovia:collaboratorName` | espelho do nome |
| `localStorage` (web.whatsapp.com) | `neovia:flags` | espelho das flags |

### Adicionar uma nova flag

1. Em `src/shared.js`, adicione `{ id, label, description }` em `NS.FLAGS` e o default em `NS.DEFAULTS.flags`.
2. Em `popup.js`, o card e o switch são gerados automaticamente a partir de `NS.FLAGS`. Se a flag precisar de campos próprios, acrescente o bloco no `if (flag.id === "...")` de `buildFlags()`.
3. Em `src/content.js`, implemente o comportamento e chame a função no `evaluate()` (reavaliado a cada mutação do DOM) e no `onStorageChanged()`.

## Testes locais

```bash
node tests/server.mjs
# popup com API chrome simulada:  http://127.0.0.1:8787/popup.html?mock=1
# content script em DOM simulado: http://127.0.0.1:8787/tests/content-harness.html
```

O harness cobre: modal de primeiro uso (em conversa nova ou com histórico), sanitização do nome, inserção com quebra de linha (modo síncrono e modo "Lexical" com `execCommand` de commit atrasado), preenchimento em conversa com histórico, re-preenchimento após envio nas duas ordens de DOM (compositor limpo antes/depois da linha da mensagem), reparo de duplicatas (`*Nome**Nome*`) e de assinatura quebrada (`*Nome` sem `*` final), apagar a assinatura manualmente, sair da conversa sem digitar (apaga e não vira rascunho), voltar ao compositor (reaparece), rascunho do usuário preservado ao clicar fora, recebimento de mensagem, troca de conversa, "Agora não", flag desligada.

## Observações

- Seletores usados no WhatsApp Web: `#main`, `#main header span[title]` (contato), `#main footer div[contenteditable="true"]` (compositor Lexical) e `[data-id*="@"]` (mensagens reais). Se o WhatsApp mudar o DOM, ajuste `getEditor`, `getChatKey` e `messageRows` em `src/content.js`.
- Detecção de envio: três sinais somados — `getMessageSignature()` (quantidade + último `data-id`) muda quando uma mensagem entra ou sai; `Enter` sem Shift no compositor; e clique em botão do rodapé (enviar/anexo). Se o compositor esvaziar em até ~8 s depois de um Enter/clique (ou com mudança na lista), a assinatura é reinserida para a próxima mensagem; sem nenhum desses sinais, é o usuário apagando a assinatura e não insistimos.
- A inserção é idempotente e acontece em dois tempos: primeiro `execCommand("insertText")` só com `*Nome*`; depois, se faltar quebra, um **Shift+Enter sintético** (`keydown` com `shiftKey: true`, o atalho nativo de nova linha do WhatsApp) e, em último caso, `insertLineBreak`. **Nunca** usamos `\n` dentro do `insertText` nem `insertHTML "<br>"` — no Lexical do WhatsApp os dois acabavam comendo o `*` final da assinatura e sem quebrar a linha. Cada passo é verificado depois que o DOM assenta (~450 ms), nunca na mesma tick.
- Autocorreção: se o compositor ficar só com assinaturas repetidas (`*Nome**Nome*`) ou quebrada (`*Nome`), o content script apaga e reinsere uma única. Se houver qualquer texto do usuário junto, não toca.
- Rascunho: ao receber `pointerdown` fora de `#main` (lista de conversas, configurações etc.) ou `focusout` do compositor com só a assinatura, ela é apagada e "estacionada" até o foco/clique voltar ao compositor. Se houver mensagem digitada, nada é apagado. A limpeza usa o próprio estado do Lexical (`rootElement.__lexicalEditor` → `parseEditorState`/`setEditorState` com a root sem filhos): `execCommand("delete")` não zerava o estado interno do Lexical no WhatsApp real e o rascunho continuava sendo salvo.
- Proteção do nome: ver a seção da flag acima; o `beforeinput` em captura intercepta exclusão/cola antes do Lexical, e seleção total é permitida com restauração automática da assinatura.
- Diagnóstico: o popup tem o link **Diagnóstico** no rodapé, que copia um JSON com a versão, o user-agent e o log das últimas operações de inserção/reparo (`chrome.storage.local["neovia.debug"]`).
