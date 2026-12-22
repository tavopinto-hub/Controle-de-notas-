/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { Header } from './components/Header';
import { StatsOverview } from './components/StatsOverview';
import { ContractUploader } from './components/ContractUploader';
import { SpreadsheetTable } from './components/SpreadsheetTable';
import { DashboardView } from './components/DashboardView';
import { SyncView } from './components/SyncView';
import { EmailModal } from './components/EmailModal';
import { GoogleSheetsModal } from './components/GoogleSheetsModal';
import { NotificationCenter } from './components/NotificationCenter';
import { RecordModal } from './components/RecordModal';
import { DuplicateModal, DuplicateOptions } from './components/DuplicateModal';
import { PendingPastePanel } from './components/PendingPastePanel';
import { initialRecords } from './data/initialRecords';
import { CommissionRecord, ContractAnalysisResult, AppNotification, EmailSettings, GoogleSheetSettings } from './types';
import { CheckCircle2, FileSpreadsheet, RefreshCw, Trash2, LayoutDashboard } from 'lucide-react';
import { initAuth, getCachedAccessToken, clearCachedAccessToken, googleSignIn } from './lib/googleAuth';
import { getRecordYear } from './utils/dateUtils';
import { normalizeRecordsClubeAtleta, cleanClubeAndAtleta, propagateAthleteInfoToAllRecords } from './utils/athleteUtils';
import {
  fetchSheetRecordsDirectly,
  fetchSheetMatrixViaOAuth,
  syncRecordsToSheetsViaOAuth,
  fetchSheetMatrixViaWebApp,
  syncRecordsToSheetsViaWebApp,
  parseSheetMatrixToRecords,
  mergeSheetRecordsWithAppRecords
} from './utils/sheetsClient';
import {
  subscribeToRecords,
  saveRecordToFirestore,
  saveBatchRecordsToFirestore,
  deleteRecordFromFirestore,
  deleteBatchRecordsFromFirestore,
  seedFirestoreRecords,
  subscribeToSheetSettings,
  saveSheetSettingsToFirestore,
  subscribeToEmailSettings,
  saveEmailSettingsToFirestore
} from './lib/firebase';

const STORAGE_KEY_RECORDS = 'app_commission_records_v1';
const STORAGE_KEY_EMAIL = 'app_email_settings_v1';
const STORAGE_KEY_SHEETS = 'app_sheets_settings_v1';
const STORAGE_KEY_PENDING_PASTE = 'mbs_pending_paste_ids_v1';

// Helpers for deduplication date & string normalization
const normalizeDateISO = (d?: string): string => {
  if (!d) return '';
  const str = String(d).trim();
  if (str.includes('/')) {
    const parts = str.split('/');
    if (parts.length === 3) {
      let [day, month, year] = parts;
      if (year.length === 2) year = '20' + year;
      if (day.length === 1) day = '0' + day;
      if (month.length === 1) month = '0' + month;
      return `${year}-${month}-${day}`;
    }
  }
  return str.substring(0, 10);
};

const getNormalizedAthleteKey = (rec: CommissionRecord): string => {
  let athlete = (rec.atleta && rec.atleta !== '-' && rec.atleta !== 'Pendente') ? rec.atleta : '';
  if (!athlete) {
    let raw = rec.clienteNome || rec.clube || '';
    const paren = raw.match(/[\(\[\{]([^\)\]\}]+)[\)\]\}]/);
    if (paren && paren[1]) {
      athlete = paren[1];
    } else {
      athlete = raw;
    }
  }
  return athlete.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '').trim();
};

const getNormalizedClubKey = (rec: CommissionRecord): string => {
  let clube = (rec.clube && rec.clube !== '-') ? rec.clube : '';
  if (!clube) {
    let raw = rec.clienteNome || '';
    clube = raw.split('(')[0].split('-')[0].split('/')[0];
  }
  return clube.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '').trim();
};

// Comprehensive Deduplication helper to inspect the entire spreadsheet
export const deduplicateRecords = (recordsList: CommissionRecord[]): CommissionRecord[] => {
  const seenIds = new Set<string>();
  const seenKeys = new Set<string>();
  const result: CommissionRecord[] = [];

  for (const rec of recordsList) {
    if (!rec || !rec.id) continue;

    // 1. Skip exact duplicate IDs
    if (seenIds.has(rec.id)) {
      continue;
    }

    const athleteKey = getNormalizedAthleteKey(rec);
    const clubKey = getNormalizedClubKey(rec);
    const clienteKey = (rec.clienteNome || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '').trim();
    const vencISO = normalizeDateISO(rec.dataVencimentoNF);
    const monthISO = vencISO.substring(0, 7); // e.g. "2026-07"
    const valor = Math.round((rec.valorComissao || 0) * 100) / 100;
    const parcCurr = rec.parcelaAtual || 1;
    const parcTot = rec.totalParcelas || 1;
    const parcStr = `${parcCurr}/${parcTot}`;
    const tipoKey = (rec.tipoContrato || '').toLowerCase().trim();
    const agentesKey = (rec.captadores || rec.agentes || []).slice().sort().join(',').toLowerCase();
    const statusNfKey = (rec.statusNF || '').toLowerCase().trim();
    const statusPagKey = (rec.statusPagamento || '').toLowerCase().trim();
    const obsKey = (rec.observacoes || '').toLowerCase().trim();

    let ct = (rec.numeroContrato || '').split('(')[0].toLowerCase().replace(/[^a-z0-9]/g, '');
    if (ct.includes('mbs') || ct.includes('sem')) ct = '';

    const contractDisc = ct ? `ct:${ct}` : (clienteKey ? `cli:${clienteKey}` : '');

    // Fully detailed composite key that preserves duplicates created for different companies, types, agents, status, or values
    const fullUniqueKey = `key:${rec.id}:${contractDisc}:${athleteKey}:${clubKey}:${tipoKey}:${agentesKey}:${parcStr}:${monthISO}:${valor}:${statusNfKey}:${statusPagKey}:${obsKey}`;

    if (seenKeys.has(fullUniqueKey)) {
      continue; // Skip exact clone
    }

    seenIds.add(rec.id);
    seenKeys.add(fullUniqueKey);
    result.push(rec);
  }

  return result;
};

