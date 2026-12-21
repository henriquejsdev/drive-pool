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
   - **Conta Google Workspace**: use público **Interno** em vez de Externo — não mostra
     aviso de app não verificado e não expira token em 7 dias.
   - Limites de API, OAuth, avisos do Google e como evitar bloqueio de conta:
     [GOOGLE-API.md](GOOGLE-API.md).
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
- Pastas vazias criadas pelo pool ficam numa tabela própria (`folders`) e continuam aparecendo depois de reiniciar; pastas com arquivos continuam derivadas dos caminhos.
- O que foi apagado no Drive enquanto o daemon estava parado some do índice na próxima varredura completa.
- Arquivos apagados **pelo pool** (lixeira) não são ressuscitados pelo sync: o sync só revive linhas cuja origem da exclusão foi o próprio Drive.

## 5. Usando a UI

`http://127.0.0.1:7331` (ou o atalho). Abas na barra lateral:

- **Meu Drive** — namespace unificado, pastas virtuais (inclusive vazias), busca, upload
  por drag-drop com fila e progresso, download, renomear/mover, criar/renomear/apagar
  pasta e mover arquivo para a lixeira. Cada arquivo mostra a conta que o serve, um
  **ícone colorido por tipo** (imagem, vídeo, áudio, PDF, doc, planilha, slides, zip,
  código, texto, executável) e, na visão de **grade**, uma **miniatura** (buscada pelo
  daemon e cacheada; se o Drive não tiver miniatura, cai no ícone do tipo). Clicar no
  nome (ou no cartão/ícone de olho) abre o **preview** — veja 5.2.
- **Recentes** — todos os arquivos ordenados por data.
- **Armazenamento** — quota somada, cartão por conta conectada (usada/limite, arquivos
  indexados, desconectar, sincronizar) e **Maiores arquivos**: tabela ranqueada com
  caminho, conta dona, barra relativa ao maior, tamanho e ações (baixar / mandar para a
  lixeira). O select filtra por **Todos** ou por um e-mail conectado; o segundo select
  escolhe o top N (25/50/100/250/500).
- **Lixeira** — arquivos excluídos pelo pool (contador na barra lateral). Cada linha mostra
  origem da exclusão (`pool` = apagado pelo drive-pool, `drive` = já estava na lixeira do
  Google, `version` = versão antiga substituída por um upload novo), data, tamanho e
  ações **restaurar** (desfaz o `trashed` no Drive e devolve ao índice; se o caminho
  original estiver ocupado, restaura como `nome (2).ext`) e **excluir de vez** (apaga no
  Drive com `DELETE` permanente e remove do índice). **Esvaziar lixeira** faz o mesmo
  para todos de uma vez. Se o Google recusar a operação remota, a UI oferece a opção de
  agir só no índice (`force`).
- **Configurações** — aparência, layout e tipografia, alocação, atualizações (seção 7).
- **Reportar bug** — formulário que abre uma issue no GitHub já com o diagnóstico
  (versão, contas, arquivos, tema, user-agent).

Painel esquerdo: menu **Novo** (pasta, upload de arquivo, upload de pasta), navegação e
medidor de armazenamento somado das contas.

### 5.1 Fluxo de exclusão

1. `excluir` no arquivo manda a linha para a lixeira do pool (`deleted_at` preenchido).
   Por padrão o arquivo também vai para a lixeira do Google (`files.update` com
   `trashed: true`), de onde ainda pode ser recuperado pelo Drive.
2. Na aba **Lixeira** ele pode ser **restaurado** (volta ao caminho original, ou ganha
   sufixo `(2)` se o caminho foi ocupado) ou **excluído de vez** (`files.delete`
   permanente + linha removida).
3. Um upload novo por cima de um arquivo existente cria uma versão; a versão anterior
   aparece na lixeira com origem `version` e pode ser restaurada.

### 5.2 Preview, miniaturas e abrir no navegador

O preview abre num modal sobre a lista (botão de olho, clique no nome ou no cartão da
grade) e funciona como o do Google Drive:

