# Google Drive API: limites, OAuth e como manter as contas tranquilas

Guia prático do que o Google cobra/limita no drive-pool, o que o daemon já faz para
respeitar esses limites e o que depende de configuração no Google Cloud para o Google
"parar de reclamar" (aviso de app não verificado, refresh token expirando, erros 403).

> Os números de quota abaixo seguem a documentação oficial de 2026 (tiers de uso atuais).
> O Google muda limites; confira sempre **Cloud Console → APIs e serviços → Google Drive
> API → Quotas e limites do sistema**.

---

## 1. Checklist rápido

- [ ] App OAuth com status **Em produção** (não "Testando") — senão o refresh token morre
      em 7 dias.
- [ ] Conta Google Workspace: público do app como **Interno** (elimina o aviso de app não
      verificado e a expiração de 7 dias). Conta Gmail pessoal: **Externo + publicado**; o
      aviso de app não verificado aparece uma vez por conta e é esperado.
- [ ] Um projeto Google Cloud só seu; `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` nunca no
      git, nunca compartilhados.
- [ ] Uso pessoal/privado: o pool **não** é CDN nem hospedagem pública — não exponha links
      em massa, não use como site de download.
- [ ] Não rode `sync --full` em loop nem dois daemons nas mesmas contas; o incremental
      (`changes.list`) já cobre o dia a dia.
- [ ] Upload: teto de **750 GB/dia por conta** e **5 TB por arquivo**.
- [ ] Deixe o daemon cuidar do ritmo: ele espaça as chamadas e faz backoff sozinho.

---

## 2. Limites atuais da Drive API

A Drive API mede uso em **unidades de quota** (não em requisições cruas). Desde maio de
2026 os projetos entram no **Standard Tier** gratuito por padrão (o Scaled Tier pago só é
necessário para volumes altos, com cobrança a partir de abril de 2027).

| Limite | Valor |
|---|---|
| Por minuto por projeto | 1.000.000 unidades de quota |
| Por minuto por usuário no projeto | 325.000 unidades de quota |
| Por dia por projeto (egress) | 1 TiB (ainda não aplicado) |
| Upload por usuário | 750 GB por dia (My Drive + shared drives); arquivo máx. 5 TB |
| Requisições por dia | sem teto diário, desde que o limite por minuto seja respeitado |

Custo por método (unidades de quota):

| Método | Unidades |
|---|---|
| Leitura pontual (`files.get` sem `alt=media`, `about.get`, `changes.get`) | 5 |
| Listagem (`files.list`, `changes.list`) | 100 |
| Escrita/edição (`files.create`, `files.update`, `files.delete`, `trash`/`untrash`) | 50 |
| Download/export (`files.get` com `alt=media`, `files.export`) | 200 |

Na prática, para uso pessoal o limite por minuto é folgado: 325.000 unidades/min por
usuário equivalem a ~1.600 downloads de mídia por minuto ou ~3.250 listagens por minuto na
mesma conta. O que derruba conta não é o volume normal de um Drive pessoal — é pico
descontrolado, retry sem backoff, conta criada em massa ou uso abusivo (seção 5).

### Respostas de limite

- `403` com motivo `userRateLimitExceeded`, `rateLimitExceeded` ou
  `sharingRateLimitExceeded` → limite por minuto.
- `429` `Rate limit exceeded` → throttle do backend.
- `403` `dailyLimitExceeded` → teto diário do projeto (não adianta insistir; espere o
  reset à meia-noite do Pacífico ou peça aumento).
- `403` `storageQuotaExceeded` → a **conta** está cheia (não é limite de API).
- `5xx` (`backendError`, `internalError`) → falha transitória.

A recomendação oficial do Google é **backoff exponencial truncado com jitter** (espera
`2^n` segundos + aleatório, com teto de 32–64 s, e número máximo de tentativas).

---

## 3. O que o daemon já faz (implementado em `src/drive.ts`, `src/sync.ts`)

- **Pacing por conta**: todas as chamadas Drive passam por `driveFetch`, que espaça as
  requisições em ~110 ms por token (≈ 9 req/s por conta) com jitter — bem abaixo do teto
  por usuário.
