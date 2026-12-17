# Ficha da Chrome Web Store — Neovia WA (v1.4.1)

Copie e cole os textos abaixo no Developer Dashboard da Chrome Web Store.

## Arquivo para upload

`dist/neovia-whatsapp-extension-webstore-v1.4.1.zip`

Esse pacote é igual ao da extensão, mas **sem `update_url` e sem `key`** no manifesto (exigência da loja:
a loja gerencia ID e atualizações; o aviso de atualização via GitHub Pages fica desligado automaticamente
nessa versão).

## Imagens (pasta `store-assets/`)

| Uso na ficha | Arquivo |
| --- | --- |
| Ícone da loja 128×128 | `assets/icon128.png` |
| Screenshot 1 (1280×800) | `store-assets/screenshot-1-1280x800.png` |
| Screenshot 2 (1280×800) | `store-assets/screenshot-2-1280x800.png` |
| Tile promocional 440×280 | `store-assets/promo-small-440x280.png` |

## Aba "Store listing" (Informações da loja)

- **Item name (máx. 45):** `Neovia WA`
- **Short description (máx. 132):** `Seu nome em negrito e com quebra de linha no início de toda mensagem do WhatsApp Web.`
- **Category:** Productivity → Workflow & Planning
- **Language:** Portuguese (Brazil)
- **Homepage URL (opcional):** `https://bisnet0.github.io/neovia-whatsapp-extension/`
- **Support URL (opcional):** `https://bisnet0.github.io/neovia-whatsapp-extension/`
- **E-mail de contato do desenvolvedor:** `bis_henrique@yahoo.com.br`

### Detailed description (cole como está)

```
Neovia WA é a extensão interna da NEOVIA Engenharia para o WhatsApp Web. Ela expõe flags que
cada colaborador ativa no popup da extensão.

Flag "Nome em toda mensagem"
• Toda mensagem começa com o nome do colaborador em negrito e uma quebra de linha, prontos para
  digitar a mensagem. Exemplo:
  *João*
  oi tudo bem contigo
• O campo de mensagem já vem preenchido assim ao abrir qualquer conversa — nova ou com histórico —
  e de novo logo após cada envio.
• O nome é pedido uma única vez, num modal com a identidade da NEOVIA, e fica salvo localmente no
  navegador. No popup dá para editar ou trocar de nome quando quiser.
• Se o colaborador sair da conversa sem digitar nada, a assinatura é apagada antes da troca de
  conversa: não fica rascunho. Ao clicar de volta no campo de mensagem, ela reaparece.
• Não sobrescreve rascunhos: se já existe texto digitado, a extensão não mexe.
• Flag opcional "Proteger o nome contra exclusão": impede apagar a assinatura do campo — Backspace/
  Delete sobre o nome e seleções parciais são bloqueados; ao selecionar tudo e apagar, o texto
  digitado é apagado e a assinatura volta em seguida. O texto depois da assinatura continua livre.

Como usar
1. Instale a extensão e fixe o ícone na barra do Chrome.
2. Abra https://web.whatsapp.com e recarregue a aba uma vez após instalar.
3. Clique no ícone, ligue a flag e informe seu nome.
4. Pronto: abra qualquer conversa e o nome já estará no início da mensagem.

Privacidade
• O nome e as preferências ficam apenas no navegador do usuário.
• Nenhuma mensagem, contato ou dado é enviado para servidores da NEOVIA ou de terceiros.
• A extensão atua somente em web.whatsapp.com.

Política de privacidade: https://bisnet0.github.io/neovia-whatsapp-extension/privacy.html
```

## Aba "Privacy" (Práticas de privacidade)

- **Single purpose description (cole como está):**

```
A Neovia WA preenche automaticamente o campo de mensagem do WhatsApp Web com o nome do colaborador
em negrito seguido de uma quebra de linha, para que as mensagens enviadas pela conta da empresa
comecem identificando quem está escrevendo. O colaborador informa o nome uma única vez e ele fica
salvo localmente no navegador.
```

- **Permissões — justificativas:**

| Permissão | Justificativa (cole a frase) |
| --- | --- |
| `storage` | Salvar localmente o nome do colaborador e o estado das flags. |
| `activeTab` | Mostrar no popup se a aba ativa é o WhatsApp Web (indicador "Conectado"). |
| `alarms` | Verificar periodicamente se há uma versão nova disponível (apenas em instalações fora da Chrome Web Store). |
| Host `https://web.whatsapp.com/*` | Injetar o script de conteúdo e o CSS da flag somente no WhatsApp Web. |
| Host `https://bisnet0.github.io/*` | Baixar o arquivo version.json para exibir o aviso de nova versão (apenas em instalações fora da Chrome Web Store). |
| Imagem `assets/logo.png` (web_accessible_resources) | Exibir o logotipo da NEOVIA no modal de identificação dentro do WhatsApp Web. |

- **Remote code:** selecione **"No, I am not using Remote code"** (a extensão não baixa nem executa
  JavaScript remoto; ela só lê um JSON de versão).
- **Data usage (coleta de dados):** deixe **todas as caixas desmarcadas** (não coleta dados do usuário).
- Marque a confirmação de que as declarações estão corretas.

## Aba "Distribution" (Distribuição)

- **Visibility:** **Private** (só quem você listar instala).
  - Em **Trusted testers** (configurações da conta de desenvolvedor), cadastre os e-mails das contas
    Google do time; e/ou adicione em **Private → Google Groups** um grupo que você administra.
  - Alternativa: **Unlisted** (qualquer pessoa com o link instala, mas não aparece na busca).
- **Countries:** todos (ou somente Brazil).
- Salve.

## Enviar para revisão

1. Confira no topo da página se o pacote é o `neovia-whatsapp-extension-webstore-v1.4.1.zip`.
2. Clique em **Submit for review**.
3. O status fica **Pending review**; a primeira revisão costuma levar de algumas horas a alguns dias
   (pode chegar a 1–2 semanas). Atualizações seguintes normalmente são mais rápidas.
4. Aprovado: o item fica **Published (private)**. Copie o link da ficha e envie para os testers; eles
   instalam pelo botão "Add to Chrome" logados na conta listada.

## Publicar atualizações depois

1. `python scripts/release.py --bump patch --store` (gera o novo zip em `dist/neovia-whatsapp-extension-webstore-vX.Y.Z.zip`).
2. No dashboard → item **Neovia WA** → **Package** → **Upload new package** → selecione o zip novo → **Submit for review**.
3. Aprovado, todo mundo recebe a atualização automaticamente pela loja (não precisa mexer no GitHub Pages
   para os usuários da loja; o pacote da loja ignora o fluxo de update do Pages).