| tipo | o que o modal oferece |
|---|---|
| imagem (png, jpg, gif, webp, bmp, avif, svg…) | zoom pela roda do mouse ou botões, duplo clique alterna 100%/200%, arrastar para mover quando ampliado, girar 90°, redefinir; atalhos `+` `-` `0` `R` |
| vídeo (mp4, webm, mov, mkv…) | player nativo com controles e seek — o daemon repassa `Range` ao Drive (`206`), então não baixa tudo de novo a cada avanço |
| áudio (mp3, wav, ogg, flac, m4a…) | player nativo |
| PDF | visualizador embutido do navegador (iframe) |
| texto / código / csv / json / md / html | primeiros 512 KB exibidos como texto puro (HTML nunca renderiza como página) |
| outros (zip, executável, docx…) | aviso de "sem prévia" com botão de baixar |

No cabeçalho do modal: **abrir no navegador** (abre `/files/preview` numa aba, com o tipo
seguro correto), **baixar** (anexo) e **fechar**. Setas ← → percorrem os arquivos da pasta
atual; `Esc` fecha. No menu de ações (lista) e nos cartões (grade) também há "abrir no
navegador" para os tipos com preview.

Endpoints novos: `GET /files/preview?path=…` (inline só para imagem/vídeo/áudio/PDF/texto;
texto sempre como `text/plain` e sandbox; nunca HTML/SVG como documento) e
`GET /files/thumb?path=…&size=256` (proxy da miniatura do Drive, cache em memória de 1 h,
cache negativo de 5 min). `GET /files/download?path=…` continua sempre como anexo e agora
também aceita `Range` (`206`/`416`).

### 5.3 Busca e filtros

A caixa de busca no topo (atalho `/` ou `Ctrl+K`; `Esc` limpa) pesquisa em todo o pool —
caminho, nome, tipo, tamanho, data e conta — sem acento e sem diferenciar maiúsculas.
A digitação é instantânea (o índice de arquivos já está no navegador) e combina:

- **palavras** — todas precisam aparecer no caminho: `relatorio 2025`
- **frase exata** — entre aspas: `"nota fiscal"`
- **exclusão** — prefixo `-`: `nota -tmp`, `-*.bak`
- **glob** — `*`, `?` e `{a,b}` no nome do arquivo: `*.txt`, `foto-??.jpg`,
  `*.{png,jpg}`, `captura*`; com `/` o glob vale no caminho relativo: `pasta/*.pdf`
- **operadores** (pt/en):
  - `type:pdf` / `tipo:imagem` — `image, video, audio, pdf, doc, sheet, slides,
    archive, code, text, exe, other`; aceita lista: `type:pdf,doc`
  - `ext:pdf,txt` / `extensao:` — lista de extensões (OU, não E)
  - `size:>10mb`, `size:1mb..100mb`, `size:<=500kb` / `tamanho:`
  - `after:2025`, `after:2025-06`, `after:2025-06-15`, `after:30d` / `depois:` / `from:`
  - `before:2025-01-01`, `before:90d` / `antes:` / `to:` (exclusivo: estritamente mais
    antigo que a data)
  - `account:gmail` / `conta:` — filtra por e-mail da conta que hospeda
  - `in:/pasta` / `em:` / `folder:` / `pasta:` — restringe a uma pasta (e subpastas)
- **filtros da barra** (visível em buscas e em **Recentes**): tipo de arquivo, faixa de
  tamanho (pequeno `< 1 MB`, médio `1–100 MB`, grande `> 100 MB`, enorme `≥ 1 GB`), data
  de modificação (hoje, 7/30/90 dias, este ano) e ordenação (relevância, nome, modificado,
  tamanho — com botão para inverter).
- **resultados** — a contagem mostra "X de Y resultado(s)"; a lista carrega 300 por vez com
  botão **mostrar mais**; os termos digitados aparecem destacados no nome; ao começar uma
  busca a ordenação vira **relevância** (nome exato > começa com > contém > caminho > pasta)
  e volta para nome ao limpar. Layout e ordenação ficam salvos no navegador.

## 6. Usando a CLI

