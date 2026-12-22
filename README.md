# drive-pool

Soma vários Google Drives num namespace só. Cada conta tem sua quota (o Google não permite
somar), então o pool é uma camada virtual: arquivos novos vão para a conta escolhida pela
política de alocação, leituras resolvem de qualquer conta, transparente.

- daemon local (Fastify + SQLite via `node:sqlite`)
- CLI `poolctl` (`npm run cli -- …`)
- UI web servida pelo próprio daemon em `http://127.0.0.1:7331`
- launcher de Windows (atalho + janela de app)

Manual completo: [docs/MANUAL.md](docs/MANUAL.md). Segurança: [SECURITY.md](SECURITY.md).

## O que dá para fazer

- **Namespace unificado** — pastas virtuais (inclusive vazias), grade/lista, drag-drop, fila
  de upload, download, renomear/mover, criar/renomear/apagar pasta.
- **Busca e filtros** — instantânea em todo o pool, sem acento: globs (`*.txt`,
  `foto-??.jpg`, `*.{png,jpg}`, `pasta/*.pdf`), operadores (`type:pdf`, `ext:txt,md`,
  `size:>10mb`, `after:2025`, `before:2025-06`, `account:gmail`, `in:/pasta`), frases
  `"exatas"`, exclusão `-tmp`, barra de filtros (tipo, tamanho, data de modificação,
  ordenação com relevância), destaque do termo, contagem e "mostrar mais". Atalhos `/` e
  `Ctrl+K`.
- **Ícones por tipo, miniaturas e preview multimídia** — ícone e cor para imagem, vídeo,
  áudio, PDF, documento, planilha, apresentação, arquivo compactado, código, texto e
  executável; miniaturas na grade (proxy com cache, fallback para o ícone); modal de
  visualização com zoom/pan/rotação em fotos, player de vídeo e áudio com seek (Range),
  PDF em iframe, prévia de texto/código, navegação entre arquivos da pasta, abrir no
  navegador e baixar.
- **Armazenamento** — quota somada, cartão por conta e **maiores arquivos** com filtro
  por **Todos** ou por e-mail conectado, top N configurável e ação de mandar para a lixeira;
  **duplicados** agrupados por `sha256` com o espaço desperdiçado e exclusão das cópias
  extras (também no CLI: `npm run cli -- duplicates`).
- **Lixeira** — arquivos excluídos pelo pool, pela lixeira do Google ou versões antigas;
  restaurar (desfaz o `trashed` no Drive), excluir de vez (`DELETE` permanente) e esvaziar.
- **Sincronização** — importa o que já existia nos Drives (varredura completa + incremental
  via `changes.list`), com cursor por conta.
- **Alocação** — `most_free`, `round_robin` ou `affinity`, com reserva por conta.
- **Customização** — 8 paletas, tema personalizado (fundo/painel/texto derivados), cor
  principal, densidade, fonte, tamanho, raio, largura da sidebar, grade, reduzir animações,
  pt-BR/English.
- **Segurança** — refresh tokens em AES-256-GCM, PKCE, guard de Host/Origin, CSP restrita,
  download sempre como anexo, preview inline só para tipos seguros (texto/HTML sempre como
  `text/plain` e sandbox), validação de caminhos e LIKE escapado (detalhes no
  [SECURITY.md](SECURITY.md)).
- **Ritmo e limites do Google** — pacing por conta, retry com backoff exponencial/jitter,
  `Retry-After`, realocação de upload quando a conta enche, cache de miniaturas e sync
  incremental; guia de OAuth/limites/anti-bloqueio em [docs/GOOGLE-API.md](docs/GOOGLE-API.md).
- **Updater** — releases do GitHub (repo privado com `GITHUB_TOKEN` no ambiente).

### Releases assinadas

O updater só aplica um release cuja assinatura Ed25519 confere com
`DRIVE_POOL_UPDATE_PUBKEY` (no `.env`). Uma vez:

```powershell
npx tsx scripts/release.ts keygen   # cria a chave privada fora do repo e imprime a pública
# cole a pública no .env: DRIVE_POOL_UPDATE_PUBKEY=...
```

A cada versão (depois de subir a versão no `package.json` e commitar):

```powershell
npx tsx scripts/release.ts          # gera release/drive-pool-<versão>.tar.gz + .sig
gh release create v<versão> release/*.tar.gz release/*.tar.gz.sig --title "drive-pool <versão>" --notes "..."
```

Sem tarball assinado e `.sig` como assets do release, o daemon se recusa a baixar a
atualização (o check continua funcionando). Guarde a chave privada com backup: sem ela
não dá para assinar releases novos.

## Setup rápido

```powershell
npm install
copy .env.example .env      # preencha GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET
npm run serve              # terminal 1
npm run cli -- connect     # terminal 2, repita por conta
npm run web:build          # uma vez, para a UI
```

