import React, { useState, useEffect } from 'react';
import { X, Copy } from 'lucide-react';
import { CommissionRecord } from '../types';
import { PREDEFINED_AGENTES } from '../constants/captadores';
import { formatCurrency } from '../utils/excel';

export interface DuplicateOptions {
  duplicateAllInstallments: boolean;
  newAgentes: string[];
  newTipoContrato: string;
  newClienteNome: string;
  newClube: string;
  valueMode: 'same' | 'split50' | 'custom';
  customValue?: number;
  contractSuffix?: string;
}

interface DuplicateModalProps {
  isOpen: boolean;
  record: CommissionRecord | null;
  allRecords: CommissionRecord[];
  onClose: () => void;
  onConfirm: (options: DuplicateOptions) => void;
}

const TIPO_COMISSAO_PRESETS = [
  'Intermediação Comercial',
  'Direito de Imagem',
  'Renovação Contratual',
  'Transferência / Agenciamento',
  'Licenciamento',
  'Empréstimo de Atleta',
  'Representação Exclusiva',
  'Comissão de Salário'
];

export const DuplicateModal: React.FC<DuplicateModalProps> = ({
  isOpen,
  record,
  allRecords = [],
  onClose,
  onConfirm
}) => {
  const [duplicateAllInstallments, setDuplicateAllInstallments] = useState(true);
  const [selectedAgentes, setSelectedAgentes] = useState<string[]>([]);
  const [customAgente, setCustomAgente] = useState('');
  const [tipoContrato, setTipoContrato] = useState('Direito de Imagem');
  const [customTipo, setCustomTipo] = useState('');
  const [clienteNome, setClienteNome] = useState('');
  const [clube, setClube] = useState('');
  const [valueMode, setValueMode] = useState<'same' | 'split50' | 'custom'>('same');
  const [customValue, setCustomValue] = useState<number>(0);
  const [contractSuffix, setContractSuffix] = useState('-B');

  const contractInstallments = React.useMemo(() => {
    if (!record) return [];
    if (!record.numeroContrato) return [record];

    const matching = allRecords.filter(r =>
      (r.numeroContrato && r.numeroContrato === record.numeroContrato) ||
      (r.atleta && r.atleta === record.atleta && r.totalParcelas === record.totalParcelas && r.totalParcelas && r.totalParcelas > 1)
    );

    return matching.length > 0 ? matching : [record];
  }, [record, allRecords]);

  useEffect(() => {
    if (record) {
      const initialAgentes = record.captadores || record.agentes || [];
      setSelectedAgentes(initialAgentes);
      setTipoContrato(record.tipoContrato || 'Direito de Imagem');
      setClienteNome(record.clienteNome || record.clube || '');
      setClube(record.clube || record.clienteNome || '');
      setCustomValue(record.valorComissao || 0);
      setDuplicateAllInstallments(contractInstallments.length > 1);
      setContractSuffix(record.numeroContrato?.includes('-B') ? '-C' : '-B');
    }
  }, [record, contractInstallments]);

  if (!isOpen || !record) return null;

  const toggleAgente = (name: string) => {
    setSelectedAgentes(prev =>
      prev.includes(name) ? prev.filter(a => a !== name) : [...prev, name]
    );
  };

  const handleAddCustomAgente = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = customAgente.trim();
    if (trimmed && !selectedAgentes.includes(trimmed)) {
      setSelectedAgentes(prev => [...prev, trimmed]);
      setCustomAgente('');
    }
  };

  const handleConfirm = (e: React.FormEvent) => {
    e.preventDefault();
    onConfirm({
      duplicateAllInstallments,
      newAgentes: selectedAgentes,
      newTipoContrato: customTipo.trim() || tipoContrato,
      newClienteNome: clienteNome || record.clienteNome,
      newClube: clube || record.clube || clienteNome,
      valueMode,
      customValue: Number(customValue) || 0,
      contractSuffix: contractSuffix.trim()
    });
    onClose();
  };

  const targetInstallmentCount = duplicateAllInstallments ? contractInstallments.length : 1;
  const currentInstallmentValue = record.valorComissao || 0;
  const estimatedNewValue =
    valueMode === 'same'
      ? currentInstallmentValue
      : valueMode === 'split50'
        ? currentInstallmentValue / 2
        : customValue;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-zinc-950/40 backdrop-blur-[2px]">
      <div className="bg-white max-w-xl w-full border border-zinc-200 rounded-2xl shadow-xl overflow-hidden max-h-[92vh] flex flex-col">
        <div className="px-6 py-4 flex items-center justify-between border-b border-zinc-100">
          <div>
            <h3 className="text-base font-semibold text-zinc-900">Duplicar comissão</h3>
            <p className="text-xs text-zinc-500 mt-0.5">
              {record.atleta && record.atleta !== '-' ? record.atleta : record.numeroContrato} · {targetInstallmentCount} parcela(s)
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

        <form onSubmit={handleConfirm} className="px-6 py-5 overflow-y-auto space-y-5 text-sm text-zinc-900">
          {contractInstallments.length > 1 && (
            <div className="space-y-2">
              <label className="text-xs font-medium text-zinc-600">Escopo da duplicação</label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setDuplicateAllInstallments(true)}
                  className={`p-3 rounded-lg border text-left transition cursor-pointer ${
                    duplicateAllInstallments
                      ? 'border-zinc-900 bg-zinc-50'
                      : 'border-zinc-200 bg-white hover:bg-zinc-50'
                  }`}
                >
                  <div className="text-xs font-semibold text-zinc-900">Contrato inteiro</div>
                  <div className="text-[11px] text-zinc-500 mt-0.5">
                    Todas as {contractInstallments.length} parcelas
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setDuplicateAllInstallments(false)}
                  className={`p-3 rounded-lg border text-left transition cursor-pointer ${
                    !duplicateAllInstallments
                      ? 'border-zinc-900 bg-zinc-50'
                      : 'border-zinc-200 bg-white hover:bg-zinc-50'
                  }`}
                >
                  <div className="text-xs font-semibold text-zinc-900">Apenas esta parcela</div>
                  <div className="text-[11px] text-zinc-500 mt-0.5">
                    Parcela {record.parcelaAtual || 1}/{record.totalParcelas || 1}
                  </div>
                </button>
              </div>
            </div>
          )}

          {/* Agentes */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium text-zinc-600">Agentes da nova comissão</label>
              <span className="text-[11px] text-zinc-400 tabular-nums">{selectedAgentes.length} selecionado(s)</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {PREDEFINED_AGENTES.map((agente) => {
                const isSelected = selectedAgentes.includes(agente);
                return (
                  <button
                    key={agente}
                    type="button"
                    onClick={() => toggleAgente(agente)}
                    className={`px-2.5 h-7 rounded-lg text-xs font-medium border transition cursor-pointer ${
                      isSelected
                        ? 'bg-zinc-900 text-white border-zinc-900'
                        : 'bg-white text-zinc-600 border-zinc-200 hover:bg-zinc-50'
                    }`}
                  >
                    {agente}
                  </button>
                );
              })}
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={customAgente}
                onChange={(e) => setCustomAgente(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddCustomAgente(e);
                  }
                }}
                placeholder="Outro agente ou empresa..."
                className="flex-1 h-8 px-3 bg-white border border-zinc-200 rounded-lg text-xs focus:outline-none focus:border-zinc-400"
              />
              <button
                type="button"
                onClick={handleAddCustomAgente}
                className="px-3 h-8 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-xs font-medium cursor-pointer"
              >
                Adicionar
              </button>
            </div>
          </div>

          {/* Tipo */}
          <div className="space-y-2">
            <label className="text-xs font-medium text-zinc-600">Tipo de contrato</label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
              {TIPO_COMISSAO_PRESETS.map((preset) => {
                const isSelected = tipoContrato === preset && !customTipo;
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => { setTipoContrato(preset); setCustomTipo(''); }}
                    className={`px-2 py-2 rounded-lg text-[11px] font-medium border text-center leading-tight transition cursor-pointer ${
                      isSelected
                        ? 'bg-zinc-900 text-white border-zinc-900'
                        : 'bg-white text-zinc-600 border-zinc-200 hover:bg-zinc-50'
                    }`}
                  >
                    {preset}
                  </button>
                );
              })}
            </div>
            <input
              type="text"
              value={customTipo}
              onChange={(e) => setCustomTipo(e.target.value)}
              placeholder="Ou digite outro tipo..."
              className="w-full h-8 px-3 bg-white border border-zinc-200 rounded-lg text-xs focus:outline-none focus:border-zinc-400"
            />
          </div>

          {/* Clube & Sufixo */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-zinc-600 mb-1">Clube / contratante</label>
              <input
                type="text"
                value={clube}
                onChange={(e) => setClube(e.target.value)}
                className="w-full h-9 px-3 bg-white border border-zinc-200 rounded-lg text-sm focus:outline-none focus:border-zinc-400"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-600 mb-1">Sufixo do contrato</label>
              <div className="flex items-center gap-2">
                <span className="font-mono text-xs text-zinc-400 truncate">{record.numeroContrato}</span>
                <input
                  type="text"
                  value={contractSuffix}
                  onChange={(e) => setContractSuffix(e.target.value)}
                  className="w-20 h-9 px-2 bg-white border border-zinc-200 rounded-lg font-mono text-xs text-center focus:outline-none focus:border-zinc-400"
                />
              </div>
            </div>
          </div>

          {/* Valor */}
          <div className="space-y-2">
            <label className="text-xs font-medium text-zinc-600">Valor da nova comissão</label>
            <div className="grid grid-cols-3 gap-2">
              {[
                { id: 'same', title: 'Manter igual', sub: formatCurrency(currentInstallmentValue) },
                { id: 'split50', title: 'Metade (50%)', sub: formatCurrency(currentInstallmentValue / 2) },
                { id: 'custom', title: 'Personalizado', sub: 'Digitar valor' }
              ].map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setValueMode(m.id as any)}
                  className={`p-2.5 rounded-lg border text-left transition cursor-pointer ${
                    valueMode === m.id ? 'border-zinc-900 bg-zinc-50' : 'border-zinc-200 bg-white hover:bg-zinc-50'
                  }`}
                >
                  <div className="text-xs font-medium text-zinc-900">{m.title}</div>
                  <div className="text-[11px] font-mono tabular-nums text-zinc-500 mt-0.5">{m.sub}</div>
                </button>
              ))}
            </div>
            {valueMode === 'custom' && (
              <input
                type="number"
                step="0.01"
                value={customValue}
                onChange={(e) => setCustomValue(parseFloat(e.target.value) || 0)}
                className="w-full h-9 px-3 bg-white border border-zinc-200 rounded-lg font-mono text-sm focus:outline-none focus:border-zinc-400"
              />
            )}
          </div>

          {/* Summary */}
          <div className="p-3.5 bg-zinc-50 border border-zinc-200 rounded-lg text-xs text-zinc-600 flex items-center justify-between gap-4">
            <span>
              Será criado: <strong className="text-zinc-900">{targetInstallmentCount}x {formatCurrency(estimatedNewValue)}</strong> ({customTipo || tipoContrato})
            </span>
          </div>

          {/* Footer */}
          <div className="pt-3 border-t border-zinc-100 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 h-9 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 text-xs font-medium cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-4 h-9 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-medium cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>Duplicar ({targetInstallmentCount})</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