```powershell
npm run cli -- connect                  # conecta uma conta (navegador)
npm run cli -- accounts [--fresh]       # lista contas + quotas
npm run cli -- quota                   # alias de accounts --fresh
npm run cli -- ls [/prefixo]            # namespace unificado
npm run cli -- put .\filme.mkv [/filme.mkv]   # upload (default: /<nome>)
npm run cli -- get /filme.mkv [-o .\copia]    # download
npm run cli -- mv /a.txt /docs/a.txt    # renomeia/move no índice (trava o caminho)
npm run cli -- mkdir /docs/vazio        # cria pasta vazia persistente
npm run cli -- largest [N] [--account email]  # maiores arquivos (default 50)
npm run cli -- rm /filme.mkv [--force]  # manda para a lixeira do pool + Drive
npm run cli -- trash [--account email]  # lista a lixeira
npm run cli -- restore /filme.mkv [--force]   # restaura da lixeira
npm run cli -- purge /filme.mkv [--force]     # exclui de vez (Drive + índice)
npm run cli -- empty-trash [--account email]  # esvazia a lixeira
npm run cli -- sync [--full] [--account email] # varredura completa + incremental
npm run cli -- settings [chave valor]   # lê/grava configurações
npm run cli -- disconnect <email> [--force]   # desconecta conta
npm run cli -- status                  # estado do daemon (inclui lixeira)
```

`--force` em `rm`/`restore`/`purge` age só no índice quando a chamada ao Google falha
(ex.: token sem permissão ou arquivo já removido no Drive).

## 7. Configurações

**Aparência** (por navegador, fica no localStorage):

| opção | valores |
|---|---|
| tema | escuro, claro, personalizado |
| paletas | 8 combinações prontas (clique aplica tema + cores de uma vez) |
| cor principal | color picker + 12 amostras rápidas |
| cores do tema personalizado | fundo, painel, texto (derivados para painéis, bordas e estados) |
| idioma | português (Brasil), English |

**Layout e tipografia** (por navegador):

| opção | valores |
|---|---|
| densidade | compacta, confortável (default), espaçosa — muda altura de linha e padding |
| fonte | sistema, mono, serif |
| tamanho da fonte | 12–17 px |
| raio das bordas | 0–20 px |
| largura da barra lateral | 200–340 px |
| tamanho da grade | 140–260 px (cartões na visão de grade) |
| reduzir animações | desliga transições/animações |
| restaurar padrão | volta tema/layout para o default mantendo o idioma |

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

### 9.1 Modelo de segurança do daemon

O daemon escuta só em `127.0.0.1`, mas isso por si só não impede que uma página aberta
no navegador (ou um DNS rebinding) tente falar com ele. Camadas aplicadas em
`src/server.ts`:

