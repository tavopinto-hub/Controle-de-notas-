/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { Header } from './components/Header';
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
import { CommissionRecord, ContractAnalysisResult, AppNotification, EmailSettings, GoogleSheetSettings } from './types';
import { CheckCircle2, FileSpreadsheet, RefreshCw, Trash2, LayoutDashboard } from 'lucide-react';
import { initAuth, getCachedAccessToken, clearCachedAccessToken, googleSignIn } from './lib/googleAuth';
import { getRecordYear } from './utils/dateUtils';
import { normalizeRecordsClubeAtleta, cleanClubeAndAtleta, propagateAthleteInfoToAllRecords } from './utils/athleteUtils';
import {
  extractGidFromUrl,
  fetchSheetRecordsDirectly,
  fetchSheetMatrixViaOAuth,
  upsertRecordsToSheetsViaOAuth,
  deleteRecordFromSheetsViaOAuth,
  fetchSheetMatrixViaWebApp,
  upsertRecordsToSheetsViaWebApp,
  deleteRecordFromSheetsViaWebApp,
  parseSheetMatrixToRecords,
  reconcileSheetRecordsWithOutbox,
  filterRecordsInsertedSince,
  UpsertSyncResult
} from './utils/sheetsClient';

const STORAGE_KEY_RECORDS = 'app_commission_records_v1';
const STORAGE_KEY_EMAIL = 'app_email_settings_v1';
const STORAGE_KEY_SHEETS = 'app_sheets_settings_v1';
const STORAGE_KEY_PENDING_PASTE = 'mbs_pending_paste_ids_v1';
const STORAGE_KEY_OUTBOX = 'mbs_pending_outbox_v1';
const STORAGE_KEY_PENDING_DELETES = 'mbs_pending_deletes_v1';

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
    const raw = rec.clienteNome || rec.clube || '';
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
    const raw = rec.clienteNome || '';
    clube = raw.split('(')[0].split('-')[0].split('/')[0];
  }
  return clube.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '').trim();
};

// Comprehensive Deduplication helper
export const deduplicateRecords = (recordsList: CommissionRecord[]): CommissionRecord[] => {
  const seenIds = new Set<string>();
  const seenKeys = new Set<string>();
  const result: CommissionRecord[] = [];

  for (const rec of recordsList) {
    if (!rec || !rec.id) continue;
    if (seenIds.has(rec.id)) continue;

    const athleteKey = getNormalizedAthleteKey(rec);
    const clubKey = getNormalizedClubKey(rec);
    const clienteKey = (rec.clienteNome || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '').trim();
    const vencISO = normalizeDateISO(rec.dataVencimentoNF);
    const monthISO = vencISO.substring(0, 7);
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
    const fullUniqueKey = `key:${rec.id}:${contractDisc}:${athleteKey}:${clubKey}:${tipoKey}:${agentesKey}:${parcStr}:${monthISO}:${valor}:${statusNfKey}:${statusPagKey}:${obsKey}`;

    if (seenKeys.has(fullUniqueKey)) continue;

    seenIds.add(rec.id);
    seenKeys.add(fullUniqueKey);
    result.push(rec);
  }

  return result;
};

// Return ONLY records that are new or had any field changed compared to previous list
const getChangedRecords = (prevList: CommissionRecord[], nextList: CommissionRecord[]): CommissionRecord[] => {
  const prevById = new Map(prevList.map((r) => [r.id, r]));
  const changed: CommissionRecord[] = [];
  for (const rec of nextList) {
    const prev = prevById.get(rec.id);
    if (!prev || JSON.stringify(prev) !== JSON.stringify(rec)) {
      changed.push(rec);
    }
  }
  return changed;
};