export default function App() {
  // Load initial state or localStorage
  const [records, setRecords] = useState<CommissionRecord[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_RECORDS);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          // Filter out legacy fake records if present
          const cleanParsed = parsed.filter((r: any) => !r.id?.startsWith('rec-00') && r.clienteNome !== 'Nexus Tecnologia S.A.');
          if (cleanParsed.length > 0) {
            return normalizeRecordsClubeAtleta(deduplicateRecords(cleanParsed));
          }
        }
      }
    } catch (e) {
      console.error(e);
    }
    return normalizeRecordsClubeAtleta(deduplicateRecords(initialRecords));
  });

  const [emailSettings, setEmailSettings] = useState<EmailSettings>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_EMAIL);
      if (saved) return JSON.parse(saved);
    } catch (e) {
      console.error(e);
    }
    return {
      userEmail: 'marcio@marciobittencourt.com.br, gustavo@marciobittencourt.com.br',
      senderEmail: 'gustavo@marciobittencourt.com.br',
      recipientEmails: 'marcio@marciobittencourt.com.br, gustavo@marciobittencourt.com.br',
      enableMonthlyCron: true,
      autoSendOnUpload: true,
      notifyOnDueDates: true,
      daysBeforeNotification: 3,
      smtpConfigured: true
    };
  });

  const [sheetSettings, setSheetSettings] = useState<GoogleSheetSettings>(() => {
    const defaultSettings: GoogleSheetSettings = {
      spreadsheetUrl: 'https://docs.google.com/spreadsheets/d/1a3htxEDuwXFKlP1EZLT8ANAOYnY-oXX_pejinjDHK1A/edit?gid=0#gid=0',
      spreadsheetId: '1a3htxEDuwXFKlP1EZLT8ANAOYnY-oXX_pejinjDHK1A',
      sheetName: 'Página1',
      autoSyncOnUpload: true,
      isConnected: false,
      lastSyncedAt: undefined
    };
    try {
      const saved = localStorage.getItem(STORAGE_KEY_SHEETS);
      if (saved) {
        const parsed = JSON.parse(saved);
        // Never restore transient OAuth tokens from storage
        const { accessToken: _discarded, ...rest } = parsed || {};
        if (!rest.spreadsheetId || rest.spreadsheetId === '1uHR-aXyI5q_wOc_uH8v_dkDG7LP-uziyDutEcOhElB4') {
          return { ...rest, ...defaultSettings };
        }
        return {
          ...defaultSettings,
          ...rest,
          isConnected: Boolean(rest.webAppUrl)
        };
      }
    } catch (e) {
      console.error(e);
    }
    return defaultSettings;
  });

  const [notifications, setNotifications] = useState<AppNotification[]>([]);

  const [toast, setToast] = useState<{ message: string; type: 'success' | 'info' | 'error' } | null>(null);

  // Main Division Tab state ('inclusao' = PDF + Planilha, 'dashboard' = Visual Dashboard, 'sincronizacao' = Google Sheets Sync)
  const [mainAppTab, setMainAppTab] = useState<'inclusao' | 'dashboard' | 'sincronizacao'>('inclusao');

  // Dashboard Year & Status Filter states
  const [selectedYear, setSelectedYear] = useState<string>('ALL');
  const [dashboardTab, setDashboardTab] = useState<'all' | 'nao_emitida' | 'fora_prazo' | 'emitida' | 'nao_autorizada' | 'pago'>('all');

  const handleNavigateToTable = (statusFilter?: 'all' | 'nao_emitida' | 'fora_prazo' | 'emitida' | 'nao_autorizada' | 'pago') => {
    if (statusFilter) {
      setDashboardTab(statusFilter);
    }
    setMainAppTab('inclusao');
  };

  // Dynamically compute available years from commission records
  const availableYears = useMemo(() => {
    const yearsSet = new Set<string>();
    records.forEach(rec => {
      const yr = getRecordYear(rec);
      if (yr && yr !== 'Outros') {
        yearsSet.add(yr);
      }
    });
    const currentY = new Date().getFullYear().toString();
    yearsSet.add(currentY);
    yearsSet.add("2026");
    return Array.from(yearsSet).sort((a, b) => b.localeCompare(a));
  }, [records]);

  // Modal states
  const [isEmailModalOpen, setIsEmailModalOpen] = useState(false);
  const [isSheetsModalOpen, setIsSheetsModalOpen] = useState(false);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const [isRecordModalOpen, setIsRecordModalOpen] = useState(false);
  const [isDuplicateModalOpen, setIsDuplicateModalOpen] = useState(false);
  const [duplicateRecordTarget, setDuplicateRecordTarget] = useState<CommissionRecord | null>(null);
  const [selectedRecord, setSelectedRecord] = useState<CommissionRecord | null>(null);
  const [recordToDelete, setRecordToDelete] = useState<CommissionRecord | null>(null);
  const [isSheetsSyncing, setIsSheetsSyncing] = useState(false);
  const [cloudStatus, setCloudStatus] = useState<'connecting' | 'synced' | 'error'>('connecting');
  const [needsSheetWriteAuth, setNeedsSheetWriteAuth] = useState(false);
  const [sheetWriteError, setSheetWriteError] = useState<string | null>(null);
  const [pendingPasteIds, setPendingPasteIds] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_PENDING_PASTE);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed.filter((id): id is string => typeof id === 'string');
      }
    } catch {
      // ignore storage errors
    }
    return [];
  });

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_PENDING_PASTE, JSON.stringify(pendingPasteIds));
    } catch {
      // ignore storage errors
    }
  }, [pendingPasteIds]);

  const addRecordsToPendingPaste = useCallback((ids: string[]) => {
    const validIds = ids.filter(Boolean);
    if (!validIds.length) return;
    setPendingPasteIds((prev) => {
      const next = [...prev];
      const existing = new Set(prev);
      validIds.forEach((id) => {
        if (!existing.has(id)) {
          existing.add(id);
          next.push(id);
        }
      });
      return next;
    });
  }, []);

  const removeFromPendingPaste = useCallback((id: string) => {
    setPendingPasteIds((prev) => prev.filter((item) => item !== id));
  }, []);

  const clearPendingPaste = useCallback(() => {
    setPendingPasteIds([]);
  }, []);

  const pendingPasteRecords = useMemo(() => {
    if (!pendingPasteIds.length) return [];
    const byId = new Map(records.map((r) => [r.id, r]));
    return pendingPasteIds
      .map((id) => byId.get(id))
      .filter((rec): rec is CommissionRecord => Boolean(rec));
  }, [pendingPasteIds, records]);

  const hasSheetWriteCredentials = useCallback(() => {
    const s = sheetSettingsRef.current;
    return Boolean(s.webAppUrl || s.accessToken || getCachedAccessToken());
  }, []);

  // Always-fresh refs to prevent stale closures in Firestore listeners & async Sheet polls
  const recordsRef = useRef<CommissionRecord[]>(records);
  const sheetSettingsRef = useRef<GoogleSheetSettings>(sheetSettings);
  const isSheetsSyncingRef = useRef(false);
  const firestoreReadyRef = useRef(false);
  const hasRunInitialSheetSyncRef = useRef(false);
  const lastSheetWriteAtRef = useRef(0);
  const sheetSyncEpochRef = useRef(0);
  const pendingSheetPushRef = useRef(false);
  const recentlyDeletedIdsRef = useRef<Set<string>>(new Set());
  const flushSheetPushRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    recordsRef.current = records;
  }, [records]);

  useEffect(() => {
    sheetSettingsRef.current = sheetSettings;
  }, [sheetSettings]);

  const showToast = useCallback((message: string, type: 'success' | 'info' | 'error' = 'success') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 4500);
  }, []);

  const persistSheetSettingsLocally = (next: GoogleSheetSettings) => {
    try {
      const { accessToken: _omitToken, ...persistable } = next;
      localStorage.setItem(STORAGE_KEY_SHEETS, JSON.stringify(persistable));
    } catch (e) {
      console.error(e);
    }
  };

  // Explicit settings updater (avoids Firestore feedback loops)
  const handleUpdateSheetSettings = useCallback((nextSettings: GoogleSheetSettings) => {
    sheetSettingsRef.current = nextSettings;
    setSheetSettings(nextSettings);
    persistSheetSettingsLocally(nextSettings);
    saveSheetSettingsToFirestore(nextSettings).catch((e) => console.warn('Firestore sheet settings sync:', e));
  }, []);

  const handleUpdateEmailSettings = useCallback((nextEmailSettings: EmailSettings) => {
    setEmailSettings(nextEmailSettings);
    try {
      localStorage.setItem(STORAGE_KEY_EMAIL, JSON.stringify(nextEmailSettings));
    } catch (e) {
      console.error(e);
    }
    saveEmailSettingsToFirestore(nextEmailSettings).catch((e) => console.warn('Firestore email settings sync:', e));
  }, []);

  // Sync records to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_RECORDS, JSON.stringify(records));
    } catch (e) {
      console.error(e);
    }
  }, [records]);

  // Helper to safely parse JSON responses (prevents "Unexpected token '<'" on 502/504 HTML pages)
  const parseJsonSafely = async (res: Response): Promise<any> => {
    const raw = await res.text();
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  };

  // Google Sheets Import handler (Sheet -> App + Firestore, without creating duplicates)
  const handleImportFromSheets = useCallback(async (options?: {
    silent?: boolean;
    settingsOverride?: GoogleSheetSettings;
  }): Promise<{ ok: boolean; source?: string; addedCount?: number; updatedCount?: number; authRequired?: boolean; webAppWarning?: string; error?: string; message?: string }> => {
    const silent = options?.silent ?? false;
    const activeSettings = options?.settingsOverride || sheetSettingsRef.current;

    if (!activeSettings.spreadsheetId && !activeSettings.webAppUrl) {
      const msg = 'Informe o link da planilha do Google Sheets primeiro.';
      if (!silent) showToast(msg, 'info');
      return { ok: false, error: msg };
    }

    if (isSheetsSyncingRef.current) {
      return { ok: false, error: 'Outra sincronização já está em andamento. Aguarde um instante.' };
    }

    const startEpoch = sheetSyncEpochRef.current;
    isSheetsSyncingRef.current = true;
    setIsSheetsSyncing(true);

    try {
      const activeToken = activeSettings.accessToken || getCachedAccessToken();
      let loadedRecords: CommissionRecord[] = [];
      let serverResponded = false;
      let serverAuthRequired = false;
      let serverSource = '';
      let serverWebAppWarning: string | undefined;
      let serverError: string | undefined;

      // 1. Direct Browser OAuth API v4 (works on Vercel, AI Studio, and everywhere with zero backend needed)
      if (activeToken && activeSettings.spreadsheetId) {
        const directOAuth = await fetchSheetMatrixViaOAuth(
          activeSettings.spreadsheetId,
          activeSettings.sheetName,
          activeToken
        );
        if (directOAuth.ok && Array.isArray(directOAuth.rows)) {
          serverResponded = true;
          serverSource = 'oauth-direct';
          loadedRecords = parseSheetMatrixToRecords(directOAuth.rows);
        } else {
          if (directOAuth.authRequired) {
            clearCachedAccessToken();
            serverAuthRequired = true;
          }
          serverError = directOAuth.error;
        }
      }

      // 2. Direct Browser Apps Script WebApp ?action=read (works on Vercel, iPhone, iPad, PC without popup!)
      if (loadedRecords.length === 0 && activeSettings.webAppUrl) {
        const webAppRes = await fetchSheetMatrixViaWebApp(
          activeSettings.webAppUrl,
          activeSettings.sheetName
        );
        if (webAppRes.ok && Array.isArray(webAppRes.rows)) {
          serverResponded = true;
          serverSource = 'webapp-direct';
          loadedRecords = parseSheetMatrixToRecords(webAppRes.rows);
        } else if (webAppRes.error) {
          serverWebAppWarning = webAppRes.error;
        }
      }

      // 3. Direct Browser Public GViz (read-only fallback when sheet is public)
      if (loadedRecords.length === 0 && activeSettings.spreadsheetId) {
        try {
          loadedRecords = await fetchSheetRecordsDirectly(activeSettings.spreadsheetId);
          serverResponded = true;
          serverSource = 'gviz';
          serverError = undefined;
        } catch (directErr) {
          if (!silent) console.warn('Direct Google Sheets fetch skipped:', directErr);
        }
      }

      // 4. Optional Express server fallback (for AI Studio server proxy if direct browser CORS was blocked)
      if (!serverResponded && loadedRecords.length === 0) {
        try {
          const res = await fetch('/api/sheets/read', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              spreadsheetId: activeSettings.spreadsheetId,
              spreadsheetUrl: activeSettings.spreadsheetUrl,
              sheetName: activeSettings.sheetName,
              webAppUrl: activeSettings.webAppUrl,
              accessToken: activeToken
            })
          });
          const data = await parseJsonSafely(res);
          if (res.ok && data) {
            serverResponded = true;
            serverSource = data.source || '';
            serverWebAppWarning = data.webAppWarning || serverWebAppWarning;
            if (data.authRequired) serverAuthRequired = true;
            if (data.success && Array.isArray(data.rows) && data.rows.length > 0) {
              loadedRecords = parseSheetMatrixToRecords(data.rows);
            } else if (data.success && Array.isArray(data.records) && data.records.length > 0) {
              loadedRecords = data.records;
            } else if (!data.success && (data.error || data.message)) {
              serverError = data.error || data.message;
            }
          }
        } catch (serverErr: any) {
          console.warn('Server sheets read endpoint unavailable (expected on static hosts like Vercel):', serverErr);
        }
      }

      // Discard stale read if the user added/edited/deleted something locally while we were fetching!
      if (sheetSyncEpochRef.current !== startEpoch) {
        return { ok: true, source: serverSource, addedCount: 0, updatedCount: 0, message: 'Leitura ignorada para preservar alteração recente feita no app.' };
      }

      // Filter out any IDs recently deleted in the app whose push hasn't completed yet
      if (recentlyDeletedIdsRef.current.size > 0) {
        loadedRecords = loadedRecords.filter((r) => !recentlyDeletedIdsRef.current.has(r.id));
      }

      if (loadedRecords.length > 0) {
        const currentAppRecords = recordsRef.current;
        const { merged, addedCount, updatedCount, removedIds, hasChanges } = mergeSheetRecordsWithAppRecords(
          currentAppRecords,
          loadedRecords
        );
        const normalizedMerged = normalizeRecordsClubeAtleta(deduplicateRecords(merged));

        if (hasChanges) {
          recordsRef.current = normalizedMerged;
          setRecords(normalizedMerged);
          saveBatchRecordsToFirestore(normalizedMerged).catch((err) => {
            console.warn('Firestore import sync:', err);
            showToast('Erro ao salvar alterações da planilha na nuvem.', 'error');
          });
          if (removedIds.length > 0) {
            deleteBatchRecordsFromFirestore(removedIds).catch((err) => {
              console.warn('Firestore zero-cleanup sync:', err);
            });
          }
          const msg = `Planilha → App: +${addedCount} nova(s), ${updatedCount} atualizada(s).`;
          showToast(msg, 'success');
          if (serverWebAppWarning) {
            setSheetWriteError(serverWebAppWarning);
          }
          return { ok: true, source: serverSource, addedCount, updatedCount, webAppWarning: serverWebAppWarning, message: msg };
        }

        if (serverWebAppWarning) {
          setSheetWriteError(serverWebAppWarning);
        }
        const msg = 'Planilha lida: nenhuma novidade encontrada.';
        if (!silent) showToast(msg, 'info');
        return { ok: true, source: serverSource, addedCount: 0, updatedCount: 0, webAppWarning: serverWebAppWarning, message: msg };
      }

      if (serverAuthRequired) {
        const msg = 'Conecte sua conta Google ou configure a URL do Apps Script para ler a planilha.';
        if (!silent) showToast(msg, 'info');
        return { ok: false, authRequired: true, error: msg };
      }

      const failMsg = serverWebAppWarning || serverError || 'Nenhum registro encontrado na planilha do Google Sheets.';
      if (!silent) showToast(failMsg, serverError || serverWebAppWarning ? 'error' : 'info');
      return { ok: false, error: failMsg, webAppWarning: serverWebAppWarning };
    } catch (err: any) {
      const msg = err?.message || 'Erro ao ler a planilha.';
      console.error('Erro ao importar do Google Sheets:', err);
      if (!silent) showToast(`Erro: ${msg}`, 'error');
      return { ok: false, error: msg };
    } finally {
      isSheetsSyncingRef.current = false;
      setIsSheetsSyncing(false);
      // Immediately flush any queued App -> Sheet write that arrived during this read!
      if (pendingSheetPushRef.current && flushSheetPushRef.current) {
        pendingSheetPushRef.current = false;
        window.setTimeout(() => flushSheetPushRef.current?.(), 50);
      }
    }
  }, [showToast]);

  // Real-time Firestore synchronization for iPhone, iPad, and Desktop
  useEffect(() => {
    const unsubscribe = subscribeToRecords(
      (firestoreRecords) => {
        setCloudStatus('synced');
        if (Array.isArray(firestoreRecords)) {
          const cleaned = normalizeRecordsClubeAtleta(deduplicateRecords(firestoreRecords));
          recordsRef.current = cleaned;
          setRecords(cleaned);
        }
        firestoreReadyRef.current = true;
        if (!hasRunInitialSheetSyncRef.current && (sheetSettingsRef.current.spreadsheetId || sheetSettingsRef.current.webAppUrl)) {
          hasRunInitialSheetSyncRef.current = true;
          handleImportFromSheets({ silent: true }).catch(() => {});
        }
      },
      () => {
        setCloudStatus('synced');
        const initial = (() => {
          try {
            const saved = localStorage.getItem(STORAGE_KEY_RECORDS);
            if (saved) {
              const parsed = JSON.parse(saved);
              if (Array.isArray(parsed) && parsed.length > 0) {
                const cleanParsed = parsed.filter((r: any) => !r.id?.startsWith('rec-00') && r.clienteNome !== 'Nexus Tecnologia S.A.');
                if (cleanParsed.length > 0) return cleanParsed;
              }
            }
          } catch (e) {
            console.error(e);
          }
          return initialRecords;
        })();
        const cleanInitial = normalizeRecordsClubeAtleta(deduplicateRecords(initial));
        recordsRef.current = cleanInitial;
        setRecords(cleanInitial);
        firestoreReadyRef.current = true;
        seedFirestoreRecords(cleanInitial).catch((err) => console.warn('Erro ao popular Firestore inicial:', err));
        if (!hasRunInitialSheetSyncRef.current && (sheetSettingsRef.current.spreadsheetId || sheetSettingsRef.current.webAppUrl)) {
          hasRunInitialSheetSyncRef.current = true;
          handleImportFromSheets({ silent: true }).catch(() => {});
        }
      },
      (err) => {
        setCloudStatus('error');
        console.warn('Erro de conexão com a nuvem Firestore:', err);
      }
    );

    return () => unsubscribe();
  }, [handleImportFromSheets]);

  // Real-time Sheet Settings synchronization across all devices (iPhone, iPad, Desktop)
  useEffect(() => {
    const unsub = subscribeToSheetSettings((remoteSheets) => {
      if (remoteSheets && (remoteSheets.spreadsheetId || remoteSheets.webAppUrl)) {
        const sanitizedRemote = { ...remoteSheets };
        if (sanitizedRemote.spreadsheetId === '1uHR-aXyI5q_wOc_uH8v_dkDG7LP-uziyDutEcOhElB4') {
          sanitizedRemote.spreadsheetId = '1a3htxEDuwXFKlP1EZLT8ANAOYnY-oXX_pejinjDHK1A';
          sanitizedRemote.spreadsheetUrl = 'https://docs.google.com/spreadsheets/d/1a3htxEDuwXFKlP1EZLT8ANAOYnY-oXX_pejinjDHK1A/edit?gid=0#gid=0';
        }
        setSheetSettings((prev) => {
          const merged: GoogleSheetSettings = {
            ...prev,
            ...sanitizedRemote,
            accessToken: prev.accessToken || getCachedAccessToken() || undefined
          };
          if (merged.webAppUrl || merged.accessToken) {
            setNeedsSheetWriteAuth(false);
          }
          sheetSettingsRef.current = merged;
          persistSheetSettingsLocally(merged);
          return merged;
        });
      }
    });
    return () => unsub();
  }, []);

  // Real-time Email Settings synchronization across all devices
  useEffect(() => {
    const unsub = subscribeToEmailSettings((remoteEmail) => {
      if (remoteEmail && remoteEmail.userEmail) {
        setEmailSettings((prev) => {
          const merged = { ...prev, ...remoteEmail };
          try {
            localStorage.setItem(STORAGE_KEY_EMAIL, JSON.stringify(merged));
          } catch (e) {
            console.error(e);
          }
          return merged;
        });
      }
    });
    return () => unsub();
  }, []);

  // Initialize Auth listener
  useEffect(() => {
    const unsubscribe = initAuth((_user, token) => {
      setNeedsSheetWriteAuth(false);
      setSheetSettings((prev) => {
        const next = { ...prev, accessToken: token, isConnected: true };
        sheetSettingsRef.current = next;
        return next;
      });
    });
    return () => unsubscribe();
  }, []);

  // Automatic 2-way background polling (Google Sheets -> App -> Firestore) every 15s and on focus
  useEffect(() => {
    const canAutoPull = () => {
      const s = sheetSettingsRef.current;
      const recentlyWrote = Date.now() - lastSheetWriteAtRef.current < 5000;
      const hasPendingWrite = pendingSheetPushRef.current || recentlyDeletedIdsRef.current.size > 0;
      return !recentlyWrote && !hasPendingWrite && firestoreReadyRef.current && Boolean(s.spreadsheetId || s.webAppUrl);
    };

    const intervalId = window.setInterval(() => {
      if (canAutoPull() && document.visibilityState === 'visible') {
        handleImportFromSheets({ silent: true }).catch(() => {});
      }
    }, 15000);

    const handleFocusOrVisible = () => {
      if (document.visibilityState === 'visible' && canAutoPull()) {
        handleImportFromSheets({ silent: true }).catch(() => {});
      }
    };

    window.addEventListener('focus', handleFocusOrVisible);
    document.addEventListener('visibilitychange', handleFocusOrVisible);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('focus', handleFocusOrVisible);
      document.removeEventListener('visibilitychange', handleFocusOrVisible);
    };
  }, [handleImportFromSheets]);

  // Google Sheets Push handler (App -> Google Sheets) with write queueing
  const handleSyncToSheets = useCallback(async (
    targetRecords?: CommissionRecord[],
    isUserInitiated: boolean = false,
    settingsOverride?: GoogleSheetSettings
  ): Promise<boolean> => {
    if (isSheetsSyncingRef.current) {
      // Never drop local edits while a background pull or previous push is in flight!
      pendingSheetPushRef.current = true;
      sheetSyncEpochRef.current += 1;
      return true;
    }
    isSheetsSyncingRef.current = true;
    setIsSheetsSyncing(true);

    try {
      const activeSettings = settingsOverride || sheetSettingsRef.current;
      const recordsToSync = targetRecords || recordsRef.current;
      const activeToken = activeSettings.accessToken || getCachedAccessToken();
      let syncedOk = false;
      let directErrMsg: string | undefined;
      let directAuthRequired = false;

      // 1. Direct Browser OAuth API v4 (works natively on Vercel, AI Studio, and everywhere!)
      if (activeToken && activeSettings.spreadsheetId) {
        const oauthRes = await syncRecordsToSheetsViaOAuth(
          activeSettings.spreadsheetId,
          activeSettings.sheetName,
          recordsToSync,
          activeToken
        );
        if (oauthRes.ok) {
          syncedOk = true;
        } else {
          if (oauthRes.authRequired) {
            clearCachedAccessToken();
            directAuthRequired = true;
          }
          directErrMsg = oauthRes.error;
        }
      }

      // 2. Direct Browser Apps Script WebApp (works natively on Vercel, iPhone, iPad, PC without popup!)
      if (!syncedOk && activeSettings.webAppUrl) {
        const webAppRes = await syncRecordsToSheetsViaWebApp(
          activeSettings.webAppUrl,
          activeSettings.sheetName,
          recordsToSync
        );
        if (webAppRes.ok) {
          syncedOk = true;
          directErrMsg = undefined;
          directAuthRequired = false;
        } else {
          directErrMsg = webAppRes.error || directErrMsg;
        }
      }

      // 3. Optional Express server fallback (if running inside AI Studio with backend proxy)
      if (!syncedOk && !directAuthRequired && (activeToken || activeSettings.webAppUrl)) {
        try {
          const res = await fetch('/api/sheets/sync', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              spreadsheetId: activeSettings.spreadsheetId,
              sheetName: activeSettings.sheetName,
              webAppUrl: activeSettings.webAppUrl,
              accessToken: activeToken,
              records: recordsToSync
            })
          });
          const data = await parseJsonSafely(res);
          if (res.ok && data?.success) {
            syncedOk = true;
            directErrMsg = undefined;
          } else if (data?.authRequired) {
            clearCachedAccessToken();
            directAuthRequired = true;
            directErrMsg = data.error || data.message || directErrMsg;
          } else if (data?.error || data?.message) {
            directErrMsg = data.error || data.message;
          }
        } catch {
          // Expected on static hosting like Vercel where /api/sheets/sync does not exist
        }
      }

      if (!syncedOk) {
        if (!activeToken && !activeSettings.webAppUrl) {
          directAuthRequired = true;
          directErrMsg = 'Conecte sua conta Google ou configure a URL do Apps Script para gravar automaticamente na planilha.';
        }
        const errMsg = directErrMsg || 'Falha ao gravar na planilha do Google Sheets.';
        if (directAuthRequired) {
          setNeedsSheetWriteAuth(true);
          setSheetWriteError(errMsg);
          showToast(
            isUserInitiated
              ? errMsg
              : 'Salvo na nuvem. Conecte sua conta Google ou configure o Apps Script para gravar na planilha.',
            'info'
          );
          return false;
        }
        setSheetWriteError(errMsg);
        setNeedsSheetWriteAuth(false);
        showToast(errMsg, 'error');
        return false;
      }

      lastSheetWriteAtRef.current = Date.now();
      recentlyDeletedIdsRef.current.clear();
      setPendingPasteIds([]);
      setNeedsSheetWriteAuth(false);
      setSheetWriteError(null);
      handleUpdateSheetSettings({
        ...activeSettings,
        accessToken: activeToken || activeSettings.accessToken,
        lastSyncedAt: new Date().toISOString(),
        isConnected: true
      });

      showToast(`Google Sheets atualizado (${recordsToSync.length} comissões)!`, 'success');
      return true;
    } catch (err: any) {
      const msg = err?.message || 'Verifique a conexão na aba Sincronização.';
      console.error('Erro ao sincronizar com Google Sheets:', err);
      setSheetWriteError(msg);
      showToast(`Erro ao alimentar Google Sheets: ${msg}`, 'error');
      return false;
    } finally {
      isSheetsSyncingRef.current = false;
      setIsSheetsSyncing(false);
      if (pendingSheetPushRef.current) {
        pendingSheetPushRef.current = false;
        window.setTimeout(() => flushSheetPushRef.current?.(), 100);
      }
    }
  }, [handleUpdateSheetSettings, showToast]);

  useEffect(() => {
    flushSheetPushRef.current = () => {
      handleSyncToSheets(recordsRef.current).catch(() => {});
    };
  }, [handleSyncToSheets]);

  // Trigger Google Sign-In synchronously inside the click gesture (before any await fetch)
  // to prevent browsers/Safari/iframes from blocking the popup or invalidating the request.
  const handleConnectGoogleAndSync = useCallback(async () => {
    const activeSettings = sheetSettingsRef.current;
    if (activeSettings.webAppUrl || activeSettings.accessToken || getCachedAccessToken()) {
      await handleSyncToSheets(undefined, true);
      return;
    }
    try {
      const { accessToken } = await googleSignIn();
      const updatedSettings: GoogleSheetSettings = {
        ...activeSettings,
        accessToken,
        isConnected: true
      };
      handleUpdateSheetSettings(updatedSettings);
      await handleSyncToSheets(undefined, true, updatedSettings);
    } catch (authErr: any) {
      const msg = authErr?.message || 'Autorização Google não concluída.';
      setSheetWriteError(msg);
      setNeedsSheetWriteAuth(true);
      showToast(msg, 'error');
    }
  }, [handleSyncToSheets, handleUpdateSheetSettings, showToast]);

  // Manual Cloud Sync button in Header
  const handleForceCloudSync = useCallback(async () => {
    setCloudStatus('connecting');
    try {
      await saveBatchRecordsToFirestore(recordsRef.current);
      setCloudStatus('synced');
      if (sheetSettingsRef.current.spreadsheetId || sheetSettingsRef.current.webAppUrl) {
        await handleImportFromSheets({ silent: false });
      } else {
        showToast('Nuvem sincronizada entre todos os dispositivos!', 'success');
      }
    } catch (err) {
      setCloudStatus('error');
      showToast('Falha ao sincronizar com a nuvem. Verifique sua internet.', 'error');
    }
  }, [handleImportFromSheets, showToast]);

  // Manual Deduplication handler
  const handleDeduplicateRecords = () => {
    const current = recordsRef.current;
    const beforeCount = current.length;
    const cleaned = deduplicateRecords(current);
    const removedCount = beforeCount - cleaned.length;
    const keptIds = new Set(cleaned.map((r) => r.id));
    const removedIds = current.filter((r) => !keptIds.has(r.id)).map((r) => r.id);

    recordsRef.current = cleaned;
    setRecords(cleaned);
    saveBatchRecordsToFirestore(cleaned).catch((err) => console.warn('Firestore deduplicate sync:', err));
    if (removedIds.length > 0) {
      deleteBatchRecordsFromFirestore(removedIds).catch((err) => console.warn('Firestore batch delete sync:', err));
    }

    if (removedCount > 0) {
      showToast(`Removidas ${removedCount} parcela(s) duplicada(s) com sucesso!`, 'success');
      if (sheetSettingsRef.current.spreadsheetId) {
        handleSyncToSheets(cleaned).catch((e) => console.warn('Sync notice:', e));
      }
    } else {
      showToast('Nenhuma parcela duplicada encontrada na planilha.', 'info');
    }
  };

  // Manual Separation of Clube and Atleta handler
  const handleSeparateAtletas = () => {
    const current = recordsRef.current;
    const beforeStr = JSON.stringify(current);
    const cleaned = normalizeRecordsClubeAtleta(current);
    const afterStr = JSON.stringify(cleaned);

    recordsRef.current = cleaned;
    setRecords(cleaned);
    saveBatchRecordsToFirestore(cleaned).catch((err) => {
      console.warn('Firestore separate sync:', err);
      showToast('Erro ao salvar organização na nuvem.', 'error');
    });
    if (beforeStr !== afterStr) {
      showToast('✨ Atletas colados no clube foram organizados para a coluna Atleta!', 'success');
      if (sheetSettingsRef.current.spreadsheetId || sheetSettingsRef.current.webAppUrl) {
        handleSyncToSheets(cleaned).catch((e) => console.warn('Sync notice:', e));
      }
    } else {
      showToast('Todos os atletas já estão organizados na coluna de Atleta.', 'info');
    }
  };

  // Callback when PDF is parsed by Gemini AI
  const handleContractExtracted = async (extracted: ContractAnalysisResult, filename: string) => {
    const newRecordsCreated: CommissionRecord[] = [];
    const baseContratoNo = extracted.numeroContrato || `CT-2026/${Math.floor(100 + Math.random() * 900)}`;
    const baseCliente = extracted.clienteNome || 'Cliente Não Identificado';
    const totalParcelas = extracted.parcelas?.length || extracted.numeroParcelas || 1;

    // Clean and split clube and atleta if glued together
    const { clube: cleanedClube, atleta: cleanedAtleta } = cleanClubeAndAtleta(
      extracted.clube,
      extracted.atleta,
      extracted.clienteNome
    );

    // Prioritize exact values extracted by Gemini, fallback to cleanClubeAndAtleta if empty
    const finalClube = (extracted.clube && extracted.clube.trim().length > 0 && extracted.clube !== '-') 
      ? extracted.clube.trim() 
      : (cleanedClube || baseCliente);

    const finalAtleta = (extracted.atleta && extracted.atleta.trim().length > 0 && extracted.atleta !== '-') 
      ? extracted.atleta.trim() 
      : (cleanedAtleta || '-');

    if (extracted.parcelas && extracted.parcelas.length > 1) {
      extracted.parcelas.forEach((p, idx) => {
        newRecordsCreated.push({
          id: `rec-${Date.now()}-${idx + 1}`,
          numeroContrato: `${baseContratoNo} (${p.numeroParcela}/${totalParcelas})`,
          clienteNome: baseCliente,
          clube: finalClube,
          atleta: finalAtleta,
          tipoContrato: extracted.tipoContrato || 'Intermediação Comercial',
          dataContrato: extracted.dataContrato || new Date().toISOString().split('T')[0],
          numeroNF: extracted.numeroNF || '',
          clienteCnpjCpf: extracted.clienteCnpjCpf || '',
          servicoDescricao: `${extracted.servicoDescricao || 'Serviço de Intermediação Comercial'} - Parcela ${p.numeroParcela}/${totalParcelas}`,
          valorBaseContrato: extracted.valorBaseContrato ? Math.round((extracted.valorBaseContrato / totalParcelas) * 100) / 100 : 0,
          percentualComissao: extracted.percentualComissao || 10,
          valorComissao: p.valorParcela,
          dataVencimentoNF: p.dataVencimento,
          statusNF: 'Não emitida',
          statusPagamento: 'Aguardando',
          pagoOuNao: 'Não pago',
          observacoes: extracted.observacoes || p.descricao || `Contrato parcelado em ${totalParcelas}x (Arquivo: ${filename})`,
          criadoEm: new Date().toISOString(),
          pdfNomeArquivo: filename,
          parcelaAtual: p.numeroParcela,
          totalParcelas: totalParcelas
        });
      });
    } else {
      newRecordsCreated.push({
        id: `rec-${Date.now()}`,
        numeroContrato: baseContratoNo,
        clienteNome: baseCliente,
        clube: finalClube,
        atleta: finalAtleta,
        tipoContrato: extracted.tipoContrato || 'Intermediação Comercial',
        dataContrato: extracted.dataContrato || new Date().toISOString().split('T')[0],
        numeroNF: extracted.numeroNF || '',
        clienteCnpjCpf: extracted.clienteCnpjCpf || '',
        servicoDescricao: extracted.servicoDescricao || 'Serviço de Intermediação Comercial',
        valorBaseContrato: extracted.valorBaseContrato || 0,
        percentualComissao: extracted.percentualComissao || 10,
        valorComissao: extracted.valorComissao || (extracted.valorBaseContrato ? (extracted.valorBaseContrato * (extracted.percentualComissao || 10) / 100) : 0),
        dataVencimentoNF: extracted.dataVencimentoNF || new Date().toISOString().split('T')[0],
        statusNF: 'Não emitida',
        statusPagamento: 'Aguardando',
        pagoOuNao: 'Não pago',
        observacoes: extracted.observacoes || `Extraído de ${filename}`,
        criadoEm: new Date().toISOString(),
        pdfNomeArquivo: filename,
        parcelaAtual: 1,
        totalParcelas: 1
      });
    }

    const updatedRecords = deduplicateRecords([...newRecordsCreated, ...recordsRef.current]);
    recordsRef.current = updatedRecords;
    setRecords(updatedRecords);
    saveBatchRecordsToFirestore(newRecordsCreated).catch((err) => {
      console.warn('Firestore extract sync:', err);
      showToast('Erro ao salvar novo contrato na nuvem.', 'error');
    });

    const firstRec = newRecordsCreated[0];

    // Add notification
    const newNotif: AppNotification = {
      id: `notif-${Date.now()}`,
      titulo: totalParcelas > 1 ? `Contrato Parcelado (${totalParcelas}x) Lido` : 'Novo Contrato PDF Lido',
      mensagem: totalParcelas > 1 
        ? `Contrato de ${baseCliente} lido com sucesso. Geradas ${totalParcelas} parcelas de comissão com vencimentos mensais.`
        : `Contrato de ${baseCliente} lido com sucesso. Comissão de R$ ${(firstRec.valorComissao || 0).toLocaleString('pt-BR')} preenchida.`,
      tipo: 'sucesso',
      data: 'Agora',
      lida: false
    };

    setNotifications(prev => [newNotif, ...prev]);

    // Open prefilled modal so user can review the first installment
    setSelectedRecord(firstRec);
    setIsRecordModalOpen(true);

    // Automatically trigger email dispatch and download Excel
    try {
      const emailRes = await fetch('/api/send-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userEmail: emailSettings.userEmail,
          subject: `📊 [MBS] Contrato ${totalParcelas > 1 ? `Parcelado em ${totalParcelas}x` : ''} Lido: ${baseCliente}`,
          records: updatedRecords,
          newRecord: firstRec
        })
      });

      const emailData = await emailRes.json();
      if (emailData.attachmentBase64) {
        // Trigger direct browser download of the updated Excel file
        const byteCharacters = atob(emailData.attachmentBase64);
        const byteNumbers = new Array(byteCharacters.length);
        for (let i = 0; i < byteCharacters.length; i++) {
          byteNumbers[i] = byteCharacters.charCodeAt(i);
        }
        const byteArray = new Uint8Array(byteNumbers);
        const blob = new Blob([byteArray], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = emailData.attachmentName || `Planilha_Comissoes_${baseCliente}.xlsx`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
      }

      showToast(
        totalParcelas > 1 
          ? `Contrato lido! Geradas ${totalParcelas} parcelas na planilha e arquivo Excel baixado.`
          : `Contrato lido com sucesso! Planilha Excel baixada e notificação enviada para ${emailSettings.userEmail}.`, 
        'success'
      );
    } catch (err) {
      console.error("Erro ao processar envio de e-mail/excel:", err);
      showToast(totalParcelas > 1 ? `${totalParcelas} parcelas geradas na planilha!` : 'Novo contrato lido e preenchido!', 'success');
    }

    // Track only this newly extracted batch so user can copy/paste or download just these rows
    addRecordsToPendingPaste(newRecordsCreated.map((r) => r.id));

    // Only auto-push to Google Sheets when write credentials are configured
    sheetSyncEpochRef.current += 1;
    if (sheetSettingsRef.current.autoSyncOnUpload !== false && hasSheetWriteCredentials()) {
      handleSyncToSheets(updatedRecords).catch((e) => console.warn('Sync Google Sheets notice:', e));
    }
  };

  const handleUpdateRecord = (updatedRecord: CommissionRecord, propagate: boolean = true) => {
    let updatedList = recordsRef.current.map((r) => (r.id === updatedRecord.id ? updatedRecord : r));
    if (propagate && updatedRecord.atleta && updatedRecord.atleta !== '-') {
      const { updatedRecords } = propagateAthleteInfoToAllRecords(updatedRecord, updatedList);
      updatedList = updatedRecords;
    }
    recordsRef.current = updatedList;
    setRecords(updatedList);
    saveRecordToFirestore(updatedRecord).catch((err) => {
      console.warn('Firestore single record update sync:', err);
      showToast('Erro ao salvar alteração na nuvem.', 'error');
    });
    if (propagate) {
      saveBatchRecordsToFirestore(updatedList).catch((err) => console.warn('Firestore update sync:', err));
    }
    addRecordsToPendingPaste([updatedRecord.id]);
    showToast(`Comissão de ${updatedRecord.clienteNome || updatedRecord.clube || updatedRecord.atleta} atualizada.`);
    sheetSyncEpochRef.current += 1;
    if (hasSheetWriteCredentials()) {
      handleSyncToSheets(updatedList).catch((e) => console.warn('Sync notice:', e));
    }
  };

  const handleDeleteRecord = (id: string) => {
    const target = recordsRef.current.find((r) => r.id === id);
    if (target) {
      setRecordToDelete(target);
    }
  };

  const executeDeleteRecord = () => {
    if (!recordToDelete) return;
    const targetId = recordToDelete.id;
    const targetName = recordToDelete.clienteNome || recordToDelete.clube || 'Comissão';
    sheetSyncEpochRef.current += 1;
    recentlyDeletedIdsRef.current.add(targetId);
    const updatedList = recordsRef.current.filter((r) => r.id !== targetId);
    recordsRef.current = updatedList;
    setRecords(updatedList);
    deleteRecordFromFirestore(targetId).catch((err) => {
      console.warn('Firestore delete sync:', err);
      showToast('Erro ao excluir comissão da nuvem.', 'error');
    });
    removeFromPendingPaste(targetId);
    setRecordToDelete(null);
    setIsRecordModalOpen(false);
    showToast(`Comissão (${targetName}) excluída com sucesso!`, 'info');
    if (hasSheetWriteCredentials()) {
      handleSyncToSheets(updatedList).catch((e) => console.warn('Sync delete notice:', e));
    }
  };

  const handleSaveRecordModal = (recordToSave: CommissionRecord, propagateToAllMonths: boolean = true) => {
    const current = recordsRef.current;
    const exists = current.some((r) => r.id === recordToSave.id);
    let updatedList: CommissionRecord[];
    if (exists) {
      updatedList = current.map((r) => (r.id === recordToSave.id ? recordToSave : r));
    } else {
      updatedList = [recordToSave, ...current];
    }

    if (propagateToAllMonths && recordToSave.atleta && recordToSave.atleta !== '-') {
      const { updatedRecords, updatedCount } = propagateAthleteInfoToAllRecords(recordToSave, updatedList);
      updatedList = updatedRecords;
      showToast(`✨ Dados atribuídos a ${updatedCount} parcela(s)/mês(es) do atleta ${recordToSave.atleta}!`, 'success');
    } else {
      showToast(exists ? 'Registro atualizado na planilha.' : 'Novo registro adicionado à planilha.');
    }

    recordsRef.current = updatedList;
    setRecords(updatedList);
    saveBatchRecordsToFirestore(updatedList).catch((err) => {
      console.warn('Firestore modal save sync:', err);
      showToast('Erro ao salvar registro na nuvem.', 'error');
    });
    addRecordsToPendingPaste([recordToSave.id]);
    sheetSyncEpochRef.current += 1;
    if (hasSheetWriteCredentials()) {
      handleSyncToSheets(updatedList).catch((e) => console.warn('Sync modal notice:', e));
    }
  };

  const handleSaveRecordsBatch = (recordsToSave: CommissionRecord[], propagateToAllMonths: boolean = true) => {
    if (!recordsToSave.length) return;
    if (recordsToSave.length === 1) {
      handleSaveRecordModal(recordsToSave[0], propagateToAllMonths);
      return;
    }

    const current = recordsRef.current;
    const incomingById = new Map(recordsToSave.map((r) => [r.id, r]));
    const updatedExisting = current.map((r) => incomingById.get(r.id) || r);
    const existingIds = new Set(current.map((r) => r.id));
    const newlyAdded = recordsToSave.filter((r) => !existingIds.has(r.id));

    let updatedList = deduplicateRecords([...newlyAdded, ...updatedExisting]);

    const firstRec = recordsToSave[0];
    if (propagateToAllMonths && firstRec.atleta && firstRec.atleta !== '-') {
      const { updatedRecords } = propagateAthleteInfoToAllRecords(firstRec, updatedList);
      updatedList = updatedRecords;
    }

    const sortedDates = recordsToSave
      .map((r) => r.dataVencimentoNF)
      .filter(Boolean)
      .sort();
    const formatShortBr = (iso?: string) => {
      if (!iso || !iso.includes('-')) return iso || '';
      const [y, m, d] = iso.slice(0, 10).split('-');
      return `${d}/${m}/${y}`;
    };
    const rangeLabel =
      sortedDates.length >= 2
        ? ` (${formatShortBr(sortedDates[0])} até ${formatShortBr(sortedDates[sortedDates.length - 1])})`
        : '';

    recordsRef.current = updatedList;
    setRecords(updatedList);
    saveBatchRecordsToFirestore(updatedList).catch((err) => {
      console.warn('Firestore batch modal save sync:', err);
      showToast('Erro ao salvar parcelas na nuvem.', 'error');
    });
    addRecordsToPendingPaste(recordsToSave.map((r) => r.id));
    sheetSyncEpochRef.current += 1;
    if (hasSheetWriteCredentials()) {
      handleSyncToSheets(updatedList).catch((e) => console.warn('Sync batch modal notice:', e));
    }

    showToast(
      `✨ ${recordsToSave.length} parcelas salvas automaticamente${rangeLabel}!`,
      'success'
    );
  };

  const handleDuplicateRecord = (recordToDuplicate: CommissionRecord) => {
    setIsRecordModalOpen(false);
    setDuplicateRecordTarget(recordToDuplicate);
    setIsDuplicateModalOpen(true);
  };

  const handleConfirmDuplicateOptions = (options: DuplicateOptions) => {
    if (!duplicateRecordTarget) return;

    let targetInstallments: CommissionRecord[] = [];
    if (options.duplicateAllInstallments && duplicateRecordTarget.numeroContrato) {
      const matching = records.filter(r => 
        (r.numeroContrato && r.numeroContrato === duplicateRecordTarget.numeroContrato) ||
        (r.atleta && r.atleta === duplicateRecordTarget.atleta && r.totalParcelas === duplicateRecordTarget.totalParcelas && r.totalParcelas && r.totalParcelas > 1)
      );
      targetInstallments = matching.length > 0 ? matching : [duplicateRecordTarget];
    } else {
      targetInstallments = [duplicateRecordTarget];
    }

    const suffix = options.contractSuffix || '-B';

    const newDuplicatedRecords: CommissionRecord[] = targetInstallments.map((item, index) => {
      const newId = `rec-${Date.now()}-${index}-${Math.floor(Math.random() * 10000)}`;
      
      let calculatedValue = item.valorComissao;
      if (options.valueMode === 'split50') {
        calculatedValue = item.valorComissao / 2;
      } else if (options.valueMode === 'custom') {
        calculatedValue = options.customValue || item.valorComissao;
      }

      const baseContract = item.numeroContrato || 'CT-2026/001';
      const newContractNum = baseContract.includes(suffix) ? baseContract : `${baseContract}${suffix}`;

      const newAgentesList = options.newAgentes.length > 0 ? options.newAgentes : (item.captadores || item.agentes || []);

      return {
        ...item,
        id: newId,
        numeroContrato: newContractNum,
        tipoContrato: options.newTipoContrato || item.tipoContrato || 'Intermediação Comercial',
        clienteNome: options.newClienteNome || item.clienteNome,
        clube: options.newClube || item.clube || options.newClienteNome || item.clienteNome,
        captadores: newAgentesList,
        agentes: newAgentesList,
        valorComissao: calculatedValue,
        observacoes: item.observacoes 
          ? `${item.observacoes} (Duplicado - ${options.newTipoContrato})`
          : `Duplicado - ${options.newTipoContrato}`,
        criadoEm: new Date().toISOString()
      };
    });

    const updatedList = deduplicateRecords([...newDuplicatedRecords, ...recordsRef.current]);
    recordsRef.current = updatedList;
    setRecords(updatedList);
    saveBatchRecordsToFirestore(newDuplicatedRecords).catch((err) => {
      console.warn('Firestore duplicate batch sync:', err);
      showToast('Erro ao salvar comissões duplicadas na nuvem.', 'error');
    });

    addRecordsToPendingPaste(newDuplicatedRecords.map((r) => r.id));
    sheetSyncEpochRef.current += 1;
    if (hasSheetWriteCredentials()) {
      handleSyncToSheets(updatedList).catch((e) => console.warn('Sync duplicate batch notice:', e));
    }

    showToast(`✨ ${newDuplicatedRecords.length} comissão(ões) duplicada(s) com sucesso para ${options.newTipoContrato}!`, 'success');
    setIsDuplicateModalOpen(false);
    setDuplicateRecordTarget(null);
  };

  const handleOpenEditRecord = (record: CommissionRecord) => {
    setSelectedRecord(record);
    setIsRecordModalOpen(true);
  };

  const handleOpenAddRecord = () => {
    setSelectedRecord(null);
    setIsRecordModalOpen(true);
  };

  const unreadNotifCount = notifications.filter(n => !n.lida).length;

  return (
    <div className="min-h-screen bg-[#f6f7f8] text-zinc-900 flex flex-col font-sans">
      {/* Top Bar Header */}
      <Header
        notifications={notifications}
        emailSettings={emailSettings}
        sheetSettings={sheetSettings}
        onOpenEmailModal={() => setIsEmailModalOpen(true)}
        onOpenSheetsModal={() => setIsSheetsModalOpen(true)}
        onOpenNotifications={() => setIsNotificationsOpen(true)}
        unreadCount={unreadNotifCount}
        cloudStatus={cloudStatus}
        onForceCloudSync={handleForceCloudSync}
      />

      {/* Main Container */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6">
        {/* Main App Navigation Tabs */}
        <nav
          aria-label="Seções principais"
          className="flex items-center gap-6 border-b border-zinc-200 mb-6 overflow-x-auto no-scrollbar"
        >
          <button
            type="button"
            onClick={() => setMainAppTab('inclusao')}
            className={`inline-flex items-center gap-2 pb-3 -mb-px text-sm font-medium border-b-2 transition cursor-pointer whitespace-nowrap ${
              mainAppTab === 'inclusao'
                ? 'border-zinc-900 text-zinc-900'
                : 'border-transparent text-zinc-500 hover:text-zinc-800 hover:border-zinc-300'
            }`}
          >
            <FileSpreadsheet className="w-4 h-4 flex-shrink-0" />
            <span>Comissões</span>
          </button>

          <button
            type="button"
            onClick={() => setMainAppTab('dashboard')}
            className={`inline-flex items-center gap-2 pb-3 -mb-px text-sm font-medium border-b-2 transition cursor-pointer whitespace-nowrap ${
              mainAppTab === 'dashboard'
                ? 'border-zinc-900 text-zinc-900'
                : 'border-transparent text-zinc-500 hover:text-zinc-800 hover:border-zinc-300'
            }`}
          >
            <LayoutDashboard className="w-4 h-4 flex-shrink-0" />
            <span>Dashboard</span>
          </button>

          <button
            type="button"
            onClick={() => setMainAppTab('sincronizacao')}
            className={`inline-flex items-center gap-2 pb-3 -mb-px text-sm font-medium border-b-2 transition cursor-pointer whitespace-nowrap ${
              mainAppTab === 'sincronizacao'
                ? 'border-zinc-900 text-zinc-900'
                : 'border-transparent text-zinc-500 hover:text-zinc-800 hover:border-zinc-300'
            }`}
          >
            <RefreshCw className="w-4 h-4 flex-shrink-0" />
            <span>Sincronização</span>
          </button>
        </nav>

        {/* Banner only when user actively configured auto-sync and it hit a real error */}
        {sheetWriteError && hasSheetWriteCredentials() && (
          <div className={`mb-6 px-4 py-3.5 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 border ${
            sheetWriteError && !needsSheetWriteAuth
              ? 'bg-rose-50 border-rose-200 text-rose-900'
              : 'bg-amber-50 border-amber-200 text-amber-900'
          }`}>
            <div className="text-sm">
              <p className="font-medium">
                {sheetWriteError && !needsSheetWriteAuth
                  ? 'Erro ao sincronizar automaticamente com a planilha Google.'
                  : 'Alterações salvas na nuvem, aguardando envio para a planilha Google.'}
              </p>
              <p className={`text-xs mt-0.5 ${sheetWriteError && !needsSheetWriteAuth ? 'text-rose-800/90' : 'text-amber-800/80'}`}>
                {sheetWriteError || 'Conecte sua conta Google ou configure a URL do Apps Script para gravar automaticamente.'}
              </p>
            </div>
            <div className="flex items-center gap-2 flex-shrink-0">
              <button
                type="button"
                onClick={handleConnectGoogleAndSync}
                className="px-3.5 py-2 bg-zinc-900 hover:bg-zinc-800 text-white rounded-lg text-xs font-medium transition cursor-pointer whitespace-nowrap"
              >
                {sheetWriteError && !needsSheetWriteAuth ? 'Tentar enviar agora' : 'Conectar e enviar'}
              </button>
              <button
                type="button"
                onClick={() => setIsSheetsModalOpen(true)}
                className="px-3.5 py-2 bg-white hover:bg-zinc-50 text-zinc-700 border border-zinc-200 rounded-lg text-xs font-medium transition cursor-pointer whitespace-nowrap"
              >
                Configurar
              </button>
            </div>
          </div>
        )}

        {mainAppTab === 'inclusao' && (
          <div className="space-y-6">
            {/* Contract PDF Uploader */}
            <ContractUploader
              onContractExtracted={handleContractExtracted}
              isProcessing={false}
              userEmail={emailSettings.userEmail}
            />

            {/* Batch ready to paste into the master Google Sheet (only shows when user added/edited entries) */}
            <PendingPastePanel
              records={pendingPasteRecords}
              spreadsheetUrl={sheetSettings.spreadsheetUrl}
              onRemoveFromBatch={removeFromPendingPaste}
              onClearBatch={() => {
                clearPendingPaste();
                showToast('Lote de colagem limpo. Seus lançamentos continuam salvos no app.', 'info');
              }}
              onNotify={showToast}
            />

            {/* Spreadsheet Table */}
            <SpreadsheetTable
              records={records}
              selectedYear={selectedYear}
              activeTab={dashboardTab}
              onTabChange={setDashboardTab}
              onUpdateRecord={handleUpdateRecord}
              onDeleteRecord={handleDeleteRecord}
              onDuplicateRecord={handleDuplicateRecord}
              onAddNewRecord={handleOpenAddRecord}
              onOpenEmailModal={() => setIsEmailModalOpen(true)}
              onViewRecordDetail={handleOpenEditRecord}
              onDeduplicateRecords={handleDeduplicateRecords}
              onSeparateAtletas={handleSeparateAtletas}
            />
          </div>
        )}

        {mainAppTab === 'dashboard' && (
          <DashboardView
            records={records}
            selectedYear={selectedYear}
            onSelectYear={setSelectedYear}
            availableYears={availableYears}
            onOpenRecordDetail={handleOpenEditRecord}
            onNavigateToTable={handleNavigateToTable}
          />
        )}

        {mainAppTab === 'sincronizacao' && (
          <div className="space-y-6">
            <PendingPastePanel
              records={pendingPasteRecords}
              spreadsheetUrl={sheetSettings.spreadsheetUrl}
              onRemoveFromBatch={removeFromPendingPaste}
              onClearBatch={() => {
                clearPendingPaste();
                showToast('Lote de colagem limpo. Seus lançamentos continuam salvos no app.', 'info');
              }}
              onNotify={showToast}
            />
            <SyncView
              records={records}
              sheetSettings={sheetSettings}
              onSaveSettings={handleUpdateSheetSettings}
              onSyncToSheets={handleSyncToSheets}
              onImportFromSheets={handleImportFromSheets}
              isSyncing={isSheetsSyncing}
              sheetWriteError={sheetWriteError}
              onDeduplicateRecords={handleDeduplicateRecords}
              onSeparateAtletas={handleSeparateAtletas}
            />
          </div>
        )}
      </main>

      {/* Footer */}
      <footer className="bg-white border-t border-zinc-200 py-4 text-xs text-zinc-500">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="font-medium text-zinc-700">Márcio Bittencourt Sports</span>
            <span className="text-zinc-300">·</span>
            <span>Controle de comissões e notas fiscais</span>
          </div>
          <a
            href={sheetSettings.spreadsheetUrl}
            target="_blank"
            rel="noreferrer"
            className="text-zinc-600 hover:text-zinc-900 font-medium transition"
          >
            Abrir Google Sheets ↗
          </a>
        </div>
      </footer>

      {/* Modals */}
      <EmailModal
        isOpen={isEmailModalOpen}
        onClose={() => setIsEmailModalOpen(false)}
        emailSettings={emailSettings}
        onUpdateSettings={handleUpdateEmailSettings}
        records={records}
      />

      <GoogleSheetsModal
        isOpen={isSheetsModalOpen}
        onClose={() => setIsSheetsModalOpen(false)}
        records={records}
        sheetSettings={sheetSettings}
        onSaveSettings={handleUpdateSheetSettings}
        onSyncToSheets={handleSyncToSheets}
        onImportFromSheets={handleImportFromSheets}
        isSyncing={isSheetsSyncing}
        sheetWriteError={sheetWriteError}
      />

      <NotificationCenter
        isOpen={isNotificationsOpen}
        onClose={() => setIsNotificationsOpen(false)}
        notifications={notifications}
        onMarkAllAsRead={() => setNotifications(notifications.map(n => ({ ...n, lida: true })))}
      />

      <RecordModal
        isOpen={isRecordModalOpen}
        onClose={() => setIsRecordModalOpen(false)}
        record={selectedRecord}
        allRecords={records}
        onSave={handleSaveRecordModal}
        onSaveBatch={handleSaveRecordsBatch}
        onDelete={handleDeleteRecord}
        onDuplicate={handleDuplicateRecord}
      />

      <DuplicateModal
        isOpen={isDuplicateModalOpen}
        record={duplicateRecordTarget}
        allRecords={records}
        onClose={() => setIsDuplicateModalOpen(false)}
        onConfirm={handleConfirmDuplicateOptions}
      />

      {/* Confirmation Modal for Deletion */}
      {recordToDelete && (
        <div className="fixed inset-0 bg-zinc-950/40 backdrop-blur-[2px] z-50 flex items-center justify-center p-4">
          <div className="bg-white border border-zinc-200 rounded-xl shadow-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2 bg-rose-50 text-rose-600 rounded-lg flex-shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-semibold text-zinc-900">Excluir comissão</h3>
                <p className="text-sm text-zinc-500 mt-0.5">
                  Tem certeza que deseja remover este registro da planilha?
                </p>
              </div>
            </div>

            <div className="p-3.5 bg-zinc-50 border border-zinc-200 rounded-lg text-xs text-zinc-700 space-y-1.5">
              <div className="flex justify-between gap-4">
                <span className="text-zinc-500">Clube / Cliente</span>
                <span className="font-medium text-zinc-900 text-right">{recordToDelete.clube || recordToDelete.clienteNome}</span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-zinc-500">Atleta</span>
                <span className="font-medium text-zinc-900 text-right">{recordToDelete.atleta || '-'}</span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-zinc-500">Valor MMB</span>
                <span className="font-medium font-mono tabular-nums text-zinc-900">
                  R$ {(recordToDelete.valorComissao || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                </span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-zinc-500">Parcela</span>
                <span className="font-medium font-mono tabular-nums text-zinc-900">
                  {recordToDelete.parcelaAtual || 1}/{recordToDelete.totalParcelas || 1}
                </span>
              </div>
            </div>

            <p className="text-xs text-zinc-500">
              Esta ação atualiza imediatamente o aplicativo e o Google Sheets conectado.
            </p>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-zinc-100">
              <button
                type="button"
                onClick={() => setRecordToDelete(null)}
                className="px-4 py-2 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-sm font-medium transition cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={executeDeleteRecord}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-sm font-medium transition cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
                <span>Excluir</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Toast Notification */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 flex items-center gap-2.5 px-4 py-3 bg-zinc-900 text-white rounded-xl shadow-lg text-sm font-medium max-w-md">
          <CheckCircle2
            className={`w-4 h-4 flex-shrink-0 ${
              toast.type === 'error'
                ? 'text-rose-400'
                : toast.type === 'info'
                  ? 'text-zinc-400'
                  : 'text-emerald-400'
            }`}
          />
          <span>{toast.message}</span>
        </div>
      )}
    </div>
  );
}