- **Retry com backoff**: até 5 tentativas em `408`, `429`, `5xx` e `403` de rate limit;
  espera `0,8 s × 2^n` + jitter (teto 30 s) e respeita o header `Retry-After` (até 60 s).
- **Quotas duras não são retentadas**: `storageQuotaExceeded`,
  `teamDriveFileLimitExceeded` e `dailyLimitExceeded` retornam na hora. No upload, se o
  Google recusar por falta de espaço, o daemon atualiza a quota daquela conta e **realoca o
  arquivo para a próxima conta elegível** (até 8 contas).
- **Upload resumable em chunks de 8 MB** com o mesmo pacing/backoff por chunk.
- **Sync econômico**: `changes.list` incremental com cursor por conta, `pageSize=1000`,
  `fields` mínimos e o mesmo `driveFetch`; varredura completa só na primeira vez, quando
  uma pasta muda de nome ou quando o cursor expira (`410`).
- **Miniaturas com cache**: `/files/thumb` busca o `thumbnailLink` no Drive só no cache
  miss e guarda em memória (1 h positivo, 5 min negativo). A imagem em si vem do link
  assinado do Google (`lh3.googleusercontent.com`), fora da cota da Drive API.
- **Preview com Range**: `/files/preview` e `/files/download` repassam `Range` ao Drive
  (`206`), então dar seek num vídeo não baixa o arquivo inteiro de novo.
- **Rate limit não marca conta como `reauth`**: só `401` ou `403` de permissão de fato
  derrubam a conta para reconexão.

---

## 4. OAuth: o que o Google "reclama" e como silenciar

### 4.1 Aviso "Google não verificou este app" / "app não é seguro"

**O que é**: a tela de consentimento exibida na hora de conectar uma conta. O escopo
`https://www.googleapis.com/auth/drive` é classificado como **restrito**; apps externos não
verificados mostram esse aviso. **Não é ban, não é bloqueio de API e não aparece de novo**
depois que a conta já autorizou o app — só quando você reconecta.

**Como eliminar de verdade** (há dois caminhos):

1. **Contas Google Workspace → público Interno.** No Google Auth Platform, configure o
   público como **Interno**. Só contas do mesmo Workspace podem autorizar; em troca, não há
   tela de aviso, não há exigência de verificação e o refresh token não expira em 7 dias.
   Se o projeto já foi criado como Externo, crie um projeto novo dentro da organização
   Workspace e refaça o OAuth client como Interno.
2. **Contas Gmail pessoais → não existe atalho gratuito.** Para remover o aviso de um app
   Externo com escopo restrito seria preciso passar pela verificação do Google (domínio
   verificado, política de privacidade, vídeo de demonstração e avaliação de segurança
   CASA, que costuma ser paga). Para um app pessoal de uso próprio não vale a pena: o
   caminho prático é **publicar o app** (status "Em produção") e clicar em
   **Avançado → Acessar drive-pool (não seguro)** uma única vez por conta, marcando a
   caixa do Google Drive na tela de permissões.

> Alternativa que evita o escopo restrito: `drive.file` (o app só vê arquivos que ele
> mesmo criou/abriu). Não serve para o drive-pool porque o pool importa, lê e manda para a
> lixeira arquivos que já existiam no Drive. Por isso o projeto mantém o escopo `drive`.

### 4.2 Refresh token expirando em 7 dias / `invalid_grant`

Só acontece quando o app está com **público Externo e status "Testando"** (exceção: apps
que só pedem `email`/`profile`/`openid`). O Google expira todos os refresh tokens em 7
dias. **Correção**: Google Auth Platform → **Público** (ou "Publishing status") →
**Publicar app** → status "Em produção". Um app não verificado pode ficar em produção
mostrando o aviso da seção 4.1; os tokens param de expirar.

Outras causas de `invalid_grant` (todas tratadas pelo daemon marcando a conta como
`reauth` e devolvendo `401` com "conta precisa reconectar"):

- o usuário revogou o acesso nas configurações da Conta Google;
- o refresh token ficou 6 meses sem uso;
- troca de senha em conta com escopos do Gmail (não afeta o escopo `drive`);
- mais de **100 refresh tokens** emitidos para a mesma Conta Google + mesmo client ID
  (cada `connect` novo gera um; não reconecte sem necessidade);
