import React, { useState, useEffect } from 'react';
import {
  X,
  ExternalLink,
  Download,
  Upload,
  CheckCircle2,
  AlertCircle,
  Copy,
  FileDown,
  AlertTriangle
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

interface GoogleSheetsModalProps {
  isOpen: boolean;
  onClose: () => void;
  records: CommissionRecord[];
  sheetSettings: GoogleSheetSettings;
  onSaveSettings: (settings: GoogleSheetSettings) => void;
  onSyncToSheets: (recordsToSync?: CommissionRecord[], isUserInitiated?: boolean, settingsOverride?: GoogleSheetSettings) => Promise<SyncSheetsResult>;
  onImportFromSheets: (options?: { silent?: boolean; settingsOverride?: GoogleSheetSettings }) => Promise<ImportSheetsResult>;
  onSendInsertedSince?: (sinceIsoDate: string) => Promise<SyncSheetsResult>;
  isSyncing: boolean;
  sheetWriteError?: string | null;
}

export const GoogleSheetsModal: React.FC<GoogleSheetsModalProps> = ({
  isOpen,
  onClose,
  records,
  sheetSettings,
  onSaveSettings,
  onSyncToSheets,
  onImportFromSheets,
  onSendInsertedSince,
  isSyncing,
  sheetWriteError,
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

  if (!isOpen) return null;

  const extractSpreadsheetId = (url: string) => {
    const match = url.match(/\/d\/([a-zA-Z0-9-_]+)/);
    return match ? match[1] : sheetSettings.spreadsheetId;
  };

  const currentSpreadsheetId = extractSpreadsheetId(sheetUrl);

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

  const handleSave = async () => {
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
        text: `${testRes.text} ${importRes.message || 'Planilha espelhada diretamente no app.'}`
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
      text: 'Configurações salvas. Para gravar automaticamente na planilha, configure o Apps Script v3.2 ou entre com Google.'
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

  const handleImportNow = async () => {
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
            text: result.message || 'Leitura direta do Google Sheets concluída.'
          });
        }
      } else {
        setStatusMsg({
          type: 'error',
          text: result.error || 'Não foi possível ler dados da planilha do Google Sheets.'
        });
      }
    } catch (err: any) {
      setStatusMsg({
        type: 'error',
        text: err?.message || 'Erro ao ler dados da planilha do Google Sheets.',
      });
    }
  };

  const handleCopyToClipboard = async () => {
    const success = await copyDataToClipboardForSheets(records);
    setStatusMsg(
      success
        ? { type: 'success', text: `${records.length} registros copiados. Cole na célula A1 da planilha (Ctrl+V / Cmd+V).` }
        : { type: 'error', text: 'Não foi possível copiar automaticamente. Tente baixar o CSV.' }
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
      text: 'Arquivo CSV baixado. Importe em Arquivo > Importar > Substituir aba atual.'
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
    { col: 'I', name: 'Upload contrato CBF', example: 'SIM (PAGO) / NÃO / Link' },
    { col: 'J', name: 'Agente', example: 'Andre, MMB' },
    { col: 'K', name: 'Data do contrato', example: '10/08/2026' },
    { col: 'L', name: 'OBS', example: 'Observações' },
    { col: 'M', name: 'ID_APP', example: 'Identificador único' },
    { col: 'N', name: 'DATA_INSERCAO', example: '22/12/2026 (Data de entrada no app)' },
  ];

  const inputClass =
    'w-full h-9 px-3 bg-white border border-zinc-200 rounded-lg text-xs text-zinc-900 focus:outline-none focus:border-zinc-400 transition';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-zinc-950/40 backdrop-blur-[2px]">
      <div className="bg-white max-w-2xl w-full border border-zinc-200 rounded-2xl shadow-xl overflow-hidden max-h-[92vh] flex flex-col">
        {/* Header */}
        <div className="px-6 py-4 flex items-center justify-between border-b border-zinc-100">
          <div>
            <h3 className="text-base font-semibold text-zinc-900">Google Sheets (fonte principal)</h3>
            <p className="text-xs text-zinc-500 mt-0.5">
              Espelha a planilha diretamente e grava apenas alterações incrementais
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg hover:bg-zinc-100 text-zinc-500 hover:text-zinc-900 flex items-center justify-center transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="px-6 py-5 overflow-y-auto space-y-5 text-sm text-zinc-900">
          {/* OAuth Box */}
          <div className="p-4 bg-zinc-50 border border-zinc-200 rounded-xl space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h4 className="text-xs font-semibold text-zinc-900">Conexão oficial Google</h4>
                <p className="text-xs text-zinc-500 mt-0.5">
                  Autorize sua conta Google ou configure a URL do Apps Script v3.2 abaixo para gravar automaticamente.
                </p>
              </div>
              <button
                type="button"
                onClick={handleGoogleConnect}
                disabled={isAuthorizing || isSyncing}
                className="inline-flex items-center justify-center gap-2 px-3.5 h-9 bg-white hover:bg-zinc-50 text-zinc-800 font-medium text-xs border border-zinc-200 rounded-lg transition disabled:opacity-50 cursor-pointer shrink-0"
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
            <div className="text-xs space-y-2">
              {sheetSettings.accessToken ? (
                <span className="inline-flex items-center gap-1.5 text-emerald-700 font-medium">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Google API ativa neste aparelho
                </span>
              ) : webAppUrl.trim() ? (
                <span className="inline-flex items-center gap-1.5 text-emerald-700 font-medium">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Apps Script ativo em todos os dispositivos
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-amber-700 font-medium">
                  <AlertCircle className="w-3.5 h-3.5" />
                  Conecte sua conta Google ou configure o Apps Script
                </span>
              )}
              {(() => {
                const env = getAuthEnvironmentInfo();
                if (!env.isInIframe && !(env.isIOS && env.isStandalone)) return null;
                return (
                  <p className="text-[11px] text-zinc-600 leading-relaxed pt-1 border-t border-zinc-200/70">
                    {env.isInIframe ? (
                      <>
                        O login Google por pop-up costuma ser recusado dentro desta janela embutida.{' '}
                        <a
                          href={typeof window !== 'undefined' ? window.location.href : '#'}
                          target="_blank"
                          rel="noreferrer"
                          className="font-medium text-zinc-900 underline underline-offset-2"
                        >
                          Abrir app em nova aba
                        </a>{' '}
                        ou use o Apps Script abaixo (recomendado).
                      </>
                    ) : (
                      'No app instalado na Tela de Início do iPhone/iPad, o Safari bloqueia pop-ups do Google. Use o link do Apps Script abaixo para sincronizar automaticamente.'
                    )}
                  </p>
                );
              })()}
            </div>
          </div>

          {/* Apps Script URL */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-medium text-zinc-700">
                URL do Apps Script v3.2 (gravação automática sem pop-up)
              </label>
                <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(APPS_SCRIPT_TWO_WAY_CODE);
                  setStatusMsg({
                    type: 'success',
                    text: 'Código v3.2 (mapeamento dinâmico + incremental) copiado! Cole em Extensões > Apps Script na planilha e clique em Implantar > Nova implantação.'
                  });
                }}
                className="text-xs font-medium text-zinc-600 hover:text-zinc-900 underline underline-offset-2 cursor-pointer"
              >
                Copiar código Apps Script v3.2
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

            <ol className="text-[11px] text-zinc-500 list-decimal list-inside space-y-0.5 leading-relaxed">
              <li>Na planilha, abra <strong className="text-zinc-700 font-medium">Extensões &gt; Apps Script</strong> e cole o código v3.2 copiado.</li>
              <li>Clique em <strong className="text-zinc-700 font-medium">Implantar &gt; Nova implantação &gt; App da Web</strong> (obrigatório ao atualizar de versão antiga).</li>
              <li>Executar como: <strong className="text-zinc-700 font-medium">Eu</strong> · Acesso: <strong className="text-zinc-700 font-medium">Qualquer pessoa</strong>.</li>
              <li>Cole a URL gerada acima e salve.</li>
            </ol>
          </div>

          {/* Spreadsheet URL & Sheet name */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2 space-y-1">
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium text-zinc-600">Link da planilha</label>
                <a
                  href={sheetUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-medium text-zinc-600 hover:text-zinc-900"
                >
                  <span>Abrir</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
              <input
                type="text"
                value={sheetUrl}
                onChange={(e) => setSheetUrl(e.target.value)}
                placeholder="https://docs.google.com/spreadsheets/d/.../edit"
                className={`${inputClass} font-mono`}
              />
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-medium text-zinc-600">Nome da aba</label>
              <input
                type="text"
                value={sheetName}
                onChange={(e) => setSheetName(e.target.value)}
                placeholder="Página1"
                className={inputClass}
              />
            </div>
          </div>

          <div className="flex items-center justify-between text-[11px] font-mono text-zinc-400 -mt-2">
            <span className="truncate max-w-[320px]">ID: {currentSpreadsheetId}</span>
            <span>{records.length} registro(s) no app</span>
          </div>

          {/* Auto Sync Toggle */}
          <label className="flex items-start gap-2.5 p-3.5 bg-zinc-50 border border-zinc-200 rounded-xl cursor-pointer">
            <input
              type="checkbox"
              checked={autoSync}
              onChange={(e) => setAutoSync(e.target.checked)}
              className="mt-0.5 w-4 h-4 accent-zinc-900 rounded cursor-pointer"
            />
            <span className="text-xs text-zinc-600 leading-relaxed">
              <strong className="font-medium text-zinc-900 block">Sincronização automática em tempo real</strong>
              Envia alterações do app para a planilha e puxa novidades da planilha automaticamente.
            </span>
          </label>

          {/* Incremental Sync Confirmation */}
          {showOverwriteConfirm && (
            <div className="p-4 bg-zinc-50 border border-zinc-200 rounded-xl space-y-3">
              <div className="flex items-center gap-2 text-zinc-900">
                <AlertTriangle className="w-4 h-4 flex-shrink-0 text-zinc-600" />
                <span className="font-semibold text-xs">Confrontar e enviar novidades?</span>
              </div>
              <p className="text-xs text-zinc-600 leading-relaxed">
                O app compara com a aba <strong>"{sheetName || 'Página1'}"</strong>: envia <strong>somente linhas novas</strong> no final e atualiza apenas as que mudaram, sem apagar nem duplicar o restante.
              </p>
              <div className="flex items-center justify-end gap-2">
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

          {/* Send only records inserted from chosen date */}
          {onSendInsertedSince && (
            <div className="p-3.5 bg-zinc-50 border border-zinc-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="text-xs">
                <p className="font-medium text-zinc-900">Enviar somente inseridas a partir de:</p>
                <p className="text-[11px] text-zinc-500 mt-0.5">
                  <span className="font-mono tabular-nums text-zinc-700">{insertedSinceMatches.length}</span>{' '}
                  {insertedSinceMatches.length === 1 ? 'registro encontrado' : 'registros encontrados'} pela coluna DATA_INSERCAO.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <input
                  type="date"
                  value={insertedSinceDate}
                  onChange={(e) => setInsertedSinceDate(e.target.value)}
                  className="h-8 px-2 bg-white border border-zinc-200 rounded-lg font-mono text-xs text-zinc-800 focus:outline-none focus:border-zinc-400"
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
                  className="h-8 px-3 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-medium disabled:opacity-40 cursor-pointer whitespace-nowrap"
                >
                  Enviar ({insertedSinceMatches.length})
                </button>
              </div>
            </div>
          )}

          {/* Sync Actions */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setShowOverwriteConfirm(true)}
              disabled={isSyncing}
              className="inline-flex items-center justify-center gap-2 h-10 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-medium transition disabled:opacity-50 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{isSyncing ? 'Confrontando...' : 'Enviar novidades → Planilha'}</span>
            </button>

            <button
              type="button"
              onClick={handleImportNow}
              disabled={isSyncing}
              className="inline-flex items-center justify-center gap-2 h-10 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-800 text-xs font-medium transition disabled:opacity-50 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-zinc-500" />
              <span>{isSyncing ? 'Lendo...' : 'Puxar Planilha → App'}</span>
            </button>
          </div>

          {/* Manual Copy / CSV */}
          <div className="space-y-2">
            <span className="text-xs font-medium text-zinc-600">Transferência manual</span>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={handleCopyToClipboard}
                className="inline-flex items-center justify-center gap-1.5 h-8 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-xs font-medium cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5 text-zinc-400" />
                <span>Copiar (A1)</span>
              </button>
              <button
                type="button"
                onClick={handleCopyRowsOnly}
                className="inline-flex items-center justify-center gap-1.5 h-8 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-xs font-medium cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5 text-zinc-400" />
                <span>Só linhas</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadCsvFile}
                className="inline-flex items-center justify-center gap-1.5 h-8 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-xs font-medium cursor-pointer"
              >
                <FileDown className="w-3.5 h-3.5 text-zinc-400" />
                <span>CSV</span>
              </button>
            </div>
          </div>

          {/* Inline Status */}
          {statusMsg ? (
            <div
              className={`px-3.5 py-2.5 rounded-lg border text-xs font-medium flex items-center gap-2 ${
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
            <div className="px-3.5 py-2.5 rounded-lg border text-xs font-medium flex items-center gap-2 bg-rose-50 border-rose-200 text-rose-800">
              <AlertCircle className="w-4 h-4 flex-shrink-0" />
              <span className="whitespace-pre-line">{sheetWriteError}</span>
            </div>
          ) : null}

          {/* Column Mapping */}
          <div className="space-y-2">
            <h4 className="text-xs font-medium text-zinc-600">Colunas mapeadas</h4>
            <div className="border border-zinc-200 rounded-lg overflow-hidden max-h-40 overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-zinc-50 text-zinc-500 border-b border-zinc-200 font-medium sticky top-0">
                  <tr>
                    <th className="py-2 px-3 w-14 text-center">Coluna</th>
                    <th className="py-2 px-3">Campo</th>
                    <th className="py-2 px-3">Exemplo</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 bg-white">
                  {columnsMap.map((colItem) => (
                    <tr key={colItem.col}>
                      <td className="py-1.5 px-3 font-mono text-center text-zinc-500 bg-zinc-50/50">
                        {colItem.col}
                      </td>
                      <td className="py-1.5 px-3 font-medium text-zinc-800">{colItem.name}</td>
                      <td className="py-1.5 px-3 text-zinc-400">{colItem.example}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 bg-zinc-50 border-t border-zinc-100 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 h-9 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-xs font-medium cursor-pointer"
          >
            Fechar
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="px-4 h-9 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-medium cursor-pointer"
          >
            Salvar e sincronizar
          </button>
        </div>
      </div>
    </div>
  );
};