const loadJsonArray = <T,>(key: string): T[] => {
  try {
    const saved = localStorage.getItem(key);
    if (!saved) return [];
    const parsed = JSON.parse(saved);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

export default function App() {
  // Durable local outbox: EVERY new/edited record created in the app stays here until Google Sheets confirms write!
  const [pendingOutbox, setPendingOutbox] = useState<CommissionRecord[]>(() =>
    loadJsonArray<CommissionRecord>(STORAGE_KEY_OUTBOX).filter((r) => r && typeof r.id === 'string')
  );

  // Durable delete queue: deleted records stay hidden from sheet pulls until Google Sheets confirms delete
  const [pendingDeletes, setPendingDeletes] = useState<CommissionRecord[]>(() =>
    loadJsonArray<CommissionRecord>(STORAGE_KEY_PENDING_DELETES).filter((r) => r && typeof r.id === 'string')
  );

  // Load last cached spreadsheet mirror immediately (NEVER fall back to stale hardcoded fake data!)
  const [records, setRecords] = useState<CommissionRecord[]>(() => {
    const cached = loadJsonArray<CommissionRecord>(STORAGE_KEY_RECORDS).filter(
      (r: any) => r && r.id && !r.id.startsWith('rec-00') && r.clienteNome !== 'Nexus Tecnologia S.A.'
    );
    const outbox = loadJsonArray<CommissionRecord>(STORAGE_KEY_OUTBOX).filter((r) => r && typeof r.id === 'string');
    const delIds = new Set(loadJsonArray<CommissionRecord>(STORAGE_KEY_PENDING_DELETES).map((r) => r.id));
    if (cached.length > 0 || outbox.length > 0) {
      const { records: reconciled } = reconcileSheetRecordsWithOutbox(cached, outbox, Array.from(delIds));
      return normalizeRecordsClubeAtleta(deduplicateRecords(reconciled));
    }
    return [];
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

  const [mainAppTab, setMainAppTab] = useState<'inclusao' | 'dashboard' | 'sincronizacao'>('inclusao');
  const [selectedYear, setSelectedYear] = useState<string>('ALL');
  const [dashboardTab, setDashboardTab] = useState<'all' | 'nao_emitida' | 'fora_prazo' | 'emitida' | 'nao_autorizada' | 'pago'>('all');

  const handleNavigateToTable = (statusFilter?: 'all' | 'nao_emitida' | 'fora_prazo' | 'emitida' | 'nao_autorizada' | 'pago') => {
    if (statusFilter) setDashboardTab(statusFilter);
    setMainAppTab('inclusao');
  };

  const availableYears = useMemo(() => {
    const yearsSet = new Set<string>();
    records.forEach((rec) => {
      const yr = getRecordYear(rec);
      if (yr && yr !== 'Outros') yearsSet.add(yr);
    });
    yearsSet.add(new Date().getFullYear().toString());
    yearsSet.add('2026');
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
  const [sheetStatus, setSheetStatus] = useState<'connecting' | 'synced' | 'error'>('connecting');
  const [needsSheetWriteAuth, setNeedsSheetWriteAuth] = useState(false);
  const [sheetWriteError, setSheetWriteError] = useState<string | null>(null);
  const [pendingPasteIds, setPendingPasteIds] = useState<string[]>(() =>
    loadJsonArray<string>(STORAGE_KEY_PENDING_PASTE).filter((id): id is string => typeof id === 'string')
  );

  // Refs to prevent stale closures during async sheet pulls/pushes
  const recordsRef = useRef<CommissionRecord[]>(records);
  const pendingOutboxRef = useRef<CommissionRecord[]>(pendingOutbox);
  const pendingDeletesRef = useRef<CommissionRecord[]>(pendingDeletes);
  const sheetSettingsRef = useRef<GoogleSheetSettings>(sheetSettings);
  const isSheetsSyncingRef = useRef(false);
  const lastSheetWriteAtRef = useRef(0);
  const sheetSyncEpochRef = useRef(0);
  const pendingSheetRecordsQueueRef = useRef<Map<string, CommissionRecord>>(new Map());
  const pendingSheetDeletesQueueRef = useRef<Map<string, CommissionRecord>>(new Map());
  const flushSheetPushRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    recordsRef.current = records;
    try {
      localStorage.setItem(STORAGE_KEY_RECORDS, JSON.stringify(records));
    } catch (e) {
      console.error(e);
    }
  }, [records]);

  useEffect(() => {
    pendingOutboxRef.current = pendingOutbox;
    try {
      localStorage.setItem(STORAGE_KEY_OUTBOX, JSON.stringify(pendingOutbox));
    } catch (e) {
      console.error(e);
    }
  }, [pendingOutbox]);

  useEffect(() => {
    pendingDeletesRef.current = pendingDeletes;
    try {
      localStorage.setItem(STORAGE_KEY_PENDING_DELETES, JSON.stringify(pendingDeletes));
    } catch (e) {
      console.error(e);
    }
  }, [pendingDeletes]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_PENDING_PASTE, JSON.stringify(pendingPasteIds));
    } catch {
      // ignore storage errors
    }
  }, [pendingPasteIds]);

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

  const handleUpdateSheetSettings = useCallback((nextSettings: GoogleSheetSettings) => {
    sheetSettingsRef.current = nextSettings;
    setSheetSettings(nextSettings);
    persistSheetSettingsLocally(nextSettings);
    if (nextSettings.webAppUrl || nextSettings.accessToken || getCachedAccessToken()) {
      setNeedsSheetWriteAuth(false);
    }
  }, []);

  const handleUpdateEmailSettings = useCallback((nextEmailSettings: EmailSettings) => {
    setEmailSettings(nextEmailSettings);
    try {
      localStorage.setItem(STORAGE_KEY_EMAIL, JSON.stringify(nextEmailSettings));
    } catch (e) {
      console.error(e);
    }
  }, []);

  // Durable Outbox helpers (guarantees ZERO lost local records)
  const addToPendingOutbox = useCallback((items: CommissionRecord[]) => {
    if (!items.length) return;
    const incomingIds = new Set(items.map((r) => r.id));
    setPendingDeletes((prev) => {
      const next = prev.filter((r) => !incomingIds.has(r.id));
      pendingDeletesRef.current = next;
      return next;
    });
    setPendingOutbox((prev) => {
      const map = new Map(prev.map((r) => [r.id, r]));
      items.forEach((r) => {
        if (r?.id) map.set(r.id, r);
      });
      const next = Array.from(map.values());
      pendingOutboxRef.current = next;
      return next;
    });
  }, []);

  const removeIdsFromPendingOutbox = useCallback((ids: Iterable<string>) => {
    const idSet = new Set(ids);
    if (!idSet.size) return;
    setPendingOutbox((prev) => {
      const next = prev.filter((r) => !idSet.has(r.id));
      pendingOutboxRef.current = next;
      return next;
    });
  }, []);

  const addToPendingDeletes = useCallback((rec: CommissionRecord) => {
    setPendingOutbox((prev) => {
      const next = prev.filter((r) => r.id !== rec.id);
      pendingOutboxRef.current = next;
      return next;
    });
    setPendingDeletes((prev) => {
      if (prev.some((d) => d.id === rec.id)) return prev;
      const next = [...prev, rec];
      pendingDeletesRef.current = next;
      return next;
    });
  }, []);

  const removeIdFromPendingDeletes = useCallback((id: string) => {
    setPendingDeletes((prev) => {
      const next = prev.filter((r) => r.id !== id);
      pendingDeletesRef.current = next;
      return next;
    });
  }, []);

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

  const parseJsonSafely = async (res: Response): Promise<any> => {
    const raw = await res.text();
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  };

  /**
   * SHEET-FIRST PULL (Google Sheets -> App):
   * Reads the real live Google Sheet and mirrors it 1:1 into the app,
   * while ALWAYS preserving any unsynced local records in `pendingOutbox` so nothing is ever lost.
   */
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
    setSheetStatus('connecting');

    try {
      const activeToken = activeSettings.accessToken || getCachedAccessToken();
      const gid = extractGidFromUrl(activeSettings.spreadsheetUrl);
      let loadedRecords: CommissionRecord[] = [];
      let serverResponded = false;
      let serverAuthRequired = false;
      let serverSource = '';
      let serverWebAppWarning: string | undefined;
      let serverError: string | undefined;

      // 1. Direct Browser OAuth API v4 (reads A:Z dynamically)
      if (activeToken && activeSettings.spreadsheetId) {
        const directOAuth = await fetchSheetMatrixViaOAuth(
          activeSettings.spreadsheetId,
          activeSettings.sheetName,
          activeToken
        );
        if (directOAuth.ok && Array.isArray(directOAuth.rows) && directOAuth.rows.length > 1) {
          serverResponded = true;
          serverSource = 'oauth-direct';
          loadedRecords = parseSheetMatrixToRecords(directOAuth.rows);
        } else {
          if (directOAuth.authRequired) {
            clearCachedAccessToken();
            serverAuthRequired = true;
          }
          if (directOAuth.error) serverError = directOAuth.error;
        }
      }

      // 2. Direct Browser Public CSV Export (reads 100% of rows; avoids gviz 11-row truncation and stale WebApp deployments)
      if (!serverResponded && activeSettings.spreadsheetId) {
        try {
          const csvRecords = await fetchSheetRecordsDirectly(activeSettings.spreadsheetId, gid);
          if (csvRecords.length > 0) {
            loadedRecords = csvRecords;
            serverResponded = true;
            serverSource = 'csv-direct';
            serverError = undefined;
          }
        } catch (directErr: any) {
          if (!silent) console.warn('Direct Google Sheets fetch skipped:', directErr);
          serverError = directErr?.message || serverError;
        }
      }

      // 3. Direct Browser Apps Script WebApp ?action=read (for private sheets without OAuth)
      if (!serverResponded && activeSettings.webAppUrl) {
        const webAppRes = await fetchSheetMatrixViaWebApp(
          activeSettings.webAppUrl,
          activeSettings.sheetName
        );
        if (webAppRes.ok && Array.isArray(webAppRes.rows) && webAppRes.rows.length > 1) {
          serverResponded = true;
          serverSource = 'webapp-direct';
          loadedRecords = parseSheetMatrixToRecords(webAppRes.rows);
          serverError = undefined;
        } else if (webAppRes.error) {
          serverWebAppWarning = webAppRes.error;
        }
      }

      // 4. Optional Express server fallback (for AI Studio environment)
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
          console.warn('Server sheets read endpoint unavailable:', serverErr);
        }
      }

      // Discard stale read if the user made a local change while reading
      if (sheetSyncEpochRef.current !== startEpoch) {
        setSheetStatus('synced');
        return { ok: true, source: serverSource, addedCount: 0, updatedCount: 0, message: 'Leitura ignorada para preservar alteração recente feita no app.' };
      }

      if (serverResponded) {
        const previousRecords = recordsRef.current;
        const { records: reconciled, confirmedOutboxIds, preservedOutboxCount } = reconcileSheetRecordsWithOutbox(
          loadedRecords,
          pendingOutboxRef.current,
          pendingDeletesRef.current.map((d) => d.id)
        );
        const normalizedMirror = normalizeRecordsClubeAtleta(deduplicateRecords(reconciled));

        if (confirmedOutboxIds.length > 0) {
          removeIdsFromPendingOutbox(confirmedOutboxIds);
          setPendingPasteIds((prev) => prev.filter((id) => !new Set(confirmedOutboxIds).has(id)));
        }

        const prevById = new Map(previousRecords.map((r) => [r.id, r]));
        const addedCount = normalizedMirror.filter((r) => !prevById.has(r.id)).length;
        const updatedCount = normalizedMirror.filter((r) => {
          const p = prevById.get(r.id);
          return p && JSON.stringify(p) !== JSON.stringify(r);
        }).length;
        const removedCount = previousRecords.filter((r) => !normalizedMirror.some((n) => n.id === r.id)).length;
        const hasDiff = addedCount > 0 || updatedCount > 0 || removedCount > 0;

        recordsRef.current = normalizedMirror;
        setRecords(normalizedMirror);
        setSheetStatus(serverWebAppWarning ? 'error' : 'synced');

        if (serverWebAppWarning) {
          setSheetWriteError(serverWebAppWarning);
        }

        // Only update lastSyncedAt when read actually succeeded
        const nextSettings: GoogleSheetSettings = {
          ...activeSettings,
          lastSyncedAt: new Date().toISOString()
        };
        sheetSettingsRef.current = nextSettings;
        setSheetSettings(nextSettings);
        persistSheetSettingsLocally(nextSettings);

        const parts: string[] = [];
        if (addedCount > 0) parts.push(`+${addedCount} nova(s)`);
        if (updatedCount > 0) parts.push(`${updatedCount} atualizada(s)`);
        if (removedCount > 0) parts.push(`${removedCount} removida(s)`);
        const pendingNote = preservedOutboxCount > 0 ? ` (${preservedOutboxCount} pendente(s) local preservada(s))` : '';
        const msg = hasDiff
          ? `Planilha espelhada (${normalizedMirror.length} linhas): ${parts.join(', ')}${pendingNote}.`
          : `Planilha atualizada: ${normalizedMirror.length} linha(s) espelhada(s)${pendingNote}.`;

        if (!silent || (hasDiff && previousRecords.length > 0)) {
          showToast(msg, hasDiff ? 'success' : 'info');
        }

        return { ok: true, source: serverSource, addedCount, updatedCount, webAppWarning: serverWebAppWarning, message: msg };
      }

      if (serverAuthRequired) {
        setSheetStatus('error');
        const msg = 'Conecte sua conta Google ou configure a URL do Apps Script para ler a planilha.';
        if (!silent) showToast(msg, 'info');
        return { ok: false, authRequired: true, error: msg };
      }

      setSheetStatus('error');
      const failMsg = serverWebAppWarning || serverError || 'Não foi possível ler a planilha do Google Sheets.';
      if (!silent) showToast(failMsg, 'error');
      return { ok: false, error: failMsg, webAppWarning: serverWebAppWarning };
    } catch (err: any) {
      setSheetStatus('error');
      const msg = err?.message || 'Erro ao ler a planilha.';
      console.error('Erro ao importar do Google Sheets:', err);
      if (!silent) showToast(`Erro: ${msg}`, 'error');
      return { ok: false, error: msg };
    } finally {
      isSheetsSyncingRef.current = false;
      setIsSheetsSyncing(false);
      if ((pendingSheetRecordsQueueRef.current.size > 0 || pendingSheetDeletesQueueRef.current.size > 0) && flushSheetPushRef.current) {
        window.setTimeout(() => flushSheetPushRef.current?.(), 50);
      }
    }
  }, [showToast, removeIdsFromPendingOutbox]);

  // Initial immediate Sheet pull on startup (no Firestore blocking!)
  useEffect(() => {
    handleImportFromSheets({ silent: true }).catch(() => {});
  }, [handleImportFromSheets]);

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

  // Automatic polling: pull live Google Sheet every 15s when visible and on tab focus
  useEffect(() => {
    const canAutoPull = () => {
      const s = sheetSettingsRef.current;
      const recentlyWrote = Date.now() - lastSheetWriteAtRef.current < 4000;
      const hasQueuedWrite =
        pendingSheetRecordsQueueRef.current.size > 0 ||
        pendingSheetDeletesQueueRef.current.size > 0;
      return !recentlyWrote && !hasQueuedWrite && Boolean(s.spreadsheetId || s.webAppUrl);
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

  // Incremental Google Sheets Push handler (App -> Google Sheets): NEVER wipes the sheet or duplicates rows
  const handleSyncToSheets = useCallback(async (
    targetRecords?: CommissionRecord[],
    isUserInitiated: boolean = false,
    settingsOverride?: GoogleSheetSettings
  ): Promise<{ ok: boolean; addedCount?: number; updatedCount?: number; skippedCount?: number; message?: string; error?: string }> => {
    const recordsToSync = targetRecords ?? (pendingOutboxRef.current.length > 0 ? pendingOutboxRef.current : recordsRef.current);

    if (recordsToSync.length === 0) {
      return { ok: true, addedCount: 0, updatedCount: 0, skippedCount: 0, message: 'Nenhum registro pendente para enviar.' };
    }

    if (isSheetsSyncingRef.current) {
      recordsToSync.forEach((rec) => {
        if (rec?.id) {
          pendingSheetDeletesQueueRef.current.delete(rec.id);
          pendingSheetRecordsQueueRef.current.set(rec.id, rec);
        }
      });
      sheetSyncEpochRef.current += 1;
      return { ok: true, message: 'Alteração na fila de envio incremental.' };
    }

    isSheetsSyncingRef.current = true;
    setIsSheetsSyncing(true);
    setSheetStatus('connecting');

    try {
      const activeSettings = settingsOverride || sheetSettingsRef.current;
      const activeToken = activeSettings.accessToken || getCachedAccessToken();
      let upsertRes: UpsertSyncResult | null = null;
      let directErrMsg: string | undefined;
      let directAuthRequired = false;

      // 1. Direct Browser OAuth API v4 incremental upsert (dynamic columns A:Z)
      if (activeToken && activeSettings.spreadsheetId) {
        const oauthRes = await upsertRecordsToSheetsViaOAuth(
          activeSettings.spreadsheetId,
          activeSettings.sheetName,
          recordsToSync,
          activeToken
        );
        if (oauthRes.ok) {
          upsertRes = oauthRes;
        } else {
          if (oauthRes.authRequired) {
            clearCachedAccessToken();
            directAuthRequired = true;
          }
          directErrMsg = oauthRes.error;
        }
      }

      // 2. Direct Browser Apps Script WebApp incremental upsert (v3.2 dynamic columns)
      if (!upsertRes && activeSettings.webAppUrl) {
        const webAppRes = await upsertRecordsToSheetsViaWebApp(
          activeSettings.webAppUrl,
          activeSettings.sheetName,
          recordsToSync
        );
        if (webAppRes.ok) {
          upsertRes = webAppRes;
          directErrMsg = undefined;
          directAuthRequired = false;
        } else {
          directErrMsg = webAppRes.error || directErrMsg;
        }
      }

      if (!upsertRes) {
        if (!activeToken && !activeSettings.webAppUrl) {
          directAuthRequired = true;
          directErrMsg = 'Salvo localmente (não será perdido). Conecte sua conta Google ou configure o Apps Script v3.2 para enviar à planilha.';
        }
        const errMsg = directErrMsg || 'Falha ao gravar alterações na planilha.';
        setSheetWriteError(errMsg);
        setNeedsSheetWriteAuth(directAuthRequired);
        setSheetStatus(directAuthRequired ? 'synced' : 'error');
        showToast(
          isUserInitiated
            ? errMsg
            : 'Salvo no app com segurança. Conecte o Google ou Apps Script para gravar na planilha.',
          directAuthRequired ? 'info' : 'error'
        );
        return { ok: false, error: errMsg };
      }

      const added = upsertRes.addedCount ?? 0;
      const updated = upsertRes.updatedCount ?? 0;
      const skipped = upsertRes.skippedCount ?? 0;
      const syncedIds = recordsToSync.map((r) => r.id);
      const syncedIdSet = new Set(syncedIds);

      lastSheetWriteAtRef.current = Date.now();
      removeIdsFromPendingOutbox(syncedIds);
      setPendingPasteIds((prev) => prev.filter((id) => !syncedIdSet.has(id)));
      setNeedsSheetWriteAuth(false);
      setSheetWriteError(null);
      setSheetStatus('synced');

      const nextSettings: GoogleSheetSettings = {
        ...activeSettings,
        accessToken: activeToken || activeSettings.accessToken,
        lastSyncedAt: new Date().toISOString(),
        isConnected: true
      };
      sheetSettingsRef.current = nextSettings;
      setSheetSettings(nextSettings);
      persistSheetSettingsLocally(nextSettings);

      let summaryMsg: string;
      if (added === 0 && updated === 0) {
        summaryMsg = skipped > 0
          ? `Planilha já atualizada (${skipped} linha(s) já existente(s), nenhuma duplicada).`
          : 'Planilha já está atualizada.';
      } else {
        const parts: string[] = [];
        if (added > 0) parts.push(`+${added} nova(s)`);
        if (updated > 0) parts.push(`${updated} atualizada(s)`);
        if (skipped > 0) parts.push(`${skipped} já existente(s)`);
        summaryMsg = `Planilha alimentada: ${parts.join(', ')}.`;
      }

      showToast(summaryMsg, added === 0 && updated === 0 ? 'info' : 'success');
      return {
        ok: true,
        addedCount: added,
        updatedCount: updated,
        skippedCount: skipped,
        message: summaryMsg
      };
    } catch (err: any) {
      const msg = err?.message || 'Verifique a conexão na aba Sincronização.';
      console.error('Erro ao sincronizar com Google Sheets:', err);
      setSheetWriteError(msg);
      setSheetStatus('error');
      showToast(`Erro ao alimentar Google Sheets: ${msg}`, 'error');
      return { ok: false, error: msg };
    } finally {
      isSheetsSyncingRef.current = false;
      setIsSheetsSyncing(false);
      if (pendingSheetRecordsQueueRef.current.size > 0 || pendingSheetDeletesQueueRef.current.size > 0) {
        window.setTimeout(() => flushSheetPushRef.current?.(), 100);
      }
    }
  }, [removeIdsFromPendingOutbox, showToast]);

  // Incremental single-row delete handler
  const handleDeleteFromSheets = useCallback(async (recordToRemove: CommissionRecord): Promise<boolean> => {
    if (!hasSheetWriteCredentials()) return false;

    if (isSheetsSyncingRef.current) {
      pendingSheetRecordsQueueRef.current.delete(recordToRemove.id);
      pendingSheetDeletesQueueRef.current.set(recordToRemove.id, recordToRemove);
      sheetSyncEpochRef.current += 1;
      return true;
    }

    isSheetsSyncingRef.current = true;
    setIsSheetsSyncing(true);
    try {
      const activeSettings = sheetSettingsRef.current;
      const activeToken = activeSettings.accessToken || getCachedAccessToken();
      let delRes: UpsertSyncResult | null = null;

      if (activeToken && activeSettings.spreadsheetId) {
        const oauthDel = await deleteRecordFromSheetsViaOAuth(
          activeSettings.spreadsheetId,
          activeSettings.sheetName,
          recordToRemove,
          activeToken
        );
        if (oauthDel.ok) {
          delRes = oauthDel;
        } else if (oauthDel.authRequired) {
          clearCachedAccessToken();
          setNeedsSheetWriteAuth(true);
          setSheetWriteError(oauthDel.error || 'Sessão Google expirada.');
        }
      }

      if (!delRes && activeSettings.webAppUrl) {
        const webDel = await deleteRecordFromSheetsViaWebApp(
          activeSettings.webAppUrl,
          activeSettings.sheetName,
          recordToRemove
        );
        if (webDel.ok) {
          delRes = webDel;
        } else if (webDel.error) {
          setSheetWriteError(webDel.error);
        }
      }

      if (delRes?.ok) {
        lastSheetWriteAtRef.current = Date.now();
        removeIdFromPendingDeletes(recordToRemove.id);
        setSheetWriteError(null);
        setSheetStatus('synced');
        return true;
      }
      return false;
    } catch (err) {
      console.warn('Erro ao excluir linha única no Google Sheets:', err);
      return false;
    } finally {
      isSheetsSyncingRef.current = false;
      setIsSheetsSyncing(false);
      if (pendingSheetRecordsQueueRef.current.size > 0 || pendingSheetDeletesQueueRef.current.size > 0) {
        window.setTimeout(() => flushSheetPushRef.current?.(), 100);
      }
    }
  }, [hasSheetWriteCredentials, removeIdFromPendingDeletes]);

  useEffect(() => {
    flushSheetPushRef.current = () => {
      if (pendingSheetDeletesQueueRef.current.size > 0) {
        const firstEntry = pendingSheetDeletesQueueRef.current.entries().next().value;
        if (firstEntry) {
          const [delId, delRec] = firstEntry;
          pendingSheetDeletesQueueRef.current.delete(delId);
          handleDeleteFromSheets(delRec).catch(() => {});
          return;
        }
      }
      if (pendingSheetRecordsQueueRef.current.size > 0) {
        const queued = Array.from(pendingSheetRecordsQueueRef.current.values());
        pendingSheetRecordsQueueRef.current.clear();
        handleSyncToSheets(queued).catch(() => {});
      }
    };
  }, [handleSyncToSheets, handleDeleteFromSheets]);

  // Send pending outbox (new/edited records not yet written to sheet)
  const handleSendPendingOutbox = useCallback(async () => {
    const outbox = pendingOutboxRef.current;
    const deletes = pendingDeletesRef.current;
    if (!outbox.length && !deletes.length) {
      showToast('Tudo já está sincronizado com a planilha.', 'info');
      return;
    }
    if (!hasSheetWriteCredentials()) {
      setIsSheetsModalOpen(true);
      showToast('Configure o Apps Script v3.2 ou conecte sua conta Google para enviar as pendências.', 'info');
      return;
    }
    for (const delRec of deletes) {
      await handleDeleteFromSheets(delRec);
    }
    if (outbox.length > 0) {
      await handleSyncToSheets(outbox, true);
    }
  }, [hasSheetWriteCredentials, handleDeleteFromSheets, handleSyncToSheets, showToast]);

  // Send ONLY the newly created / edited pending batch rows to Google Sheets
  const handleSendPendingBatchToSheets = useCallback(async () => {
    if (!pendingPasteRecords.length) {
      showToast('Nenhuma linha nova no lote para enviar.', 'info');
      return;
    }
    if (!hasSheetWriteCredentials()) {
      setIsSheetsModalOpen(true);
      showToast('Configure o Apps Script v3.2 ou conecte sua conta Google para enviar somente este lote.', 'info');
      return;
    }
    await handleSyncToSheets(pendingPasteRecords, true);
  }, [pendingPasteRecords, hasSheetWriteCredentials, handleSyncToSheets, showToast]);

  // Send ONLY commissions inserted on or after a chosen date
  const handleSendInsertedSince = useCallback(async (sinceIsoDate: string) => {
    const matched = filterRecordsInsertedSince(recordsRef.current, sinceIsoDate);
    if (!matched.length) {
      const msg = 'Nenhuma comissão encontrada a partir dessa data de inserção.';
      showToast(msg, 'info');
      return { ok: true, addedCount: 0, updatedCount: 0, skippedCount: 0, message: msg };
    }
    if (!hasSheetWriteCredentials()) {
      setIsSheetsModalOpen(true);
      const msg = 'Configure o Apps Script v3.2 ou conecte sua conta Google para enviar as comissões novas.';
      showToast(msg, 'info');
      return { ok: false, error: msg };
    }
    return handleSyncToSheets(matched, true);
  }, [hasSheetWriteCredentials, handleSyncToSheets, showToast]);

  const handleConnectGoogleAndSync = useCallback(async () => {
    const activeSettings = sheetSettingsRef.current;
    const targetBatch = pendingOutboxRef.current.length > 0
      ? pendingOutboxRef.current
      : (pendingPasteRecords.length > 0 ? pendingPasteRecords : undefined);
    if (activeSettings.webAppUrl || activeSettings.accessToken || getCachedAccessToken()) {
      if (pendingDeletesRef.current.length > 0) {
        for (const delRec of pendingDeletesRef.current) {
          await handleDeleteFromSheets(delRec);
        }
      }
      if (targetBatch && targetBatch.length > 0) {
        await handleSyncToSheets(targetBatch, true);
      } else {
        await handleImportFromSheets({ silent: false });
      }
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
      if (targetBatch && targetBatch.length > 0) {
        await handleSyncToSheets(targetBatch, true, updatedSettings);
      }
      await handleImportFromSheets({ silent: false, settingsOverride: updatedSettings });
    } catch (authErr: any) {
      const msg = authErr?.message || 'Autorização Google não concluída.';
      setSheetWriteError(msg);
      setNeedsSheetWriteAuth(true);
      showToast(msg, 'error');
    }
  }, [pendingPasteRecords, handleDeleteFromSheets, handleSyncToSheets, handleImportFromSheets, handleUpdateSheetSettings, showToast]);

  // Header sync button: push pending outbox if possible, then pull fresh mirror from Google Sheets
  const handleForceSheetSync = useCallback(async () => {
    if (hasSheetWriteCredentials()) {
      if (pendingDeletesRef.current.length > 0) {
        for (const delRec of pendingDeletesRef.current) {
          await handleDeleteFromSheets(delRec);
        }
      }
      if (pendingOutboxRef.current.length > 0) {
        await handleSyncToSheets(pendingOutboxRef.current, true);
      }
    }
    await handleImportFromSheets({ silent: false });
  }, [hasSheetWriteCredentials, handleDeleteFromSheets, handleSyncToSheets, handleImportFromSheets]);

  // Manual Deduplication handler
  const handleDeduplicateRecords = () => {
    const current = recordsRef.current;
    const beforeCount = current.length;
    const cleaned = deduplicateRecords(current);
    const removedCount = beforeCount - cleaned.length;

    recordsRef.current = cleaned;
    setRecords(cleaned);

    if (removedCount > 0) {
      showToast(`Removidas ${removedCount} parcela(s) duplicada(s) na visualização do app!`, 'success');
    } else {
      showToast('Nenhuma parcela duplicada encontrada.', 'info');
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
    if (beforeStr !== afterStr) {
      const changed = getChangedRecords(current, cleaned);
      addToPendingOutbox(changed);
      showToast('✨ Atletas colados no clube foram organizados para a coluna Atleta!', 'success');
      if (changed.length > 0 && hasSheetWriteCredentials()) {
        handleSyncToSheets(changed).catch((e) => console.warn('Sync notice:', e));
      }
    } else {
      showToast('Todos os atletas já estão organizados na coluna de Atleta.', 'info');
    }
  };

  // Callback when PDF or text is parsed
  const handleContractExtracted = async (extracted: ContractAnalysisResult, filename: string) => {
    const newRecordsCreated: CommissionRecord[] = [];
    const baseContratoNo = extracted.numeroContrato || `CT-2026/${Math.floor(100 + Math.random() * 900)}`;
    const baseCliente = extracted.clienteNome || 'Cliente Não Identificado';
    const totalParcelas = extracted.parcelas?.length || extracted.numeroParcelas || 1;

    const { clube: cleanedClube, atleta: cleanedAtleta } = cleanClubeAndAtleta(
      extracted.clube,
      extracted.atleta,
      extracted.clienteNome
    );

    const finalClube = (extracted.clube && extracted.clube.trim().length > 0 && extracted.clube !== '-')
      ? extracted.clube.trim()
      : (cleanedClube || baseCliente);

    const finalAtleta = (extracted.atleta && extracted.atleta.trim().length > 0 && extracted.atleta !== '-')
      ? extracted.atleta.trim()
      : (cleanedAtleta || '-');

    const extractedAgentes = extracted.agentes || extracted.captadores || [];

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
          pagoOuNao: 'NÃO',
          observacoes: extracted.observacoes || p.descricao || `Contrato parcelado em ${totalParcelas}x (Arquivo: ${filename})`,
          criadoEm: new Date().toISOString(),
          pdfNomeArquivo: filename,
          agentes: extractedAgentes.length > 0 ? extractedAgentes : undefined,
          captadores: extractedAgentes.length > 0 ? extractedAgentes : undefined,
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
        pagoOuNao: 'NÃO',
        observacoes: extracted.observacoes || `Extraído de ${filename}`,
        criadoEm: new Date().toISOString(),
        pdfNomeArquivo: filename,
        agentes: extractedAgentes.length > 0 ? extractedAgentes : undefined,
        captadores: extractedAgentes.length > 0 ? extractedAgentes : undefined,
        parcelaAtual: 1,
        totalParcelas: 1
      });
    }

    const updatedRecords = deduplicateRecords([...newRecordsCreated, ...recordsRef.current]);
    recordsRef.current = updatedRecords;
    setRecords(updatedRecords);
    addToPendingOutbox(newRecordsCreated);
    addRecordsToPendingPaste(newRecordsCreated.map((r) => r.id));

    const firstRec = newRecordsCreated[0];
    setNotifications((prev) => [{
      id: `notif-${Date.now()}`,
      titulo: totalParcelas > 1 ? `Contrato Parcelado (${totalParcelas}x) Lido` : 'Novo Contrato PDF Lido',
      mensagem: totalParcelas > 1
        ? `Contrato de ${baseCliente} lido com sucesso. Geradas ${totalParcelas} parcelas de comissão com vencimentos mensais.`
        : `Contrato de ${baseCliente} lido com sucesso. Comissão de R$ ${(firstRec.valorComissao || 0).toLocaleString('pt-BR')} preenchida.`,
      tipo: 'sucesso',
      data: 'Agora',
      lida: false
    }, ...prev]);

    setSelectedRecord(firstRec);
    setIsRecordModalOpen(true);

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
          ? `Contrato lido! Geradas ${totalParcelas} parcelas e arquivo Excel baixado.`
          : `Contrato lido com sucesso! Excel baixado e notificação enviada para ${emailSettings.userEmail}.`,
        'success'
      );
    } catch (err) {
      console.error('Erro ao processar envio de e-mail/excel:', err);
      showToast(totalParcelas > 1 ? `${totalParcelas} parcelas geradas!` : 'Novo contrato lido e preenchido!', 'success');
    }

    sheetSyncEpochRef.current += 1;
    if (sheetSettingsRef.current.autoSyncOnUpload !== false && hasSheetWriteCredentials()) {
      handleSyncToSheets(newRecordsCreated).catch((e) => console.warn('Sync Google Sheets notice:', e));
    }
  };

  const handleUpdateRecord = (updatedRecord: CommissionRecord, propagate: boolean = true) => {
    const previousList = recordsRef.current;
    let updatedList = previousList.map((r) => (r.id === updatedRecord.id ? updatedRecord : r));
    if (propagate && updatedRecord.atleta && updatedRecord.atleta !== '-') {
      const { updatedRecords } = propagateAthleteInfoToAllRecords(updatedRecord, updatedList);
      updatedList = updatedRecords;
    }
    const changedRecords = getChangedRecords(previousList, updatedList);
    if (changedRecords.length === 0) changedRecords.push(updatedRecord);

    recordsRef.current = updatedList;
    setRecords(updatedList);
    addToPendingOutbox(changedRecords);
    addRecordsToPendingPaste(changedRecords.map((r) => r.id));
    showToast(`Comissão de ${updatedRecord.clienteNome || updatedRecord.clube || updatedRecord.atleta} atualizada.`);

    sheetSyncEpochRef.current += 1;
    if (hasSheetWriteCredentials()) {
      handleSyncToSheets(changedRecords).catch((e) => console.warn('Sync notice:', e));
    }
  };

  const handleDeleteRecord = (id: string) => {
    const target = recordsRef.current.find((r) => r.id === id);
    if (target) setRecordToDelete(target);
  };

  const executeDeleteRecord = () => {
    if (!recordToDelete) return;
    const deletedRecord = recordToDelete;
    const targetId = deletedRecord.id;
    const targetName = deletedRecord.clienteNome || deletedRecord.clube || 'Comissão';
    sheetSyncEpochRef.current += 1;

    const updatedList = recordsRef.current.filter((r) => r.id !== targetId);
    recordsRef.current = updatedList;
    setRecords(updatedList);
    addToPendingDeletes(deletedRecord);
    removeFromPendingPaste(targetId);
    setRecordToDelete(null);
    setIsRecordModalOpen(false);
    showToast(`Comissão (${targetName}) excluída.`, 'info');

    if (hasSheetWriteCredentials()) {
      handleDeleteFromSheets(deletedRecord).catch((e) => console.warn('Sync delete notice:', e));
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
      showToast(exists ? 'Registro atualizado.' : 'Novo registro salvo com segurança.');
    }

    const changedRecords = getChangedRecords(current, updatedList);
    const recordsToPush = changedRecords.length > 0 ? changedRecords : [recordToSave];

    recordsRef.current = updatedList;
    setRecords(updatedList);
    addToPendingOutbox(recordsToPush);
    addRecordsToPendingPaste(recordsToPush.map((r) => r.id));

    sheetSyncEpochRef.current += 1;
    if (hasSheetWriteCredentials()) {
      handleSyncToSheets(recordsToPush).catch((e) => console.warn('Sync modal notice:', e));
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

    const changedRecords = getChangedRecords(current, updatedList);
    const recordsToPush = changedRecords.length > 0 ? changedRecords : recordsToSave;

    const sortedDates = recordsToSave.map((r) => r.dataVencimentoNF).filter(Boolean).sort();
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
    addToPendingOutbox(recordsToPush);
    addRecordsToPendingPaste(recordsToSave.map((r) => r.id));

    sheetSyncEpochRef.current += 1;
    if (hasSheetWriteCredentials()) {
      handleSyncToSheets(recordsToPush).catch((e) => console.warn('Sync batch modal notice:', e));
    }

    showToast(`✨ ${recordsToSave.length} parcelas salvas${rangeLabel}!`, 'success');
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
      const matching = records.filter((r) =>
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
      if (options.valueMode === 'split50') calculatedValue = item.valorComissao / 2;
      else if (options.valueMode === 'custom') calculatedValue = options.customValue || item.valorComissao;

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
    addToPendingOutbox(newDuplicatedRecords);
    addRecordsToPendingPaste(newDuplicatedRecords.map((r) => r.id));

    sheetSyncEpochRef.current += 1;
    if (hasSheetWriteCredentials()) {
      handleSyncToSheets(newDuplicatedRecords).catch((e) => console.warn('Sync duplicate batch notice:', e));
    }

    showToast(`✨ ${newDuplicatedRecords.length} comissão(ões) duplicada(s) para ${options.newTipoContrato}!`, 'success');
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

  const unreadNotifCount = notifications.filter((n) => !n.lida).length;
  const totalPendingChanges = pendingOutbox.length + pendingDeletes.length;

  return (
    <div className="min-h-screen bg-[#f6f7f8] text-zinc-900 flex flex-col font-sans">
      <Header
        notifications={notifications}
        emailSettings={emailSettings}
        sheetSettings={sheetSettings}
        onOpenEmailModal={() => setIsEmailModalOpen(true)}
        onOpenSheetsModal={() => setIsSheetsModalOpen(true)}
        onOpenNotifications={() => setIsNotificationsOpen(true)}
        unreadCount={unreadNotifCount}
        cloudStatus={sheetStatus}
        pendingCount={totalPendingChanges}
        onForceCloudSync={handleForceSheetSync}
      />

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6">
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
            {totalPendingChanges > 0 && (
              <span className="ml-0.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 font-mono text-[10px] font-semibold tabular-nums">
                {totalPendingChanges}
              </span>
            )}
          </button>
        </nav>

        {/* Durable Outbox / Real Error Banner */}
        {(totalPendingChanges > 0 || (sheetWriteError && hasSheetWriteCredentials())) && (
          <div className={`mb-6 px-4 py-3.5 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 border ${
            sheetWriteError && !needsSheetWriteAuth
              ? 'bg-rose-50 border-rose-200 text-rose-900'
              : 'bg-amber-50 border-amber-200 text-amber-900'
          }`}>
            <div className="text-sm">
              <p className="font-medium">
                {totalPendingChanges > 0
                  ? `${totalPendingChanges} ${totalPendingChanges === 1 ? 'alteração protegida localmente aguardando' : 'alterações protegidas localmente aguardando'} envio para a planilha.`
                  : 'Erro ao sincronizar automaticamente com a planilha Google.'}
              </p>
              <p className={`text-xs mt-0.5 ${sheetWriteError && !needsSheetWriteAuth ? 'text-rose-800/90' : 'text-amber-800/80'}`}>
                {sheetWriteError || 'Seus novos registros estão seguros neste navegador e não serão apagados ao atualizar a planilha.'}
              </p>
            </div>
            <div className="flex items-center gap-2 flex-shrink-0">
              <button
                type="button"
                onClick={totalPendingChanges > 0 && hasSheetWriteCredentials() ? handleSendPendingOutbox : handleConnectGoogleAndSync}
                disabled={isSheetsSyncing}
                className="px-3.5 py-2 bg-zinc-900 hover:bg-zinc-800 text-white rounded-lg text-xs font-medium transition disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                {isSheetsSyncing
                  ? 'Enviando...'
                  : hasSheetWriteCredentials()
                    ? 'Enviar pendentes'
                    : 'Conectar e enviar'}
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
            <ContractUploader
              onContractExtracted={handleContractExtracted}
              isProcessing={false}
              userEmail={emailSettings.userEmail}
            />

            <PendingPastePanel
              records={pendingPasteRecords}
              spreadsheetUrl={sheetSettings.spreadsheetUrl}
              onRemoveFromBatch={removeFromPendingPaste}
              onClearBatch={() => {
                clearPendingPaste();
                showToast('Lote de colagem limpo. Seus lançamentos continuam salvos no app.', 'info');
              }}
              onNotify={showToast}
              onSendBatchToSheets={handleSendPendingBatchToSheets}
              isSendingBatch={isSheetsSyncing}
            />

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
              onRefreshFromSheets={() => handleImportFromSheets({ silent: false })}
              isRefreshingSheets={isSheetsSyncing}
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
              onSendBatchToSheets={handleSendPendingBatchToSheets}
              isSendingBatch={isSheetsSyncing}
            />
            <SyncView
              records={records}
              sheetSettings={sheetSettings}
              onSaveSettings={handleUpdateSheetSettings}
              onSyncToSheets={handleSyncToSheets}
              onImportFromSheets={handleImportFromSheets}
              onSendInsertedSince={handleSendInsertedSince}
              isSyncing={isSheetsSyncing}
              sheetWriteError={sheetWriteError}
              pendingCount={totalPendingChanges}
              onSendPending={handleSendPendingOutbox}
              onDeduplicateRecords={handleDeduplicateRecords}
              onSeparateAtletas={handleSeparateAtletas}
            />
          </div>
        )}
      </main>

      <footer className="bg-white border-t border-zinc-200 py-4 text-xs text-zinc-500">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="font-medium text-zinc-700">Márcio Bittencourt Sports</span>
            <span className="text-zinc-300">·</span>
            <span>Espelho direto do Google Sheets</span>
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
        onSendInsertedSince={handleSendInsertedSince}
        isSyncing={isSheetsSyncing}
        sheetWriteError={sheetWriteError}
      />

      <NotificationCenter
        isOpen={isNotificationsOpen}
        onClose={() => setIsNotificationsOpen(false)}
        notifications={notifications}
        onMarkAllAsRead={() => setNotifications(notifications.map((n) => ({ ...n, lida: true })))}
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
              Esta ação remove a linha diretamente do Google Sheets conectado (ou enfileira para envio).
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