- política de admin do Workspace (`admin_policy_enforced`) ou bloqueio de apps de
  terceiros.

Reconecte com `npm run cli -- connect` (ou **conectar conta** na UI).

### 4.3 Outros erros de configuração comuns

| Sintoma | Causa | Correção |
|---|---|---|
| `403 accessNotConfigured` / "Drive API has not been used in project" | Drive API desativada no projeto | Ativar **Google Drive API** na Biblioteca |
| `403 insufficientPermissions` | escopo `drive` não foi marcado no consentimento | Reconectar marcando a caixa do Google Drive |
| "Acesso bloqueado: app não concluiu a verificação" | app em "Testando" e conta fora da lista de testadores | Publique o app ou adicione a conta como testadora |
| "Este app está bloqueado" | admin do Workspace bloqueou apps de terceiros | Use público Interno ou libere o app no Admin Console |
| Tela de consentimento sem a caixa do Drive | consentimento granular | marcar a caixa; sem ela a conta fica `reauth` |

### 4.4 Usando como open source: cada um com seu OAuth client

O drive-pool não distribui um `client_secret` próprio — e não deve. Quem roda cria o seu:

1. Google Cloud Console → novo projeto → ative a **Google Drive API**.
2. **Google Auth Platform → Primeiros passos / Público-alvo**: tipo **Externo**; adicione o
   seu e-mail como testador (se ficar em "Testando") ou publique o app em **Em produção**
   (recomendado: em "Testando" o refresh token expira em 7 dias).
3. **Acesso a dados**: adicione `https://www.googleapis.com/auth/drive` e
   `https://www.googleapis.com/auth/userinfo.email`.
