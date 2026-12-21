// language: TypeScript, file: web/src/i18n.ts
import { createContext, useCallback, useContext } from "react";

export type Lang = "pt" | "en";

const STRINGS = {
  files: { pt: "arquivos", en: "files" },
  settings: { pt: "configurações", en: "settings" },
  bugTab: { pt: "reportar bug", en: "report a bug" },
  searchPlaceholder: {
    pt: "buscar: *.txt, type:pdf, size:>10mb, after:2025…",
    en: "search: *.txt, type:pdf, size:>10mb, after:2025…",
  },
  searchHint: {
    pt: "glob *.txt · type:pdf,image · ext:pdf,txt · size:>10mb · after:2025 · before:2025-06 · account:gmail · in:/pasta · \"frase\" · -excluir",
    en: "glob *.txt · type:pdf,image · ext:pdf,txt · size:>10mb · after:2025 · before:2025-06 · account:gmail · in:/folder · \"phrase\" · -exclude",
  },
  searchClear: { pt: "limpar busca", en: "clear search" },
  searchShortcut: { pt: "atalho: / ou Ctrl+K", en: "shortcut: / or Ctrl+K" },
  connectAccount: { pt: "conectar conta", en: "connect account" },
  connectHelpTitle: { pt: "conectar conta do Google", en: "connect a Google account" },
  connectHelpBody: {
    pt: "vai abrir a tela do Google. é normal ela avisar que o app não foi verificado: o drive-pool usa o escopo restrito do Drive e todo app externo sem verificação oficial mostra esse aviso. clique em Avançado → Acessar drive-pool (não seguro) e marque a caixa do Google Drive.",
    en: "this opens Google's consent screen. it's normal for it to warn the app is unverified: drive-pool uses the restricted Drive scope and every unverified external app shows that warning. click Advanced → Go to drive-pool (unsafe) and tick the Google Drive box.",
  },
  connectHelpWhy: {
    pt: "por que não dá para fazer sumir: remover o aviso exigiria a verificação do Google (domínio, política de privacidade, vídeo e avaliação de segurança CASA, paga) ou uma conta Workspace com público interno. ele aparece uma vez por conta e não volta depois que você autoriza.",
    en: "why it can't be silenced: removing it would require Google verification (domain, privacy policy, demo video and the paid CASA security assessment) or a Workspace account with an internal audience. it shows once per account and doesn't come back after you authorize.",
  },
  connectHelpContinue: { pt: "continuar no Google", en: "continue to Google" },
  cancel: { pt: "cancelar", en: "cancel" },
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
  copyReport: { pt: "copiar relatório", en: "copy report" },
  reportCopied: { pt: "relatório copiado", en: "report copied" },
  issuePrivateHint: {
    pt: "repositório privado: se o GitHub mostrar 404, entre numa conta com acesso a ele (ou cole o relatório copiado numa issue que você abrir manualmente).",
    en: "private repository: if GitHub shows 404, sign in with an account that has access (or paste the copied report into an issue you open yourself).",
  },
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

  // trash
  trashNav: { pt: "Lixeira", en: "Trash" },
  trashEmpty: { pt: "a lixeira está vazia", en: "the trash is empty" },
  trashEmptyHint: {
    pt: "arquivos apagados ficam aqui antes de sumir de vez do Google Drive.",
    en: "deleted files land here before they are gone for good from Google Drive.",
  },
  restore: { pt: "restaurar", en: "restore" },
  restoreDone: { pt: "restaurado: {path}", en: "restored: {path}" },
  restoreRenamed: {
    pt: "restaurado como {path} — o caminho original estava ocupado",
    en: "restored as {path} — the original path was taken",
  },
  purge: { pt: "excluir de vez", en: "delete forever" },
  purgeConfirm: {
    pt: "excluir de vez do Google Drive e do pool?\n\n{path}\n\nisso não tem volta.",
    en: "delete forever from Google Drive and the pool?\n\n{path}\n\nthis cannot be undone.",
  },
  emptyTrash: { pt: "esvaziar lixeira", en: "empty trash" },
  emptyTrashConfirm: {
    pt: "esvaziar a lixeira de vez?\n\n{n} arquivo(s), {size} — apaga do Google Drive também e não tem volta.",
    en: "empty the trash for good?\n\n{n} file(s), {size} — also deletes from Google Drive and cannot be undone.",
  },
  emptyTrashDone: {
    pt: "{n} excluído(s) de vez · {failed} falha(s)",
    en: "{n} permanently deleted · {failed} failed",
  },
  trashSourcePool: { pt: "apagado no pool", en: "deleted in pool" },
  trashSourceDrive: { pt: "apagado no Drive", en: "deleted in Drive" },
  trashSourceVersion: { pt: "versão antiga", en: "old version" },
  deletedCol: { pt: "Apagado em", en: "Deleted" },
  sourceCol: { pt: "Origem", en: "Source" },
  trashSummary: { pt: "{n} arquivo(s) · {size} na lixeira", en: "{n} file(s) · {size} in trash" },

  // storage / largest files
  largestFiles: { pt: "maiores arquivos", en: "largest files" },
  largestHint: {
    pt: "os arquivos que mais ocupam espaço no índice do pool",
    en: "the files taking up the most space in the pool index",
  },
  allOption: { pt: "Todos", en: "All" },
  noFilesIndexed: { pt: "nenhum arquivo no índice ainda", en: "no files indexed yet" },
  loading: { pt: "carregando…", en: "loading…" },
  rankCol: { pt: "#", en: "#" },
  shareOfLargest: { pt: "peso", en: "share" },

  // rename / move / folders
  rename: { pt: "renomear / mover", en: "rename / move" },
  renamePrompt: {
    pt: "novo caminho para o arquivo (ou só o novo nome):",
    en: "new path for the file (or just the new name):",
  },
  renameDone: { pt: "movido para {path}", en: "moved to {path}" },
  folderRename: { pt: "renomear pasta", en: "rename folder" },
  folderRenamePrompt: { pt: "novo caminho da pasta:", en: "new folder path:" },
  folderDelete: { pt: "excluir pasta", en: "delete folder" },
  folderDeleteConfirm: { pt: "excluir a pasta vazia?\n\n{path}", en: "delete the empty folder?\n\n{path}" },
  folderRenameDone: { pt: "pasta movida para {path}", en: "folder moved to {path}" },
  openFolder: { pt: "abrir", en: "open" },

  // customization
  layout: { pt: "layout e tipografia", en: "layout & typography" },
  density: { pt: "densidade", en: "density" },
  densityCompact: { pt: "compacta", en: "compact" },
  densityCozy: { pt: "confortável", en: "cozy" },
  densityComfortable: { pt: "espaçosa", en: "comfortable" },
  cornerRadius: { pt: "arredondamento dos cantos", en: "corner radius" },
  fontSize: { pt: "tamanho da fonte", en: "font size" },
  fontFamily: { pt: "família da fonte", en: "font family" },
  fontSystem: { pt: "sistema", en: "system" },
  fontMono: { pt: "monoespaçada", en: "monospace" },
  fontSerif: { pt: "serifada", en: "serif" },
  sidebarWidth: { pt: "largura da barra lateral", en: "sidebar width" },
  gridSize: { pt: "tamanho dos cards", en: "grid card size" },
  reduceMotion: { pt: "reduzir animações", en: "reduce motion" },
  panelColor: { pt: "cor dos painéis", en: "panel color" },
  textColor: { pt: "cor do texto", en: "text color" },
  palettes: { pt: "paletas prontas", en: "ready-made palettes" },
  resetAppearance: { pt: "restaurar padrão", en: "reset to defaults" },
  appearanceHint: {
    pt: "essas preferências ficam só neste navegador.",
    en: "these preferences stay in this browser only.",
  },
  px: { pt: "{n} px", en: "{n} px" },

  // preview / thumbnails
  preview: { pt: "visualizar", en: "preview" },
  openInBrowser: { pt: "abrir no navegador", en: "open in browser" },
  zoomIn: { pt: "ampliar", en: "zoom in" },
  zoomOut: { pt: "reduzir", en: "zoom out" },
  rotate: { pt: "girar", en: "rotate" },
  resetView: { pt: "redefinir zoom", en: "reset zoom" },
  previous: { pt: "anterior", en: "previous" },
  next: { pt: "próximo", en: "next" },
  close: { pt: "fechar", en: "close" },
  previewUnsupported: {
    pt: "sem prévia para este tipo de arquivo — baixe para abrir",
    en: "no preview for this file type — download to open it",
  },
  previewError: { pt: "não consegui carregar a prévia", en: "could not load the preview" },
  previewLoading: { pt: "carregando prévia…", en: "loading preview…" },
  previewTruncated: {
    pt: "prévia parcial — arquivo grande; baixe para ver tudo",
    en: "partial preview — large file; download to see it all",
  },
  previewPosition: { pt: "{i} de {n}", en: "{i} of {n}" },
  previewZoomHint: {
    pt: "arraste para mover · roda do mouse ou +/− para zoom · duplo clique alterna",
    en: "drag to pan · wheel or +/− to zoom · double-click toggles",
  },

  // file kinds
  kindImage: { pt: "imagens", en: "images" },
  kindVideo: { pt: "vídeos", en: "videos" },
  kindAudio: { pt: "áudios", en: "audio" },
  kindPdf: { pt: "PDF", en: "PDF" },
  kindDoc: { pt: "documentos", en: "documents" },
  kindSheet: { pt: "planilhas", en: "spreadsheets" },
  kindSlides: { pt: "apresentações", en: "presentations" },
  kindArchive: { pt: "compactados", en: "archives" },
  kindCode: { pt: "código", en: "code" },
  kindText: { pt: "texto", en: "text" },
  kindExe: { pt: "executáveis", en: "executables" },
  kindOther: { pt: "outros", en: "other" },

  // search filters
  filterKind: { pt: "tipo de arquivo", en: "file type" },
  allTypes: { pt: "todos os tipos", en: "all types" },
  filterSize: { pt: "tamanho", en: "size" },
  allSizes: { pt: "qualquer tamanho", en: "any size" },
  sizeSmall: { pt: "pequenos (< 1 MB)", en: "small (< 1 MB)" },
  sizeMedium: { pt: "médios (1–100 MB)", en: "medium (1–100 MB)" },
  sizeLarge: { pt: "grandes (> 100 MB)", en: "large (> 100 MB)" },
  sizeHuge: { pt: "enormes (≥ 1 GB)", en: "huge (≥ 1 GB)" },
  filterDate: { pt: "modificado", en: "modified" },
  allDates: { pt: "qualquer data", en: "any date" },
  dateToday: { pt: "hoje", en: "today" },
  date7d: { pt: "últimos 7 dias", en: "last 7 days" },
  date30d: { pt: "últimos 30 dias", en: "last 30 days" },
  date90d: { pt: "últimos 90 dias", en: "last 90 days" },
  dateYear: { pt: "este ano", en: "this year" },
  clearFilters: { pt: "limpar filtros", en: "clear filters" },
  sortBy: { pt: "ordenar por", en: "sort by" },
  sortRelevance: { pt: "relevância", en: "relevance" },
  sortName: { pt: "nome", en: "name" },
  sortDate: { pt: "modificado", en: "modified" },
  sortSize: { pt: "tamanho", en: "size" },
  sortDir: { pt: "inverter direção", en: "reverse direction" },
  loadMore: { pt: "mostrar mais ({n} restantes)", en: "show more ({n} remaining)" },
  showingResults: { pt: "{shown} de {total} resultado(s)", en: "{shown} of {total} result(s)" },
  filtersLabel: { pt: "filtros", en: "filters" },

  // duplicates
  duplicatesTitle: { pt: "arquivos duplicados", en: "duplicate files" },
  duplicatesHint: {
    pt: "arquivos com o mesmo conteúdo (sha256) em caminhos diferentes; o espaço desperdiçado é o que dá para liberar apagando as cópias.",
    en: "files with identical content (sha256) at different paths; the wasted space is what you free by deleting the copies.",
  },
  duplicatesNone: {
    pt: "nenhum duplicado encontrado entre os arquivos enviados pelo pool",
    en: "no duplicates found among files uploaded through the pool",
  },
  duplicatesWasted: {
    pt: "{groups} grupo(s) · {copies} cópia(s) extra · desperdiçados: {size}",
    en: "{groups} group(s) · {copies} extra copy(ies) · wasted: {size}",
  },
  duplicatesCount: { pt: "{n} cópia(s) · {size} cada", en: "{n} copy(ies) · {size} each" },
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
