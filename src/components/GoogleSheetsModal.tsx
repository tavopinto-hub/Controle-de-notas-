import React, { useState, useEffect } from 'react';
import {
  FileSpreadsheet,
  X,
  ExternalLink,
  Download,
  Upload,
  CheckCircle2,
  AlertCircle,
  Sparkles,
  Layers,
  ShieldCheck,
  Copy,
  FileDown,
  AlertTriangle
} from 'lucide-react';
import { CommissionRecord, GoogleSheetSettings } from '../types';
import { googleSignIn } from '../lib/googleAuth';
import {
  copyDataToClipboardForSheets,
  copyRowsOnlyToClipboardForSheets,
  downloadGoogleSheetsCsv,
  APPS_SCRIPT_TWO_WAY_CODE
} from '../lib/exportUtils';

interface GoogleSheetsModalProps {
  isOpen: boolean;
  onClose: () => void;
  records: CommissionRecord[];
  sheetSettings: GoogleSheetSettings;
  onSaveSettings: (settings: GoogleSheetSettings) => void;
  onSyncToSheets: (recordsToSync?: CommissionRecord[], isUserInitiated?: boolean, settingsOverride?: GoogleSheetSettings) => Promise<boolean>;
  onImportFromSheets: (options?: { silent?: boolean; settingsOverride?: GoogleSheetSettings }) => Promise<void>;
  isSyncing: boolean;
}

