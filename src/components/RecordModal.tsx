import React, { useState, useEffect, useMemo } from 'react';
import { X, Save, CheckCircle2, Clock, AlertTriangle, Trash2, Copy, CalendarRange } from 'lucide-react';
import { CommissionRecord, StatusNF, StatusPagamento } from '../types';
import { cleanClubeAndAtleta } from '../utils/athleteUtils';
import { PREDEFINED_AGENTES } from '../constants/captadores';
import {
  InstallmentInterval,
  INSTALLMENT_INTERVAL_LABELS,
  generateInstallmentDates,
  formatIsoDatePtBr
} from '../utils/dateUtils';

interface RecordModalProps {
  isOpen: boolean;
  onClose: () => void;
  record: CommissionRecord | null;
  allRecords?: CommissionRecord[];
  onSave: (record: CommissionRecord, propagateToAllMonths?: boolean) => void;
  onSaveBatch?: (records: CommissionRecord[], propagateToAllMonths?: boolean) => void;
  onDelete?: (id: string) => void;
  onDuplicate?: (record: CommissionRecord) => void;
}

export const RecordModal: React.FC<RecordModalProps> = ({
  isOpen,
  onClose,
  record,
  allRecords = [],
  onSave,
  onSaveBatch,
  onDelete,
  onDuplicate
}) => {
  const [formData, setFormData] = useState<Partial<CommissionRecord>>({
    numeroContrato: '',
    clienteNome: '',
    clienteCnpjCpf: '',
    servicoDescricao: '',
    valorBaseContrato: 0,
    percentualComissao: 10,
    valorComissao: 0,
    dataVencimentoNF: new Date().toISOString().split('T')[0],
    statusNF: 'Pendente',
    numeroNF: '',
    dataEmissaoNF: '',
    statusPagamento: 'Aguardando',
    dataPagamento: '',
    observacoes: ''
  });

  const [customCaptador, setCustomCaptador] = useState('');
  const [propagateToAllMonths, setPropagateToAllMonths] = useState<boolean>(true);
  const [autoGenerateInstallments, setAutoGenerateInstallments] = useState<boolean>(true);
  const [installmentInterval, setInstallmentInterval] = useState<InstallmentInterval>('mensal');
  const [valueInputMode, setValueInputMode] = useState<'per_installment' | 'total'>('per_installment');
  const [customInstallmentDates, setCustomInstallmentDates] = useState<Record<number, string>>({});
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    setValidationError(null);
    setCustomInstallmentDates({});
    setInstallmentInterval('mensal');
    setValueInputMode('per_installment');

    if (record) {
      setFormData({
        ...record,
        captadores: record.captadores || record.agentes || []
      });
      setPropagateToAllMonths(true);
      setAutoGenerateInstallments(false);
    } else {
      setFormData({
        numeroContrato: `CT-2026/${Math.floor(100 + Math.random() * 900)}`,
        clienteNome: '',
        clube: '',
        atleta: '',
        tipoContrato: 'Intermediação Comercial',
        dataContrato: new Date().toISOString().split('T')[0],
        clienteCnpjCpf: '',
        servicoDescricao: 'Intermediação e Comissão Comercial',
        valorBaseContrato: 10000,
        percentualComissao: 10,
        valorComissao: 1000,
        dataVencimentoNF: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
        statusNF: 'Não emitida',
        numeroNF: '',
        dataEmissaoNF: '',
        statusPagamento: 'Aguardando',
        pagoOuNao: 'Não pago',
        dataPagamento: '',
        observacoes: '',
        captadores: [],
        agentes: [],
        parcelaAtual: 1,
        totalParcelas: 1
      });
      setPropagateToAllMonths(true);
      setAutoGenerateInstallments(true);
    }
  }, [record, isOpen]);

  useEffect(() => {
    setCustomInstallmentDates({});
  }, [formData.dataVencimentoNF, formData.parcelaAtual, formData.totalParcelas, installmentInterval]);

  const startInstallment = Math.max(1, Number(formData.parcelaAtual) || 1);
  const totalInstallments = Math.max(1, Number(formData.totalParcelas) || 1);
  const hasMultipleRemaining = totalInstallments > startInstallment;

  const existingSiblingParcelas = useMemo(() => {
    const existingSet = new Set<number>();
    if (!record || !allRecords.length) return existingSet;

    const norm = (s?: string) => (s || '').toLowerCase().trim();
    const baseContract = (record.numeroContrato || '').split('(')[0].trim().toLowerCase();
    const ath = norm(record.atleta);
    const club = norm(record.clube || record.clienteNome);

    allRecords.forEach((r) => {
      if (r.id === record.id) return;
      const rBaseContract = (r.numeroContrato || '').split('(')[0].trim().toLowerCase();
      const sameContract =
        baseContract &&
        !baseContract.startsWith('ct-mbs-') &&
        rBaseContract === baseContract;
      const sameAthleteClubTotal =
        ath &&
        ath !== '-' &&
        norm(r.atleta) === ath &&
        norm(r.clube || r.clienteNome) === club &&
        (r.totalParcelas || 1) === totalInstallments;

      if ((sameContract || sameAthleteClubTotal) && r.parcelaAtual) {
        existingSet.add(r.parcelaAtual);
      }
    });
    return existingSet;
  }, [record, allRecords, totalInstallments]);

  const autoGeneratedSlots = useMemo(() => {
    if (!hasMultipleRemaining) return [];
    return generateInstallmentDates(
      formData.dataVencimentoNF || '',
      startInstallment,
      totalInstallments,
      installmentInterval
    ).map((slot) => ({
      ...slot,
      date: customInstallmentDates[slot.parcela] ?? slot.date,
      alreadyExists: slot.parcela !== startInstallment && existingSiblingParcelas.has(slot.parcela),
    }));
  }, [
    hasMultipleRemaining,
    formData.dataVencimentoNF,
    startInstallment,
    totalInstallments,
    installmentInterval,
    customInstallmentDates,
    existingSiblingParcelas
  ]);

  const slotsToCreate = useMemo(
    () => autoGeneratedSlots.filter((s) => s.parcela === startInstallment || !s.alreadyExists),
    [autoGeneratedSlots, startInstallment]
  );

  const missingFutureSlotsCount = useMemo(
    () => autoGeneratedSlots.filter((s) => s.parcela > startInstallment && !s.alreadyExists).length,
    [autoGeneratedSlots, startInstallment]
  );

  const showAutoGeneratePanel = hasMultipleRemaining && (!record || missingFutureSlotsCount > 0);
  const willGenerateMultiple =
    autoGenerateInstallments && showAutoGeneratePanel && slotsToCreate.length > 1;

  const computeInstallmentValues = (count: number): number[] => {
    const rawVal = Number(formData.valorComissao) || 0;
    if (!willGenerateMultiple || valueInputMode === 'per_installment' || count <= 1) {
      return Array(count).fill(rawVal);
    }
    const baseCents = Math.floor((rawVal * 100) / count);
    const remainderCents = Math.round(rawVal * 100) - baseCents * count;
    return Array.from({ length: count }, (_, idx) =>
      (baseCents + (idx === 0 ? remainderCents : 0)) / 100
    );
  };

  const matchingAthleteRecord = React.useMemo(() => {
    const term = (formData.atleta || '').toLowerCase().trim();
    if (!term || term.length < 2 || term === '-' || !allRecords.length) return null;
    return allRecords.find(r => r.atleta && r.atleta.toLowerCase().trim() === term);
  }, [formData.atleta, allRecords]);

  const countMatchingAthleteRecords = React.useMemo(() => {
    const term = (formData.atleta || '').toLowerCase().trim();
    if (!term || term.length < 2 || term === '-' || !allRecords.length) return 0;
    return allRecords.filter(r => r.atleta && r.atleta.toLowerCase().trim() === term).length;
  }, [formData.atleta, allRecords]);

  const handlePrefillAthleteData = () => {
    if (!matchingAthleteRecord) return;
    const existingAgentes = matchingAthleteRecord.agentes || matchingAthleteRecord.captadores || [];
    setFormData(prev => ({
      ...prev,
      clube: matchingAthleteRecord.clube || prev.clube,
      clienteNome: matchingAthleteRecord.clube || prev.clienteNome,
      tipoContrato: matchingAthleteRecord.tipoContrato || prev.tipoContrato,
      clienteCnpjCpf: matchingAthleteRecord.clienteCnpjCpf || prev.clienteCnpjCpf,
      observacoes: matchingAthleteRecord.observacoes || prev.observacoes,
      captadores: existingAgentes.length > 0 ? existingAgentes : prev.captadores,
      agentes: existingAgentes.length > 0 ? existingAgentes : prev.agentes,
      percentualComissao: matchingAthleteRecord.percentualComissao || prev.percentualComissao
    }));
  };

  const toggleCaptador = (name: string) => {
    const currentList = formData.captadores || formData.agentes || [];
    const newList = currentList.includes(name)
      ? currentList.filter(c => c !== name)
      : [...currentList, name];

    setFormData(prev => ({
      ...prev,
      captadores: newList,
      agentes: newList
    }));
  };

  const handleAddCustomCaptador = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = customCaptador.trim();
    if (!trimmed) return;
    const currentList = formData.captadores || formData.agentes || [];
    if (!currentList.includes(trimmed)) {
      const newList = [...currentList, trimmed];
      setFormData(prev => ({
        ...prev,
        captadores: newList,
        agentes: newList
      }));
    }
    setCustomCaptador('');
  };

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.clienteNome && !formData.clube && !formData.valorComissao) {
      setValidationError('Preencha o clube/cliente e o valor da comissão.');
      return;
    }
    setValidationError(null);

    const cleaned = cleanClubeAndAtleta(formData.clube, formData.atleta, formData.clienteNome);
    const defaultDate = formData.dataVencimentoNF || new Date().toISOString().split('T')[0];
    const agentesList = formData.captadores || formData.agentes || [];
    const baseContractNum = (formData.numeroContrato || 'CT-2026/001').replace(/\s*\(\d+\/\d+\)\s*$/, '').trim();
    const nowIso = new Date().toISOString();

    if (willGenerateMultiple) {
      const ts = Date.now();
      const valuesPerSlot = computeInstallmentValues(slotsToCreate.length);

      const batchRecords: CommissionRecord[] = slotsToCreate.map((slot, idx) => {
        const isCurrentInstallment = slot.parcela === startInstallment;
        const val = valuesPerSlot[idx] ?? (Number(formData.valorComissao) || 0);
        const contractLabel =
          !record && baseContractNum && !baseContractNum.startsWith('CT-MBS-')
            ? `${baseContractNum} (${slot.parcela}/${totalInstallments})`
            : isCurrentInstallment
              ? (formData.numeroContrato || `${baseContractNum} (${slot.parcela}/${totalInstallments})`)
              : `${baseContractNum} (${slot.parcela}/${totalInstallments})`;

        return {
          id: isCurrentInstallment && record ? record.id : `rec-${ts}-${slot.parcela}-${Math.floor(Math.random() * 1000)}`,
          numeroContrato: contractLabel,
          clienteNome: cleaned.clube,
          clube: cleaned.clube,
          atleta: cleaned.atleta,
          tipoContrato: formData.tipoContrato || 'Intermediação Comercial',
          dataContrato: formData.dataContrato || nowIso.split('T')[0],
          clienteCnpjCpf: formData.clienteCnpjCpf || '',
          servicoDescricao: formData.servicoDescricao || '',
          valorBaseContrato:
            valueInputMode === 'total' && slotsToCreate.length > 0
              ? Math.round(((Number(formData.valorBaseContrato) || 0) / slotsToCreate.length) * 100) / 100
              : Number(formData.valorBaseContrato) || 0,
          percentualComissao: Number(formData.percentualComissao) || 0,
          valorComissao: val,
          dataVencimentoNF: slot.date || defaultDate,
          statusNF: isCurrentInstallment ? ((formData.statusNF as StatusNF) || 'Não emitida') : 'Não emitida',
          numeroNF: isCurrentInstallment ? (formData.numeroNF || '') : '',
          dataEmissaoNF: isCurrentInstallment ? (formData.dataEmissaoNF || '') : '',
          statusPagamento: isCurrentInstallment ? ((formData.statusPagamento as StatusPagamento) || 'Aguardando') : 'Aguardando',
          pagoOuNao: isCurrentInstallment
            ? (formData.statusPagamento === 'Pago' ? 'Pago' : 'Não pago')
            : 'Não pago',
          dataPagamento: isCurrentInstallment ? (formData.dataPagamento || '') : '',
          observacoes: formData.observacoes || '',
          captadores: agentesList,
          agentes: agentesList,
          criadoEm: isCurrentInstallment && record ? record.criadoEm : nowIso,
          parcelaAtual: slot.parcela,
          totalParcelas: totalInstallments
        };
      });

      if (onSaveBatch) {
        onSaveBatch(batchRecords, propagateToAllMonths);
      } else {
        batchRecords.forEach((r) => onSave(r, propagateToAllMonths));
      }
      onClose();
      return;
    }

    const finalRecord: CommissionRecord = {
      id: record ? record.id : `rec-${Date.now()}`,
      numeroContrato: formData.numeroContrato || 'CT-2026/001',
      clienteNome: cleaned.clube,
      clube: cleaned.clube,
      atleta: cleaned.atleta,
      tipoContrato: formData.tipoContrato || 'Intermediação Comercial',
      dataContrato: formData.dataContrato || nowIso.split('T')[0],
      clienteCnpjCpf: formData.clienteCnpjCpf || '',
      servicoDescricao: formData.servicoDescricao || '',
      valorBaseContrato: Number(formData.valorBaseContrato) || 0,
      percentualComissao: Number(formData.percentualComissao) || 0,
      valorComissao: Number(formData.valorComissao) || 0,
      dataVencimentoNF: defaultDate,
      statusNF: (formData.statusNF as StatusNF) || 'Não emitida',
      numeroNF: formData.numeroNF || '',
      dataEmissaoNF: formData.dataEmissaoNF || '',
      statusPagamento: (formData.statusPagamento as StatusPagamento) || 'Aguardando',
      pagoOuNao: formData.statusPagamento === 'Pago' ? 'Pago' : 'Não pago',
      dataPagamento: formData.dataPagamento || '',
      observacoes: formData.observacoes || '',
      captadores: agentesList,
      agentes: agentesList,
      criadoEm: record ? record.criadoEm : nowIso,
      parcelaAtual: startInstallment,
      totalParcelas: totalInstallments
    };

    onSave(finalRecord, propagateToAllMonths);
    onClose();
  };

  const inputClass =
    'w-full h-9 px-3 bg-white border border-zinc-200 rounded-lg text-sm text-zinc-900 focus:outline-none focus:border-zinc-400 transition';
  const labelClass = 'block text-xs font-medium text-zinc-600 mb-1';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-zinc-950/40 backdrop-blur-[2px]">
      <div className="bg-white max-w-2xl w-full border border-zinc-200 rounded-2xl shadow-xl overflow-hidden max-h-[92vh] flex flex-col">
        {/* Header */}
        <div className="px-6 py-4 flex items-center justify-between border-b border-zinc-100">
          <div>
            <h3 className="text-base font-semibold text-zinc-900">
              {record ? 'Editar comissão e nota fiscal' : 'Nova comissão'}
            </h3>
            <p className="text-xs text-zinc-500 mt-0.5">
              {record ? `Contrato ${record.numeroContrato}` : 'Preencha os dados do contrato e vencimentos'}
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

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="px-6 py-5 overflow-y-auto space-y-5 text-sm text-zinc-900">
          {validationError && (
            <div className="px-3.5 py-2.5 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 text-xs font-medium">
              {validationError}
            </div>
          )}

          {/* Clube, Atleta, Tipo */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className={labelClass}>Clube (contratante)</label>
              <input
                type="text"
                value={formData.clube || formData.clienteNome}
                onChange={(e) => setFormData({ ...formData, clube: e.target.value, clienteNome: e.target.value })}
                required
                placeholder="Ex: CR Flamengo"
                className={inputClass}
              />
            </div>

            <div>
              <label className={labelClass}>Atleta</label>
              <input
                type="text"
                value={formData.atleta || ''}
                onChange={(e) => setFormData({ ...formData, atleta: e.target.value })}
                placeholder="Ex: Gabriel Barbosa"
                className={inputClass}
              />
              {countMatchingAthleteRecords > 0 && matchingAthleteRecord && (
                <div className="mt-1.5 flex items-center justify-between gap-2 bg-zinc-50 border border-zinc-200 rounded-md px-2 py-1 text-[11px] text-zinc-600">
                  <span>{countMatchingAthleteRecords} parcela(s) encontrada(s)</span>
                  <button
                    type="button"
                    onClick={handlePrefillAthleteData}
                    className="font-medium text-zinc-900 hover:underline cursor-pointer"
                  >
                    Preencher
                  </button>
                </div>
              )}
            </div>

            <div>
              <label className={labelClass}>Tipo de contrato</label>
              <input
                type="text"
                value={formData.tipoContrato || ''}
                onChange={(e) => setFormData({ ...formData, tipoContrato: e.target.value })}
                placeholder="Ex: Transferência"
                className={inputClass}
              />
            </div>
          </div>

          {/* Contrato, Data, Parcelas */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className={labelClass}>Nº do contrato</label>
              <input
                type="text"
                value={formData.numeroContrato}
                onChange={(e) => setFormData({ ...formData, numeroContrato: e.target.value })}
                required
                className={`${inputClass} font-mono text-xs`}
              />
            </div>

            <div>
              <label className={labelClass}>Data do contrato</label>
              <input
                type="date"
                value={formData.dataContrato || ''}
                onChange={(e) => setFormData({ ...formData, dataContrato: e.target.value })}
                className={`${inputClass} font-mono text-xs`}
              />
            </div>

            <div>
              <label className={labelClass}>Parcela (atual / total)</label>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min="1"
                  value={formData.parcelaAtual || 1}
                  onChange={(e) => {
                    const nextStart = Math.max(1, parseInt(e.target.value, 10) || 1);
                    setFormData((prev) => ({
                      ...prev,
                      parcelaAtual: nextStart,
                      totalParcelas: Math.max(prev.totalParcelas || 1, nextStart)
                    }));
                  }}
                  className={`${inputClass} font-mono text-center text-xs`}
                />
                <span className="text-zinc-400">/</span>
                <input
                  type="number"
                  min={Math.max(1, formData.parcelaAtual || 1)}
                  value={formData.totalParcelas || 1}
                  onChange={(e) => {
                    const nextTotal = Math.max(1, parseInt(e.target.value, 10) || 1);
                    setFormData((prev) => ({
                      ...prev,
                      totalParcelas: nextTotal
                    }));
                    if (!record && nextTotal > (formData.parcelaAtual || 1)) {
                      setAutoGenerateInstallments(true);
                    }
                  }}
                  className={`${inputClass} font-mono text-center text-xs`}
                />
              </div>
            </div>
          </div>

          {/* Automatic Installments Date Generator */}
          {showAutoGeneratePanel && (
            <div className="bg-zinc-50 border border-zinc-200 rounded-xl p-4 space-y-3">
              <label className="flex items-center gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoGenerateInstallments}
                  onChange={(e) => setAutoGenerateInstallments(e.target.checked)}
                  className="w-4 h-4 accent-zinc-900 rounded cursor-pointer"
                />
                <span className="text-xs font-medium text-zinc-900 inline-flex items-center gap-1.5">
                  <CalendarRange className="w-3.5 h-3.5 text-zinc-500 flex-shrink-0" />
                  <span>
                    {record
                      ? `Gerar também as ${missingFutureSlotsCount} parcela(s) restante(s) automaticamente`
                      : `Preencher datas e criar as ${slotsToCreate.length} parcelas (${startInstallment}/${totalInstallments} até ${totalInstallments}/${totalInstallments})`}
                  </span>
                </span>
              </label>

              {autoGenerateInstallments && (
                <div className="space-y-3 pt-3 border-t border-zinc-200">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className={labelClass}>Periodicidade das próximas datas</label>
                      <select
                        value={installmentInterval}
                        onChange={(e) => setInstallmentInterval(e.target.value as InstallmentInterval)}
                        className={`${inputClass} text-xs cursor-pointer`}
                      >
                        {(Object.keys(INSTALLMENT_INTERVAL_LABELS) as InstallmentInterval[]).map((key) => (
                          <option key={key} value={key}>
                            {INSTALLMENT_INTERVAL_LABELS[key]}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className={labelClass}>O valor MMB informado é:</label>
                      <select
                        value={valueInputMode}
                        onChange={(e) => setValueInputMode(e.target.value as 'per_installment' | 'total')}
                        className={`${inputClass} text-xs cursor-pointer`}
                      >
                        <option value="per_installment">Valor de cada parcela</option>
                        <option value="total">Valor total (dividir por {slotsToCreate.length}x)</option>
                      </select>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-zinc-500">
                      <span>Datas calculadas a partir de {formatIsoDatePtBr(formData.dataVencimentoNF) || '—'}</span>
                      <span className="font-medium text-zinc-700 tabular-nums">{slotsToCreate.length} lançamento(s)</span>
                    </div>
                    <div className="max-h-44 overflow-y-auto border border-zinc-200 rounded-lg bg-white divide-y divide-zinc-100">
                      {(() => {
                        const vals = computeInstallmentValues(slotsToCreate.length);
                        let createIdx = 0;
                        return autoGeneratedSlots.map((slot) => {
                          const isCurrent = slot.parcela === startInstallment;
                          const isSkipped = !isCurrent && slot.alreadyExists;
                          const val = isSkipped ? null : vals[createIdx++];
                          return (
                            <div
                              key={slot.parcela}
                              className={`flex items-center justify-between gap-3 px-3 py-1.5 text-xs ${
                                isSkipped ? 'bg-zinc-50 text-zinc-400' : isCurrent ? 'bg-zinc-50/70' : 'bg-white'
                              }`}
                            >
                              <span className="font-mono tabular-nums font-medium text-zinc-700 w-12 flex-shrink-0">
                                {slot.parcela}/{totalInstallments}
                              </span>
                              {isSkipped ? (
                                <span className="flex-1 text-[11px] text-zinc-400">Já cadastrada</span>
                              ) : (
                                <input
                                  type="date"
                                  value={slot.date}
                                  onChange={(e) => {
                                    const newDate = e.target.value;
                                    if (isCurrent) {
                                      setFormData((prev) => ({ ...prev, dataVencimentoNF: newDate }));
                                    } else {
                                      setCustomInstallmentDates((prev) => ({
                                        ...prev,
                                        [slot.parcela]: newDate
                                      }));
                                    }
                                  }}
                                  className="flex-1 h-7 px-2 border border-zinc-200 rounded-md font-mono text-xs text-zinc-800 bg-white focus:outline-none focus:border-zinc-400"
                                />
                              )}
                              <span className="font-mono tabular-nums text-right text-zinc-900 font-medium w-24 flex-shrink-0">
                                {val !== null
                                  ? `R$ ${val.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                                  : '—'}
                              </span>
                            </div>
                          );
                        });
                      })()}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Values */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelClass}>Valor MMB / comissão (R$)</label>
              <input
                type="number"
                step="0.01"
                value={formData.valorComissao}
                onChange={(e) => setFormData({ ...formData, valorComissao: parseFloat(e.target.value) || 0 })}
                required
                placeholder="15000.00"
                className={`${inputClass} font-mono tabular-nums font-semibold`}
              />
            </div>

            <div>
              <label className={labelClass}>Valor base do contrato (R$)</label>
              <input
                type="number"
                step="0.01"
                value={formData.valorBaseContrato}
                onChange={(e) => setFormData({ ...formData, valorBaseContrato: parseFloat(e.target.value) || 0 })}
                placeholder="100000.00"
                className={`${inputClass} font-mono tabular-nums`}
              />
            </div>
          </div>

          {/* Agentes */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium text-zinc-600">Agentes envolvidos</label>
              <span className="text-[11px] text-zinc-400 tabular-nums">
                {(formData.captadores || formData.agentes || []).length} selecionado(s)
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {PREDEFINED_AGENTES.map((cap) => {
                const isSelected = (formData.captadores || formData.agentes || []).includes(cap);
                return (
                  <button
                    key={cap}
                    type="button"
                    onClick={() => toggleCaptador(cap)}
                    className={`px-2.5 h-7 rounded-lg text-xs font-medium border transition cursor-pointer ${
                      isSelected
                        ? 'bg-zinc-900 text-white border-zinc-900'
                        : 'bg-white text-zinc-600 border-zinc-200 hover:bg-zinc-50 hover:text-zinc-900'
                    }`}
                  >
                    {cap}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2">
              <input
                type="text"
                value={customCaptador}
                onChange={(e) => setCustomCaptador(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddCustomCaptador(e);
                  }
                }}
                placeholder="Outro agente..."
                className="flex-1 h-8 px-3 bg-white border border-zinc-200 rounded-lg text-xs text-zinc-900 focus:outline-none focus:border-zinc-400"
              />
              <button
                type="button"
                onClick={handleAddCustomCaptador}
                className="px-3 h-8 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-xs font-medium transition cursor-pointer"
              >
                Adicionar
              </button>
            </div>

            {(formData.captadores || formData.agentes || []).some(c => !(PREDEFINED_AGENTES as readonly string[]).includes(c)) && (
              <div className="flex flex-wrap gap-1.5">
                {(formData.captadores || formData.agentes || [])
                  .filter(c => !(PREDEFINED_AGENTES as readonly string[]).includes(c))
                  .map(c => (
                    <span
                      key={c}
                      className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-zinc-100 border border-zinc-200 text-zinc-700 text-xs"
                    >
                      <span>{c}</span>
                      <button
                        type="button"
                        onClick={() => toggleCaptador(c)}
                        className="text-zinc-400 hover:text-rose-600 cursor-pointer"
                      >
                        ×
                      </button>
                    </span>
                  ))}
              </div>
            )}
          </div>

          {/* NF Status Selector */}
          <div className="space-y-2">
            <label className={labelClass}>Status da nota fiscal</label>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => setFormData({
                  ...formData,
                  statusNF: 'Emitida',
                  dataEmissaoNF: formData.dataEmissaoNF || new Date().toISOString().split('T')[0]
                })}
                className={`h-9 rounded-lg text-xs font-medium border inline-flex items-center justify-center gap-1.5 transition cursor-pointer ${
                  formData.statusNF === 'Emitida'
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                    : 'bg-white text-zinc-600 border-zinc-200 hover:bg-zinc-50'
                }`}
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Emitida</span>
              </button>

              <button
                type="button"
                onClick={() => setFormData({ ...formData, statusNF: 'Não emitida' })}
                className={`h-9 rounded-lg text-xs font-medium border inline-flex items-center justify-center gap-1.5 transition cursor-pointer ${
                  formData.statusNF === 'Não emitida' || formData.statusNF === 'Pendente'
                    ? 'bg-amber-50 text-amber-800 border-amber-300'
                    : 'bg-white text-zinc-600 border-zinc-200 hover:bg-zinc-50'
                }`}
              >
                <Clock className="w-3.5 h-3.5" />
                <span>Não emitida</span>
              </button>

              <button
                type="button"
                onClick={() => setFormData({ ...formData, statusNF: 'Não autorizada' })}
                className={`h-9 rounded-lg text-xs font-medium border inline-flex items-center justify-center gap-1.5 transition cursor-pointer ${
                  formData.statusNF === 'Não autorizada'
                    ? 'bg-rose-50 text-rose-800 border-rose-300'
                    : 'bg-white text-zinc-600 border-zinc-200 hover:bg-zinc-50'
                }`}
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>Não autorizada</span>
              </button>
            </div>
          </div>

          {/* Dates & NF Number */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className={labelClass}>
                {willGenerateMultiple ? `Vencimento (${startInstallment}ª parcela)` : 'Vencimento da NF'}
              </label>
              <input
                type="date"
                value={formData.dataVencimentoNF}
                onChange={(e) => setFormData({ ...formData, dataVencimentoNF: e.target.value })}
                required
                className={`${inputClass} font-mono text-xs`}
              />
            </div>

            <div>
              <label className={labelClass}>Nº da nota fiscal</label>
              <input
                type="text"
                value={formData.numeroNF}
                onChange={(e) => setFormData({ ...formData, numeroNF: e.target.value })}
                placeholder="NF-00123"
                className={`${inputClass} font-mono text-xs`}
              />
            </div>

            <div>
              <label className={labelClass}>Status NF detalhado</label>
              <select
                value={formData.statusNF}
                onChange={(e) => setFormData({ ...formData, statusNF: e.target.value as StatusNF })}
                className={`${inputClass} text-xs cursor-pointer`}
              >
                <option value="Emitida">Emitida</option>
                <option value="Não emitida">Não emitida</option>
                <option value="Não autorizada">Não autorizada</option>
                <option value="Pendente">Pendente</option>
                <option value="Cancelada">Cancelada</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={labelClass}>Status do pagamento</label>
              <select
                value={formData.statusPagamento}
                onChange={(e) => setFormData({ ...formData, statusPagamento: e.target.value as StatusPagamento })}
                className={`${inputClass} text-xs cursor-pointer`}
              >
                <option value="Aguardando">Aguardando pagamento</option>
                <option value="Pago">Pago / liquidado</option>
                <option value="Atrasado">Atrasado</option>
              </select>
            </div>

            <div>
              <label className={labelClass}>Data do pagamento</label>
              <input
                type="date"
                value={formData.dataPagamento || ''}
                onChange={(e) => setFormData({ ...formData, dataPagamento: e.target.value })}
                className={`${inputClass} font-mono text-xs`}
              />
            </div>
          </div>

          <div>
            <label className={labelClass}>Observações</label>
            <textarea
              rows={2}
              value={formData.observacoes}
              onChange={(e) => setFormData({ ...formData, observacoes: e.target.value })}
              placeholder="Condições, retenções, dados bancários..."
              className="w-full px-3 py-2 bg-white border border-zinc-200 rounded-lg text-sm text-zinc-900 focus:outline-none focus:border-zinc-400 transition resize-y"
            />
          </div>

          <label className="flex items-start gap-2.5 p-3 bg-zinc-50 border border-zinc-200 rounded-lg cursor-pointer">
            <input
              type="checkbox"
              checked={propagateToAllMonths}
              onChange={(e) => setPropagateToAllMonths(e.target.checked)}
              className="mt-0.5 w-4 h-4 accent-zinc-900 rounded cursor-pointer"
            />
            <span className="text-xs text-zinc-600 leading-relaxed">
              <strong className="font-medium text-zinc-900">Sincronizar em todas as parcelas do atleta.</strong>{' '}
              Aplica agentes, clube e tipo de contrato em todos os meses cadastrados
              {formData.atleta && formData.atleta !== '-' ? ` de ${formData.atleta}` : ''}.
            </span>
          </label>

          {/* Footer Actions */}
          <div className="pt-4 border-t border-zinc-100 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {record && onDelete && (
                <button
                  type="button"
                  onClick={() => { if (record.id) onDelete(record.id); }}
                  className="inline-flex items-center gap-1.5 px-3 h-9 rounded-lg border border-zinc-200 bg-white hover:bg-rose-50 hover:text-rose-700 hover:border-rose-200 text-zinc-600 text-xs font-medium transition cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Excluir</span>
                </button>
              )}

              {record && onDuplicate && (
                <button
                  type="button"
                  onClick={() => onDuplicate(formData as CommissionRecord)}
                  className="inline-flex items-center gap-1.5 px-3 h-9 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-xs font-medium transition cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>Duplicar</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-2 ml-auto">
              <button
                type="button"
                onClick={onClose}
                className="px-4 h-9 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-xs font-medium transition cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 h-9 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-medium transition cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>
                  {willGenerateMultiple ? `Salvar ${slotsToCreate.length} parcelas` : 'Salvar'}
                </span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
