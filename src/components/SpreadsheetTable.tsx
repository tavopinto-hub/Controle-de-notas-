import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  Download, FileSpreadsheet, Search, Plus, Trash2, Edit2, CheckCircle2,
  AlertTriangle, Clock, ArrowUpDown, Send, FileText, CopyX, UserCheck,
  ChevronLeft, ChevronRight, X, FileDown, Copy, Check, MoreHorizontal, SlidersHorizontal, RefreshCw
} from 'lucide-react';
import { CommissionRecord, StatusNF, StatusPagamento } from '../types';
import { formatCurrency, formatDate, exportToExcel, exportToCSV } from '../utils/excel';
import { getRecordYear, isPastDate } from '../utils/dateUtils';
import { cleanClubeAndAtleta } from '../utils/athleteUtils';
import { deduplicateRecords } from '../App';
import { generateMonthlyPdf } from '../utils/pdfExport';
import { PREDEFINED_AGENTES } from '../constants/captadores';
import { PdfExportModal } from './PdfExportModal';
import { copyDataToClipboardForSheets } from '../lib/exportUtils';

const getCurrentIsoMonth = (): string => {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  return `${yyyy}-${mm}`;
};

const MONTH_NAMES_PT = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'
];

const formatIsoMonthLabel = (isoMonth: string): string => {
  if (!isoMonth || isoMonth === 'ALL') return 'Todos os meses';
  const parts = isoMonth.split('-');
  if (parts.length < 2) return isoMonth;
  const yyyy = parts[0];
  const monthIdx = parseInt(parts[1], 10) - 1;
  if (isNaN(monthIdx) || monthIdx < 0 || monthIdx > 11) return isoMonth;
  return `${MONTH_NAMES_PT[monthIdx]} ${yyyy}`;
};

const formatIsoMonthShort = (isoMonth: string): string => {
  if (!isoMonth || isoMonth === 'ALL') return 'Todos';
  const parts = isoMonth.split('-');
  if (parts.length < 2) return isoMonth;
  const yyyy = parts[0].slice(2);
  const monthIdx = parseInt(parts[1], 10) - 1;
  if (isNaN(monthIdx) || monthIdx < 0 || monthIdx > 11) return isoMonth;
  return `${MONTH_NAMES_PT[monthIdx].slice(0, 3)} ${yyyy}`;
};

interface SpreadsheetTableProps {
  records: CommissionRecord[];
  selectedYear?: string;
  activeTab?: 'all' | 'nao_emitida' | 'fora_prazo' | 'emitida' | 'nao_autorizada' | 'pago';
  onTabChange?: (tab: 'all' | 'nao_emitida' | 'fora_prazo' | 'emitida' | 'nao_autorizada' | 'pago') => void;
  onUpdateRecord: (record: CommissionRecord) => void;
  onDeleteRecord: (id: string) => void;
  onDuplicateRecord?: (record: CommissionRecord) => void;
  onAddNewRecord: () => void;
  onOpenEmailModal: () => void;
  onViewRecordDetail: (record: CommissionRecord) => void;
  onDeduplicateRecords?: () => void;
  onSeparateAtletas?: () => void;
  onRefreshFromSheets?: () => void;
  isRefreshingSheets?: boolean;
}