export const GoogleSheetsModal: React.FC<GoogleSheetsModalProps> = ({
  isOpen,
  onClose,
  records,
  sheetSettings,
  onSaveSettings,
  onSyncToSheets,
  onImportFromSheets,
  isSyncing,
}) => {
  const [sheetUrl, setSheetUrl] = useState(sheetSettings.spreadsheetUrl);
  const [sheetName, setSheetName] = useState(sheetSettings.sheetName || 'Página1');
  const [webAppUrl, setWebAppUrl] = useState(sheetSettings.webAppUrl || '');
  const [autoSync, setAutoSync] = useState(sheetSettings.autoSyncOnUpload);
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [isAuthorizing, setIsAuthorizing] = useState(false);
  const [showOverwriteConfirm, setShowOverwriteConfirm] = useState(false);

  // Keep form fields synced with live Firestore settings across iPhone, iPad, and PC
  useEffect(() => {
    setSheetUrl(sheetSettings.spreadsheetUrl);
    setSheetName(sheetSettings.sheetName || 'Página1');
    setWebAppUrl(sheetSettings.webAppUrl || '');
    setAutoSync(sheetSettings.autoSyncOnUpload);
  }, [sheetSettings.spreadsheetUrl, sheetSettings.sheetName, sheetSettings.webAppUrl, sheetSettings.autoSyncOnUpload]);

  if (!isOpen) return null;

  const extractSpreadsheetId = (url: string) => {
    const match = url.match(/\/d\/([a-zA-Z0-9-_]+)/);
    return match ? match[1] : sheetSettings.spreadsheetId;
  };

  const currentSpreadsheetId = extractSpreadsheetId(sheetUrl);

  const buildUpdatedSettings = (extra?: Partial<GoogleSheetSettings>): GoogleSheetSettings => ({
    ...sheetSettings,
    spreadsheetUrl: sheetUrl.trim(),
    spreadsheetId: extractSpreadsheetId(sheetUrl),
    sheetName: sheetName.trim() || 'Página1',
    webAppUrl: webAppUrl.trim(),
    autoSyncOnUpload: autoSync,
    isConnected: true,
    ...extra
  });

  const handleGoogleConnect = async () => {
    setIsAuthorizing(true);
    setStatusMsg(null);
    try {
      const { user, accessToken } = await googleSignIn();
      const newSettings = buildUpdatedSettings({
        accessToken,
        lastSyncedAt: new Date().toISOString()
      });
      onSaveSettings(newSettings);

      setStatusMsg({
        type: 'success',
        text: `Conta Google autorizada (${user.email || 'conectada'})! Sincronizando 2 vias agora...`
      });

      await onImportFromSheets({ silent: true, settingsOverride: newSettings });
      await onSyncToSheets(undefined, true, newSettings);
    } catch (err: any) {
      console.error('Erro ao conectar Google:', err);
      setStatusMsg({
        type: 'error',
        text: err?.message || 'Falha ao autorizar conta Google.'
      });
    } finally {
      setIsAuthorizing(false);
    }
  };

  const handleSave = async () => {
    const updated = buildUpdatedSettings();
    onSaveSettings(updated);
    setStatusMsg({
      type: 'success',
      text: 'Configurações salvas na nuvem para todos os dispositivos (iPhone, iPad e PC)!',
    });

    if (updated.webAppUrl || updated.accessToken) {
      await onImportFromSheets({ silent: true, settingsOverride: updated });
    }
  };

  const executeConfirmedSync = async () => {
    setShowOverwriteConfirm(false);
    try {
      setStatusMsg(null);
      const updated = buildUpdatedSettings();
      onSaveSettings(updated);
      const ok = await onSyncToSheets(undefined, true, updated);
      if (ok) {
        setStatusMsg({
          type: 'success',
          text: `Sincronização concluída no Google Sheets! ${records.length} linha(s) gravada(s).`,
        });
      }
    } catch (err: any) {
      setStatusMsg({
        type: 'error',
        text: err?.message || 'Erro ao sincronizar com o Google Sheets.',
      });
    }
  };

  const handleImportNow = async () => {
    try {
      setStatusMsg(null);
      const updated = buildUpdatedSettings();
      onSaveSettings(updated);
      await onImportFromSheets({ silent: false, settingsOverride: updated });
      setStatusMsg({
        type: 'success',
        text: 'Leitura do Google Sheets concluída! Novas linhas ou alterações da planilha já estão no app e sincronizadas na nuvem.',
      });
    } catch (err: any) {
      setStatusMsg({
        type: 'error',
        text: err?.message || 'Erro ao ler dados da planilha do Google Sheets.',
      });
    }
  };

  const handleCopyToClipboard = async () => {
    const success = await copyDataToClipboardForSheets(records);
    if (success) {
      setStatusMsg({
        type: 'success',
        text: `✅ ${records.length} REGISTROS COPIADOS!\n\nAbra sua planilha, clique na célula A1 e pressione Ctrl+V (ou Cmd+V) para substituir sem duplicatas.`
      });
    } else {
      setStatusMsg({
        type: 'error',
        text: 'Não foi possível copiar automaticamente. Tente utilizar o botão de baixar CSV.'
      });
    }
  };

  const handleCopyRowsOnly = async () => {
    const success = await copyRowsOnlyToClipboardForSheets(records);
    if (success) {
      setStatusMsg({
        type: 'success',
        text: `✅ ${records.length} LINHAS COPIADAS (SEM CABEÇALHO)! Ideal para colar ao final da planilha.`
      });
    } else {
      setStatusMsg({
        type: 'error',
        text: 'Não foi possível copiar automaticamente. Tente utilizar o botão de baixar CSV.'
      });
    }
  };

  const handleDownloadCsvFile = () => {
    downloadGoogleSheetsCsv(records);
    setStatusMsg({
      type: 'success',
      text: `📥 Arquivo 'Comissoes_MMB_Sports_GoogleSheets.csv' baixado! Importe em Arquivo -> Importar -> Substituir aba atual.`
    });
  };

  const columnsMap = [
    { col: 'A', name: 'DATA', example: '15/08/2026 (Vencimento)' },
    { col: 'B', name: 'VALOR MMB', example: 'R$ 15.000,00' },
    { col: 'C', name: 'Clube', example: 'CR Flamengo' },
    { col: 'D', name: 'Atleta', example: 'Gabriel Barbosa' },
    { col: 'E', name: 'Tipo de contrato', example: 'Intermediação Comercial' },
    { col: 'F', name: 'NF', example: 'NF-00123 / Não emitida' },
    { col: 'G', name: 'Parcelas', example: '1/3, 2/3' },
    { col: 'H', name: 'Pagamento', example: '20/08/2026 / Pendente' },
    { col: 'I', name: 'PAGO OU NÃO', example: 'SIM (PAGO) / NÃO' },
    { col: 'J', name: 'Data do contrato', example: '10/08/2026' },
    { col: 'K', name: 'OBS', example: 'Observações' },
    { col: 'L', name: 'ID_APP', example: 'Identificador único (evita duplicatas)' },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-zinc-900/80 backdrop-blur-xs">
      <div className="bg-white max-w-2xl w-full border-3 sm:border-4 border-zinc-900 shadow-[6px_6px_0px_0px_rgba(0,0,0,1)] sm:shadow-[8px_8px_0px_0px_rgba(0,0,0,1)] overflow-hidden max-h-[92vh] flex flex-col">
        {/* Header */}
        <div className="bg-zinc-900 text-white p-3.5 sm:p-5 flex items-center justify-between border-b-4 border-zinc-900">
          <div className="flex items-center space-x-3">
            <div className="p-2 bg-emerald-400 text-zinc-950 border-2 border-zinc-900">
              <FileSpreadsheet className="w-5 h-5 text-zinc-950" />
            </div>
            <div>
              <div className="flex items-center space-x-2">
                <h3 className="text-base font-black uppercase tracking-tight">Integração Google Sheets (2 Vias)</h3>
                <span className="bg-emerald-400 text-zinc-950 text-[10px] font-black uppercase px-2 py-0.5 border border-zinc-900">
                  Tempo Real
                </span>
              </div>
              <p className="text-xs font-bold text-zinc-400 uppercase tracking-wider">
                App ↔ Planilha ↔ iPhone ↔ iPad sincronizados
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 border-2 border-white hover:bg-zinc-800 text-white transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content Body */}
        <div className="p-5 sm:p-6 overflow-y-auto space-y-5 text-zinc-900 text-xs font-medium">

          {/* Google Account OAuth Connection Banner */}
          <div className="bg-amber-100/80 p-4 border-3 border-zinc-900 shadow-[3px_3px_0px_0px_rgba(0,0,0,1)] space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center space-x-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-700" />
                  <span className="font-black uppercase tracking-wider text-xs text-zinc-900">
                    Conexão Oficial Google Sheets (Com Permissão)
                  </span>
                </div>
                <p className="text-[11px] font-bold text-zinc-700">
                  Conecte sua conta Google para ler e atualizar sua planilha diretamente, ou cole a URL do Apps Script abaixo para sincronização automática sem login no iPhone e iPad.
                </p>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-1">
              <button
                type="button"
                onClick={handleGoogleConnect}
                disabled={isAuthorizing || isSyncing}
                className="inline-flex items-center justify-center space-x-2.5 px-4 py-2.5 bg-white hover:bg-zinc-50 text-zinc-900 font-bold text-xs border border-zinc-400 rounded shadow-xs active:translate-x-0.5 active:translate-y-0.5 transition disabled:opacity-50 cursor-pointer"
              >
                <svg className="w-4 h-4" viewBox="0 0 48 48">
                  <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                  <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                  <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                  <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                </svg>
                <span>{isAuthorizing ? 'Conectando...' : 'Sign in with Google'}</span>
              </button>

              {sheetSettings.accessToken ? (
                <div className="inline-flex items-center space-x-1.5 bg-emerald-200 border border-zinc-900 px-3 py-1.5 text-[11px] font-black uppercase text-emerald-950">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-800" />
                  <span>Google API Ativa neste Aparelho</span>
                </div>
              ) : webAppUrl.trim() ? (
                <div className="inline-flex items-center space-x-1.5 bg-emerald-200 border border-zinc-900 px-3 py-1.5 text-[11px] font-black uppercase text-emerald-950">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-800" />
                  <span>Apps Script Ativo (Todos Aparelhos)</span>
                </div>
              ) : (
                <div className="inline-flex items-center space-x-1.5 bg-amber-200 border border-zinc-900 px-3 py-1.5 text-[11px] font-bold uppercase text-amber-950">
                  <AlertCircle className="w-3.5 h-3.5 text-amber-900" />
                  <span>Conecte Google ou Apps Script</span>
                </div>
              )}
            </div>
          </div>

          {/* WebApp URL Input (2-Way Automatic Sync across iPhone, iPad, Desktop) */}
          <div className="space-y-2 border-3 border-zinc-900 p-4 bg-emerald-50/70 shadow-[3px_3px_0px_0px_rgba(0,0,0,1)]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="block font-black text-zinc-900 uppercase tracking-widest text-xs">
                URL do Apps Script 2-Vias (Recomendado p/ iPhone + iPad)
              </label>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(APPS_SCRIPT_TWO_WAY_CODE);
                  setStatusMsg({
                    type: 'success',
                    text: 'Código 2-Vias do Google Apps Script copiado! Cole em Extensões > Apps Script na sua planilha e clique em Implantar > Nova implantação.'
                  });
                }}
                className="px-2.5 py-1 bg-amber-400 hover:bg-amber-300 text-zinc-950 font-black text-[10px] uppercase border-2 border-zinc-900 shadow-[1px_1px_0px_0px_rgba(0,0,0,1)] active:translate-x-0.5 active:translate-y-0.5 cursor-pointer"
              >
                Copiar Código 2-Vias do Apps Script
              </button>
            </div>

            <input
              type="text"
              value={webAppUrl}
              onChange={(e) => setWebAppUrl(e.target.value)}
              placeholder="https://script.google.com/macros/s/.../exec"
              className="w-full px-3.5 py-2.5 bg-white border-2 border-zinc-900 text-xs font-bold text-zinc-900 font-mono focus:bg-amber-50 focus:outline-none"
            />

            <div className="text-[11px] font-bold text-zinc-700 space-y-1">
              <p className="text-zinc-900 uppercase">Por que usar o link Apps Script acima? Ele sincroniza os 2 lados automaticamente no iPhone e iPad sem pedir login:</p>
              <ol className="list-decimal list-inside space-y-0.5 font-normal text-zinc-700">
                <li>Na planilha, clique em <strong className="font-black text-zinc-900">Extensões &gt; Apps Script</strong>, apague tudo e cole o código copiado acima.</li>
                <li>Clique em <strong className="font-black text-zinc-900">Implantar &gt; Nova implantação &gt; App da Web</strong>.</li>
                <li>Executar como: <strong className="font-black text-zinc-900">Eu</strong> | Quem pode acessar: <strong className="font-black text-zinc-900">Qualquer pessoa</strong>.</li>
                <li>Cole a URL gerada no campo acima e clique em <strong className="font-black text-zinc-900">Salvar Configurações</strong> (ela será sincronizada automaticamente para o seu iPad!).</li>
              </ol>
            </div>
          </div>

          {/* Spreadsheet Link & Tab Input */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2 space-y-1">
              <div className="flex items-center justify-between">
                <label className="block font-black text-zinc-900 uppercase tracking-widest text-xs">
                  Link da Planilha Google Sheets
                </label>
                <a
                  href={sheetUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center space-x-1 text-emerald-700 font-black hover:underline uppercase text-[11px]"
                >
                  <span>Abrir Planilha</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
              <input
                type="text"
                value={sheetUrl}
                onChange={(e) => setSheetUrl(e.target.value)}
                placeholder="https://docs.google.com/spreadsheets/d/.../edit"
                className="w-full px-3 py-2 border-2 border-zinc-900 text-xs font-bold text-zinc-900 font-mono focus:bg-amber-50 focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label className="block font-black text-zinc-900 uppercase tracking-widest text-xs">
                Nome da Aba
              </label>
              <input
                type="text"
                value={sheetName}
                onChange={(e) => setSheetName(e.target.value)}
                placeholder="Página1"
                className="w-full px-3 py-2 border-2 border-zinc-900 text-xs font-bold text-zinc-900 focus:bg-amber-50 focus:outline-none"
              />
            </div>
          </div>
          <div className="flex items-center justify-between text-[11px] font-mono text-zinc-500 -mt-3">
            <span>ID Extraído: <strong className="text-zinc-900">{currentSpreadsheetId}</strong></span>
            <span>Registros no App: <strong className="text-zinc-900">{records.length}</strong></span>
          </div>

          {/* Toggle Auto Sync */}
          <div className="bg-zinc-50 p-3.5 border-2 border-zinc-900">
            <label className="flex items-start space-x-3 cursor-pointer">
              <input
                type="checkbox"
                checked={autoSync}
                onChange={(e) => setAutoSync(e.target.checked)}
                className="mt-0.5 accent-zinc-900 w-4 h-4 border-2 border-zinc-900"
              />
              <div>
                <span className="text-xs font-black uppercase tracking-wider text-zinc-900">
                  Sincronização Bidirecional Automática em Tempo Real
                </span>
                <p className="text-[11px] font-bold text-zinc-600 mt-0.5">
                  Sempre que você incluir, editar ou pagar no App, envia para a planilha. E o que for preenchido na planilha é puxado para o App automaticamente.
                </p>
              </div>
            </label>
          </div>

          {/* Explicit Confirmation Dialog before overwriting Google Sheets */}
          {showOverwriteConfirm && (
            <div className="p-4 bg-amber-100 border-3 border-zinc-900 shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] space-y-3">
              <div className="flex items-center space-x-2 text-zinc-950">
                <AlertTriangle className="w-5 h-5 text-amber-700 flex-shrink-0" />
                <span className="font-black uppercase text-xs">
                  Confirmar Atualização da Planilha Google Sheets?
                </span>
              </div>
              <p className="text-[11px] font-bold text-zinc-800">
                Isso irá atualizar a aba <strong>"{sheetName || 'Página1'}"</strong> da sua planilha Google Sheets com os <strong>{records.length}</strong> registros atuais do aplicativo (mantendo o cabeçalho na linha 1).
              </p>
              <div className="flex items-center justify-end space-x-2">
                <button
                  type="button"
                  onClick={() => setShowOverwriteConfirm(false)}
                  className="px-3 py-1.5 bg-white border-2 border-zinc-900 font-black uppercase text-[11px] hover:bg-zinc-100 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={executeConfirmedSync}
                  className="px-4 py-1.5 bg-emerald-400 border-2 border-zinc-900 font-black uppercase text-[11px] hover:bg-emerald-300 shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] cursor-pointer"
                >
                  Confirmar Envio ({records.length})
                </button>
              </div>
            </div>
          )}

          {/* Actions: Sync / Import */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <button
              type="button"
              onClick={() => setShowOverwriteConfirm(true)}
              disabled={isSyncing}
              className="inline-flex items-center justify-center space-x-2 p-3 bg-emerald-400 hover:bg-emerald-300 border-2 border-zinc-900 text-zinc-950 font-black uppercase tracking-wider text-xs shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] transition disabled:opacity-50 cursor-pointer"
            >
              <Upload className="w-4 h-4 text-zinc-950" />
              <span>{isSyncing ? 'Sincronizando...' : 'Enviar App → Planilha'}</span>
            </button>

            <button
              type="button"
              onClick={handleImportNow}
              disabled={isSyncing}
              className="inline-flex items-center justify-center space-x-2 p-3 bg-amber-300 hover:bg-amber-200 border-2 border-zinc-900 text-zinc-950 font-black uppercase tracking-wider text-xs shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] transition disabled:opacity-50 cursor-pointer"
            >
              <Download className="w-4 h-4 text-zinc-950" />
              <span>{isSyncing ? 'Lendo...' : 'Puxar Planilha → App'}</span>
            </button>
          </div>

          {/* Quick Instant Transfer Section (Copy / CSV Fallback) */}
          <div className="bg-zinc-50 border-2 border-zinc-900 p-3.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-black uppercase tracking-wider text-[11px] text-zinc-900 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-emerald-600" />
                Transferência Manual Rápida (Cópia / CSV)
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <button
                type="button"
                onClick={handleCopyToClipboard}
                className="inline-flex items-center justify-center space-x-1.5 p-2 bg-white hover:bg-zinc-100 border-2 border-zinc-900 text-zinc-900 font-black text-[11px] uppercase cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Copiar Tudo (A1)</span>
              </button>
              <button
                type="button"
                onClick={handleCopyRowsOnly}
                className="inline-flex items-center justify-center space-x-1.5 p-2 bg-white hover:bg-zinc-100 border-2 border-zinc-900 text-zinc-900 font-black text-[11px] uppercase cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Só Linhas</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadCsvFile}
                className="inline-flex items-center justify-center space-x-1.5 p-2 bg-white hover:bg-zinc-100 border-2 border-zinc-900 text-zinc-900 font-black text-[11px] uppercase cursor-pointer"
              >
                <FileDown className="w-3.5 h-3.5" />
                <span>Baixar CSV</span>
              </button>
            </div>
          </div>

          {/* Status Message */}
          {statusMsg && (
            <div
              className={`p-3.5 border-2 border-zinc-900 font-black uppercase text-xs flex items-center space-x-2 shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] ${
                statusMsg.type === 'success'
                  ? 'bg-emerald-400 text-zinc-950'
                  : 'bg-rose-400 text-zinc-950'
              }`}
            >
              {statusMsg.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 flex-shrink-0" />
              )}
              <span className="whitespace-pre-line">{statusMsg.text}</span>
            </div>
          )}

          {/* Column Mapping Table */}
          <div className="space-y-2 pt-1">
            <div className="flex items-center space-x-2">
              <Layers className="w-4 h-4 text-zinc-900" />
              <h4 className="font-black uppercase tracking-wider text-xs text-zinc-900">
                Colunas Mapeadas (2 Vias)
              </h4>
            </div>
            <div className="border-2 border-zinc-900 overflow-hidden max-h-40 overflow-y-auto">
              <table className="w-full text-left font-mono text-[11px]">
                <thead className="bg-zinc-900 text-white font-black uppercase sticky top-0">
                  <tr>
                    <th className="p-2 border-r border-zinc-700 w-12 text-center">Coluna</th>
                    <th className="p-2 border-r border-zinc-700">Campo no App</th>
                    <th className="p-2">Exemplo</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-300 bg-white">
                  {columnsMap.map((colItem) => (
                    <tr key={colItem.col} className="hover:bg-zinc-100">
                      <td className="p-2 border-r border-zinc-200 font-black text-center bg-amber-100 text-zinc-900">
                        {colItem.col}
                      </td>
                      <td className="p-2 border-r border-zinc-200 font-bold text-zinc-900">
                        {colItem.name}
                      </td>
                      <td className="p-2 text-zinc-500 font-sans">{colItem.example}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="bg-zinc-100 p-4 border-t-4 border-zinc-900 flex items-center justify-between">
          <div className="flex items-center space-x-2 text-[11px] font-bold text-zinc-600 uppercase">
            <Sparkles className="w-4 h-4 text-emerald-600" />
            <span>Márcio Bittencourt Sports</span>
          </div>
          <div className="flex space-x-2">
            <button
              onClick={onClose}
              className="px-4 py-2 border-2 border-zinc-900 text-zinc-900 font-black uppercase text-xs tracking-wider hover:bg-zinc-200 transition cursor-pointer"
            >
              Fechar
            </button>
            <button
              onClick={handleSave}
              className="px-5 py-2 bg-zinc-900 text-white font-black uppercase text-xs tracking-wider border-2 border-zinc-900 shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] hover:bg-zinc-800 transition cursor-pointer"
            >
              Salvar e Sincronizar
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
