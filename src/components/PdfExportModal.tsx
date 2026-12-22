import React, { useState, useMemo } from 'react';
import { X, FileDown, Search } from 'lucide-react';
import { CommissionRecord } from '../types';
import { PREDEFINED_AGENTES } from '../constants/captadores';
import { formatCurrency, formatDate } from '../utils/excel';
import { generateMonthlyPdf } from '../utils/pdfExport';

interface PdfExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  records: CommissionRecord[];
  currentMonth: string;
  currentAgenteFilter?: string;
  currentStatusTab?: string;
  currentSearchTerm?: string;
}

export const PdfExportModal: React.FC<PdfExportModalProps> = ({
  isOpen,
  onClose,
  records,
  currentMonth,
  currentAgenteFilter = 'ALL',
  currentStatusTab = 'all',
  currentSearchTerm = ''
}) => {
  const [selectedAgente, setSelectedAgente] = useState<string>(currentAgenteFilter);
  const [selectedStatus, setSelectedStatus] = useState<string>(currentStatusTab);
  const [periodType, setPeriodType] = useState<'month' | 'year' | 'all' | 'custom'>('month');
  const [selectedMonthISO, setSelectedMonthISO] = useState<string>(currentMonth === 'ALL' ? new Date().toISOString().slice(0, 7) : currentMonth);
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [searchTerm, setSearchTerm] = useState<string>(currentSearchTerm);

  const allAgentesList = useMemo(() => {
    const set = new Set<string>(PREDEFINED_AGENTES);
    records.forEach(r => {
      const list = r.agentes || r.captadores || [];
      list.forEach(a => set.add(a));
    });
    return Array.from(set).sort();
  }, [records]);

  const previewRecords = useMemo(() => {
    return records.filter(r => {
      if (selectedAgente !== 'ALL') {
        const list = r.agentes || r.captadores || [];
        if (!list.includes(selectedAgente)) return false;
      }

      if (selectedStatus === 'nao_emitida') {
        if (r.statusNF === 'Emitida') return false;
      } else if (selectedStatus === 'fora_prazo') {
        const todayStr = new Date().toISOString().split('T')[0];
        if (r.statusNF === 'Emitida' || r.dataVencimentoNF >= todayStr) return false;
      } else if (selectedStatus === 'emitida') {
        if (r.statusNF !== 'Emitida') return false;
      } else if (selectedStatus === 'pago') {
        if (r.statusPagamento !== 'Pago' && r.pagoOuNao !== 'SIM (PAGO)' && r.pagoOuNao !== 'SIM') return false;
      } else if (selectedStatus === 'nao_autorizada') {
        if (r.statusNF !== 'Não autorizada') return false;
      }

      if (periodType === 'month') {
        if (selectedMonthISO && selectedMonthISO !== 'ALL' && !r.dataVencimentoNF.startsWith(selectedMonthISO)) return false;
      } else if (periodType === 'year') {
        const year = selectedMonthISO ? selectedMonthISO.slice(0, 4) : '2026';
        if (!r.dataVencimentoNF.startsWith(year)) return false;
      } else if (periodType === 'custom') {
        if (startDate && r.dataVencimentoNF < startDate) return false;
        if (endDate && r.dataVencimentoNF > endDate) return false;
      }

      if (searchTerm.trim() !== '') {
        const term = searchTerm.toLowerCase().trim();
        const matches =
          r.clienteNome.toLowerCase().includes(term) ||
          r.numeroContrato.toLowerCase().includes(term) ||
          (r.clube && r.clube.toLowerCase().includes(term)) ||
          (r.atleta && r.atleta.toLowerCase().includes(term)) ||
          (r.numeroNF && r.numeroNF.toLowerCase().includes(term)) ||
          (r.agentes || r.captadores || []).some(a => a.toLowerCase().includes(term));
        if (!matches) return false;
      }

      return true;
    });
  }, [records, selectedAgente, selectedStatus, periodType, selectedMonthISO, startDate, endDate, searchTerm]);

  if (!isOpen) return null;

  const totalValor = previewRecords.reduce((acc, r) => acc + (r.valorComissao || 0), 0);
  const totalPaid = previewRecords
    .filter(r => r.statusPagamento === 'Pago' || r.pagoOuNao === 'SIM (PAGO)' || r.pagoOuNao === 'SIM')
    .reduce((acc, r) => acc + (r.valorComissao || 0), 0);

  const handleGeneratePdf = () => {
    let monthLabelStr = 'Todos os Períodos';
    if (periodType === 'month') {
      if (selectedMonthISO && selectedMonthISO !== 'ALL') {
        const [yyyy, mm] = selectedMonthISO.split('-');
        const months = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
        monthLabelStr = `${months[parseInt(mm, 10) - 1] || mm} / ${yyyy}`;
      } else {
        monthLabelStr = 'Todos os Meses';
      }
    } else if (periodType === 'year') {
      monthLabelStr = `Ano ${selectedMonthISO ? selectedMonthISO.slice(0, 4) : '2026'}`;
    } else if (periodType === 'custom') {
      monthLabelStr = `Período (${startDate ? formatDate(startDate) : 'Início'} a ${endDate ? formatDate(endDate) : 'Fim'})`;
    }

    let statusLabel = 'Todas';
    if (selectedStatus === 'nao_emitida') statusLabel = 'A Emitir';
    else if (selectedStatus === 'fora_prazo') statusLabel = 'Fora do Prazo';
    else if (selectedStatus === 'emitida') statusLabel = 'Emitidas';
    else if (selectedStatus === 'pago') statusLabel = 'Pagas';
    else if (selectedStatus === 'nao_autorizada') statusLabel = 'Não Autorizadas';

    const filenameAgente = selectedAgente !== 'ALL' ? `_Agente_${selectedAgente.replace(/\s+/g, '_')}` : '';
    const cleanLabel = monthLabelStr.replace(/[^a-zA-Z0-9]/g, '_');

    generateMonthlyPdf(previewRecords, {
      monthLabel: monthLabelStr,
      agenteFilter: selectedAgente,
      statusFilter: statusLabel,
      searchTerm,
      filename: `Relatorio_NFs${filenameAgente}_${cleanLabel}.pdf`
    });

    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-zinc-950/40 backdrop-blur-[2px]">
      <div className="bg-white border border-zinc-200 rounded-2xl shadow-xl w-full max-w-xl overflow-hidden flex flex-col max-h-[90vh]">
        <div className="px-6 py-4 flex items-center justify-between border-b border-zinc-100">
          <div>
            <h2 className="text-base font-semibold text-zinc-900">Exportar relatório PDF</h2>
            <p className="text-xs text-zinc-500 mt-0.5">Personalize por agente, status e período</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg hover:bg-zinc-100 text-zinc-500 hover:text-zinc-900 flex items-center justify-center transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-6 py-5 overflow-y-auto space-y-5 text-sm text-zinc-900">
          {/* Agente */}
          <div className="space-y-2">
            <label className="block text-xs font-medium text-zinc-600">Agente</label>
            <select
              value={selectedAgente}
              onChange={(e) => setSelectedAgente(e.target.value)}
              className="w-full h-9 px-3 bg-white border border-zinc-200 rounded-lg text-sm text-zinc-900 focus:outline-none focus:border-zinc-400 cursor-pointer"
            >
              <option value="ALL">Todos os agentes</option>
              {allAgentesList.map(agente => (
                <option key={agente} value={agente}>{agente}</option>
              ))}
            </select>
          </div>

          {/* Status */}
          <div className="space-y-2">
            <label className="block text-xs font-medium text-zinc-600">Status</label>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {[
                { id: 'all', label: 'Todas' },
                { id: 'nao_emitida', label: 'A emitir' },
                { id: 'fora_prazo', label: 'Atrasadas' },
                { id: 'emitida', label: 'Emitidas' },
                { id: 'pago', label: 'Pagas' },
                { id: 'nao_autorizada', label: 'Não autorizadas' },
              ].map(st => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => setSelectedStatus(st.id)}
                  className={`h-9 rounded-lg text-xs font-medium border transition cursor-pointer ${
                    selectedStatus === st.id
                      ? 'bg-zinc-900 text-white border-zinc-900'
                      : 'bg-white text-zinc-600 border-zinc-200 hover:bg-zinc-50'
                  }`}
                >
                  {st.label}
                </button>
              ))}
            </div>
          </div>

          {/* Periodo */}
          <div className="space-y-2.5">
            <label className="block text-xs font-medium text-zinc-600">Período</label>
            <div className="flex flex-wrap gap-1.5">
              {[
                { id: 'month', label: 'Mês específico' },
                { id: 'year', label: 'Todo o ano' },
                { id: 'all', label: 'Todos' },
                { id: 'custom', label: 'Intervalo' },
              ].map(pt => (
                <button
                  key={pt.id}
                  type="button"
                  onClick={() => setPeriodType(pt.id as any)}
                  className={`px-3 h-8 rounded-lg text-xs font-medium border transition cursor-pointer ${
                    periodType === pt.id
                      ? 'bg-zinc-900 text-white border-zinc-900'
                      : 'bg-white text-zinc-600 border-zinc-200 hover:bg-zinc-50'
                  }`}
                >
                  {pt.label}
                </button>
              ))}
            </div>

            {periodType === 'month' && (
              <input
                type="month"
                value={selectedMonthISO}
                onChange={(e) => setSelectedMonthISO(e.target.value)}
                className="h-9 px-3 bg-white border border-zinc-200 rounded-lg font-mono text-xs text-zinc-900 focus:outline-none focus:border-zinc-400"
              />
            )}

            {periodType === 'custom' && (
              <div className="flex items-center gap-2">
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="h-9 px-3 bg-white border border-zinc-200 rounded-lg font-mono text-xs focus:outline-none focus:border-zinc-400"
                />
                <span className="text-zinc-400 text-xs">até</span>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="h-9 px-3 bg-white border border-zinc-200 rounded-lg font-mono text-xs focus:outline-none focus:border-zinc-400"
                />
              </div>
            )}
          </div>

          {/* Search */}
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Filtrar por clube, atleta ou contrato..."
              className="w-full h-9 pl-8.5 pr-3 bg-zinc-50 border border-zinc-200 rounded-lg text-xs text-zinc-900 focus:outline-none focus:bg-white focus:border-zinc-400"
            />
          </div>

          {/* Summary */}
          <div className="p-4 bg-zinc-50 border border-zinc-200 rounded-xl flex items-center justify-between gap-4">
            <div className="text-xs text-zinc-600">
              <strong className="text-zinc-900 font-semibold font-mono tabular-nums">{previewRecords.length}</strong> nota(s) selecionada(s)
              {selectedAgente !== 'ALL' && <span> · {selectedAgente}</span>}
            </div>
            <div className="text-right">
              <div className="font-mono tabular-nums text-sm font-semibold text-zinc-900">
                {formatCurrency(totalValor)}
              </div>
              <div className="text-[11px] font-mono tabular-nums text-emerald-700">
                Pago: {formatCurrency(totalPaid)}
              </div>
            </div>
          </div>
        </div>

        <div className="px-6 py-4 bg-zinc-50 border-t border-zinc-100 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 h-9 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-xs font-medium cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={handleGeneratePdf}
            disabled={previewRecords.length === 0}
            className="inline-flex items-center gap-1.5 px-4 h-9 rounded-lg bg-zinc-900 hover:bg-zinc-800 disabled:opacity-40 text-white text-xs font-medium cursor-pointer"
          >
            <FileDown className="w-3.5 h-3.5" />
            <span>Baixar PDF ({previewRecords.length})</span>
          </button>
        </div>
      </div>
    </div>
  );
};