4. **Clientes → Criar cliente → Aplicativo para computador (Desktop)** → copie ID e secret
   para o `.env` (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`).
5. `npm run cli -- connect` e conclua no navegador.

O que esperar do Google nesse arranjo:

- **Aviso "Google não verificou este app"** — aparece porque o escopo `drive` é restrito e
  o app é Externo sem verificação. Para um client criado por você mesmo, é inofensivo:
  **Avançado → Acessar drive-pool (não seguro)** e marque a caixa do Google Drive. A
  verificação oficial exige domínio próprio, página inicial, política de privacidade, vídeo
  de demonstração e avaliação de segurança CASA (paga, anual) — não vale a pena para um
  app local.
- **Limite de 100 usuários** — apps Externos não verificados com escopos restritos ficam
  limitados a ~100 contas autorizadas no total; como cada pessoa usa o próprio client, o
  limite é por client e nunca encosta.
- **Sem aviso nenhum** — contas Google Workspace podem criar o projeto dentro da
  organização e escolher público **Interno** (a opção "Tornar interno" fica disponível;
  em conta Gmail pessoal ela vem desabilitada).
- **Erro "acesso bloqueado"** — o app está em "Testando" e a conta não está na lista de
  testadores; publique ou adicione a conta.

Se um dia o projeto quiser um client único para todo mundo, aí sim entram verificação
Google + CASA; até lá, o modelo "traga o seu client" é o que mantém o projeto seguro e
fora do radar do Google.

---

## 5. O que realmente derruba ou suspende conta Google (e como evitar)

O Google não pune o uso normal da API dentro da cota. Suspensão/bloqueio vem de
**violação dos Termos de Serviço** ou de padrões de abuso. Para o drive-pool ficar longe
disso:

1. **Só conecte contas suas.** Pool de contas próprias usando a cota que cada uma já tem é
   diferente de criar contas em massa/automatizadas, comprar contas ou farmar armazenamento
   grátis — isso o Google penaliza.
2. **Nada de hospedagem pública / CDN.** Não use o pool para servir arquivos para muita
   gente, distribuir links públicos em massa ou hospedar conteúdo para download público.
   Compartilhamento pontual deve ser feito pela UI do próprio Google Drive. O daemon só
   escuta em `127.0.0.1` justamente para não virar servidor público.
3. **Nada de conteúdo proibido** (malware, phishing, material ilegal, violação de
   direitos autorais). O Google remove/bloqueia conta por conteúdo, não por requisição de
   API.
4. **Respeite o teto de upload**: 750 GB/dia por conta. Ao bater o limite, novos uploads
   (e cópias) ficam bloqueados por 24 h naquela conta. Distribua uploads grandes entre
   contas ou espere; arquivo individual máximo de 5 TB.
5. **Não crie picos artificiais**: não rode `sync --full` repetidamente, não faça polling
   agressivo, não rode dois daemons/scripts usando as mesmas contas ao mesmo tempo. O
   pacing de ~110 ms por conta já mantém o tráfego em ~9 req/s.
6. **Evite exclusões/criações em massa em rajada.** Ações humanas na UI (ou CLI) são
   tranquilas; loops automatizados de `rm`/`purge`/`put` em milhares de arquivos podem
   acionar heurísticas de abuso. Prefira a lixeira (reversível) a apagar de vez.
7. **Downloads contam**: `alt=media` custa 200 unidades por chamada. Muitos vídeos em
   paralelo consomem cota e banda; o limite de 1 TiB/dia por projeto ainda não é aplicado,
   mas evite transformar o pool num servidor de streaming para várias pessoas.
8. **Mantenha o client OAuth privado.** `.env`, banco e chave mestra nunca vão para o git
   (já estão no `.gitignore`). Se o `client_secret` vazar, rotacione no Cloud Console.
   Não publique o app para outras pessoas usarem: um app Externo não verificado usado por
   terceiros tende a ser sinalizado pelo Google.
9. **Um projeto só.** As cotas por minuto são por projeto; usar um projeto único e
   organizado também facilita monitorar o uso no Cloud Console.
10. **Atualize o daemon.** Correções de backoff, cache e limites entram nas releases.

---

## 6. Diagnóstico rápido

| Erro do Google | Significado | O que o daemon faz | O que você faz |
|---|---|---|---|
| `403 userRateLimitExceeded` / `rateLimitExceeded` / `429` | limite por minuto | retenta 5× com backoff + jitter | se persistir, aguarde; reduza uso simultâneo |
| `403 dailyLimitExceeded` | teto diário do projeto | não retenta; devolve erro | espere o reset (meia-noite PT) ou peça aumento |
| `403 storageQuotaExceeded` | conta cheia | atualiza quota e tenta outra conta | libere espaço ou conecte outra conta |
| `403 insufficientPermissions` / `accessNotConfigured` | API/escopo faltando | devolve erro | ative a Drive API, adicione o escopo, reconecte |
| `401 invalid_grant` | refresh token inválido | marca conta como `reauth` | `npm run cli -- connect` |
| `403 admin_policy_enforced` | política do Workspace | devolve erro | admin libera o app ou use público Interno |
| `410` em `changes.list` | cursor expirou | faz varredura completa sozinho | nada |
| `404` em arquivo | sumiu do Drive | sync remove do índice | nada |
| `5xx` / `backendError` | falha transitória | retenta com backoff | nada |

Status de cada conta: `npm run cli -- accounts --fresh` (contas em `reauth` aparecem com
o status diferente de `active`). Na UI, o cartão da conta em **Armazenamento** mostra a
quota atualizada.

---

## 7. Monitoramento

- **Cloud Console → APIs e serviços → Google Drive API → Quotas e limites do sistema**:
  uso por minuto, erros 4xx/5xx e quotas do projeto.
- **Google Auth Platform → Público / Status de publicação**: confirme "Em produção" (ou
  "Interno" no Workspace) e os escopos `drive` + `userinfo.email`.
- **Google Workspace Dashboard** (se for Workspace): visão de 1/7/30 dias por projeto.

---

## 8. Referências

- Drive API — limites de uso: <https://developers.google.com/workspace/drive/api/guides/limits>
- Drive API — quotas e backoff exponencial: <https://developers.google.com/workspace/drive/api/guides/quotas>
- Drive API — tratar erros: <https://developers.google.com/workspace/drive/api/guides/handle-errors>
- OAuth 2.0 — expiração de refresh token e status Testing/Production:
  <https://developers.google.com/identity/protocols/oauth2>
- Tiers de uso das APIs do Workspace (2026):
  <https://developers.google.com/workspace/guides/quota-usage-tiers>
- Escopos OAuth do Drive: <https://developers.google.com/workspace/drive/api/guides/api-specific-auth>
