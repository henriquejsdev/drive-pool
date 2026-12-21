// language: TypeScript, file: web/src/i18n.ts
import { createContext, useCallback, useContext } from "react";

export type Lang = "pt" | "en";

const STRINGS = {
  files: { pt: "arquivos", en: "files" },
  settings: { pt: "configurações", en: "settings" },
  bugTab: { pt: "reportar bug", en: "report a bug" },
  searchPlaceholder: { pt: "buscar no pool…", en: "search the pool…" },
  connectAccount: { pt: "conectar conta", en: "connect account" },
  accounts: { pt: "contas", en: "accounts" },
  total: { pt: "total", en: "total" },
  freeInPool: { pt: "{size} livres no pool", en: "{size} free in the pool" },
  noAccounts: { pt: "nenhuma conta conectada", en: "no accounts connected" },
  refreshQuotas: { pt: "atualizar quotas", en: "refresh quotas" },
  disconnectAccount: { pt: "desconectar conta", en: "disconnect account" },
  uploadFiles: { pt: "enviar arquivos", en: "upload files" },
  emptyFolder: {
    pt: "pasta vazia — arraste arquivos aqui para subir",
    en: "empty folder — drag files here to upload",
  },
  nothingMatches: { pt: "nada bate com a busca", en: "nothing matches the search" },
  filesCount: { pt: "{n} arquivo(s)", en: "{n} file(s)" },
  searchResults: { pt: "busca: {n} resultado(s) para \"{q}\"", en: "search: {n} result(s) for \"{q}\"" },
  download: { pt: "baixar", en: "download" },
  deleteFile: { pt: "apagar", en: "delete" },
  transfers: { pt: "transferências", en: "transfers" },
  inProgress: { pt: "({n} em curso)", en: "({n} in progress)" },
  clearDone: { pt: "limpar concluídas", en: "clear finished" },
  appearance: { pt: "aparência", en: "appearance" },
  theme: { pt: "tema", en: "theme" },
  themeDark: { pt: "escuro", en: "dark" },
  themeLight: { pt: "claro", en: "light" },
  themeCustom: { pt: "personalizado", en: "custom" },
  accentColor: { pt: "cor principal", en: "accent color" },
  backgroundColor: { pt: "cor de fundo", en: "background color" },
  presets: { pt: "paletas rápidas", en: "quick palettes" },
  language: { pt: "idioma", en: "language" },
  allocation: { pt: "alocação de arquivos", en: "file placement" },
  placementPolicy: { pt: "política de alocação", en: "placement policy" },
  policyMostFree: { pt: "mais espaço livre", en: "most free space" },
  policyRoundRobin: { pt: "alternar contas (round-robin)", en: "rotate accounts (round-robin)" },
  policyAffinity: { pt: "afinidade de pasta", en: "folder affinity" },
  hintMostFree: {
    pt: "cada arquivo vai para a conta com mais espaço livre.",
    en: "each file goes to the account with the most free space.",
  },
  hintRoundRobin: {
    pt: "alterna entre as contas elegíveis, distribuindo os uploads.",
    en: "rotates between eligible accounts, spreading uploads out.",
  },
  hintAffinity: {
    pt: "prefere a conta onde a pasta do arquivo já mora; sem histórico, cai no mais livre.",
    en: "prefers the account where the file's folder already lives; falls back to the freest.",
  },
  reserveMb: { pt: "reserva por conta (MB)", en: "reserve per account (MB)" },
  reserveHint: {
    pt: "espaço que o pool nunca ocupa numa conta, para metadados e folga.",
    en: "space the pool never uses on an account, for metadata and headroom.",
  },
  save: { pt: "salvar", en: "save" },
  saving: { pt: "salvando…", en: "saving…" },
  saved: { pt: "salvo", en: "saved" },
  updates: { pt: "atualizações", en: "updates" },
  version: { pt: "versão", en: "version" },
  autoUpdate: { pt: "atualizar automaticamente", en: "update automatically" },
  autoUpdateHint: {
    pt: "verifica e baixa novas versões sozinho; aplicar e reiniciar é com você.",
    en: "checks and downloads new versions by itself; you decide when to apply and restart.",
  },
  checkNow: { pt: "verificar agora", en: "check now" },
  checking: { pt: "verificando…", en: "checking…" },
  updateAvailable: { pt: "versão {v} disponível", en: "version {v} available" },
  updateStaged: { pt: "versão {v} baixada, pronta para aplicar", en: "version {v} downloaded, ready to apply" },
  upToDate: { pt: "você está na última versão", en: "you are on the latest version" },
  noRelease: { pt: "nenhum release publicado ainda", en: "no release published yet" },
  applyRestart: { pt: "aplicar e reiniciar", en: "apply and restart" },
  applying: { pt: "aplicando…", en: "applying…" },
  restarting: {
    pt: "atualização aplicada. o daemon está reiniciando — recarregue esta página em alguns segundos.",
    en: "update applied. the daemon is restarting — reload this page in a few seconds.",
  },
  releaseNotes: { pt: "notas do release", en: "release notes" },
  bugTitle: { pt: "título", en: "title" },
  bugDescribe: { pt: "descreva o problema", en: "describe the problem" },
  describeHint: {
    pt: "o que você fez, o que esperava e o que aconteceu.",
    en: "what you did, what you expected and what happened.",
  },
  diagnostics: { pt: "diagnóstico (vai junto na issue)", en: "diagnostics (goes with the issue)" },
  copyDiagnostics: { pt: "copiar diagnóstico", en: "copy diagnostics" },
  copied: { pt: "copiado", en: "copied" },
  openIssue: { pt: "abrir issue no GitHub", en: "open issue on GitHub" },
  issueNeedsRepo: {
    pt: "repositório do GitHub não configurado no daemon",
    en: "no GitHub repository configured in the daemon",
  },
  refresh: { pt: "atualizar", en: "refresh" },
  newBtn: { pt: "Novo", en: "New" },
  newFolder: { pt: "Nova pasta", en: "New folder" },
  uploadFile: { pt: "Upload de arquivo", en: "File upload" },
  uploadFolder: { pt: "Upload de pasta", en: "Folder upload" },
  myDrive: { pt: "Meu Drive", en: "My Drive" },
  recent: { pt: "Recentes", en: "Recent" },
  storageNav: { pt: "Armazenamento", en: "Storage" },
  navSettings: { pt: "Configurações", en: "Settings" },
  navBug: { pt: "Reportar bug", en: "Report a bug" },
  nameCol: { pt: "Nome", en: "Name" },
  ownerCol: { pt: "Conta", en: "Account" },
  modifiedCol: { pt: "Modificado em", en: "Modified" },
  sizeCol: { pt: "Tamanho", en: "Size" },
  actionsCol: { pt: "Ações", en: "Actions" },
  viewGrid: { pt: "grade", en: "grid" },
  viewList: { pt: "lista", en: "list" },
  filterAccount: { pt: "filtrar por conta", en: "filter by account" },
  allAccounts: { pt: "todas as contas", en: "all accounts" },
  folderNamePrompt: { pt: "nome da pasta", en: "folder name" },
  copyPath: { pt: "copiar caminho", en: "copy path" },
  pathCopied: { pt: "caminho copiado", en: "path copied" },
  dropToUpload: { pt: "solte para enviar", en: "drop to upload" },
  emptyDrive: {
    pt: "seu pool está vazio — arraste arquivos aqui ou use o botão Novo",
    en: "your pool is empty — drag files here or use the New button",
  },
  recentEmpty: { pt: "nada enviado ainda", en: "nothing uploaded yet" },
  connectFirst: { pt: "conecte uma conta para começar", en: "connect an account to get started" },
  filesOnAccount: { pt: "{n} arquivo(s) · {size}", en: "{n} file(s) · {size}" },
  storageTotal: { pt: "capacidade do pool", en: "pool capacity" },
  openItem: { pt: "abrir", en: "open" },
  sync: { pt: "sincronizar", en: "sync" },
  syncing: { pt: "sincronizando…", en: "syncing…" },
  syncImported: { pt: "{n} importados", en: "{n} imported" },
  syncUpdated: { pt: "{n} atualizados", en: "{n} updated" },
  syncRemoved: { pt: "{n} removidos", en: "{n} removed" },
  syncHint: {
    pt: "importa o que já existia nos Drives conectados",
    en: "imports what already lived in the connected Drives",
  },
} satisfies Record<string, Record<Lang, string>>;

export type StringKey = keyof typeof STRINGS;

export function translate(
  lang: Lang,
  key: StringKey,
  vars?: Record<string, string | number>,
): string {
  let s: string = STRINGS[key][lang];
  if (vars) {
    for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
  }
  return s;
}

export const LangContext = createContext<Lang>("pt");

export function useLang(): Lang {
  return useContext(LangContext);
}

export function useT(): (key: StringKey, vars?: Record<string, string | number>) => string {
  const lang = useContext(LangContext);
  return useCallback(
    (key: StringKey, vars?: Record<string, string | number>) => translate(lang, key, vars),
    [lang],
  );
}
