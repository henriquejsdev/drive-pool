# drive-pool

Soma vários Google Drives num namespace só. Cada conta tem sua quota (o Google não permite
somar), então o pool é uma camada virtual: arquivos novos vão para a conta escolhida pela
política de alocação, leituras resolvem de qualquer conta, transparente.

- daemon local (Fastify + SQLite via `node:sqlite`)
- CLI `poolctl` (`npm run cli -- …`)
- UI web servida pelo próprio daemon em `http://127.0.0.1:7331`
- launcher de Windows (atalho + janela de app)

Manual completo: [docs/MANUAL.md](docs/MANUAL.md).

## Setup rápido

```powershell
npm install
copy .env.example .env      # preencha GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET
npm run serve              # terminal 1
npm run cli -- connect     # terminal 2, repita por conta
npm run web:build          # uma vez, para a UI
```

OAuth client: Google Cloud Console → ative a Drive API → OAuth consent screen (scopes
`drive` e `userinfo.email`, publique o app) → Create credentials → OAuth client ID →
Desktop app. Detalhes e armadilhas no manual.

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
| upload resumable em chunks de 8 MB | `src/drive.ts` |
| índice do namespace | `src/library.ts` |
| configurações persistidas | `src/settings.ts` |
| updater (GitHub releases) | `src/updater.ts` |
| daemon HTTP | `src/server.ts` |
| UI web | `web/` |

`web/dist` fica versionado de propósito: o updater copia a UI junto com o backend.

## Privacidade

`.env`, banco, chave mestra e logs nunca entram no git (`.gitignore`). Os refresh tokens
ficam cifrados em `%APPDATA%\drive-pool\`.
