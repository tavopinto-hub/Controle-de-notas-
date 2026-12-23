import React, { useState, useEffect } from 'react';
import {
  RefreshCw,
  ExternalLink,
  CheckCircle2,
  AlertCircle,
  Copy,
  FileDown,
  Download,
  AlertTriangle,
  ListChecks,
  Users
} from 'lucide-react';
import { CommissionRecord, GoogleSheetSettings } from '../types';
import { googleSignIn, getAuthEnvironmentInfo } from '../lib/googleAuth';
import { testWebAppDirectly, filterRecordsInsertedSince } from '../utils/sheetsClient';
import {
  copyDataToClipboardForSheets,
  copyRowsOnlyToClipboardForSheets,
  downloadGoogleSheetsCsv,
  APPS_SCRIPT_TWO_WAY_CODE
} from '../lib/exportUtils';

interface ImportSheetsResult {
  ok: boolean;
  source?: string;
  addedCount?: number;
  updatedCount?: number;
  authRequired?: boolean;
  webAppWarning?: string;
  error?: string;
  message?: string;
}

interface SyncSheetsResult {
  ok: boolean;
  addedCount?: number;
  updatedCount?: number;
  skippedCount?: number;
  message?: string;
  error?: string;
}

interface SyncViewProps {
  records: CommissionRecord[];
  sheetSettings: GoogleSheetSettings;
  onSaveSettings: (settings: GoogleSheetSettings) => void;
  onSyncToSheets: (recordsToSync?: CommissionRecord[], isUserInitiated?: boolean, settingsOverride?: GoogleSheetSettings) => Promise<SyncSheetsResult>;
  onImportFromSheets: (options?: { silent?: boolean; settingsOverride?: GoogleSheetSettings }) => Promise<ImportSheetsResult>;
  onSendInsertedSince?: (sinceIsoDate: string) => Promise<SyncSheetsResult>;
  isSyncing: boolean;
  sheetWriteError?: string | null;
  pendingCount?: number;
  onSendPending?: () => void;
  onDeduplicateRecords: () => void;
  onSeparateAtletas: () => void;
}