| camada | o que faz |
|---|---|
| bind em loopback | `HOST` default `127.0.0.1`; não expõe na rede local |
| guard de `Host` | requisições com `Host` fora de `127.0.0.1`/`localhost`/`[::1]` (e a porta) recebem `403` — bloqueia DNS rebinding |
| guard de `Origin`/`Sec-Fetch-Site` | métodos não-GET com origem cruzada recebem `403`; formulários e fetch de outros sites não conseguem disparar mutações |
| CSP e headers | `Content-Security-Policy` restrita (`default-src 'self'`, sem scripts externos, `frame-ancestors 'none'`), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Cross-Origin-Opener/Resource-Policy: same-origin`, `Permissions-Policy` sem câmera/mic/localização |
| download forçado | `/files/download` responde sempre com `Content-Disposition: attachment` e `Content-Security-Policy: sandbox` — um HTML/JS hospedado no Drive não executa no contexto do daemon |
| preview inline controlado | `/files/preview` só serve tipos seguros: imagem/vídeo/áudio/PDF e texto/código/HTML como `text/plain; charset=utf-8` com `CSP: sandbox` (SVG também sandbox); tipos desconhecidos recebem `415`; PDF vai sem sandbox só porque o viewer do Chrome recusa carregar sob ele. `Range` é repassado ao Drive (206/416) |
| miniaturas | `/files/thumb` busca o `thumbnailLink` no Drive com o token da conta (nunca expõe token ao browser), valida tamanho 48–1024, cacheia em memória (1 h / 5 min negativo) e devolve `404` quando não há miniatura |
| logs sem segredo | o logger do Fastify redige `authorization`/`cookie` e troca a URL de `/auth/callback` por `/auth/callback` sem query — `code` e `state` nunca caem no log |
| `filename*` RFC 5987 | `Content-Disposition` escapa `' ( ) *` além do `encodeURIComponent` (o `encodeURIComponent` deixa esses caracteres crus, o que quebra o header) |
| headers em stream | `serveStream` usa `reply.hijack()` e por isso repete `nosniff`, `CORP`, `Referrer-Policy` e `CSP: sandbox` inline (fora PDF) no próprio writeHead |
| origem cruzada | além do `Origin`, `Sec-Fetch-Site: cross-site` é rejeitado mesmo sem `Origin`; cliente CLI (sem nenhum dos dois headers) continua permitido |
| erros sem vazamento | handler global devolve `500 genérico` ao cliente e loga o detalhe só no console do daemon |
| caminhos validados | `normalizePath` rejeita `..`, NUL/controle, segmentos > 255 bytes e caminho > 4096; `encodeURIComponent` em ids da Drive API |
| LIKE escapado | buscas e `affinity` usam `ESCAPE '\'` — `%` e `_` digitados não viram curinga |
| uploads | corpo limitado, `mime` sanitizado, temporário com sufixo aleatório (`randomBytes`), nome do arquivo do usuário nunca vira caminho no disco |
| chave mestra | criada com `O_CREAT|O_EXCL` (`wx`), tamanho exato de 32 bytes validado na leitura |
| OAuth | PKCE (`S256`), `state` de uso único com TTL, callback só aceita o `state` pendente |

Limitações conhecidas (por design, app local de um usuário):

- Qualquer processo do mesmo usuário do Windows consegue ler `pool.db`/`master.key` e
  falar com o daemon; a fronteira de segurança é a sessão do sistema operacional.
- O daemon não tem autenticação própria na API local — a proteção é loopback + guard de
  Host/Origin. Não exponha a porta via proxy reverso/túnel.
- O conteúdo dos arquivos permanece sujeito às políticas da conta Google que os hospeda.
- `GITHUB_TOKEN` (se usado) vive só no ambiente do processo; nunca é gravado no banco.

Vulnerabilidades: veja [SECURITY.md](../SECURITY.md).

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
| `403` vindo do daemon | `Host`/`Origin` fora da allowlist local | acesse por `http://127.0.0.1:7331` (não por IP da LAN ou proxy) |
| `502` ao excluir/restaurar | Google recusou a chamada (token sem escopo ou arquivo já sumiu) | use `--force`/confirmação para agir só no índice |
| `429` / `403 userRateLimitExceeded` persistente | pico de chamadas na conta ou limite do projeto | o daemon já retenta com backoff; aguarde e evite sync completo em loop — veja [GOOGLE-API.md](GOOGLE-API.md) |
| preview de vídeo não dá seek / trava | arquivo grande ou codec não suportado pelo navegador | o player usa `Range`; se o codec não tocar, use "abrir no navegador" ou baixar |
| miniatura não aparece | Drive não gerou miniatura para o arquivo | esperado: o cartão mostra o ícone do tipo |

## 11. Desenvolvimento

```powershell
npm run serve        # daemon
npm run web          # UI em modo dev (vite :5173 com proxy)
npm run check        # typecheck backend
npm --prefix web run check     # typecheck UI
npx tsx scripts/smoke.ts       # testes sem Google (vault, paths, índice, lixeira, rename, folders, LIKE)
npx tsx scripts/update-smoke.ts # testes do updater (tarball local)
```

O smoke cobre: `quotaBar`, `normalizePath` (incluindo rejeição de controle e segmento
longo), `escapeLike`, cifra do vault, versões do índice, lixeira (`markDeleted` com
origem, `listTrash`, `trashStats`, `restoreRow`, `purgeRow`), `renameFile`/`freePath`
(colisão vira `(2)`), ordenação de `listLargest` e o parser de erro da Drive API
(`errorReason`).

Limites, OAuth e boas práticas contra bloqueio/throttle do Google:
[GOOGLE-API.md](GOOGLE-API.md).
