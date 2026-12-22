# Política de segurança

O drive-pool é um daemon local que guarda credenciais OAuth (refresh tokens cifrados)
e intermedia acesso a várias contas Google Drive. Levamos isso a sério mesmo sendo um
projeto de uso pessoal.

## Como reportar

- **Não abra issue pública** para vulnerabilidades.
- Use o [GitHub Security Advisory](https://github.com/henriquejsdev/drive-pool/security/advisories/new)
  (Private vulnerability reporting) ou envie um e-mail para o mantenedor listado no
  perfil do repositório.
- Inclua: versão (`/status`), sistema operacional, passos para reproduzir, impacto e,
  se possível, um PoC mínimo.
- Retorno em até 72h. Crédito no aviso/release se você quiser.

Escopo: `src/` (daemon, CLI, updater, OAuth/vault), `web/src/` (UI), scripts de build e
launcher. Fora de escopo: problemas exclusivos das contas Google ou do Google Drive,
engenharia social, e ataques que exijam acesso prévio à sessão do usuário do Windows
(ver modelo de ameaças).

## Modelo de ameaças

Ativos protegidos:

1. refresh tokens das contas Google (cifrados em `pool.db` com AES-256-GCM);
2. `master.key` (32 bytes, `%APPDATA%\drive-pool\master.key`);
3. `.env` (client id/secret do OAuth);
4. `GITHUB_TOKEN` (opcional, só no ambiente do processo, para o updater em repo privado);
5. o índice do namespace e os arquivos trafegados.

Fronteira de confiança:

- **Sessão do usuário do SO** — é a fronteira real. Qualquer processo rodando como o
  mesmo usuário consegue ler `pool.db`, `master.key` e chamar a API local. Não há
  isolamento contra malware já executando na conta do usuário.
- **Navegador** — páginas de outros sites não devem conseguir ler respostas do daemon
  nem disparar mutações (CSRF/DNS rebinding).
- **Rede** — o daemon escuta só em loopback (`127.0.0.1`). Não deve ser exposto por
  proxy reverso ou túnel sem autenticação adicional (o bind é sempre `127.0.0.1`).

## Controles implementados

| superfície | controle |
|---|---|
| bind | `127.0.0.1` fixo (sem variável para expor na rede) |
| DNS rebinding | guard de `Host` (allowlist `127.0.0.1`, `localhost`, `[::1]` + porta) → `403` |
| CSRF / origem cruzada | métodos não-GET exigem `Origin` local; `Sec-Fetch-Site` fora de `same-origin`/`none` é rejeitado mesmo sem `Origin` (CLI sem headers segue permitido) |
| XSS na UI | CSP `default-src 'self'`, sem inline script, `object-src 'none'`, `base-uri 'none'`, `frame-ancestors 'none'` |
| clickjacking | `X-Frame-Options: DENY` + CSP `frame-ancestors 'none'` |
| sniffing / vazamento de referrer | `nosniff`, `Referrer-Policy: no-referrer`, COOP/CORP same-origin, Permissions-Policy restritiva |
| arquivo hospedado malicioso | download sempre `Content-Disposition: attachment`; preview inline só de tipos seguros com `Content-Security-Policy: sandbox` (PDF é a exceção: o viewer do Chrome recusa carregar sob sandbox, então ele leva `frame-ancestors 'self'` e nenhum outro site consegue enquadrá-lo) |
| erros | handler global: `500` genérico ao cliente, detalhe só no log do daemon |
| path traversal | `normalizePath` rejeita `..`, bytes de controle, segmento > 255, path > 4096 |
| injeção em URL da Drive API | ids sempre via `encodeURIComponent` |
| curingas em busca | `LIKE ... ESCAPE '\'` com `escapeLike` (busca e política `affinity`) |
| upload | `mime` sanitizado (sem CR/LF), temporário com sufixo aleatório, nome do usuário nunca vira caminho local; o corpo cru é limitado pelo espaço livre em disco (e pelo teto de 5 TB do Drive), não pelo `bodyLimit` do Fastify |
| condição de corrida no sync | mutex por conta (`#active` Set) |
| ciclo de pastas no sync | detecção de ciclo em `#resolvePath` |
| segredo em repouso | AES-256-GCM; chave criada com `wx` e tamanho 32 validado; nonce aleatório por registro |
| logs | `authorization`/`cookie` redigidos; query do `/auth/callback` (`code`, `state`) removida antes de logar |
| header de download | `filename*` com RFC 5987 completo (escapa `' ( ) *`) e `x-pool-account` só com ASCII imprimível |
| OAuth | PKCE `S256`, `state` de uso único com TTL, callback restrito ao state pendente |
| updater | valida `package.json` na raiz do tarball antes de aplicar; stage isolado e limpo depois |
| lixeira | `trash_source` registra a origem; sync não ressuscita item apagado pelo pool |
| git | `.env`, `pool.db`, `master.key`, logs e `node_modules` fora do versionamento |

## Boas práticas para quem roda

- Mantenha a pasta `%APPDATA%\drive-pool\` com permissão só do seu usuário (default do
  Windows já herda a ACL do perfil). Em Linux/macOS o `master.key` nasce `0600`; no Windows
  o modo POSIX é no-op — se quiser endurecer, rode
  `icacls "%APPDATA%\drive-pool" /inheritance:r /grant:r "%USERNAME%:(OI)(CI)F"`.
- Não commite `.env` nem compartilhe `pool.db`/`master.key`.
- Rode o daemon só em loopback; se precisar de acesso remoto, use algo com autenticação
  própria (VPN, túnel autenticado) na frente — nunca exponha a porta 7331 direto.
- Revogue o acesso no Google (myaccount.google.com → Segurança → Apps com acesso à conta)
  e desconecte a conta no pool (`npm run cli -- disconnect <email>`) ao parar de usar.
- Atualize: correções de segurança saem como releases; o updater baixa do GitHub.

## Fora de escopo conhecido (por design)

- Isolamento contra outro processo do mesmo usuário do SO.
- Isolamento contra **outro usuário** do SO: o loopback no Windows é por máquina, então a
  API local não distingue quem conecta. Em máquina compartilhada, mantenha perfis separados
  e use a própria ACL do perfil para proteger `pool.db`/`master.key`.
- API local com autenticação própria (não existe; a fronteira é loopback + guards).
- Conteúdo dos arquivos após sair do pool (política do Google Drive).
- `--force` em `rm`/`restore`/`purge`: age só no índice e pode divergir do Drive por
  escolha explícita do operador.