export const SyncView: React.FC<SyncViewProps> = ({
  records,
  sheetSettings,
  onSaveSettings,
  onSyncToSheets,
  onImportFromSheets,
  onSendInsertedSince,
  isSyncing,
  sheetWriteError,
  pendingCount = 0,
  onSendPending,
  onDeduplicateRecords,
  onSeparateAtletas,
}) => {
  const [sheetUrl, setSheetUrl] = useState(sheetSettings.spreadsheetUrl);
  const [sheetName, setSheetName] = useState(sheetSettings.sheetName || 'Página1');
  const [webAppUrl, setWebAppUrl] = useState(sheetSettings.webAppUrl || '');
  const [autoSync, setAutoSync] = useState(sheetSettings.autoSyncOnUpload);
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [isAuthorizing, setIsAuthorizing] = useState(false);
  const [isTestingWebApp, setIsTestingWebApp] = useState(false);
  const [showOverwriteConfirm, setShowOverwriteConfirm] = useState(false);
  const [insertedSinceDate, setInsertedSinceDate] = useState(() => new Date().toISOString().split('T')[0]);

  const insertedSinceMatches = filterRecordsInsertedSince(records, insertedSinceDate);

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

  const buildUpdatedSettings = (extra?: Partial<GoogleSheetSettings>): GoogleSheetSettings => {
    const trimmedWebApp = webAppUrl.trim();
    const hasWriteAccess = Boolean(trimmedWebApp || extra?.accessToken || sheetSettings.accessToken);
    return {
      ...sheetSettings,
      spreadsheetUrl: sheetUrl.trim(),
      spreadsheetId: extractSpreadsheetId(sheetUrl),
      sheetName: sheetName.trim() || 'Página1',
      webAppUrl: trimmedWebApp,
      autoSyncOnUpload: autoSync,
      isConnected: hasWriteAccess,
      ...extra
    };
  };

  const testWebAppUrl = async (urlToTest: string): Promise<{ ok: boolean; text: string }> => {
    const direct = await testWebAppDirectly(urlToTest);
    if (direct.ok) {
      return {
        ok: true,
        text: direct.message || `Conexão confirmada! Aba "${direct.sheetName || 'ativa'}" (${direct.rowCount ?? 0} linhas).`
      };
    }
    try {
      const res = await fetch('/api/sheets/test-webapp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ webAppUrl: urlToTest.trim() })
      });
      const raw = await res.text();
      let data: any = null;
      try {
        data = raw ? JSON.parse(raw) : null;
      } catch {
        data = null;
      }
      if (res.ok && data?.success) {
        return {
          ok: true,
          text: data.message || `Conexão confirmada! Aba "${data.sheetName || 'ativa'}" (${data.rowCount ?? 0} linhas).`
        };
      }
      if (data?.error) {
        return { ok: false, text: data.error };
      }
    } catch {
      // Static hosting (Vercel) has no /api/sheets/test-webapp route; use direct error below
    }
    return {
      ok: false,
      text: direct.error || 'Falha ao testar a URL do Apps Script.'
    };
  };

  const handleTestWebApp = async () => {
    const trimmed = webAppUrl.trim();
    if (!trimmed) {
      setStatusMsg({
        type: 'error',
        text: 'Cole primeiro a URL do Apps Script terminando em /exec.'
      });
      return;
    }
    setIsTestingWebApp(true);
    setStatusMsg(null);
    try {
      const result = await testWebAppUrl(trimmed);
      setStatusMsg({
        type: result.ok ? 'success' : 'error',
        text: result.text
      });
    } finally {
      setIsTestingWebApp(false);
    }
  };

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
        type: 'info',
        text: `Conta Google autorizada (${user.email || 'conectada'}). Sincronizando 2 vias...`
      });

      const importRes = await onImportFromSheets({ silent: true, settingsOverride: newSettings });
      const syncRes = await onSyncToSheets(undefined, true, newSettings);
      if (syncRes.ok) {
        setStatusMsg({
          type: 'success',
          text: importRes.ok
            ? `Conta Google conectada (${user.email || 'ativa'}). ${syncRes.message || 'Sincronização incremental concluída.'}`
            : `Conta Google conectada. ${syncRes.message || 'Sincronização incremental concluída.'}`
        });
      } else {
        setStatusMsg({
          type: 'error',
          text: syncRes.error || sheetWriteError || importRes.error || 'Conta autorizada, mas não foi possível gravar na planilha.'
        });
      }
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
    setStatusMsg(null);

    if (updated.webAppUrl) {
      setIsTestingWebApp(true);
      const testRes = await testWebAppUrl(updated.webAppUrl);
      setIsTestingWebApp(false);
      if (!testRes.ok) {
        setStatusMsg({
          type: 'error',
          text: `Configurações salvas, mas o Apps Script retornou erro: ${testRes.text}`
        });
        return;
      }
      const importRes = await onImportFromSheets({ silent: true, settingsOverride: updated });
      if (!importRes.ok) {
        setStatusMsg({
          type: 'error',
          text: importRes.error || 'Apps Script respondeu, mas falhou ao importar dados.'
        });
        return;
      }
      setStatusMsg({
        type: 'success',
        text: `${testRes.text} ${importRes.message || 'Configurações salvas neste navegador.'}`
      });
      return;
    }

    if (updated.accessToken) {
      const importRes = await onImportFromSheets({ silent: true, settingsOverride: updated });
      setStatusMsg({
        type: importRes.ok ? 'success' : 'error',
        text: importRes.ok
          ? `Configurações salvas. ${importRes.message || 'Sincronização concluída.'}`
          : (importRes.error || 'Configurações salvas, mas houve erro ao ler a planilha.')
      });
      return;
    }

    setStatusMsg({
      type: 'info',
      text: 'Configurações salvas. Configure o Apps Script v3.2 ou entre com Google para gravar automaticamente na planilha.'
    });
  };

  const executeConfirmedSync = async () => {
    setShowOverwriteConfirm(false);
    try {
      setStatusMsg(null);
      const updated = buildUpdatedSettings();
      onSaveSettings(updated);
      const syncRes = await onSyncToSheets(undefined, true, updated);
      if (syncRes.ok) {
        setStatusMsg({
          type: 'success',
          text: syncRes.message || 'Confronto incremental concluído no Google Sheets (sem duplicidade).',
        });
      } else {
        setStatusMsg({
          type: 'error',
          text: syncRes.error || sheetWriteError || 'Não foi possível gravar na planilha. Verifique se o Apps Script foi implantado como "Qualquer pessoa" ou entre com sua conta Google.',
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
      const result = await onImportFromSheets({ silent: false, settingsOverride: updated });
      if (result.ok) {
        if (result.webAppWarning) {
          setStatusMsg({
            type: 'error',
            text: `${result.message || 'Planilha lida via backup público.'} Atenção no Apps Script: ${result.webAppWarning}`
          });
        } else {
          setStatusMsg({
            type: 'success',
            text: result.message || 'Planilha espelhada diretamente no aplicativo.',
          });
        }
      } else {
        setStatusMsg({
          type: 'error',
          text: result.error || 'Não foi possível ler dados da planilha.',
        });
      }
    } catch (err: any) {
      setStatusMsg({
        type: 'error',
        text: err?.message || 'Erro ao ler dados da planilha.',
      });
    }
  };

  const handleCopyToClipboard = async () => {
    const success = await copyDataToClipboardForSheets(records);
    setStatusMsg(
      success
        ? { type: 'success', text: `${records.length} registros copiados. Cole na célula A1 da planilha.` }
        : { type: 'error', text: 'Não foi possível copiar automaticamente.' }
    );
  };

  const handleCopyRowsOnly = async () => {
    const success = await copyRowsOnlyToClipboardForSheets(records);
    setStatusMsg(
      success
        ? { type: 'success', text: `${records.length} linhas copiadas (sem cabeçalho).` }
        : { type: 'error', text: 'Não foi possível copiar automaticamente.' }
    );
  };

  const handleDownloadCsvFile = () => {
    downloadGoogleSheetsCsv(records);
    setStatusMsg({
      type: 'success',
      text: 'Arquivo CSV baixado. Use Arquivo > Importar > Substituir aba atual no Google Sheets.'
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
    { col: 'I', name: 'Upload contrato CBF', example: 'SIM (PAGO) / NÃO / Link' },
    { col: 'J', name: 'Agente', example: 'Andre, MMB' },
    { col: 'K', name: 'Data do contrato', example: '10/08/2026' },
    { col: 'L', name: 'OBS', example: 'Observações' },
    { col: 'M', name: 'ID_APP', example: 'Chave única (detectada automaticamente)' },
    { col: 'N', name: 'DATA_INSERCAO', example: '22/12/2026 (Data que entrou no app)' },
  ];

  const inputClass =
    'w-full h-9 px-3 bg-white border border-zinc-200 rounded-lg text-xs text-zinc-900 focus:outline-none focus:border-zinc-400 transition';

  return (
    <div className="space-y-6">
      {/* Header & Quick Sync Panel */}
      <div className="bg-white border border-zinc-200 rounded-xl shadow-xs p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-2 max-w-2xl">
            <div className="inline-flex items-center gap-2 text-xs font-medium text-zinc-500">
              <span className={`w-1.5 h-1.5 rounded-full ${
                sheetWriteError
                  ? 'bg-rose-500'
                  : sheetSettings.webAppUrl || sheetSettings.accessToken
                    ? 'bg-emerald-500'
                    : 'bg-amber-500'
              }`} />
              <span>
                {sheetWriteError
                  ? 'Erro na sincronização automática'
                  : sheetSettings.webAppUrl || sheetSettings.accessToken
                    ? 'Sincronização 2 vias configurada'
                    : 'Aguardando autorização de gravação'}
              </span>
            </div>

            <h2 className="text-xl font-semibold tracking-tight text-zinc-900">
              Sincronização com Google Sheets
            </h2>

            <p className="text-sm text-zinc-500 leading-relaxed">
              A planilha Google é a fonte principal do app. Toda leitura reflete exatamente o que está na planilha, e novos registros criados aqui ficam protegidos localmente até serem gravados lá.
            </p>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-xs text-zinc-400 font-mono">
              <span className="truncate max-w-xs">ID: {sheetSettings.spreadsheetId}</span>
              {sheetSettings.lastSyncedAt && (
                <span className="font-sans">
                  Última atualização: {new Date(sheetSettings.lastSyncedAt).toLocaleString('pt-BR')}
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-col gap-2 w-full lg:w-64 shrink-0">
            {pendingCount > 0 && onSendPending && (
              <button
                type="button"
                onClick={onSendPending}
                disabled={isSyncing}
                className="inline-flex items-center justify-center gap-2 h-10 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-medium transition disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                <span>{isSyncing ? 'Enviando...' : `Enviar ${pendingCount} pendente${pendingCount === 1 ? '' : 's'}`}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowOverwriteConfirm(true)}
              disabled={isSyncing}
              className="inline-flex items-center justify-center gap-2 h-10 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-medium transition disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              <span>{isSyncing ? 'Confrontando...' : 'Enviar novidades → Planilha'}</span>
            </button>

            <button
              type="button"
              onClick={handleManualImport}
              disabled={isSyncing}
              className="inline-flex items-center justify-center gap-2 h-10 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-800 text-xs font-medium transition disabled:opacity-50 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-zinc-500" />
              <span>{isSyncing ? 'Lendo...' : 'Puxar Planilha → App'}</span>
            </button>

            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                onClick={handleCopyToClipboard}
                className="inline-flex items-center justify-center gap-1 h-8 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-[11px] font-medium cursor-pointer"
                title="Copiar tabela com cabeçalho para colar em A1"
              >
                <Copy className="w-3 h-3 text-zinc-400" />
                <span>A1</span>
              </button>
              <button
                type="button"
                onClick={handleCopyRowsOnly}
                className="inline-flex items-center justify-center gap-1 h-8 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-[11px] font-medium cursor-pointer"
                title="Copiar apenas as linhas de dados"
              >
                <Copy className="w-3 h-3 text-zinc-400" />
                <span>Linhas</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadCsvFile}
                className="inline-flex items-center justify-center gap-1 h-8 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-[11px] font-medium cursor-pointer"
              >
                <FileDown className="w-3 h-3 text-zinc-400" />
                <span>CSV</span>
              </button>
            </div>

            <a
              href={sheetSettings.spreadsheetUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center justify-center gap-1.5 h-8 text-xs font-medium text-zinc-500 hover:text-zinc-900 transition"
            >
              <span>Abrir planilha</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>

        {/* Send strictly new commissions by insertion date */}
        {onSendInsertedSince && (
          <div className="mt-5 pt-5 border-t border-zinc-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <p className="text-xs font-medium text-zinc-900">Enviar somente inseridas a partir de uma data</p>
              <p className="text-[11px] text-zinc-500">
                Usa a coluna <strong className="font-medium text-zinc-700">DATA_INSERCAO</strong> —{' '}
                <span className="font-mono tabular-nums text-zinc-700">{insertedSinceMatches.length}</span>{' '}
                {insertedSinceMatches.length === 1 ? 'registro encontrado' : 'registros encontrados'} desde essa data.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <input
                type="date"
                value={insertedSinceDate}
                onChange={(e) => setInsertedSinceDate(e.target.value)}
                className="h-9 px-2.5 bg-white border border-zinc-200 rounded-lg font-mono text-xs text-zinc-800 focus:outline-none focus:border-zinc-400"
              />
              <button
                type="button"
                disabled={isSyncing || insertedSinceMatches.length === 0}
                onClick={async () => {
                  setStatusMsg(null);
                  const res = await onSendInsertedSince(insertedSinceDate);
                  setStatusMsg({
                    type: res.ok ? 'success' : 'error',
                    text: res.ok
                      ? (res.message || `${insertedSinceMatches.length} linha(s) enviada(s) por data de inserção.`)
                      : (res.error || 'Não foi possível enviar as linhas selecionadas.')
                  });
                }}
                className="h-9 px-3.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-medium transition disabled:opacity-40 cursor-pointer whitespace-nowrap"
              >
                Enviar ({insertedSinceMatches.length})
              </button>
            </div>
          </div>
        )}

        {showOverwriteConfirm && (
          <div className="mt-5 p-4 bg-zinc-50 border border-zinc-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 text-xs text-zinc-700">
              <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5 text-zinc-500" />
              <span>
                O app compara com a aba <strong>"{sheetName || 'Página1'}"</strong>: envia <strong>somente linhas novas</strong> no final e atualiza apenas as que mudaram, sem apagar nem duplicar o restante.
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setShowOverwriteConfirm(false)}
                className="px-3 h-8 bg-white border border-zinc-200 rounded-lg text-zinc-700 text-xs font-medium hover:bg-zinc-50 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={executeConfirmedSync}
                className="px-3.5 h-8 bg-zinc-900 text-white rounded-lg text-xs font-medium hover:bg-zinc-800 cursor-pointer"
              >
                Confrontar e enviar
              </button>
            </div>
          </div>
        )}

        {statusMsg ? (
          <div
            className={`mt-5 px-4 py-3 rounded-lg border text-xs font-medium flex items-center gap-2 ${
              statusMsg.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : statusMsg.type === 'error'
                  ? 'bg-rose-50 border-rose-200 text-rose-800'
                  : 'bg-zinc-50 border-zinc-200 text-zinc-700'
            }`}
          >
            {statusMsg.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 flex-shrink-0" />
            )}
            <span className="whitespace-pre-line">{statusMsg.text}</span>
          </div>
        ) : sheetWriteError ? (
          <div className="mt-5 px-4 py-3 rounded-lg border text-xs font-medium flex items-center gap-2 bg-rose-50 border-rose-200 text-rose-800">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            <span className="whitespace-pre-line">{sheetWriteError}</span>
          </div>
        ) : null}
      </div>

      {/* Config & Maintenance Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white border border-zinc-200 rounded-xl shadow-xs p-6 space-y-5">
          <div>
            <h3 className="text-sm font-semibold text-zinc-900">Configurações da planilha</h3>
            <p className="text-xs text-zinc-500 mt-0.5">
              Salvas neste navegador para leitura e alimentação direta da planilha.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-zinc-600 mb-1">
                Link oficial da planilha
              </label>
              <input
                type="text"
                value={sheetUrl}
                onChange={(e) => setSheetUrl(e.target.value)}
                placeholder="https://docs.google.com/spreadsheets/d/.../edit"
                className={`${inputClass} font-mono`}
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-600 mb-1">Nome da aba</label>
              <input
                type="text"
                value={sheetName}
                onChange={(e) => setSheetName(e.target.value)}
                placeholder="Página1"
                className={inputClass}
              />
            </div>
          </div>

          {/* Apps Script */}
          <div className="p-4 bg-zinc-50 border border-zinc-200 rounded-xl space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-medium text-zinc-800">
                URL do Apps Script (2 vias automático)
              </label>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(APPS_SCRIPT_TWO_WAY_CODE);
                  setStatusMsg({
                    type: 'success',
                    text: 'Código v3.2 (mapeamento dinâmico + incremental) copiado! Cole em Extensões > Apps Script na planilha e clique em Implantar > Nova implantação > App da Web (Qualquer pessoa).'
                  });
                }}
                className="text-xs font-medium text-zinc-600 hover:text-zinc-900 underline underline-offset-2 cursor-pointer"
              >
                Copiar código v3.2
              </button>
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={webAppUrl}
                onChange={(e) => setWebAppUrl(e.target.value)}
                placeholder="https://script.google.com/macros/s/.../exec"
                className={`${inputClass} font-mono flex-1`}
              />
              <button
                type="button"
                onClick={handleTestWebApp}
                disabled={isTestingWebApp || isSyncing}
                className="px-3 h-9 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-xs font-medium transition disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
              >
                {isTestingWebApp ? 'Testando...' : 'Testar'}
              </button>
            </div>
            <p className="text-[11px] text-zinc-500 leading-relaxed">
              Detecta automaticamente os títulos da linha 1 (respeitando Agente em J, Data em K e OBS em L) e envia apenas novidades sem duplicar. Ao atualizar, crie uma nova implantação.
            </p>
          </div>

          <label className="flex items-start gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={autoSync}
              onChange={(e) => setAutoSync(e.target.checked)}
              className="mt-0.5 w-4 h-4 accent-zinc-900 rounded cursor-pointer"
            />
            <span className="text-xs text-zinc-600 leading-relaxed">
              <strong className="font-medium text-zinc-900 block">Sincronização automática em tempo real</strong>
              Toda inclusão, edição ou pagamento é refletido nos dois lados automaticamente.
            </span>
          </label>

          {/* Optional OAuth */}
          <div className="pt-4 border-t border-zinc-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-zinc-900">Acesso direto Google API</p>
              <p className="text-[11px] text-zinc-500 mt-0.5">
                {sheetSettings.accessToken
                  ? 'Conta Google autorizada neste navegador.'
                  : 'Opcional: conecte sua conta Google diretamente neste aparelho.'}
              </p>
            </div>

            <button
              type="button"
              onClick={handleGoogleConnect}
              disabled={isAuthorizing}
              className="inline-flex items-center justify-center gap-2 px-3.5 h-9 bg-white hover:bg-zinc-50 text-zinc-800 font-medium text-xs border border-zinc-200 rounded-lg transition disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              <svg className="w-4 h-4" viewBox="0 0 48 48">
                <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
              </svg>
              <span>{isAuthorizing ? 'Conectando...' : 'Entrar com Google'}</span>
            </button>
          </div>
          {(() => {
            const env = getAuthEnvironmentInfo();
            if (!env.isInIframe && !(env.isIOS && env.isStandalone)) return null;
            return (
              <p className="text-[11px] text-zinc-500 leading-relaxed -mt-2">
                {env.isInIframe ? (
                  <>
                    O login Google por pop-up costuma falhar dentro de janelas embutidas.{' '}
                    <a
                      href={typeof window !== 'undefined' ? window.location.href : '#'}
                      target="_blank"
                      rel="noreferrer"
                      className="font-medium text-zinc-800 underline underline-offset-2"
                    >
                      Abrir em nova aba
                    </a>{' '}
                    ou configure a URL do Apps Script acima (funciona automaticamente em todos os aparelhos).
                  </>
                ) : (
                  'No app instalado na Tela de Início do iPhone/iPad, o login Google por pop-up é bloqueado. Use a URL do Apps Script acima.'
                )}
              </p>
            );
          })()}

          <div className="pt-2 flex justify-end">
            <button
              type="button"
              onClick={handleSaveConfig}
              className="inline-flex items-center gap-1.5 px-4 h-9 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-medium transition cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Salvar configurações</span>
            </button>
          </div>
        </div>

        {/* Maintenance */}
        <div className="bg-white border border-zinc-200 rounded-xl shadow-xs p-6 flex flex-col justify-between gap-6">
          <div className="space-y-4">
            <div>
              <h3 className="text-sm font-semibold text-zinc-900">Manutenção de dados</h3>
              <p className="text-xs text-zinc-500 mt-0.5">Ferramentas de limpeza e organização</p>
            </div>

            <div className="p-4 bg-zinc-50 border border-zinc-200 rounded-xl space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-zinc-500">Registros espelhados</span>
                <span className="font-mono tabular-nums font-semibold text-zinc-900">{records.length}</span>
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-zinc-500">Pendentes de envio</span>
                <span className={`font-mono tabular-nums font-semibold ${pendingCount > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
                  {pendingCount}
                </span>
              </div>
              <p className="text-[11px] text-zinc-400 pt-1">
                Lidos diretamente do Google Sheets (novos registros locais ficam protegidos até o envio).
              </p>
            </div>

            <div className="space-y-2">
              <button
                type="button"
                onClick={onDeduplicateRecords}
                className="w-full flex items-center justify-between px-3.5 h-10 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-xs font-medium transition cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  <ListChecks className="w-4 h-4 text-zinc-400" />
                  <span>Limpar duplicados</span>
                </span>
                <span className="text-[11px] text-zinc-400">Auto</span>
              </button>

              <button
                type="button"
                onClick={onSeparateAtletas}
                className="w-full flex items-center justify-between px-3.5 h-10 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-xs font-medium transition cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  <Users className="w-4 h-4 text-zinc-400" />
                  <span>Organizar clube e atleta</span>
                </span>
                <span className="text-[11px] text-zinc-400">Auto</span>
              </button>
            </div>
          </div>

          <p className="text-[11px] text-zinc-400 leading-relaxed pt-3 border-t border-zinc-100">
            A planilha oficial no Google Sheets é sempre a base principal deste aplicativo.
          </p>
        </div>
      </div>

      {/* Column Reference */}
      <div className="bg-white border border-zinc-200 rounded-xl shadow-xs overflow-hidden">
        <div className="px-6 py-4 border-b border-zinc-100">
          <h3 className="text-sm font-semibold text-zinc-900">Estrutura das colunas da planilha</h3>
          <p className="text-xs text-zinc-500 mt-0.5">Mapeamento utilizado na leitura e envio em 2 vias</p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-zinc-50 text-zinc-500 border-b border-zinc-200 font-medium">
                <th className="py-2.5 px-5 w-20 text-center">Coluna</th>
                <th className="py-2.5 px-4">Campo</th>
                <th className="py-2.5 px-4">Exemplo</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {columnsMapping.map((c) => (
                <tr key={c.col}>
                  <td className="py-2.5 px-5 font-mono text-center text-zinc-500 bg-zinc-50/40">{c.col}</td>
                  <td className="py-2.5 px-4 font-medium text-zinc-800">{c.name}</td>
                  <td className="py-2.5 px-4 text-zinc-500">{c.example}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
