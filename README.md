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

- **Namespace unificado** — pastas virtuais (inclusive vazias), grade/lista, busca,
  filtro por conta, drag-drop, fila de upload, download, renomear/mover, criar/renomear/
  apagar pasta.
- **Ícones por tipo, miniaturas e preview multimídia** — ícone e cor para imagem, vídeo,
  áudio, PDF, documento, planilha, apresentação, arquivo compactado, código, texto e
  executável; miniaturas na grade (proxy com cache, fallback para o ícone); modal de
  visualização com zoom/pan/rotação em fotos, player de vídeo e áudio com seek (Range),
  PDF em iframe, prévia de texto/código, navegação entre arquivos da pasta, abrir no
  navegador e baixar.
- **Armazenamento** — quota somada, cartão por conta e **maiores arquivos** com filtro
  por **Todos** ou por e-mail conectado, top N configurável e ação de mandar para a lixeira.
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

Depois de conectar as contas, `npm run cli -- sync` (ou **Armazenamento → sincronizar** na
UI) importa o que já existia nos Drives; a partir daí a sincronização é incremental.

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
