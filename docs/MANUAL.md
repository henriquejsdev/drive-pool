# drive-pool — manual

Soma vários Google Drives num namespace só. O pool é uma camada virtual sobre N contas:
cada arquivo mora inteiro em uma conta, mas você navega, busca e baixa tudo como se fosse
um único Drive com a capacidade somada.

```
┌──────────────────────────────────────────────┐
│  UI web  ·  CLI  ·  (futuro: mount de unidade) │
├──────────────────────────────────────────────┤
│  índice do namespace  ·  motor de alocação     │
│  quota por conta  ·  OAuth/tokens  ·  updater  │
├──────────────────────────────────────────────┤
│     Drive API × conta A × conta B × conta C    │
└──────────────────────────────────────────────┘
```

---

## 1. Requisitos

- Windows 10+ (também roda em Linux/macOS pelo terminal; o launcher de atalho é Windows)
- Node.js 22.5+ (usa `node:sqlite` nativo, sem build de módulo nativo)
- Uma conta Google Cloud para criar o OAuth client (gratuito)

## 2. Instalação

```powershell
git clone https://github.com/henriquejsdev/drive-pool.git
cd drive-pool
npm install
npm install --prefix web
npm run web:build
copy .env.example .env
```

### 2.1 OAuth client no Google Cloud

1. Abra <https://console.cloud.google.com/> e crie um projeto (ex.: `drive-pool`).
2. **APIs e serviços → Biblioteca** → ative a **Google Drive API**.
3. **Tela de permissão OAuth** (Google Auth Platform):
   - Nome do app, e-mail de suporte, público **Externo**.
   - Em **Acesso a dados**, adicione os escopos
     `https://www.googleapis.com/auth/drive` e
     `https://www.googleapis.com/auth/userinfo.email`.
   - **Publique o app** (status "Em produção"). Isto é obrigatório na prática: com o app
     em "Testando", o Google expira o refresh token de todas as contas em 7 dias e o pool
     morre sem aviso. App não verificado mostra um aviso no login ("Acessar … (não
     seguro)") — esperado para uso pessoal.
4. **Clientes → Criar cliente** → tipo **App para computador** (Desktop app).
   Copie o `client_id` e o `client_secret`.

### 2.2 .env

```ini
GOOGLE_CLIENT_ID=xxxxxxxx.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=GOCSPX-xxxxxxxx
PORT=7331
# DRIVE_POOL_DATA=C:\caminho\alternativo
```

Dados do daemon (banco, chave, temporários) ficam em `%APPDATA%\drive-pool\` por padrão.

## 3. Rodando

### 3.1 Terminal

```powershell
npm run serve      # daemon em http://127.0.0.1:7331
```

### 3.2 Como app (Windows)

```powershell
powershell -ExecutionPolicy Bypass -File .\install-shortcut.ps1
```

Cria o atalho `drive-pool` na área de trabalho. Um clique: sobe o daemon escondido (se
preciso) e abre a UI em janela de app do Edge/Chrome, sem barra de navegador.

- parar: `drive-pool-stop.cmd`
- logs: `logs\daemon.log`, `logs\launcher.log`, `logs\update.log`

## 4. Conectando contas

```powershell
npm run cli -- connect
```

O navegador abre; escolha a conta, aceite o aviso de app não verificado **marcando a
caixa do Google Drive** (o Google deixa desmarcar permissões na tela de consentimento e,
sem o Drive, a conta fica inútil: o pool a marca como `reauth`).

Repita por conta. Reconectar o mesmo e-mail só atualiza o token, não duplica.

### 4.1 Importando o que já existe no Drive

O pool começa vazio: ele só enxerga o que passou por ele. Para trazer os arquivos que já estavam nas contas:

```powershell
npm run cli -- sync                  # primeira vez varre tudo; depois aplica só mudanças
npm run cli -- sync --full           # força varredura completa
npm run cli -- sync --account you@gmail.com
```

Na UI: **Armazenamento → sincronizar**.

- A primeira sincronização faz varredura completa e guarda um cursor (`changes.list`); as seguintes aplicam apenas as mudanças.
- Renomear/mover uma pasta não gera evento de mudança para os filhos; quando uma pasta muda, a conta inteira é revarrida.
- Google Docs/Sheets/Slides nativos ficam de fora (não há binário para baixar via `alt=media`).
- Nome igual em contas diferentes vira `nome (2).ext` em vez de esconder um dos arquivos.
- Pastas vazias não aparecem: pastas são derivadas dos caminhos dos arquivos.
- O que foi apagado no Drive enquanto o daemon estava parado some do índice na próxima varredura completa.

## 5. Usando a UI

`http://127.0.0.1:7331` (ou o atalho). Três abas:

- **arquivos** — namespace unificado, pastas virtuais, busca, upload por drag-drop com
  fila e progresso, download e exclusão. Cada arquivo mostra a conta que o serve.
- **configurações** — aparência e comportamento (seção 7).
- **reportar bug** — formulário que abre uma issue no GitHub já com o diagnóstico
  (versão, contas, arquivos, tema, user-agent).

Painel esquerdo: contas conectadas, quota de cada uma, total somado, desconectar.

## 6. Usando a CLI

```powershell
npm run cli -- connect                  # conecta uma conta (navegador)
npm run cli -- accounts [--fresh]       # lista contas + quotas
npm run cli -- quota                   # alias de accounts --fresh
npm run cli -- ls [/prefixo]            # namespace unificado
npm run cli -- put .\filme.mkv [/filme.mkv]   # upload (default: /<nome>)
npm run cli -- get /filme.mkv [-o .\copia]    # download
npm run cli -- rm /filme.mkv [--force]  # apaga no Drive e no índice
npm run cli -- settings [chave valor]   # lê/grava configurações
npm run cli -- disconnect <email> [--force]   # desconecta conta
npm run cli -- status                  # estado do daemon
```

## 7. Configurações

**Aparência** (por navegador, fica no localStorage):

| opção | valores |
|---|---|
| tema | escuro, claro, personalizado (com cor de fundo própria) |
| cor principal | color picker + paletas rápidas |
| idioma | português (Brasil), English |

**Alocação** (no daemon, muda o comportamento na hora):

| opção | valores |
|---|---|
| política | `most_free` (conta mais livre), `round_robin` (alterna), `affinity` (mantém pasta na mesma conta) |
| reserva por conta | MB que o pool nunca ocupa numa conta (default 100) |

**Atualizações:**

| opção | default |
|---|---|
| atualizar automaticamente | ligado: verifica e baixa novas versões sozinho; aplicar é seu |
| verificar agora / aplicar e reiniciar | botões manuais |

Tudo também acessível pela CLI: `npm run cli -- settings placementPolicy round_robin`.

## 8. Atualizações

O daemon compara `package.json` `version` com o último release do GitHub
(`/update/check`) e baixa o tarball do release (`/update/stage`). "Aplicar e reiniciar"
copia os arquivos do app (src, web/dist, docs, launchers…) com backup em `.backup/<versão>/`,
roda `npm install` se as dependências mudaram, e reinicia o daemon.

- Usuários comuns só precisam: configurações → atualizações.
- Repositório privado: o daemon precisa de `GITHUB_TOKEN` no ambiente para consultar o
  release (o updater não guarda token no banco).
- Publicar uma versão nova: suba o `version` no `package.json`, faça o release no GitHub
  com a tag correspondente (`v0.1.1` por exemplo).

## 9. Dados, backup e segurança

| o quê | onde |
|---|---|
| banco (índice, contas, settings) | `%APPDATA%\drive-pool\pool.db` |
| chave mestra (AES-256-GCM) | `%APPDATA%\drive-pool\master.key` |
| refresh tokens | cifrados no banco |
| client id/secret | `.env` (nunca no git) |

- Backup do índice: copie `%APPDATA%\drive-pool\` (com o daemon parado).
- O conteúdo real dos arquivos vive nas contas Google; o índice não recupera arquivo
  apagado do Drive.
- Desconectar uma conta remove os arquivos dela do índice (o conteúdo continua no Drive
  da conta) e revoga o token no Google.
- A `master.key` herda a ACL do perfil do usuário no Windows. Proteja-a como protege a
  senha: quem tem a chave, lê os tokens do banco.

## 10. Solução de problemas

| sintoma | causa provável | correção |
|---|---|---|
| `daemon offline` na CLI | daemon não está rodando | `npm run serve` ou o atalho |
| conta com `reauth` | consentimento sem o escopo do Drive | reconecte marcando a caixa do Drive |
| `403 insufficient authentication scopes` | idem | idem |
| refresh token morre em ~7 dias | app em "Testando" | publique o app (seção 2.1) |
| `415 Unsupported Media Type` no connect | POST sem content-type JSON | `npm run cli -- connect` usa o header certo |
| porta 7331 ocupada | outro daemon | `drive-pool-stop.cmd` ou `PORT` no `.env` |
| UI não atualiza depois de mexer no código | build não rodado | `npm run web:build` |
| upload falha com `507` | nenhuma conta tem espaço + reserva | desconecte/adicione contas ou reduza a reserva |

## 11. Desenvolvimento

```powershell
npm run serve        # daemon
npm run web          # UI em modo dev (vite :5173 com proxy)
npm run check        # typecheck backend
npm run check --prefix web    # typecheck UI
npx tsx scripts/smoke.ts       # testes sem Google (vault, paths, índice)
npx tsx scripts/update-smoke.ts # testes do updater (tarball local)
```