OAuth client: Google Cloud Console → ative a Drive API → OAuth consent screen (scopes
`drive` e `userinfo.email`, publique o app — ou público Interno se for Workspace) →
Create credentials → OAuth client ID → Desktop app. Detalhes, limites e como evitar
avisos/bloqueios do Google: [docs/GOOGLE-API.md](docs/GOOGLE-API.md) e manual.

> **Usando como projeto open source:** cada pessoa cria o **próprio** OAuth client (Desktop)
> no próprio projeto do Google Cloud e usa o próprio `.env` — o `client_secret` nunca é
> compartilhado. O aviso "Google não verificou este app" é esperado num app Externo com o
> escopo restrito `drive` e some ao clicar em **Avançado → Acessar (não seguro)**; para
> removê-lo seria preciso passar pela verificação do Google (domínio, política de
> privacidade, vídeo e avaliação CASA). Contas Workspace podem usar público **Interno** e
> não veem aviso nenhum. Passo a passo em [docs/GOOGLE-API.md](docs/GOOGLE-API.md#44-usando-como-open-source-cada-um-com-seu-oauth-client).

Depois de conectar as contas, `npm run cli -- sync` (ou **Armazenamento → sincronizar** na
UI) importa o que já existia nos Drives; a partir daí a sincronização é incremental.

## O aviso "Google não verificou este app"

Ao conectar uma conta, a tela do Google pode avisar que o app não foi verificado. **É
esperado e não é erro:**

- o drive-pool usa o escopo restrito `https://www.googleapis.com/auth/drive` (ler e
  escrever no Drive inteiro, não só nos arquivos que ele criou);
- qualquer app **Externo** que peça escopos sensíveis/restritos e não tenha passado pela
  verificação do Google mostra esse aviso, mesmo que você seja o autor do app;
- o aviso é cosmético: ele aparece **uma vez por conta** (na autorização), não bloqueia a
  API e não volta depois que a conta já autorizou o app.

Para seguir: **Avançado → Acessar drive-pool (não seguro)** e marque a caixa do Google
Drive na tela de permissões.

**Por que não dá para simplesmente fazer sumir** (as três únicas saídas):

| caminho | o que custa |
|---|---|
| deixar como está | aviso uma vez por conta; app **Em produção** (o que o projeto usa) para o refresh token não expirar em 7 dias |
| conta Google Workspace | público **Interno** no projeto da organização: sem aviso, mas só contas daquele Workspace |
| verificação do Google | domínio verificado, homepage, política de privacidade, vídeo de demonstração e avaliação de segurança **CASA** (paga, anual) — só faz sentido se o projeto distribuir um client único para muita gente |

O escopo alternativo `drive.file` (não restrito, sem verificação pesada) não serve: o
drive-pool importa, lê e manda para a lixeira arquivos que já existiam no Drive. Cada
pessoa que usa o projeto cria o próprio OAuth client — passo a passo em
[docs/GOOGLE-API.md](docs/GOOGLE-API.md#44-usando-como-open-source-cada-um-com-seu-oauth-client).

## Atalho de app (Windows)

```powershell
powershell -ExecutionPolicy Bypass -File .\install-shortcut.ps1
```

O atalho `drive-pool` sobe o daemon escondido se preciso e abre a UI em janela de app
(Edge/Chrome `--app`). Pare com `drive-pool-stop.cmd`.

## Estrutura

| peça | arquivo |
|---|---|
| OAuth PKCE + refresh token cifrado (AES-256-GCM) | `src/oauth.ts`, `src/vault.ts` |
| quota por conta (`about.get`) com cache | `src/quota.ts` |
| alocação (política configurável) | `src/router.ts` |
| upload resumable em chunks de 8 MB, pacing + backoff, lixeira e exclusão permanente no Drive | `src/drive.ts` |
| índice do namespace, lixeira, pastas, maiores arquivos | `src/library.ts` |
| sync completo + incremental (`changes.list`) | `src/sync.ts` |
| segurança do daemon (Host/Origin, CSP, erros), preview inline com Range e proxy de miniaturas | `src/server.ts` |
| validação de caminhos, escape de LIKE, formatação | `src/util.ts` |
| configurações persistidas | `src/settings.ts` |
| updater (GitHub releases) | `src/updater.ts` |
| daemon HTTP | `src/server.ts` |
| UI web (React + Vite) | `web/` |
| tipo/ícone de arquivo e regras de preview | `web/src/filetypes.ts` |
| modal de preview (zoom, vídeo, áudio, PDF, texto) | `web/src/components/PreviewModal.tsx` |
| guia de limites/OAuth/anti-bloqueio do Google | `docs/GOOGLE-API.md` |
| política de segurança e modelo de ameaças | `SECURITY.md` |

`web/dist` fica versionado de propósito: o updater copia a UI junto com o backend.

## Privacidade

`.env`, banco, chave mestra e logs nunca entram no git (`.gitignore`). Os refresh tokens
ficam cifrados em `%APPDATA%\drive-pool\`.
