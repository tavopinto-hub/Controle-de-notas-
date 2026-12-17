import React, { useState, useEffect } from 'react';
import {
  FileSpreadsheet,
  RefreshCw,
  ExternalLink,
  CheckCircle2,
  AlertCircle,
  Sparkles,
  ShieldCheck,
  Layers,
  Settings2,
  ListChecks,
  Users,
  Copy,
  FileDown,
  Download,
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

interface SyncViewProps {
  records: CommissionRecord[];
  sheetSettings: GoogleSheetSettings;
  onSaveSettings: (settings: GoogleSheetSettings) => void;
  onSyncToSheets: (recordsToSync?: CommissionRecord[], isUserInitiated?: boolean, settingsOverride?: GoogleSheetSettings) => Promise<boolean>;
  onImportFromSheets: (options?: { silent?: boolean; settingsOverride?: GoogleSheetSettings }) => Promise<void>;
  isSyncing: boolean;
  onDeduplicateRecords: () => void;
  onSeparateAtletas: () => void;
}

export const SyncView: React.FC<SyncViewProps> = ({
  records,
  sheetSettings,
  onSaveSettings,
  onSyncToSheets,
  onImportFromSheets,
  isSyncing,
  onDeduplicateRecords,
  onSeparateAtletas,
}) => {
  const [sheetUrl, setSheetUrl] = useState(sheetSettings.spreadsheetUrl);
  const [sheetName, setSheetName] = useState(sheetSettings.sheetName || 'Página1');
  const [webAppUrl, setWebAppUrl] = useState(sheetSettings.webAppUrl || '');
  const [autoSync, setAutoSync] = useState(sheetSettings.autoSyncOnUpload);
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [isAuthorizing, setIsAuthorizing] = useState(false);
  const [showOverwriteConfirm, setShowOverwriteConfirm] = useState(false);

  // Sync local inputs when remote Firestore settings update from iPhone/iPad
  useEffect(() => {
    setSheetUrl(sheetSettings.spreadsheetUrl);
    setSheetName(sheetSettings.sheetName || 'Página1');
    setWebAppUrl(sheetSettings.webAppUrl || '');
    setAutoSync(sheetSettings.autoSyncOnUpload);
  }, [sheetSettings.spreadsheetUrl, sheetSettings.sheetName, sheetSettings.webAppUrl, sheetSettings.autoSyncOnUpload]);

  const extractSpreadsheetId = (url: string) => {
    const match = url.match(/\/d\/([a-zA-Z0-9-_]+)/);
    return match ? match[1] : sheetSettings.spreadsheetId;
  };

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
        text: `Conta Google autorizada (${user.email || 'conectada'})! Sincronizando 2 vias...`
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

  const handleSaveConfig = async () => {
    const updated = buildUpdatedSettings();
    onSaveSettings(updated);
    setStatusMsg({
      type: 'success',
      text: 'Configurações salvas na nuvem! Seu iPhone, iPad e PC já estão com a mesma configuração.',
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
          text: `Sincronização concluída no Google Sheets! ${records.length} comissões gravadas.`,
        });
      }
    } catch (err: any) {
      setStatusMsg({
        type: 'error',
        text: err?.message || 'Erro ao sincronizar com o Google Sheets.',
      });
    }
  };

  const handleManualImport = async () => {
    try {
      setStatusMsg(null);
      const updated = buildUpdatedSettings();
      onSaveSettings(updated);
      await onImportFromSheets({ silent: false, settingsOverride: updated });
      setStatusMsg({
        type: 'success',
        text: 'Dados lidos da planilha e atualizados no aplicativo e na nuvem (iPhone + iPad)!',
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
        text: `✅ ${records.length} REGISTROS COPIADOS! Cole na célula A1 da planilha para substituir sem duplicatas.`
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
        text: `✅ ${records.length} LINHAS COPIADAS (SEM CABEÇALHO)!`
      });
    } else {
      setStatusMsg({
        type: 'error',
        text: 'Não foi possível copiar automaticamente.'
      });
    }
  };

  const handleDownloadCsvFile = () => {
    downloadGoogleSheetsCsv(records);
    setStatusMsg({
      type: 'success',
      text: `📥 Arquivo CSV baixado! Use Arquivo -> Importar -> Substituir aba atual no Google Sheets.`
    });
  };

  const columnsMapping = [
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
    { col: 'L', name: 'ID_APP', example: 'Chave única para sincronização 2 vias' },
  ];

  return (
    <div className="space-y-6">
      {/* Primary Connection Status Card */}
      <div className="bg-zinc-900 text-white p-6 sm:p-8 border-4 border-zinc-900 shadow-[6px_6px_0px_0px_rgba(0,0,0,1)]">
        <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-6">
          <div className="space-y-3 max-w-2xl">
            <div className="flex items-center space-x-2">
              <span className="w-3 h-3 bg-emerald-400 border border-zinc-900 rounded-full animate-pulse"></span>
              <span className="text-xs font-black text-emerald-400 tracking-widest uppercase">
                Sincronização Bidirecional (App ↔ Planilha ↔ iPhone/iPad)
              </span>
            </div>

            <h2 className="text-xl sm:text-2xl font-black uppercase tracking-tight text-white leading-tight flex items-center gap-2">
              <FileSpreadsheet className="w-6 h-6 text-emerald-400" />
              Central de Integração & Google Sheets
            </h2>

            <p className="text-xs sm:text-sm font-semibold text-zinc-300 leading-relaxed">
              Tudo que você registra ou paga no aplicativo (iPhone, iPad ou PC) sincroniza na nuvem em tempo real e alimenta a planilha do <strong className="text-emerald-400 font-black">Google Sheets</strong>. Tudo que você preenche direto na planilha também volta para o aplicativo automaticamente.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-2 text-xs font-bold text-zinc-300">
              <span className="px-2.5 py-1 bg-zinc-800 border border-zinc-700 font-mono text-[11px]">
                ID: {sheetSettings.spreadsheetId}
              </span>
              {sheetSettings.webAppUrl && (
                <span className="px-2.5 py-1 bg-emerald-900/60 border border-emerald-500 text-emerald-300 font-mono text-[11px]">
                  Apps Script 2-Vias Ativo
                </span>
              )}
              {sheetSettings.lastSyncedAt && (
                <span className="text-zinc-400">
                  Última sincronização: {new Date(sheetSettings.lastSyncedAt).toLocaleString('pt-BR')}
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-col sm:flex-row lg:flex-col gap-2.5 w-full lg:w-auto min-w-[260px]">
            <button
              onClick={() => setShowOverwriteConfirm(true)}
              disabled={isSyncing}
              className="inline-flex items-center justify-center space-x-2 px-5 py-3 bg-emerald-400 hover:bg-emerald-300 text-zinc-950 font-black uppercase text-xs tracking-wider border-2 border-zinc-900 shadow-[3px_3px_0px_0px_rgba(0,0,0,1)] transition active:translate-x-0.5 active:translate-y-0.5 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 text-zinc-950 ${isSyncing ? 'animate-spin' : ''}`} />
              <span>{isSyncing ? 'Sincronizando...' : 'Enviar App → Planilha'}</span>
            </button>

            <button
              onClick={handleManualImport}
              disabled={isSyncing}
              className="inline-flex items-center justify-center space-x-2 px-5 py-3 bg-amber-400 hover:bg-amber-300 text-zinc-950 font-black uppercase text-xs tracking-wider border-2 border-zinc-900 shadow-[3px_3px_0px_0px_rgba(0,0,0,1)] transition active:translate-x-0.5 active:translate-y-0.5 disabled:opacity-50 cursor-pointer"
            >
              <Download className="w-4 h-4 text-zinc-950" />
              <span>{isSyncing ? 'Lendo...' : 'Puxar Planilha → App'}</span>
            </button>

            <button
              onClick={handleCopyToClipboard}
              className="inline-flex items-center justify-center space-x-2 px-4 py-2.5 bg-white hover:bg-zinc-100 text-zinc-900 font-black uppercase text-xs tracking-wider border-2 border-zinc-900 shadow-[3px_3px_0px_0px_rgba(0,0,0,1)] transition cursor-pointer"
            >
              <Copy className="w-4 h-4 text-zinc-900 flex-shrink-0" />
              <span>Copiar Tabela (Ctrl+V em A1)</span>
            </button>

            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={handleCopyRowsOnly}
                className="inline-flex items-center justify-center space-x-1.5 px-3 py-2 bg-zinc-100 hover:bg-zinc-200 text-zinc-900 font-black uppercase text-[11px] border-2 border-zinc-900 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Só Linhas</span>
              </button>
              <button
                onClick={handleDownloadCsvFile}
                className="inline-flex items-center justify-center space-x-1.5 px-3 py-2 bg-zinc-100 hover:bg-zinc-200 text-zinc-900 font-black uppercase text-[11px] border-2 border-zinc-900 cursor-pointer"
              >
                <FileDown className="w-3.5 h-3.5" />
                <span>CSV</span>
              </button>
            </div>

            <a
              href={sheetSettings.spreadsheetUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center justify-center space-x-2 px-5 py-2.5 bg-zinc-800 hover:bg-zinc-700 text-white font-black uppercase text-xs tracking-wider border-2 border-zinc-900 transition"
            >
              <span>Abrir no Google Sheets</span>
              <ExternalLink className="w-4 h-4" />
            </a>
          </div>
        </div>

        {showOverwriteConfirm && (
          <div className="mt-5 p-4 bg-amber-100 text-zinc-950 border-3 border-zinc-900 shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] space-y-3">
            <div className="flex items-center space-x-2">
              <AlertTriangle className="w-5 h-5 text-amber-700 flex-shrink-0" />
              <span className="font-black uppercase text-xs">
                Confirmar Atualização da Planilha Google Sheets?
              </span>
            </div>
            <p className="text-xs font-bold text-zinc-800">
              Isso irá atualizar a aba <strong>"{sheetName || 'Página1'}"</strong> no Google Sheets com os <strong>{records.length}</strong> registros atuais do aplicativo.
            </p>
            <div className="flex items-center justify-end space-x-2">
              <button
                type="button"
                onClick={() => setShowOverwriteConfirm(false)}
                className="px-3 py-1.5 bg-white border-2 border-zinc-900 font-black uppercase text-xs hover:bg-zinc-100 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={executeConfirmedSync}
                className="px-4 py-1.5 bg-emerald-400 border-2 border-zinc-900 font-black uppercase text-xs hover:bg-emerald-300 shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] cursor-pointer"
              >
                Confirmar Envio ({records.length})
              </button>
            </div>
          </div>
        )}

        {statusMsg && (
          <div className={`mt-6 p-4 border-2 border-zinc-900 text-xs font-black flex items-center space-x-2 ${
            statusMsg.type === 'success'
              ? 'bg-emerald-400 text-zinc-950'
              : statusMsg.type === 'error'
                ? 'bg-rose-500 text-white'
                : 'bg-amber-400 text-zinc-950'
          }`}>
            {statusMsg.type === 'success' ? <CheckCircle2 className="w-5 h-5 flex-shrink-0" /> : <AlertCircle className="w-5 h-5 flex-shrink-0" />}
            <span className="whitespace-pre-line">{statusMsg.text}</span>
          </div>
        )}
      </div>

      {/* Grid with Config and Data Utilities */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left Column: Config Panel (2 Cols) */}
        <div className="lg:col-span-2 bg-white border-4 border-zinc-900 p-6 shadow-[6px_6px_0px_0px_rgba(0,0,0,1)] space-y-5">
          <div className="flex items-center space-x-3 border-b-3 border-zinc-900 pb-4">
            <div className="p-2 bg-amber-400 border-2 border-zinc-900">
              <Settings2 className="w-5 h-5 text-zinc-950" />
            </div>
            <div>
              <h3 className="text-base font-black uppercase text-zinc-900">Configurações da Planilha</h3>
              <p className="text-xs font-semibold text-zinc-600">Salvo automaticamente na nuvem para iPhone, iPad e Márcio</p>
            </div>
          </div>

          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-black uppercase text-zinc-900 mb-1.5">
                  Link Oficial da Planilha Google Sheets
                </label>
                <input
                  type="text"
                  value={sheetUrl}
                  onChange={(e) => setSheetUrl(e.target.value)}
                  placeholder="https://docs.google.com/spreadsheets/d/.../edit"
                  className="w-full px-3.5 py-2.5 bg-zinc-50 border-2 border-zinc-900 text-xs font-bold text-zinc-900 focus:bg-white focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-black uppercase text-zinc-900 mb-1.5">
                  Nome da Aba
                </label>
                <input
                  type="text"
                  value={sheetName}
                  onChange={(e) => setSheetName(e.target.value)}
                  placeholder="Página1"
                  className="w-full px-3.5 py-2.5 bg-zinc-50 border-2 border-zinc-900 text-xs font-bold text-zinc-900 focus:bg-white focus:outline-none"
                />
              </div>
            </div>

            {/* Apps Script 2-Way URL */}
            <div className="p-4 bg-emerald-50 border-2 border-zinc-900 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-black uppercase text-zinc-900">
                  URL do WebApp Google Apps Script (2 Vias Automático)
                </label>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(APPS_SCRIPT_TWO_WAY_CODE);
                    setStatusMsg({
                      type: 'success',
                      text: 'Código 2-Vias copiado! Cole em Extensões > Apps Script na planilha e clique em Implantar > Nova implantação > App da Web (Qualquer pessoa).'
                    });
                  }}
                  className="px-2.5 py-1 bg-amber-400 hover:bg-amber-300 text-zinc-950 font-black text-[10px] uppercase border-2 border-zinc-900 cursor-pointer"
                >
                  Copiar Código Apps Script 2-Vias
                </button>
              </div>
              <input
                type="text"
                value={webAppUrl}
                onChange={(e) => setWebAppUrl(e.target.value)}
                placeholder="https://script.google.com/macros/s/.../exec"
                className="w-full px-3.5 py-2.5 bg-white border-2 border-zinc-900 text-xs font-bold font-mono text-zinc-900 focus:bg-amber-50 focus:outline-none"
              />
              <p className="text-[11px] font-semibold text-zinc-700">
                Ao salvar essa URL aqui, o iPhone e o iPad passam a enviar e receber alterações da planilha em tempo real sem depender de pop-ups.
              </p>
            </div>

            {/* Auto Sync Checkbox */}
            <div className="p-4 bg-zinc-50 border-2 border-zinc-900 space-y-2">
              <label className="flex items-center space-x-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoSync}
                  onChange={(e) => setAutoSync(e.target.checked)}
                  className="w-5 h-5 text-emerald-500 rounded-none border-2 border-zinc-900 focus:ring-0 cursor-pointer"
                />
                <span className="text-xs font-black uppercase text-zinc-900">
                  Sincronização Automática em Tempo Real (2 Vias)
                </span>
              </label>
              <p className="text-[11px] font-semibold text-zinc-600 pl-8">
                Toda inclusão, edição, duplicação ou pagamento no app é gravado na planilha; e novas linhas/edições feitas na planilha aparecem no app.
              </p>
            </div>

            {/* Google OAuth Login Button */}
            <div className="p-4 bg-amber-50 border-2 border-zinc-900 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center space-x-1.5 text-xs font-black uppercase text-zinc-900">
                  <ShieldCheck className="w-4 h-4 text-emerald-600" />
                  <span>Acesso Direto Google Sheets API</span>
                </div>
                <p className="text-[11px] font-semibold text-zinc-700">
                  {sheetSettings.accessToken ? 'Sua conta Google está autorizada neste aparelho.' : 'Opcional: conecte com sua conta Google diretamente neste navegador.'}
                </p>
              </div>

              <button
                type="button"
                onClick={handleGoogleConnect}
                disabled={isAuthorizing}
                className="inline-flex items-center space-x-2 px-4 py-2 bg-white hover:bg-zinc-50 text-zinc-900 font-bold text-xs border border-zinc-400 rounded shadow-xs transition disabled:opacity-50 whitespace-nowrap cursor-pointer"
              >
                <svg className="w-4 h-4" viewBox="0 0 48 48">
                  <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                  <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                  <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                  <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                </svg>
                <span>{isAuthorizing ? 'Conectando...' : 'Sign in with Google'}</span>
              </button>
            </div>

            {/* Save Button */}
            <div className="pt-2 flex justify-end">
              <button
                type="button"
                onClick={handleSaveConfig}
                className="inline-flex items-center space-x-2 px-6 py-3 bg-emerald-400 hover:bg-emerald-300 text-zinc-950 font-black uppercase text-xs tracking-wider border-2 border-zinc-900 shadow-[3px_3px_0px_0px_rgba(0,0,0,1)] transition active:translate-x-0.5 active:translate-y-0.5 cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4 text-zinc-950" />
                <span>Salvar Configurações na Nuvem</span>
              </button>
            </div>
          </div>
        </div>

        {/* Right Column: Data Maintenance & Controls (1 Col) */}
        <div className="bg-white border-4 border-zinc-900 p-6 shadow-[6px_6px_0px_0px_rgba(0,0,0,1)] space-y-6 flex flex-col justify-between">
          <div className="space-y-4">
            <div className="flex items-center space-x-3 border-b-3 border-zinc-900 pb-4">
              <div className="p-2 bg-emerald-400 border-2 border-zinc-900">
                <Layers className="w-5 h-5 text-zinc-950" />
              </div>
              <div>
                <h3 className="text-base font-black uppercase text-zinc-900">Manutenção de Dados</h3>
                <p className="text-xs font-semibold text-zinc-600">Ferramentas de organização</p>
              </div>
            </div>

            <div className="bg-zinc-100 p-4 border-2 border-zinc-900 space-y-2">
              <div className="flex items-center justify-between text-xs font-black uppercase text-zinc-900">
                <span>Registros na Nuvem:</span>
                <span className="px-2.5 py-0.5 bg-amber-400 border border-zinc-900 text-zinc-950 font-bold">
                  {records.length} parcelas
                </span>
              </div>
              <p className="text-[11px] font-semibold text-zinc-600">
                Sincronizados em tempo real entre iPhone, iPad, PC e Google Sheets.
              </p>
            </div>

            {/* Quick Actions */}
            <div className="space-y-3 pt-2">
              <button
                onClick={onDeduplicateRecords}
                className="w-full inline-flex items-center justify-between px-4 py-3 bg-white hover:bg-zinc-100 text-zinc-900 border-2 border-zinc-900 font-black uppercase text-xs tracking-wider shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] transition cursor-pointer"
              >
                <div className="flex items-center space-x-2">
                  <ListChecks className="w-4 h-4 text-amber-500" />
                  <span>Limpar Duplicados</span>
                </div>
                <span className="text-[10px] bg-zinc-200 px-2 py-0.5 border border-zinc-900">Auto</span>
              </button>

              <button
                onClick={onSeparateAtletas}
                className="w-full inline-flex items-center justify-between px-4 py-3 bg-white hover:bg-zinc-100 text-zinc-900 border-2 border-zinc-900 font-black uppercase text-xs tracking-wider shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] transition cursor-pointer"
              >
                <div className="flex items-center space-x-2">
                  <Users className="w-4 h-4 text-emerald-600" />
                  <span>Organizar Clube e Atleta</span>
                </div>
                <span className="text-[10px] bg-zinc-200 px-2 py-0.5 border border-zinc-900">Auto</span>
              </button>
            </div>
          </div>

          <div className="p-3 bg-zinc-900 text-zinc-300 text-[11px] font-semibold border-2 border-zinc-900 space-y-1">
            <div className="font-black text-amber-400 uppercase">Dica MMB Sports:</div>
            <p>
              Todos os aparelhos usando o mesmo link do app compartilham automaticamente a mesma base em tempo real.
            </p>
          </div>
        </div>
      </div>

      {/* Mapping Reference Table */}
      <div className="bg-white border-4 border-zinc-900 p-6 shadow-[6px_6px_0px_0px_rgba(0,0,0,1)] space-y-4">
        <div className="flex items-center space-x-3 border-b-3 border-zinc-900 pb-3">
          <Sparkles className="w-5 h-5 text-amber-500" />
          <h3 className="text-base font-black uppercase text-zinc-900">
            Estrutura Mapeada das Colunas do Google Sheets (2 Vias)
          </h3>
        </div>

        <div className="overflow-x-auto border-2 border-zinc-900">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-zinc-900 text-white font-black uppercase border-b-2 border-zinc-900">
                <th className="p-2.5 border-r border-zinc-700 w-16 text-center">Coluna</th>
                <th className="p-2.5 border-r border-zinc-700">Campo MMB Sports</th>
                <th className="p-2.5">Exemplo</th>
              </tr>
            </thead>
            <tbody className="divide-y border-zinc-900 font-bold text-zinc-800">
              {columnsMapping.map((c, i) => (
                <tr key={i} className={i % 2 === 0 ? 'bg-white' : 'bg-zinc-50'}>
                  <td className="p-2.5 border-r-2 border-zinc-900 font-mono text-center font-black bg-zinc-200 text-zinc-950">
                    {c.col}
                  </td>
                  <td className="p-2.5 border-r-2 border-zinc-900 font-black text-zinc-900">
                    {c.name}
                  </td>
                  <td className="p-2.5 font-mono text-zinc-600 text-[11px]">
                    {c.example}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
