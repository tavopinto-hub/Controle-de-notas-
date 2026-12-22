import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  PieChart,
  Pie,
  Cell
} from 'recharts';
import { CommissionRecord } from '../types';
import { formatCurrency, formatDate } from '../utils/excel';
import { getRecordYear, isPastDate } from '../utils/dateUtils';

interface DashboardViewProps {
  records: CommissionRecord[];
  selectedYear: string;
  onSelectYear: (year: string) => void;
  availableYears: string[];
  onOpenRecordDetail: (record: CommissionRecord) => void;
  onNavigateToTable: (statusFilter?: 'all' | 'nao_emitida' | 'fora_prazo' | 'emitida' | 'pago') => void;
}

const MONTH_NAMES = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

export const DashboardView: React.FC<DashboardViewProps> = ({
  records,
  selectedYear,
  onSelectYear,
  availableYears,
  onOpenRecordDetail,
  onNavigateToTable
}) => {
  const [selectedClubeFilter, setSelectedClubeFilter] = useState<string>('ALL');

  const yearRecords = useMemo(() => {
    return records.filter(rec => {
      if (selectedYear === 'ALL') return true;
      return getRecordYear(rec) === selectedYear;
    });
  }, [records, selectedYear]);

  const clubList = useMemo(() => {
    const setClubs = new Set<string>();
    yearRecords.forEach(r => {
      const club = r.clube || r.clienteNome;
      if (club && club !== '-') setClubs.add(club);
    });
    return Array.from(setClubs).sort();
  }, [yearRecords]);

  const filteredRecords = useMemo(() => {
    if (selectedClubeFilter === 'ALL') return yearRecords;
    return yearRecords.filter(r => (r.clube || r.clienteNome) === selectedClubeFilter);
  }, [yearRecords, selectedClubeFilter]);

  const totalComissao = useMemo(() => {
    return filteredRecords.reduce((acc, r) => acc + (r.valorComissao || 0), 0);
  }, [filteredRecords]);

  const notasAEmitir = useMemo(() => {
    return filteredRecords.filter(r => r.statusNF === 'Não emitida' || r.statusNF === 'Pendente' || r.statusNF !== 'Emitida');
  }, [filteredRecords]);
  const valorAEmitir = notasAEmitir.reduce((acc, r) => acc + (r.valorComissao || 0), 0);

  const notasForaDoPrazo = useMemo(() => {
    return notasAEmitir.filter(r => isPastDate(r.dataVencimentoNF));
  }, [notasAEmitir]);
  const valorForaDoPrazo = notasForaDoPrazo.reduce((acc, r) => acc + (r.valorComissao || 0), 0);

  const notasEmitidasAguardando = useMemo(() => {
    return filteredRecords.filter(r => r.statusNF === 'Emitida' && r.statusPagamento !== 'Pago');
  }, [filteredRecords]);
  const valorEmitidasAguardando = notasEmitidasAguardando.reduce((acc, r) => acc + (r.valorComissao || 0), 0);

  const notasPagas = useMemo(() => {
    return filteredRecords.filter(r => r.statusPagamento === 'Pago' || r.pagoOuNao === 'SIM (PAGO)' || r.pagoOuNao === 'SIM');
  }, [filteredRecords]);
  const valorPagas = notasPagas.reduce((acc, r) => acc + (r.valorComissao || 0), 0);

  const monthlyData = useMemo(() => {
    const months = Array.from({ length: 12 }, (_, i) => ({
      monthIndex: i,
      monthName: MONTH_NAMES[i],
      total: 0,
      pago: 0,
      pendente: 0,
      count: 0
    }));

    filteredRecords.forEach(rec => {
      const dateStr = rec.dataVencimentoNF || rec.dataContrato;
      if (!dateStr) return;

      let monthIdx = -1;
      if (dateStr.includes('-')) {
        const parts = dateStr.split('-');
        if (parts.length >= 2) monthIdx = parseInt(parts[1], 10) - 1;
      } else if (dateStr.includes('/')) {
        const parts = dateStr.split('/');
        if (parts.length >= 2) monthIdx = parseInt(parts[1], 10) - 1;
      }

      if (monthIdx >= 0 && monthIdx < 12) {
        const val = rec.valorComissao || 0;
        months[monthIdx].total += val;
        months[monthIdx].count += 1;

        if (rec.statusPagamento === 'Pago' || rec.pagoOuNao === 'SIM (PAGO)' || rec.pagoOuNao === 'SIM') {
          months[monthIdx].pago += val;
        } else {
          months[monthIdx].pendente += val;
        }
      }
    });

    return months;
  }, [filteredRecords]);

  // Restrained, executive semantic chart palette
  const statusPieData = useMemo(() => {
    return [
      { name: 'Pagas', value: valorPagas, count: notasPagas.length, color: '#0f766e' },
      { name: 'Emitidas', value: valorEmitidasAguardando, count: notasEmitidasAguardando.length, color: '#64748b' },
      { name: 'A emitir', value: Math.max(0, valorAEmitir - valorForaDoPrazo), count: Math.max(0, notasAEmitir.length - notasForaDoPrazo.length), color: '#d97706' },
      { name: 'Atrasadas', value: valorForaDoPrazo, count: notasForaDoPrazo.length, color: '#be123c' }
    ].filter(item => item.value > 0);
  }, [valorPagas, notasPagas, valorEmitidasAguardando, notasEmitidasAguardando, valorAEmitir, notasAEmitir, valorForaDoPrazo, notasForaDoPrazo]);

  const tipoContratoData = useMemo(() => {
    const map = new Map<string, { name: string; total: number; count: number }>();
    filteredRecords.forEach(rec => {
      const rawTipo = (rec.tipoContrato || rec.servicoDescricao || 'Intermediação Comercial').trim();
      let key = 'Intermediação';
      if (/renova/i.test(rawTipo)) key = 'Renovação';
      else if (/empr[eé]stimo/i.test(rawTipo)) key = 'Empréstimo';
      else if (/imagem/i.test(rawTipo)) key = 'Direitos de imagem';
      else if (/transfer/i.test(rawTipo)) key = 'Transferência';
      else if (/representa/i.test(rawTipo)) key = 'Representação';

      const existing = map.get(key) || { name: key, total: 0, count: 0 };
      existing.total += rec.valorComissao || 0;
      existing.count += 1;
      map.set(key, existing);
    });

    return Array.from(map.values()).sort((a, b) => b.total - a.total);
  }, [filteredRecords]);

  const topClubs = useMemo(() => {
    const map = new Map<string, { clube: string; total: number; count: number }>();
    filteredRecords.forEach(r => {
      const name = (r.clube || r.clienteNome || 'Outros').trim();
      const existing = map.get(name) || { clube: name, total: 0, count: 0 };
      existing.total += r.valorComissao || 0;
      existing.count += 1;
      map.set(name, existing);
    });

    return Array.from(map.values())
      .sort((a, b) => b.total - a.total)
      .slice(0, 5);
  }, [filteredRecords]);

  const topAthletes = useMemo(() => {
    const map = new Map<string, { atleta: string; clube: string; total: number; count: number }>();
    filteredRecords.forEach(r => {
      const atletaName = (r.atleta || '').trim();
      if (!atletaName || atletaName === '-' || atletaName.toLowerCase() === 'não informado' || atletaName.toLowerCase() === 'pendente') {
        return;
      }
      const existing = map.get(atletaName) || { atleta: atletaName, clube: r.clube || r.clienteNome || '-', total: 0, count: 0 };
      existing.total += r.valorComissao || 0;
      existing.count += 1;
      map.set(atletaName, existing);
    });

    return Array.from(map.values())
      .sort((a, b) => b.total - a.total)
      .slice(0, 5);
  }, [filteredRecords]);

  const upcomingRecords = useMemo(() => {
    return [...filteredRecords]
      .filter(r => r.statusNF !== 'Emitida' || r.statusPagamento !== 'Pago')
      .sort((a, b) => (a.dataVencimentoNF || '').localeCompare(b.dataVencimentoNF || ''))
      .slice(0, 8);
  }, [filteredRecords]);

  const tooltipStyle = {
    backgroundColor: '#ffffff',
    border: '1px solid #e4e4e7',
    borderRadius: '8px',
    boxShadow: '0 4px 12px -2px rgba(0, 0, 0, 0.08)',
    fontSize: '12px',
    color: '#18181b'
  };

  return (
    <div className="space-y-6">
      {/* Calm Header & Filters */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-zinc-900">
            Visão financeira
          </h2>
          <p className="text-sm text-zinc-500 mt-0.5">
            Resumo de comissões, notas fiscais e vencimentos prioritários.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Year Segmented Control */}
          <div className="inline-flex items-center p-0.5 bg-zinc-200/60 rounded-lg border border-zinc-200/80">
            <button
              type="button"
              onClick={() => onSelectYear('ALL')}
              className={`px-3 h-8 rounded-md text-xs font-medium transition cursor-pointer ${
                selectedYear === 'ALL'
                  ? 'bg-white text-zinc-900 shadow-xs'
                  : 'text-zinc-600 hover:text-zinc-900'
              }`}
            >
              Todos
            </button>
            {availableYears.map(yr => (
              <button
                key={yr}
                type="button"
                onClick={() => onSelectYear(yr)}
                className={`px-3 h-8 rounded-md text-xs font-mono font-medium transition cursor-pointer ${
                  selectedYear === yr
                    ? 'bg-white text-zinc-900 shadow-xs'
                    : 'text-zinc-600 hover:text-zinc-900'
                }`}
              >
                {yr}
              </button>
            ))}
          </div>

          {clubList.length > 0 && (
            <select
              value={selectedClubeFilter}
              onChange={(e) => setSelectedClubeFilter(e.target.value)}
              className="h-9 px-3 bg-white border border-zinc-200 rounded-lg text-xs font-medium text-zinc-700 focus:outline-none focus:border-zinc-400 cursor-pointer max-w-[190px]"
            >
              <option value="ALL">Todos os clubes</option>
              {clubList.map(clube => (
                <option key={clube} value={clube}>{clube}</option>
              ))}
            </select>
          )}
        </div>
      </div>

      {/* KPI Row - Clean White Surfaces */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <button
          type="button"
          onClick={() => onNavigateToTable('all')}
          className="text-left p-5 bg-white border border-zinc-200 rounded-xl shadow-xs hover:border-zinc-300 transition cursor-pointer group"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-zinc-500">Total em comissões</span>
            <ArrowUpRight className="w-3.5 h-3.5 text-zinc-300 group-hover:text-zinc-600 transition" />
          </div>
          <p className="text-xl font-semibold font-mono tabular-nums tracking-tight text-zinc-900 mt-2">
            {formatCurrency(totalComissao)}
          </p>
          <p className="text-xs text-zinc-500 mt-1 tabular-nums">
            {filteredRecords.length} parcelas
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigateToTable('nao_emitida')}
          className="text-left p-5 bg-white border border-zinc-200 rounded-xl shadow-xs hover:border-zinc-300 transition cursor-pointer group"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-zinc-500">Notas a emitir</span>
            <ArrowUpRight className="w-3.5 h-3.5 text-zinc-300 group-hover:text-zinc-600 transition" />
          </div>
          <p className="text-xl font-semibold font-mono tabular-nums tracking-tight text-zinc-900 mt-2">
            {formatCurrency(valorAEmitir)}
          </p>
          <p className="text-xs text-amber-700 font-medium mt-1 tabular-nums">
            {notasAEmitir.length} pendentes
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigateToTable('fora_prazo')}
          className="text-left p-5 bg-white border border-zinc-200 rounded-xl shadow-xs hover:border-zinc-300 transition cursor-pointer group"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-zinc-500">Fora do prazo</span>
            <ArrowUpRight className="w-3.5 h-3.5 text-zinc-300 group-hover:text-zinc-600 transition" />
          </div>
          <p className={`text-xl font-semibold font-mono tabular-nums tracking-tight mt-2 ${
            notasForaDoPrazo.length > 0 ? 'text-rose-700' : 'text-zinc-900'
          }`}>
            {formatCurrency(valorForaDoPrazo)}
          </p>
          <p className={`text-xs font-medium mt-1 tabular-nums ${
            notasForaDoPrazo.length > 0 ? 'text-rose-700' : 'text-zinc-500'
          }`}>
            {notasForaDoPrazo.length} atrasadas
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigateToTable('emitida')}
          className="text-left p-5 bg-white border border-zinc-200 rounded-xl shadow-xs hover:border-zinc-300 transition cursor-pointer group"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-zinc-500">Emitidas</span>
            <ArrowUpRight className="w-3.5 h-3.5 text-zinc-300 group-hover:text-zinc-600 transition" />
          </div>
          <p className="text-xl font-semibold font-mono tabular-nums tracking-tight text-zinc-900 mt-2">
            {formatCurrency(valorEmitidasAguardando)}
          </p>
          <p className="text-xs text-zinc-500 mt-1 tabular-nums">
            {notasEmitidasAguardando.length} aguardando pagamento
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigateToTable('pago')}
          className="text-left p-5 bg-white border border-zinc-200 rounded-xl shadow-xs hover:border-zinc-300 transition cursor-pointer group"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-zinc-500">Recebidas</span>
            <ArrowUpRight className="w-3.5 h-3.5 text-zinc-300 group-hover:text-zinc-600 transition" />
          </div>
          <p className="text-xl font-semibold font-mono tabular-nums tracking-tight text-zinc-900 mt-2">
            {formatCurrency(valorPagas)}
          </p>
          <p className="text-xs text-emerald-700 font-medium mt-1 tabular-nums">
            {notasPagas.length} quitadas
          </p>
        </button>
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Bar Chart */}
        <div className="lg:col-span-2 bg-white p-5 border border-zinc-200 rounded-xl shadow-xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-5">
            <div>
              <h3 className="text-sm font-semibold text-zinc-900">
                Evolução mensal ({selectedYear === 'ALL' ? 'todos os anos' : selectedYear})
              </h3>
              <p className="text-xs text-zinc-500 mt-0.5">
                Valores pagos e pendentes por mês de vencimento
              </p>
            </div>
            <div className="flex items-center gap-4 text-xs text-zinc-500">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#0f766e]" />
                <span>Pago</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#cbd5e1]" />
                <span>Pendente</span>
              </span>
            </div>
          </div>

          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={monthlyData} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                <CartesianGrid vertical={false} strokeDasharray="3 3" stroke="#f1f5f9" />
                <XAxis
                  dataKey="monthName"
                  axisLine={false}
                  tickLine={false}
                  tick={{ fontSize: 11, fill: '#71717a' }}
                />
                <YAxis
                  axisLine={false}
                  tickLine={false}
                  tick={{ fontSize: 11, fill: '#71717a' }}
                  tickFormatter={(val) => val >= 1000 ? `${(val / 1000).toFixed(0)}k` : `${val}`}
                />
                <Tooltip
                  formatter={(val: any) => [formatCurrency(Number(val)), '']}
                  labelFormatter={(label) => `${label}`}
                  contentStyle={tooltipStyle}
                  cursor={{ fill: '#f8fafc' }}
                />
                <Bar dataKey="pago" name="Pago" fill="#0f766e" radius={[4, 4, 0, 0]} maxBarSize={28} />
                <Bar dataKey="pendente" name="Pendente" fill="#cbd5e1" radius={[4, 4, 0, 0]} maxBarSize={28} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Pie Chart */}
        <div className="bg-white p-5 border border-zinc-200 rounded-xl shadow-xs flex flex-col">
          <div className="mb-4">
            <h3 className="text-sm font-semibold text-zinc-900">
              Distribuição por status
            </h3>
            <p className="text-xs text-zinc-500 mt-0.5">
              Proporção financeira atual
            </p>
          </div>

          {statusPieData.length > 0 ? (
            <div className="flex-1 flex flex-col justify-between min-h-[260px]">
              <div className="h-48">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={statusPieData}
                      cx="50%"
                      cy="50%"
                      innerRadius={52}
                      outerRadius={78}
                      paddingAngle={2}
                      dataKey="value"
                      stroke="none"
                    >
                      {statusPieData.map((entry, index) => (
                        <Cell key={`cell-${index}`} fill={entry.color} />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(val: any) => [formatCurrency(Number(val)), 'Valor']}
                      contentStyle={tooltipStyle}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>

              <div className="space-y-2 pt-3 border-t border-zinc-100">
                {statusPieData.map(item => (
                  <div key={item.name} className="flex items-center justify-between text-xs">
                    <span className="inline-flex items-center gap-2 text-zinc-600">
                      <span className="w-2.5 h-2.5 rounded-xs flex-shrink-0" style={{ backgroundColor: item.color }} />
                      <span>{item.name}</span>
                      <span className="text-zinc-400 font-mono tabular-nums">({item.count})</span>
                    </span>
                    <span className="font-mono tabular-nums font-medium text-zinc-900">
                      {formatCurrency(item.value)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="flex-1 flex items-center justify-center text-sm text-zinc-400 py-12">
              Sem dados no filtro atual.
            </div>
          )}
        </div>
      </div>

      {/* Rankings Row */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {/* Top 5 Clubes */}
        <div className="bg-white p-5 border border-zinc-200 rounded-xl shadow-xs">
          <div className="mb-4">
            <h3 className="text-sm font-semibold text-zinc-900">Principais clubes</h3>
            <p className="text-xs text-zinc-500 mt-0.5">Top 5 por volume de comissões</p>
          </div>

          <div className="divide-y divide-zinc-100">
            {topClubs.length > 0 ? (
              topClubs.map((club, idx) => {
                const percent = totalComissao > 0 ? ((club.total / totalComissao) * 100).toFixed(0) : '0';
                return (
                  <div key={club.clube} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="text-xs font-mono tabular-nums text-zinc-400 w-4">
                        {idx + 1}
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-zinc-900 truncate">{club.clube}</p>
                        <p className="text-[11px] text-zinc-400 tabular-nums">
                          {club.count} parcela(s) · {percent}%
                        </p>
                      </div>
                    </div>
                    <span className="font-mono tabular-nums text-xs font-semibold text-zinc-900 whitespace-nowrap">
                      {formatCurrency(club.total)}
                    </span>
                  </div>
                );
              })
            ) : (
              <p className="text-xs text-zinc-400 text-center py-6">Nenhum clube encontrado.</p>
            )}
          </div>
        </div>

        {/* Top 5 Atletas */}
        <div className="bg-white p-5 border border-zinc-200 rounded-xl shadow-xs">
          <div className="mb-4">
            <h3 className="text-sm font-semibold text-zinc-900">Principais atletas</h3>
            <p className="text-xs text-zinc-500 mt-0.5">Top 5 por volume gerado</p>
          </div>

          <div className="divide-y divide-zinc-100">
            {topAthletes.length > 0 ? (
              topAthletes.map((ath, idx) => (
                <div key={ath.atleta} className="py-2.5 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="text-xs font-mono tabular-nums text-zinc-400 w-4">
                      {idx + 1}
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-zinc-900 truncate">{ath.atleta}</p>
                      <p className="text-[11px] text-zinc-400 truncate">{ath.clube}</p>
                    </div>
                  </div>
                  <span className="font-mono tabular-nums text-xs font-semibold text-zinc-900 whitespace-nowrap">
                    {formatCurrency(ath.total)}
                  </span>
                </div>
              ))
            ) : (
              <p className="text-xs text-zinc-400 text-center py-6">Nenhum atleta destacado.</p>
            )}
          </div>
        </div>

        {/* Volume por Tipo */}
        <div className="bg-white p-5 border border-zinc-200 rounded-xl shadow-xs">
          <div className="mb-4">
            <h3 className="text-sm font-semibold text-zinc-900">Por tipo de contrato</h3>
            <p className="text-xs text-zinc-500 mt-0.5">Distribuição por categoria</p>
          </div>

          <div className="space-y-3.5">
            {tipoContratoData.length > 0 ? (
              tipoContratoData.map((tipo) => {
                const percent = totalComissao > 0 ? Math.round((tipo.total / totalComissao) * 100) : 0;
                return (
                  <div key={tipo.name} className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs gap-2">
                      <span className="text-zinc-700 font-medium truncate">
                        {tipo.name} <span className="text-zinc-400 font-normal">({tipo.count})</span>
                      </span>
                      <span className="font-mono tabular-nums text-zinc-900 whitespace-nowrap">
                        {formatCurrency(tipo.total)} <span className="text-zinc-400">({percent}%)</span>
                      </span>
                    </div>
                    <div className="w-full bg-zinc-100 h-1.5 rounded-full overflow-hidden">
                      <div
                        className="bg-zinc-800 h-full rounded-full transition-all"
                        style={{ width: `${Math.min(100, Math.max(4, percent))}%` }}
                      />
                    </div>
                  </div>
                );
              })
            ) : (
              <p className="text-xs text-zinc-400 text-center py-6">Nenhum dado por categoria.</p>
            )}
          </div>
        </div>
      </div>

      {/* Upcoming / Priority NFs Table */}
      <div className="bg-white border border-zinc-200 rounded-xl shadow-xs overflow-hidden">
        <div className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-zinc-100">
          <div>
            <h3 className="text-sm font-semibold text-zinc-900">
              Vencimentos prioritários
            </h3>
            <p className="text-xs text-zinc-500 mt-0.5">
              Próximas notas a emitir ou pagamentos pendentes
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigateToTable('nao_emitida')}
            className="text-xs font-medium text-zinc-600 hover:text-zinc-900 transition cursor-pointer self-start sm:self-auto"
          >
            Ver todas na tabela →
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-zinc-50 text-zinc-500 border-b border-zinc-200 font-medium">
                <th className="py-2.5 pl-5 pr-3">Vencimento</th>
                <th className="py-2.5 px-3">Clube</th>
                <th className="py-2.5 px-3">Atleta</th>
                <th className="py-2.5 px-3">Parcela</th>
                <th className="py-2.5 px-3 text-right">Valor MMB</th>
                <th className="py-2.5 px-3">Status NF</th>
                <th className="py-2.5 pl-3 pr-5 text-right">Ação</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {upcomingRecords.length > 0 ? (
                upcomingRecords.map((rec) => {
                  const isAtrasada = isPastDate(rec.dataVencimentoNF) && rec.statusNF !== 'Emitida';
                  return (
                    <tr key={rec.id} className="hover:bg-zinc-50/80 transition">
                      <td className="py-3 pl-5 pr-3 font-mono tabular-nums whitespace-nowrap">
                        <div className={`inline-flex items-center gap-1.5 ${isAtrasada ? 'text-rose-700 font-medium' : 'text-zinc-800'}`}>
                          {isAtrasada && <AlertTriangle className="w-3.5 h-3.5 text-rose-600 flex-shrink-0" />}
                          <span>{formatDate(rec.dataVencimentoNF)}</span>
                        </div>
                      </td>
                      <td className="py-3 px-3 font-medium text-zinc-900">
                        {rec.clube || rec.clienteNome}
                      </td>
                      <td className="py-3 px-3 text-zinc-600">
                        {rec.atleta || '—'}
                      </td>
                      <td className="py-3 px-3 font-mono tabular-nums text-zinc-500">
                        {rec.parcelaAtual || 1}/{rec.totalParcelas || 1}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-zinc-900 whitespace-nowrap">
                        {formatCurrency(rec.valorComissao)}
                      </td>
                      <td className="py-3 px-3">
                        <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-medium border whitespace-nowrap ${
                          isAtrasada
                            ? 'bg-rose-50 text-rose-700 border-rose-200'
                            : rec.statusNF === 'Emitida'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-amber-50 text-amber-700 border-amber-200'
                        }`}>
                          {isAtrasada ? 'Atrasada' : (rec.statusNF === 'Pendente' ? 'Não emitida' : (rec.statusNF || 'Não emitida'))}
                        </span>
                      </td>
                      <td className="py-3 pl-3 pr-5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => onOpenRecordDetail(rec)}
                          className="px-2.5 h-7 rounded-md border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-xs font-medium transition cursor-pointer"
                        >
                          Editar
                        </button>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-sm text-zinc-400">
                    Nenhuma nota fiscal pendente encontrada.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