export const SpreadsheetTable: React.FC<SpreadsheetTableProps> = ({
  records,
  selectedYear = 'ALL',
  activeTab: controlledActiveTab,
  onTabChange,
  onUpdateRecord,
  onDeleteRecord,
  onDuplicateRecord,
  onAddNewRecord,
  onOpenEmailModal,
  onViewRecordDetail,
  onDeduplicateRecords,
  onSeparateAtletas,
  onRefreshFromSheets,
  isRefreshingSheets = false
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [internalTab, setInternalTab] = useState<'all' | 'nao_emitida' | 'fora_prazo' | 'emitida' | 'nao_autorizada' | 'pago'>('all');

  const activeTab = controlledActiveTab !== undefined ? controlledActiveTab : internalTab;

  const currentIsoMonth = getCurrentIsoMonth();
  const [selectedMonth, setSelectedMonth] = useState<string>(currentIsoMonth);
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [dateField, setDateField] = useState<'dataVencimentoNF' | 'dataContrato' | 'dataPagamento' | 'criadoEm'>('dataVencimentoNF');
  const [selectedCaptadorFilter, setSelectedCaptadorFilter] = useState<string>('ALL');
  const [isPdfModalOpen, setIsPdfModalOpen] = useState(false);
  const [copiedToSheets, setCopiedToSheets] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [showDateFilters, setShowDateFilters] = useState(false);

  const monthScrollRef = useRef<HTMLDivElement>(null);
  const activeMonthPillRef = useRef<HTMLButtonElement>(null);
  const moreMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (activeMonthPillRef.current) {
      activeMonthPillRef.current.scrollIntoView({
        behavior: 'smooth',
        inline: 'center',
        block: 'nearest'
      });
    }
  }, [selectedMonth]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(event.target as Node)) {
        setShowMoreMenu(false);
      }
    };
    if (showMoreMenu) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [showMoreMenu]);

  const getRecordIsoMonth = (
    rec: CommissionRecord,
    field: 'dataVencimentoNF' | 'dataContrato' | 'dataPagamento' | 'criadoEm' = 'dataVencimentoNF'
  ): string => {
    const rawVal = field === 'criadoEm'
      ? (rec.criadoEm || '').slice(0, 10)
      : (rec[field] || rec.dataVencimentoNF || rec.dataContrato);
    if (!rawVal) return '';
    if (rawVal.includes('-')) {
      const parts = rawVal.split('-');
      if (parts.length >= 2) return `${parts[0]}-${parts[1].padStart(2, '0')}`;
    }
    if (rawVal.includes('/')) {
      const parts = rawVal.split('/');
      if (parts.length === 3) return `${parts[2]}-${parts[1].padStart(2, '0')}`;
    }
    return '';
  };

  const generatedMonthsList = useMemo(() => {
    const setMonths = new Set<string>();
    const now = new Date();
    const currentY = now.getFullYear();
    const currentM = now.getMonth();

    for (let i = -12; i <= 18; i++) {
      const d = new Date(currentY, currentM + i, 1);
      const yyyy = d.getFullYear();
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      setMonths.add(`${yyyy}-${mm}`);
    }

    records.forEach((rec) => {
      const mIso = getRecordIsoMonth(rec, dateField);
      if (mIso && /^\d{4}-\d{2}$/.test(mIso)) {
        setMonths.add(mIso);
      }
    });

    return Array.from(setMonths).sort();
  }, [records, dateField]);

  const countRecordsForMonth = (isoMonth: string): number => {
    return records.filter(r => getRecordIsoMonth(r, dateField) === isoMonth).length;
  };

  const scrollMonthBar = (direction: 'left' | 'right') => {
    if (monthScrollRef.current) {
      monthScrollRef.current.scrollBy({ left: direction === 'left' ? -260 : 260, behavior: 'smooth' });
    }
  };

  const handleSelectMonth = (mIso: string) => {
    setSelectedMonth(mIso);
    setStartDate('');
    setEndDate('');
  };

  const handleGoToCurrentMonth = () => {
    setSelectedMonth(currentIsoMonth);
    setStartDate('');
    setEndDate('');
  };

  const handleClearDateRange = () => {
    setStartDate('');
    setEndDate('');
  };

  const handleApplyPreset = (preset: 'mes_atual' | 'proximo_mes' | 'mes_anterior' | 'este_ano' | 'todos') => {
    const now = new Date();
    const yyyy = now.getFullYear();
    const mm = now.getMonth();

    if (preset === 'mes_atual') {
      setSelectedMonth(`${yyyy}-${String(mm + 1).padStart(2, '0')}`);
      setStartDate('');
      setEndDate('');
    } else if (preset === 'proximo_mes') {
      const nextD = new Date(yyyy, mm + 1, 1);
      setSelectedMonth(`${nextD.getFullYear()}-${String(nextD.getMonth() + 1).padStart(2, '0')}`);
      setStartDate('');
      setEndDate('');
    } else if (preset === 'mes_anterior') {
      const prevD = new Date(yyyy, mm - 1, 1);
      setSelectedMonth(`${prevD.getFullYear()}-${String(prevD.getMonth() + 1).padStart(2, '0')}`);
      setStartDate('');
      setEndDate('');
    } else if (preset === 'este_ano') {
      setSelectedMonth('ALL');
      setStartDate(`${yyyy}-01-01`);
      setEndDate(`${yyyy}-12-31`);
    } else if (preset === 'todos') {
      setSelectedMonth('ALL');
      setStartDate('');
      setEndDate('');
    }
  };

  const handleSelectTab = (tab: 'all' | 'nao_emitida' | 'fora_prazo' | 'emitida' | 'nao_autorizada' | 'pago') => {
    if (onTabChange) {
      onTabChange(tab);
    } else {
      setInternalTab(tab);
    }
  };

  const handleToggleNFStatus = (record: CommissionRecord, e: React.MouseEvent) => {
    e.stopPropagation();
    let nextStatus: StatusNF = 'Emitida';
    let dataEmissaoNF = record.dataEmissaoNF;
    let numeroNF = record.numeroNF;

    if (record.statusNF === 'Emitida') {
      nextStatus = 'Não emitida';
    } else if (record.statusNF === 'Não emitida' || record.statusNF === 'Pendente') {
      nextStatus = 'Não autorizada';
    } else {
      nextStatus = 'Emitida';
      dataEmissaoNF = new Date().toISOString().split('T')[0];
      if (!numeroNF) {
        numeroNF = `NF-00${Math.floor(1000 + Math.random() * 9000)}`;
      }
    }

    onUpdateRecord({
      ...record,
      statusNF: nextStatus,
      dataEmissaoNF,
      numeroNF
    });
  };

  const handleTogglePagamento = (record: CommissionRecord, e: React.MouseEvent) => {
    e.stopPropagation();
    let nextStatus: StatusPagamento = 'Aguardando';
    let dataPagamento = record.dataPagamento;

    if (record.statusPagamento === 'Aguardando') {
      nextStatus = 'Pago';
      dataPagamento = new Date().toISOString().split('T')[0];
    } else if (record.statusPagamento === 'Pago') {
      nextStatus = 'Atrasado';
      dataPagamento = undefined;
    } else {
      nextStatus = 'Aguardando';
      dataPagamento = undefined;
    }

    onUpdateRecord({
      ...record,
      statusPagamento: nextStatus,
      dataPagamento
    });
  };

  const [sortField, setSortField] = useState<keyof CommissionRecord>('dataVencimentoNF');
  const [sortAsc, setSortAsc] = useState(true);

  const yearFilteredRecords = records.filter(rec => {
    if (selectedYear === 'ALL' || selectedMonth !== 'ALL') return true;
    return getRecordYear(rec) === selectedYear;
  });

  const duplicateCount = useMemo(() => {
    return Math.max(0, records.length - deduplicateRecords(records).length);
  }, [records]);

  const dateFilteredRecords = yearFilteredRecords.filter(rec => {
    const rawRecordDate = dateField === 'criadoEm'
      ? (rec.criadoEm || '').slice(0, 10)
      : (rec[dateField] || rec.dataVencimentoNF);
    if (!rawRecordDate) {
      // When filtering specifically by insertion date, exclude legacy rows with no insertion date
      if (dateField === 'criadoEm' && (startDate || endDate || selectedMonth !== 'ALL')) return false;
      return !startDate && !endDate;
    }

    let isoDate = rawRecordDate;
    if (rawRecordDate.includes('/')) {
      const parts = rawRecordDate.split('/');
      if (parts.length === 3) {
        isoDate = `${parts[2]}-${parts[1].padStart(2, '0')}-${parts[0].padStart(2, '0')}`;
      }
    }

    if (startDate && isoDate < startDate) return false;
    if (endDate && isoDate > endDate) return false;

    if (selectedMonth !== 'ALL' && !startDate && !endDate) {
      const recMonth = getRecordIsoMonth(rec, dateField);
      if (recMonth !== selectedMonth) return false;
    }

    return true;
  });

  const filteredRecords = dateFilteredRecords.filter(rec => {
    const searchLower = searchTerm.toLowerCase();
    const agentesList = rec.agentes || rec.captadores || [];
    const matchesSearch =
      rec.clienteNome.toLowerCase().includes(searchLower) ||
      rec.numeroContrato.toLowerCase().includes(searchLower) ||
      rec.clienteCnpjCpf.toLowerCase().includes(searchLower) ||
      (rec.clube && rec.clube.toLowerCase().includes(searchLower)) ||
      (rec.atleta && rec.atleta.toLowerCase().includes(searchLower)) ||
      (rec.numeroNF && rec.numeroNF.toLowerCase().includes(searchLower)) ||
      (agentesList.some(c => c.toLowerCase().includes(searchLower)));

    if (!matchesSearch) return false;

    if (selectedCaptadorFilter !== 'ALL' && !agentesList.includes(selectedCaptadorFilter)) {
      return false;
    }

    if (activeTab === 'nao_emitida') {
      return rec.statusNF === 'Não emitida' || rec.statusNF === 'Pendente' || rec.statusNF !== 'Emitida';
    }
    if (activeTab === 'fora_prazo') {
      const isUnissued = rec.statusNF === 'Não emitida' || rec.statusNF === 'Pendente' || rec.statusNF !== 'Emitida';
      return isUnissued && isPastDate(rec.dataVencimentoNF);
    }
    if (activeTab === 'emitida') {
      return rec.statusNF === 'Emitida';
    }
    if (activeTab === 'nao_autorizada') {
      return rec.statusNF === 'Não autorizada';
    }
    if (activeTab === 'pago') {
      return rec.statusPagamento === 'Pago' || rec.pagoOuNao === 'SIM (PAGO)' || rec.pagoOuNao === 'SIM';
    }

    return true;
  }).sort((a, b) => {
    const valA = a[sortField] || '';
    const valB = b[sortField] || '';
    if (valA < valB) return sortAsc ? -1 : 1;
    if (valA > valB) return sortAsc ? 1 : -1;
    return 0;
  });

  const handleSort = (field: keyof CommissionRecord) => {
    if (sortField === field) {
      setSortAsc(!sortAsc);
    } else {
      setSortField(field);
      setSortAsc(true);
    }
  };

  const handleExportPdf = () => {
    let label = formatIsoMonthLabel(selectedMonth);
    if (startDate || endDate) {
      label = `Período (${formatDate(startDate)} a ${formatDate(endDate)})`;
    } else if (selectedMonth === 'ALL') {
      label = `Ano ${selectedYear} (Todos os Meses)`;
    }

    let statusLabel = 'Todas';
    if (activeTab === 'nao_emitida') statusLabel = 'A Emitir';
    else if (activeTab === 'fora_prazo') statusLabel = 'Fora do Prazo';
    else if (activeTab === 'emitida') statusLabel = 'Emitidas';
    else if (activeTab === 'pago') statusLabel = 'Pagas';
    else if (activeTab === 'nao_autorizada') statusLabel = 'Não Autorizadas';

    const filenameAgente = selectedCaptadorFilter !== 'ALL' ? `_Agente_${selectedCaptadorFilter.replace(/\s+/g, '_')}` : '';
    const cleanLabel = label.replace(/[^a-zA-Z0-9]/g, '_');
    const filename = `Relatorio_Contabilidade_NFs${filenameAgente}_${cleanLabel}.pdf`;

    generateMonthlyPdf(filteredRecords, {
      monthLabel: label,
      year: parseInt(selectedYear || '2026', 10),
      agenteFilter: selectedCaptadorFilter,
      statusFilter: statusLabel,
      searchTerm,
      filename
    });
  };

  const handleCopyForSheets = async () => {
    const ok = await copyDataToClipboardForSheets(filteredRecords);
    if (ok) {
      setCopiedToSheets(true);
      window.setTimeout(() => setCopiedToSheets(false), 3000);
    }
  };

  const hasExtraFilters = Boolean(startDate || endDate || selectedCaptadorFilter !== 'ALL');
  const periodTotal = dateFilteredRecords.reduce((acc, r) => acc + (r.valorComissao || 0), 0);

  const countNaoEmitida = dateFilteredRecords.filter(r => r.statusNF !== 'Emitida').length;
  const countForaPrazo = dateFilteredRecords.filter(r => r.statusNF !== 'Emitida' && isPastDate(r.dataVencimentoNF)).length;
  const countEmitida = dateFilteredRecords.filter(r => r.statusNF === 'Emitida').length;
  const countPago = dateFilteredRecords.filter(r => r.statusPagamento === 'Pago' || r.pagoOuNao === 'SIM (PAGO)' || r.pagoOuNao === 'SIM').length;
  const countNaoAutorizada = dateFilteredRecords.filter(r => r.statusNF === 'Não autorizada').length;

  const nfBadgeClasses = (status: StatusNF) => {
    if (status === 'Emitida') return 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100';
    if (status === 'Não autorizada') return 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100';
    return 'bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100';
  };

  return (
    <div className="bg-white border border-zinc-200 rounded-xl shadow-xs overflow-hidden mb-8">
      {/* Table Header Controls */}
      <div className="px-5 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-zinc-100">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-zinc-100 text-zinc-600 flex items-center justify-center flex-shrink-0">
            <FileSpreadsheet className="w-4.5 h-4.5" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-zinc-900">
              Comissões e notas fiscais
            </h2>
            <p className="text-xs text-zinc-500 tabular-nums">
              {filteredRecords.length} de {records.length} registros · Total no período:{' '}
              <span className="font-medium text-zinc-800">{formatCurrency(periodTotal)}</span>
            </p>
          </div>
        </div>

        {/* Calm Actions Toolbar */}
        <div className="flex flex-wrap items-center gap-2">
          {onRefreshFromSheets && (
            <button
              type="button"
              onClick={onRefreshFromSheets}
              disabled={isRefreshingSheets}
              title="Puxar dados atualizados direto da planilha Google"
              className="inline-flex items-center gap-1.5 px-3 h-9 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-xs font-medium transition cursor-pointer whitespace-nowrap disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-zinc-500 ${isRefreshingSheets ? 'animate-spin' : ''}`} />
              <span>{isRefreshingSheets ? 'Atualizando...' : 'Atualizar'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleExportPdf}
            title="Exportar PDF com os filtros ativos"
            className="inline-flex items-center gap-1.5 px-3 h-9 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-xs font-medium transition cursor-pointer whitespace-nowrap"
          >
            <FileDown className="w-3.5 h-3.5 text-zinc-500" />
            <span>PDF</span>
          </button>

          <button
            type="button"
            onClick={handleCopyForSheets}
            title="Copiar linhas formatadas para colar na célula A1 do Google Sheets"
            className={`inline-flex items-center gap-1.5 px-3 h-9 rounded-lg border text-xs font-medium transition cursor-pointer whitespace-nowrap ${
              copiedToSheets
                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                : 'border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700'
            }`}
          >
            {copiedToSheets ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5 text-zinc-500" />}
            <span>{copiedToSheets ? 'Copiado (Ctrl+V)' : 'Copiar Sheets'}</span>
          </button>

          {/* Overflow Menu for secondary tools */}
          <div className="relative" ref={moreMenuRef}>
            <button
              type="button"
              onClick={() => setShowMoreMenu(prev => !prev)}
              className="inline-flex items-center gap-1.5 px-3 h-9 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-xs font-medium transition cursor-pointer whitespace-nowrap"
              title="Mais opções de exportação e organização"
            >
              <MoreHorizontal className="w-4 h-4 text-zinc-500" />
              <span className="hidden sm:inline">Mais</span>
            </button>

            {showMoreMenu && (
              <div className="absolute right-0 mt-1.5 w-56 bg-white border border-zinc-200 rounded-xl shadow-lg py-1.5 z-20 text-sm">
                <button
                  type="button"
                  onClick={() => { setShowMoreMenu(false); setIsPdfModalOpen(true); }}
                  className="w-full px-3.5 py-2 text-left text-zinc-700 hover:bg-zinc-50 flex items-center gap-2.5 text-xs font-medium cursor-pointer"
                >
                  <FileDown className="w-3.5 h-3.5 text-zinc-400" />
                  <span>PDF personalizado (por agente)</span>
                </button>
                <button
                  type="button"
                  onClick={() => { setShowMoreMenu(false); exportToExcel(records); }}
                  className="w-full px-3.5 py-2 text-left text-zinc-700 hover:bg-zinc-50 flex items-center gap-2.5 text-xs font-medium cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-zinc-400" />
                  <span>Exportar Excel (.xlsx)</span>
                </button>
                <button
                  type="button"
                  onClick={() => { setShowMoreMenu(false); exportToCSV(records); }}
                  className="w-full px-3.5 py-2 text-left text-zinc-700 hover:bg-zinc-50 flex items-center gap-2.5 text-xs font-medium cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5 text-zinc-400" />
                  <span>Exportar CSV</span>
                </button>
                <button
                  type="button"
                  onClick={() => { setShowMoreMenu(false); onOpenEmailModal(); }}
                  className="w-full px-3.5 py-2 text-left text-zinc-700 hover:bg-zinc-50 flex items-center gap-2.5 text-xs font-medium cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5 text-zinc-400" />
                  <span>Enviar por e-mail</span>
                </button>
                {(onDeduplicateRecords || onSeparateAtletas) && (
                  <div className="my-1 border-t border-zinc-100" />
                )}
                {onDeduplicateRecords && (
                  <button
                    type="button"
                    onClick={() => { setShowMoreMenu(false); onDeduplicateRecords(); }}
                    className="w-full px-3.5 py-2 text-left text-zinc-700 hover:bg-zinc-50 flex items-center justify-between gap-2 text-xs font-medium cursor-pointer"
                  >
                    <span className="flex items-center gap-2.5">
                      <CopyX className="w-3.5 h-3.5 text-zinc-400" />
                      <span>Limpar duplicados</span>
                    </span>
                    <span className={`font-mono tabular-nums text-[11px] ${duplicateCount > 0 ? 'text-amber-700 font-semibold' : 'text-zinc-400'}`}>
                      {duplicateCount}
                    </span>
                  </button>
                )}
                {onSeparateAtletas && (
                  <button
                    type="button"
                    onClick={() => { setShowMoreMenu(false); onSeparateAtletas(); }}
                    className="w-full px-3.5 py-2 text-left text-zinc-700 hover:bg-zinc-50 flex items-center gap-2.5 text-xs font-medium cursor-pointer"
                  >
                    <UserCheck className="w-3.5 h-3.5 text-zinc-400" />
                    <span>Separar atletas do clube</span>
                  </button>
                )}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={onAddNewRecord}
            className="inline-flex items-center gap-1.5 px-3.5 h-9 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-medium transition cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>Nova comissão</span>
          </button>
        </div>
      </div>

      {/* Horizontal Scrollable Month Strip */}
      <div className="bg-zinc-50/70 border-b border-zinc-200 px-3 sm:px-4 py-2.5">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => scrollMonthBar('left')}
            className="w-7 h-7 rounded-md hover:bg-zinc-200/70 text-zinc-500 flex items-center justify-center flex-shrink-0 cursor-pointer transition"
            title="Mês anterior"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <div
            ref={monthScrollRef}
            className="flex items-center gap-1.5 overflow-x-auto scroll-smooth no-scrollbar flex-1 py-0.5"
          >
            <button
              type="button"
              onClick={() => { setSelectedMonth('ALL'); setStartDate(''); setEndDate(''); }}
              className={`px-3 h-8 rounded-lg text-xs font-medium transition flex-shrink-0 inline-flex items-center gap-1.5 cursor-pointer ${
                selectedMonth === 'ALL' && !startDate && !endDate
                  ? 'bg-zinc-900 text-white'
                  : 'bg-white border border-zinc-200 text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900'
              }`}
            >
              <span>Todos</span>
              <span className={`font-mono tabular-nums text-[11px] ${
                selectedMonth === 'ALL' && !startDate && !endDate ? 'text-zinc-300' : 'text-zinc-400'
              }`}>
                {records.length}
              </span>
            </button>

            {generatedMonthsList.map((mIso) => {
              const isCurrent = mIso === currentIsoMonth;
              const isSelected = selectedMonth === mIso && !startDate && !endDate;
              const countInMonth = countRecordsForMonth(mIso);

              return (
                <button
                  key={mIso}
                  type="button"
                  ref={isSelected ? activeMonthPillRef : null}
                  onClick={() => handleSelectMonth(mIso)}
                  className={`px-3 h-8 rounded-lg text-xs font-medium transition flex-shrink-0 inline-flex items-center gap-1.5 cursor-pointer ${
                    isSelected
                      ? 'bg-zinc-900 text-white'
                      : 'bg-white border border-zinc-200 text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900'
                  }`}
                >
                  {isCurrent && (
                    <span className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${isSelected ? 'bg-emerald-400' : 'bg-emerald-500'}`} />
                  )}
                  <span>{formatIsoMonthShort(mIso)}</span>
                  <span className={`font-mono tabular-nums text-[11px] ${
                    isSelected ? 'text-zinc-300' : countInMonth > 0 ? 'text-zinc-500' : 'text-zinc-300'
                  }`}>
                    {countInMonth}
                  </span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => scrollMonthBar('right')}
            className="w-7 h-7 rounded-md hover:bg-zinc-200/70 text-zinc-500 flex items-center justify-center flex-shrink-0 cursor-pointer transition"
            title="Próximo mês"
          >
            <ChevronRight className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={handleGoToCurrentMonth}
            className="hidden sm:inline-flex items-center px-2.5 h-7 rounded-md text-xs font-medium text-zinc-600 hover:text-zinc-900 hover:bg-zinc-200/70 transition cursor-pointer whitespace-nowrap ml-1"
          >
            Hoje
          </button>
        </div>
      </div>

      {/* Filter Tabs & Search Bar */}
      <div className="px-4 sm:px-5 py-3 border-b border-zinc-200 bg-white flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        {/* Status Filter Tabs */}
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar pb-0.5 lg:pb-0">
          {[
            { id: 'all', label: 'Todas', count: dateFilteredRecords.length },
            { id: 'nao_emitida', label: 'A emitir', count: countNaoEmitida },
            { id: 'fora_prazo', label: 'Atrasadas', count: countForaPrazo, danger: countForaPrazo > 0 },
            { id: 'emitida', label: 'Emitidas', count: countEmitida },
            { id: 'pago', label: 'Pagas', count: countPago },
            { id: 'nao_autorizada', label: 'Não autorizadas', count: countNaoAutorizada }
          ].map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => handleSelectTab(tab.id as any)}
                className={`px-3 h-8 rounded-lg text-xs font-medium transition whitespace-nowrap inline-flex items-center gap-1.5 cursor-pointer ${
                  isActive
                    ? 'bg-zinc-100 text-zinc-900 font-semibold'
                    : 'text-zinc-500 hover:text-zinc-800 hover:bg-zinc-50'
                }`}
              >
                <span>{tab.label}</span>
                <span className={`font-mono tabular-nums text-[11px] ${
                  tab.danger && !isActive ? 'text-rose-600 font-semibold' : isActive ? 'text-zinc-600' : 'text-zinc-400'
                }`}>
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Search + Filter Toggle */}
        <div className="flex items-center gap-2 w-full lg:w-auto">
          <div className="relative flex-1 lg:w-64">
            <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Buscar clube, atleta ou NF..."
              className="w-full h-9 pl-8.5 pr-3 bg-zinc-50 border border-zinc-200 rounded-lg text-xs text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:bg-white focus:border-zinc-400 transition"
            />
          </div>

          <button
            type="button"
            onClick={() => setShowDateFilters(prev => !prev)}
            className={`inline-flex items-center gap-1.5 px-3 h-9 rounded-lg border text-xs font-medium transition cursor-pointer whitespace-nowrap ${
              showDateFilters || hasExtraFilters
                ? 'border-zinc-900 bg-zinc-900 text-white'
                : 'border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Filtros</span>
          </button>
        </div>
      </div>

      {/* Collapsible Advanced Filters Row */}
      {(showDateFilters || hasExtraFilters) && (
        <div className="bg-zinc-50/70 border-b border-zinc-200 px-4 sm:px-5 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={dateField}
              onChange={(e) => setDateField(e.target.value as any)}
              className="h-8 px-2.5 bg-white border border-zinc-200 rounded-lg text-zinc-700 text-xs font-medium focus:outline-none focus:border-zinc-400 cursor-pointer"
            >
              <option value="dataVencimentoNF">Vencimento da NF</option>
              <option value="criadoEm">Data de inserção</option>
              <option value="dataContrato">Data do contrato</option>
              <option value="dataPagamento">Data do pagamento</option>
            </select>

            <div className="inline-flex items-center gap-1.5 h-8 bg-white border border-zinc-200 rounded-lg px-2.5">
              <span className="text-zinc-400 text-[11px]">De</span>
              <input
                type="date"
                value={startDate}
                onChange={(e) => {
                  setStartDate(e.target.value);
                  if (e.target.value) setSelectedMonth('ALL');
                }}
                className="bg-transparent font-mono text-zinc-700 focus:outline-none text-xs"
              />
            </div>

            <div className="inline-flex items-center gap-1.5 h-8 bg-white border border-zinc-200 rounded-lg px-2.5">
              <span className="text-zinc-400 text-[11px]">Até</span>
              <input
                type="date"
                value={endDate}
                onChange={(e) => {
                  setEndDate(e.target.value);
                  if (e.target.value) setSelectedMonth('ALL');
                }}
                className="bg-transparent font-mono text-zinc-700 focus:outline-none text-xs"
              />
            </div>

            <select
              value={selectedCaptadorFilter}
              onChange={(e) => setSelectedCaptadorFilter(e.target.value)}
              className="h-8 px-2.5 bg-white border border-zinc-200 rounded-lg text-zinc-700 text-xs font-medium focus:outline-none focus:border-zinc-400 cursor-pointer"
            >
              <option value="ALL">Todos os agentes</option>
              {PREDEFINED_AGENTES.map((cap) => (
                <option key={cap} value={cap}>
                  {cap}
                </option>
              ))}
            </select>

            {hasExtraFilters && (
              <button
                type="button"
                onClick={() => {
                  handleClearDateRange();
                  setSelectedCaptadorFilter('ALL');
                }}
                className="inline-flex items-center gap-1 px-2.5 h-8 text-xs font-medium text-rose-700 hover:bg-rose-50 rounded-lg transition cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>Limpar</span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1">
            {[
              { id: 'mes_anterior', label: 'Mês anterior' },
              { id: 'mes_atual', label: 'Mês atual' },
              { id: 'proximo_mes', label: 'Próximo mês' },
              { id: 'este_ano', label: 'Este ano' },
              { id: 'todos', label: 'Todos' }
            ].map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => handleApplyPreset(p.id as any)}
                className="px-2.5 h-7 rounded-md text-[11px] font-medium text-zinc-600 hover:text-zinc-900 hover:bg-zinc-200/70 transition cursor-pointer"
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Mobile Card List (< 768px) */}
      <div className="block md:hidden p-3 bg-zinc-50/60 space-y-2.5 border-b border-zinc-200">
        {filteredRecords.length === 0 ? (
          <div className="py-10 text-center text-sm text-zinc-500 bg-white rounded-xl border border-zinc-200">
            Nenhum registro encontrado para os filtros selecionados.
          </div>
        ) : (
          filteredRecords.map((record) => {
            const todayStr = new Date().toISOString().split('T')[0];
            const isOverdueNF = (record.statusNF === 'Pendente' || record.statusNF === 'Não emitida') && record.dataVencimentoNF < todayStr;
            const isPago = record.statusPagamento === 'Pago' || record.pagoOuNao === 'Pago' || record.pagoOuNao === 'SIM (PAGO)' || record.pagoOuNao === 'SIM';
            const cleaned = cleanClubeAndAtleta(record.clube, record.atleta, record.clienteNome);
            const agentesList = record.agentes || record.captadores || [];

            return (
              <div
                key={`mobile-${record.id}`}
                onClick={() => onViewRecordDetail(record)}
                className="bg-white border border-zinc-200 rounded-xl p-4 space-y-3 active:bg-zinc-50 transition cursor-pointer"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-semibold text-sm text-zinc-900 truncate">
                      {cleaned.clube}
                    </div>
                    <div className="text-xs text-zinc-500 mt-0.5">
                      {cleaned.atleta !== '-' ? cleaned.atleta : 'Atleta não informado'}
                      <span className="text-zinc-300 mx-1.5">·</span>
                      <span className="font-mono tabular-nums">
                        {record.parcelaAtual || 1}/{record.totalParcelas || 1}
                      </span>
                    </div>
                  </div>
                  <div className="text-right flex-shrink-0">
                    <div className="font-mono tabular-nums font-semibold text-sm text-zinc-900">
                      {formatCurrency(record.valorComissao)}
                    </div>
                    <div className={`font-mono tabular-nums text-[11px] mt-0.5 ${isOverdueNF ? 'text-rose-600 font-medium' : 'text-zinc-500'}`}>
                      {formatDate(record.dataVencimentoNF)}
                    </div>
                  </div>
                </div>

                {agentesList.length > 0 && (
                  <div className="text-xs text-zinc-500">
                    Agentes: <span className="text-zinc-700">{agentesList.join(', ')}</span>
                  </div>
                )}

                <div className="flex items-center gap-2 pt-2 border-t border-zinc-100">
                  <button
                    type="button"
                    onClick={(e) => handleToggleNFStatus(record, e)}
                    className={`flex-1 py-1.5 px-2.5 rounded-lg text-xs font-medium border transition cursor-pointer ${nfBadgeClasses(record.statusNF)}`}
                  >
                    NF: {record.statusNF === 'Pendente' ? 'Não emitida' : record.statusNF}
                  </button>

                  <button
                    type="button"
                    onClick={(e) => handleTogglePagamento(record, e)}
                    className={`flex-1 py-1.5 px-2.5 rounded-lg text-xs font-medium border inline-flex items-center justify-center gap-1 transition cursor-pointer ${
                      isPago
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : 'bg-zinc-50 text-zinc-700 border-zinc-200'
                    }`}
                  >
                    {isPago ? <CheckCircle2 className="w-3.5 h-3.5" /> : <Clock className="w-3.5 h-3.5 text-zinc-400" />}
                    <span>{isPago ? 'Pago' : 'Aguardando'}</span>
                  </button>
                </div>

                <div className="flex items-center justify-between text-xs pt-1">
                  <span className="text-zinc-400 truncate max-w-[190px]">
                    {record.criadoEm ? (
                      <>
                        <span className="font-mono tabular-nums text-zinc-500">
                          Ins. {formatDate(record.criadoEm.slice(0, 10))}
                        </span>
                        <span className="mx-1 text-zinc-300">·</span>
                      </>
                    ) : null}
                    {record.tipoContrato || record.observacoes || 'Sem observações'}
                  </span>
                  <div className="flex items-center gap-1">
                    {onDuplicateRecord && (
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); onDuplicateRecord(record); }}
                        className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 cursor-pointer"
                        title="Duplicar"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); onViewRecordDetail(record); }}
                      className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 cursor-pointer"
                      title="Editar"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); onDeleteRecord(record.id); }}
                      className="p-1.5 rounded-md text-zinc-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                      title="Excluir"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Desktop Spreadsheet Table (>= 768px) */}
      <div className="hidden md:block overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="bg-zinc-50 text-zinc-500 border-b border-zinc-200 font-medium select-none">
              <th className="py-3 pl-5 pr-2 w-10 text-zinc-400 font-normal">#</th>
              <th
                onClick={() => handleSort('dataVencimentoNF')}
                className="py-3 px-3 cursor-pointer hover:text-zinc-900 transition min-w-[110px]"
              >
                <div className="inline-flex items-center gap-1">
                  <span>Vencimento</span>
                  <ArrowUpDown className="w-3 h-3 text-zinc-400" />
                </div>
              </th>
              <th
                onClick={() => handleSort('valorComissao')}
                className="py-3 px-3 cursor-pointer hover:text-zinc-900 transition text-right min-w-[125px]"
              >
                <div className="inline-flex items-center justify-end gap-1">
                  <span>Valor MMB</span>
                  <ArrowUpDown className="w-3 h-3 text-zinc-400" />
                </div>
              </th>
              <th
                onClick={() => handleSort('clienteNome')}
                className="py-3 px-3 cursor-pointer hover:text-zinc-900 transition min-w-[155px]"
              >
                <div className="inline-flex items-center gap-1">
                  <span>Clube</span>
                  <ArrowUpDown className="w-3 h-3 text-zinc-400" />
                </div>
              </th>
              <th className="py-3 px-3 min-w-[130px]">Atleta</th>
              <th className="py-3 px-3 min-w-[130px]">Agentes</th>
              <th className="py-3 px-3 min-w-[120px]">Tipo</th>
              <th className="py-3 px-3 min-w-[115px]">NF</th>
              <th className="py-3 px-2 text-center min-w-[70px]">Parcela</th>
              <th className="py-3 px-3 min-w-[105px]">Pagamento</th>
              <th className="py-3 px-3 text-center min-w-[105px]">Status</th>
              <th className="py-3 px-3 min-w-[130px]">Obs</th>
              <th
                onClick={() => handleSort('criadoEm')}
                className="py-3 px-3 cursor-pointer hover:text-zinc-900 transition min-w-[105px] whitespace-nowrap"
                title="Data em que esta comissão foi inserida no aplicativo"
              >
                <div className="inline-flex items-center gap-1">
                  <span>Inserido em</span>
                  <ArrowUpDown className="w-3 h-3 text-zinc-400" />
                </div>
              </th>
              <th className="py-3 pl-2 pr-5 text-right min-w-[95px]">Ações</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100 text-zinc-700">
            {filteredRecords.length === 0 ? (
              <tr>
                <td colSpan={14} className="py-14 text-center text-sm text-zinc-500">
                  Nenhum registro encontrado com os filtros selecionados.
                </td>
              </tr>
            ) : (
              filteredRecords.map((record, index) => {
                const todayStr = new Date().toISOString().split('T')[0];
                const isOverdueNF = (record.statusNF === 'Pendente' || record.statusNF === 'Não emitida') && record.dataVencimentoNF < todayStr;
                const isPago = record.statusPagamento === 'Pago' || record.pagoOuNao === 'Pago' || record.pagoOuNao === 'SIM (PAGO)' || record.pagoOuNao === 'SIM';
                const cleaned = cleanClubeAndAtleta(record.clube, record.atleta, record.clienteNome);
                const agentesList = record.agentes || record.captadores || [];

                return (
                  <tr
                    key={record.id}
                    onClick={() => onViewRecordDetail(record)}
                    className="hover:bg-zinc-50/90 transition cursor-pointer group"
                  >
                    <td className="py-3.5 pl-5 pr-2 text-zinc-400 font-mono tabular-nums text-[11px]">
                      {index + 1}
                    </td>

                    {/* Vencimento */}
                    <td className="py-3.5 px-3 whitespace-nowrap">
                      <div className={`inline-flex items-center gap-1 font-mono tabular-nums text-xs ${
                        isOverdueNF ? 'text-rose-700 font-medium' : 'text-zinc-800'
                      }`}>
                        {isOverdueNF && <AlertTriangle className="w-3 h-3 text-rose-600 flex-shrink-0" />}
                        <span>{formatDate(record.dataVencimentoNF)}</span>
                      </div>
                      <div className="text-[11px] text-zinc-400 mt-0.5">
                        {formatIsoMonthShort(getRecordIsoMonth(record, 'dataVencimentoNF'))}
                      </div>
                    </td>

                    {/* Valor MMB */}
                    <td className="py-3.5 px-3 text-right font-mono tabular-nums font-semibold text-zinc-900 text-[13px] whitespace-nowrap">
                      {formatCurrency(record.valorComissao)}
                    </td>

                    {/* Clube */}
                    <td className="py-3.5 px-3">
                      <div className="font-medium text-zinc-900 group-hover:underline decoration-zinc-300 underline-offset-2">
                        {cleaned.clube}
                      </div>
                      {record.clienteCnpjCpf && (
                        <div className="text-[11px] font-mono text-zinc-400 mt-0.5">
                          {record.clienteCnpjCpf}
                        </div>
                      )}
                    </td>

                    {/* Atleta */}
                    <td className="py-3.5 px-3 text-zinc-700">
                      {cleaned.atleta}
                    </td>

                    {/* Agentes (quiet unboxed text) */}
                    <td className="py-3.5 px-3 text-zinc-600">
                      {agentesList.length > 0 ? agentesList.join(', ') : <span className="text-zinc-300">—</span>}
                    </td>

                    {/* Tipo */}
                    <td className="py-3.5 px-3 text-zinc-500 max-w-[140px] truncate" title={record.tipoContrato || record.servicoDescricao}>
                      {record.tipoContrato || record.servicoDescricao || 'Intermediação'}
                    </td>

                    {/* NF */}
                    <td className="py-3.5 px-3">
                      <div className="flex flex-col items-start gap-1">
                        {record.numeroNF && (
                          <span className="font-mono text-[11px] text-zinc-700">{record.numeroNF}</span>
                        )}
                        <button
                          type="button"
                          onClick={(e) => handleToggleNFStatus(record, e)}
                          title="Clique para alternar o status da NF"
                          className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-medium border transition cursor-pointer whitespace-nowrap ${nfBadgeClasses(record.statusNF)}`}
                        >
                          {record.statusNF === 'Pendente' ? 'Não emitida' : record.statusNF}
                        </button>
                      </div>
                    </td>

                    {/* Parcela */}
                    <td className="py-3.5 px-2 text-center font-mono tabular-nums text-zinc-600 whitespace-nowrap">
                      {record.parcelaAtual || 1}/{record.totalParcelas || 1}
                    </td>

                    {/* Pagamento date */}
                    <td className="py-3.5 px-3 font-mono tabular-nums text-zinc-500 whitespace-nowrap">
                      {record.dataPagamento ? formatDate(record.dataPagamento) : '—'}
                    </td>

                    {/* Status Pago / Não Pago */}
                    <td className="py-3.5 px-3 text-center">
                      <button
                        type="button"
                        onClick={(e) => handleTogglePagamento(record, e)}
                        title="Clique para alternar o status do pagamento"
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium border transition cursor-pointer whitespace-nowrap ${
                          isPago
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                            : 'bg-white text-zinc-600 border-zinc-200 hover:bg-zinc-50'
                        }`}
                      >
                        {isPago ? (
                          <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                        ) : (
                          <Clock className="w-3 h-3 text-zinc-400" />
                        )}
                        <span>{isPago ? 'Pago' : 'Não pago'}</span>
                      </button>
                    </td>

                    {/* Obs */}
                    <td className="py-3.5 px-3 text-zinc-400 max-w-[160px] truncate" title={record.observacoes}>
                      {record.observacoes || '—'}
                    </td>

                    {/* Data de inserção */}
                    <td className="py-3.5 px-3 font-mono tabular-nums text-zinc-500 whitespace-nowrap">
                      {record.criadoEm ? formatDate(record.criadoEm.slice(0, 10)) : <span className="text-zinc-300">—</span>}
                    </td>

                    {/* Actions */}
                    <td className="py-3.5 pl-2 pr-5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-0.5">
                        {onDuplicateRecord && (
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); onDuplicateRecord(record); }}
                            className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 transition cursor-pointer"
                            title="Duplicar comissão"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); onViewRecordDetail(record); }}
                          className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 transition cursor-pointer"
                          title="Editar comissão"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); onDeleteRecord(record.id); }}
                          className="p-1.5 rounded-md text-zinc-400 hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer"
                          title="Excluir comissão"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Subtle Table Footer */}
      <div className="px-5 py-3 bg-zinc-50 border-t border-zinc-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-zinc-500">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span>
            Total geral:{' '}
            <strong className="font-mono tabular-nums font-semibold text-zinc-900">
              {formatCurrency(records.reduce((a, r) => a + (r.valorComissao || 0), 0))}
            </strong>
          </span>
          <span className="text-zinc-300">·</span>
          <span>
            Pendentes de NF:{' '}
            <strong className="font-mono tabular-nums font-semibold text-amber-700">
              {formatCurrency(records.filter(r => r.statusNF !== 'Emitida').reduce((a, r) => a + (r.valorComissao || 0), 0))}
            </strong>
          </span>
        </div>
        <span className="text-[11px] text-zinc-400">
          Clique no status da NF ou do pagamento para atualizar
        </span>
      </div>

      <PdfExportModal
        isOpen={isPdfModalOpen}
        onClose={() => setIsPdfModalOpen(false)}
        records={records}
        currentMonth={selectedMonth}
        currentAgenteFilter={selectedCaptadorFilter}
        currentStatusTab={activeTab}
        currentSearchTerm={searchTerm}
      />
    </div>
  );
};
