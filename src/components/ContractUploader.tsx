import React, { useState, useRef } from 'react';
import {
  CheckCircle2, AlertCircle, Loader2, AlignLeft, Calculator,
  Upload, ChevronDown, ChevronUp, Sparkles
} from 'lucide-react';
import { ContractAnalysisResult, InstallmentInfo } from '../types';
import { PREDEFINED_AGENTES } from '../constants/captadores';
import { addMonthsPreservingDay } from '../utils/dateUtils';

interface ContractUploaderProps {
  onContractExtracted: (result: ContractAnalysisResult, filename: string) => Promise<void>;
  isProcessing: boolean;
  userEmail: string;
}

function parseMoney(val: any): number {
  if (typeof val === 'number') return isNaN(val) ? 0 : val;
  if (!val) return 0;
  const cleaned = String(val).replace(/R\$\s*/gi, '').replace(/\./g, '').replace(',', '.');
  const num = parseFloat(cleaned);
  return isNaN(num) ? 0 : num;
}

export const ContractUploader: React.FC<ContractUploaderProps> = ({
  onContractExtracted,
  isProcessing
}) => {
  const [isExpanded, setIsExpanded] = useState<boolean>(true);
  const [inputMode, setInputMode] = useState<'texto' | 'pdf'>('texto');
  const [contractText, setContractText] = useState<string>('');

  const [clube, setClube] = useState<string>('CR Flamengo');
  const [atleta, setAtleta] = useState<string>('Gabriel Barbosa');
  const [valorTotal, setValorTotal] = useState<number>(300000);
  const [numParcelas, setNumParcelas] = useState<number>(3);
  const [dataContrato, setDataContrato] = useState<string>(() => new Date().toISOString().split('T')[0]);
  const [dataPrimeiraParcela, setDataPrimeiraParcela] = useState<string>('2026-03-15');
  const [tipoContrato] = useState<string>('Intermediação / Renovação');
  const [selectedCaptadores, setSelectedCaptadores] = useState<string[]>([]);

  const [parcelas, setParcelas] = useState<InstallmentInfo[]>([
    { numeroParcela: 1, valorParcela: 100000, dataVencimento: '2026-03-15', descricao: '1ª Parcela (1/3)' },
    { numeroParcela: 2, valorParcela: 100000, dataVencimento: '2026-04-15', descricao: '2ª Parcela (2/3)' },
    { numeroParcela: 3, valorParcela: 100000, dataVencimento: '2026-05-15', descricao: '3ª Parcela (3/3)' }
  ]);

  const [currentStep, setCurrentStep] = useState<number>(0);
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [isAiLoading, setIsAiLoading] = useState<boolean>(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleRecalculateInstallments = (tot: number, numP: number, startDate: string) => {
    const validTot = Math.max(0, tot);
    const validNumP = Math.min(50, Math.max(1, Math.round(numP)));
    const safeStart = startDate && /^\d{4}-\d{2}-\d{2}$/.test(startDate)
      ? startDate
      : new Date().toISOString().split('T')[0];

    const baseVal = Math.floor((validTot / validNumP) * 100) / 100;
    const diffCents = Math.round((validTot - baseVal * validNumP) * 100) / 100;

    const list: InstallmentInfo[] = [];
    for (let i = 1; i <= validNumP; i++) {
      const val = i === validNumP ? Math.round((baseVal + diffCents) * 100) / 100 : baseVal;
      const dueDate = addMonthsPreservingDay(safeStart, i - 1);
      list.push({
        numeroParcela: i,
        valorParcela: val,
        dataVencimento: dueDate,
        descricao: validNumP > 1 ? `${i}ª Parcela (${i}/${validNumP})` : 'Parcela Única (1/1)'
      });
    }
    setParcelas(list);
  };

  const handleValorTotalChange = (newVal: number) => {
    setValorTotal(newVal);
    handleRecalculateInstallments(newVal, numParcelas, dataPrimeiraParcela);
  };

  const handleNumParcelasChange = (newNum: number) => {
    const valid = Math.min(50, Math.max(1, newNum));
    setNumParcelas(valid);
    handleRecalculateInstallments(valorTotal, valid, dataPrimeiraParcela);
  };

  const handleDataPrimeiraParcelaChange = (newDate: string) => {
    setDataPrimeiraParcela(newDate);
    handleRecalculateInstallments(valorTotal, numParcelas, newDate);
  };

  const handleUpdateInstallment = (index: number, field: keyof InstallmentInfo, val: any) => {
    setParcelas(prev => {
      const copy = [...prev];
      copy[index] = { ...copy[index], [field]: val };
      return copy;
    });
  };

  const handleAnalyzeText = async (textToProcess: string = contractText) => {
    if (!textToProcess.trim()) {
      setErrorMsg('Cole o texto do contrato antes de analisar.');
      return;
    }

    setErrorMsg(null);
    setSuccessMsg(null);
    setIsAiLoading(true);
    setCurrentStep(1);
    setStatusMessage('Lendo cláusulas de comissão...');

    try {
      setCurrentStep(2);
      setStatusMessage('Extraindo clube, atleta, valor e parcelas...');

      let resData: any = null;
      try {
        const response = await fetch('/api/contracts/analyze-text', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ contractText: textToProcess })
        });
        resData = await response.json().catch(() => null);
      } catch (e) {
        console.warn('Erro ao chamar backend, usando extração heurística:', e);
      }

      if (resData && resData.success && resData.data) {
        const data = resData.data;
        if (data.clube) setClube(data.clube);
        if (data.atleta) setAtleta(data.atleta);
        if (data.dataContrato) setDataContrato(data.dataContrato);

        const extractedTotal = data.valorComissao || 300000;
        const extractedNumP = data.numeroParcelas || data.parcelas?.length || 1;
        const extractedFirstDate = data.dataVencimentoNF || new Date().toISOString().split('T')[0];

        setValorTotal(extractedTotal);
        setNumParcelas(extractedNumP);
        setDataPrimeiraParcela(extractedFirstDate);

        if (Array.isArray(data.parcelas) && data.parcelas.length > 0) {
          setParcelas(data.parcelas);
        } else {
          handleRecalculateInstallments(extractedTotal, extractedNumP, extractedFirstDate);
        }
      } else {
        const raw = textToProcess;
        let pNum = 1;
        let vTotal = 0;

        const m1 = raw.match(/(\d+)\s*(?:x|vezes|parcelas|prestações)(?:\s+iguais)?\s*(?:de)?\s*R\$\s*([\d\.\,]+)/i);
        if (m1) {
          pNum = parseInt(m1[1], 10);
          vTotal = parseMoney(m1[2]) * pNum;
        }

        const m2 = raw.match(/R\$\s*([\d\.\,]+)\s*(?:em|dividid[oa]s?\s+em)?\s*(\d+)\s*(?:x|vezes|parcelas)/i);
        if (m2 && vTotal === 0) {
          vTotal = parseMoney(m2[1]);
          pNum = parseInt(m2[2], 10);
        }

        if (vTotal === 0) {
          const moneyAll = (raw.match(/R\$\s*[\d\.\,]+/gi) || []).map(parseMoney).filter(n => n > 0);
          vTotal = moneyAll.length > 0 ? Math.max(...moneyAll) : 150000;
        }

        let extractedClube = 'CR Flamengo';
        let extractedAtleta = 'Gabriel Barbosa';
        raw.split('\n').forEach(line => {
          if (/clube|contratante/i.test(line)) {
            const parts = line.split(/[:\-\=]/);
            if (parts[1]?.trim()) extractedClube = parts[1].trim();
          }
          if (/atleta|jogador/i.test(line)) {
            const parts = line.split(/[:\-\=]/);
            if (parts[1]?.trim()) extractedAtleta = parts[1].trim();
          }
        });

        const dates = raw.match(/(\d{2})\/(\d{2})\/(\d{4})/g) || [];
        let dFirst = '2026-03-15';
        if (dates.length > 0) {
          const [d, m, y] = dates[0].split('/');
          dFirst = `${y}-${m}-${d}`;
        }

        setClube(extractedClube);
        setAtleta(extractedAtleta);
        setValorTotal(vTotal);
        setNumParcelas(pNum);
        setDataPrimeiraParcela(dFirst);
        handleRecalculateInstallments(vTotal, pNum, dFirst);
      }

      setCurrentStep(0);
      setSuccessMsg('Contrato analisado. Revise os valores e vencimentos antes de registrar.');
    } catch (err: any) {
      console.error(err);
      setErrorMsg(err.message || 'Erro ao processar texto do contrato.');
      setCurrentStep(0);
    } finally {
      setIsAiLoading(false);
    }
  };

  const handlePdfUpload = async (file: File) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setIsAiLoading(true);
    setCurrentStep(1);
    setStatusMessage('Lendo arquivo PDF...');

    try {
      const formData = new FormData();
      formData.append('pdfFile', file);

      setCurrentStep(2);
      setStatusMessage('Extraindo dados do contrato...');

      const res = await fetch('/api/contracts/analyze', { method: 'POST', body: formData });
      const resData = await res.json().catch(() => null);

      if (res.ok && resData && resData.success && resData.data) {
        const data = resData.data;
        if (data.clube) setClube(data.clube);
        if (data.atleta) setAtleta(data.atleta);
        if (data.dataContrato) setDataContrato(data.dataContrato);

        const extractedTotal = data.valorComissao || 300000;
        const extractedNumP = data.numeroParcelas || data.parcelas?.length || 1;
        const extractedFirstDate = data.dataVencimentoNF || new Date().toISOString().split('T')[0];

        setValorTotal(extractedTotal);
        setNumParcelas(extractedNumP);
        setDataPrimeiraParcela(extractedFirstDate);

        if (Array.isArray(data.parcelas) && data.parcelas.length > 0) {
          setParcelas(data.parcelas);
        } else {
          handleRecalculateInstallments(extractedTotal, extractedNumP, extractedFirstDate);
        }
        setSuccessMsg(`PDF "${file.name}" lido com sucesso. Revise os campos abaixo.`);
      } else {
        throw new Error(resData?.error || 'Não foi possível extrair os dados do PDF.');
      }
    } catch (err: any) {
      console.error(err);
      setErrorMsg(err.message || 'Erro ao ler o arquivo PDF.');
    } finally {
      setIsAiLoading(false);
      setCurrentStep(0);
    }
  };

  const handleConfirmAndSave = async () => {
    if (!clube.trim()) {
      setErrorMsg('Informe o nome do clube ou cliente.');
      return;
    }
    if (valorTotal <= 0) {
      setErrorMsg('Informe um valor total de comissão válido.');
      return;
    }

    setErrorMsg(null);
    setCurrentStep(3);
    setStatusMessage('Registrando parcelas na planilha...');

    try {
      const result: ContractAnalysisResult = {
        numeroContrato: `CT-2026/${Math.floor(100 + Math.random() * 900)}`,
        clienteNome: clube,
        clube,
        atleta: atleta || '-',
        tipoContrato: tipoContrato || 'Intermediação Comercial',
        dataContrato: dataContrato || new Date().toISOString().split('T')[0],
        clienteCnpjCpf: '',
        servicoDescricao: `Comissão Esportiva - ${clube} / ${atleta}`,
        valorBaseContrato: valorTotal * 10,
        percentualComissao: 10,
        valorComissao: valorTotal,
        dataVencimentoNF: dataPrimeiraParcela,
        observacoes: numParcelas > 1 ? `Cobrança dividida em ${numParcelas}x parcelas.` : 'Pagamento único.',
        captadores: selectedCaptadores,
        agentes: selectedCaptadores,
        eParcelado: numParcelas > 1,
        numeroParcelas: numParcelas,
        parcelas
      };

      await onContractExtracted(result, inputMode === 'pdf' ? 'Contrato.pdf' : 'Texto_Inserido.txt');

      setCurrentStep(4);
      setStatusMessage('Cobrança registrada com sucesso.');

      setTimeout(() => {
        setCurrentStep(0);
        setStatusMessage('');
      }, 3000);
    } catch (err: any) {
      console.error(err);
      setErrorMsg(err.message || 'Erro ao salvar os dados.');
      setCurrentStep(0);
    }
  };

  const handleLoadSample = () => {
    const sampleText = `INSTRUMENTO PARTICULAR DE INTERMEDIAÇÃO DE REPRESENTAÇÃO ESPORTIVA

CONTRATANTE / CLUBE: CR Flamengo (Clube de Regatas do Flamengo)
ATLETA OBJETIVO: Gabriel Barbosa (Gabigol)

CLÁUSULA DA COMISSÃO:
O CONTRATANTE pagará à MMB Sports a comissão total no valor de R$ 300.000,00 (Trezentos Mil Reais).

FORMA DE PAGAMENTO E VENCIMENTOS:
A comissão será paga em 3 (três) parcelas iguais e sucessivas de R$ 100.000,00 cada:
- 1ª Parcela: Vencimento em 15/03/2026 - R$ 100.000,00
- 2ª Parcela: Vencimento em 15/04/2026 - R$ 100.000,00
- 3ª Parcela: Vencimento em 15/05/2026 - R$ 100.000,00

Data do Contrato: 01/02/2026.`;

    setContractText(sampleText);
    handleAnalyzeText(sampleText);
  };

  const totalSchedule = parcelas.reduce((acc, p) => acc + (p.valorParcela || 0), 0);

  return (
    <div className="bg-white border border-zinc-200 rounded-xl shadow-xs overflow-hidden">
      {/* Header Row */}
      <div className="px-5 py-4 flex items-center justify-between gap-4 border-b border-zinc-100">
        <button
          type="button"
          onClick={() => setIsExpanded(prev => !prev)}
          className="flex items-center gap-3 text-left min-w-0 cursor-pointer"
        >
          <div className="w-9 h-9 rounded-lg bg-zinc-100 text-zinc-600 flex items-center justify-center flex-shrink-0">
            <Calculator className="w-4.5 h-4.5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-zinc-900">
              Novo contrato ou calculadora
            </h2>
            <p className="text-xs text-zinc-500 truncate">
              Cole o texto, envie um PDF ou divida as parcelas manualmente
            </p>
          </div>
        </button>

        <div className="flex items-center gap-2 shrink-0">
          {isExpanded && (
            <div className="hidden sm:flex items-center p-0.5 bg-zinc-100 rounded-lg border border-zinc-200/80">
              <button
                type="button"
                onClick={() => setInputMode('texto')}
                className={`inline-flex items-center gap-1.5 px-3 h-7 rounded-md text-xs font-medium transition cursor-pointer ${
                  inputMode === 'texto' ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-500 hover:text-zinc-800'
                }`}
              >
                <AlignLeft className="w-3.5 h-3.5" />
                <span>Texto</span>
              </button>
              <button
                type="button"
                onClick={() => setInputMode('pdf')}
                className={`inline-flex items-center gap-1.5 px-3 h-7 rounded-md text-xs font-medium transition cursor-pointer ${
                  inputMode === 'pdf' ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-500 hover:text-zinc-800'
                }`}
              >
                <Upload className="w-3.5 h-3.5" />
                <span>PDF</span>
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => setIsExpanded(prev => !prev)}
            className="w-8 h-8 rounded-lg hover:bg-zinc-100 text-zinc-500 flex items-center justify-center transition cursor-pointer"
            title={isExpanded ? 'Recolher painel' : 'Expandir painel'}
          >
            {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {isExpanded && (
        <div className="p-5 space-y-6">
          {/* Mobile Mode Toggle */}
          <div className="flex sm:hidden items-center p-0.5 bg-zinc-100 rounded-lg border border-zinc-200/80 w-fit">
            <button
              type="button"
              onClick={() => setInputMode('texto')}
              className={`inline-flex items-center gap-1.5 px-3 h-8 rounded-md text-xs font-medium transition cursor-pointer ${
                inputMode === 'texto' ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-500'
              }`}
            >
              <AlignLeft className="w-3.5 h-3.5" />
              <span>Texto</span>
            </button>
            <button
              type="button"
              onClick={() => setInputMode('pdf')}
              className={`inline-flex items-center gap-1.5 px-3 h-8 rounded-md text-xs font-medium transition cursor-pointer ${
                inputMode === 'pdf' ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-500'
              }`}
            >
              <Upload className="w-3.5 h-3.5" />
              <span>PDF</span>
            </button>
          </div>

          {/* Processing Status Banner */}
          {currentStep > 0 && (
            <div className="px-4 py-3 bg-zinc-50 border border-zinc-200 rounded-lg flex items-center gap-3 text-sm text-zinc-700">
              {currentStep === 4 ? (
                <CheckCircle2 className="w-4.5 h-4.5 text-emerald-600 flex-shrink-0" />
              ) : (
                <Loader2 className="w-4.5 h-4.5 animate-spin text-zinc-600 flex-shrink-0" />
              )}
              <span className="font-medium">{statusMessage}</span>
            </div>
          )}

          {/* Step 1: Text or PDF input */}
          {inputMode === 'texto' ? (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-medium text-zinc-700">
                  Texto do contrato
                </label>
                <button
                  type="button"
                  onClick={handleLoadSample}
                  className="text-xs font-medium text-zinc-500 hover:text-zinc-900 transition cursor-pointer"
                >
                  Preencher exemplo
                </button>
              </div>

              <textarea
                value={contractText}
                onChange={(e) => setContractText(e.target.value)}
                rows={4}
                placeholder="Cole aqui as cláusulas de comissão, valor, parcelas e vencimentos..."
                className="w-full p-3 bg-zinc-50/70 border border-zinc-200 rounded-lg text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:bg-white focus:border-zinc-400 leading-relaxed resize-y transition"
              />

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => handleAnalyzeText(contractText)}
                  disabled={!contractText.trim() || isAiLoading}
                  className="inline-flex items-center gap-1.5 px-4 h-9 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 disabled:opacity-40 text-zinc-800 text-xs font-medium transition cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5 text-zinc-500" />
                  <span>Extrair dados do texto</span>
                </button>
              </div>
            </div>
          ) : (
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const file = e.dataTransfer.files?.[0];
                if (file) handlePdfUpload(file);
              }}
              onClick={() => fileInputRef.current?.click()}
              className="border border-dashed border-zinc-300 rounded-xl p-8 text-center cursor-pointer bg-zinc-50/60 hover:bg-zinc-50 hover:border-zinc-400 transition"
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,application/pdf"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handlePdfUpload(f);
                }}
                className="hidden"
              />
              <Upload className="w-6 h-6 text-zinc-400 mx-auto mb-2" />
              <p className="text-sm font-medium text-zinc-800">
                Arraste um arquivo PDF ou clique para selecionar
              </p>
              <p className="text-xs text-zinc-500 mt-1">
                Os campos de clube, atleta, valor e parcelas serão preenchidos abaixo
              </p>
            </div>
          )}

          {/* Divider */}
          <div className="border-t border-zinc-100" />

          {/* Step 2: Fields & Installment Calculator */}
          <div className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-zinc-600 mb-1.5">
                  Clube / cliente
                </label>
                <input
                  type="text"
                  value={clube}
                  onChange={(e) => setClube(e.target.value)}
                  placeholder="Ex: CR Flamengo"
                  className="w-full h-9 px-3 bg-white border border-zinc-200 rounded-lg text-sm text-zinc-900 focus:outline-none focus:border-zinc-400 transition"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-600 mb-1.5">
                  Atleta
                </label>
                <input
                  type="text"
                  value={atleta}
                  onChange={(e) => setAtleta(e.target.value)}
                  placeholder="Ex: Gabriel Barbosa"
                  className="w-full h-9 px-3 bg-white border border-zinc-200 rounded-lg text-sm text-zinc-900 focus:outline-none focus:border-zinc-400 transition"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-600 mb-1.5">
                  Valor total da comissão (R$)
                </label>
                <input
                  type="number"
                  step="1000"
                  value={valorTotal}
                  onChange={(e) => handleValorTotalChange(parseFloat(e.target.value) || 0)}
                  className="w-full h-9 px-3 bg-white border border-zinc-200 rounded-lg text-sm font-mono tabular-nums font-medium text-zinc-900 focus:outline-none focus:border-zinc-400 transition"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-zinc-600 mb-1.5">
                  Quantidade de parcelas
                </label>
                <div className="flex gap-2 items-center">
                  <select
                    value={numParcelas <= 50 ? numParcelas : 50}
                    onChange={(e) => handleNumParcelasChange(parseInt(e.target.value, 10))}
                    className="flex-1 h-9 px-3 bg-white border border-zinc-200 rounded-lg text-sm text-zinc-900 focus:outline-none focus:border-zinc-400 cursor-pointer"
                  >
                    {Array.from({ length: 50 }, (_, i) => i + 1).map((n) => (
                      <option key={n} value={n}>
                        {n === 1 ? '1x (à vista)' : `${n}x parcelas`}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={numParcelas}
                    onChange={(e) => handleNumParcelasChange(parseInt(e.target.value, 10) || 1)}
                    className="w-16 h-9 px-2 bg-white border border-zinc-200 rounded-lg text-sm font-mono tabular-nums text-center text-zinc-900 focus:outline-none focus:border-zinc-400"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-600 mb-1.5">
                  Vencimento da 1ª parcela
                </label>
                <input
                  type="date"
                  value={dataPrimeiraParcela}
                  onChange={(e) => handleDataPrimeiraParcelaChange(e.target.value)}
                  className="w-full h-9 px-3 bg-white border border-zinc-200 rounded-lg text-sm font-mono text-zinc-900 focus:outline-none focus:border-zinc-400"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-600 mb-1.5">
                  Valor médio por parcela
                </label>
                <div className="h-9 px-3 bg-zinc-50 border border-zinc-200 rounded-lg text-sm font-mono tabular-nums text-zinc-900 flex items-center justify-between">
                  <span className="text-zinc-500 text-xs">{numParcelas}x</span>
                  <span className="font-medium">
                    {new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(
                      Math.round((valorTotal / Math.max(1, numParcelas)) * 100) / 100
                    )}
                  </span>
                </div>
              </div>
            </div>

            {/* Agents Selector */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <label className="text-xs font-medium text-zinc-600">
                  Agentes envolvidos
                </label>
                <span className="text-[11px] text-zinc-400 tabular-nums">
                  {selectedCaptadores.length} selecionado(s)
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {PREDEFINED_AGENTES.map((cap) => {
                  const isSelected = selectedCaptadores.includes(cap);
                  return (
                    <button
                      key={cap}
                      type="button"
                      onClick={() => {
                        setSelectedCaptadores(prev =>
                          isSelected ? prev.filter(c => c !== cap) : [...prev, cap]
                        );
                      }}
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
            </div>

            {/* Installment Preview Table */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-medium text-zinc-700">
                  Cronograma de parcelas ({parcelas.length})
                </span>
                <span className="text-[11px] text-zinc-400">
                  Datas mensais preenchidas automaticamente
                </span>
              </div>

              <div className="overflow-x-auto border border-zinc-200 rounded-lg">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-zinc-50 text-zinc-500 border-b border-zinc-200 font-medium">
                      <th className="py-2 px-3 w-24">Parcela</th>
                      <th className="py-2 px-3">Valor (R$)</th>
                      <th className="py-2 px-3">Vencimento</th>
                      <th className="py-2 px-3">Descrição</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {parcelas.map((p, idx) => (
                      <tr key={idx} className="bg-white">
                        <td className="py-2 px-3 font-mono tabular-nums text-zinc-600 whitespace-nowrap">
                          {p.numeroParcela}/{parcelas.length}
                        </td>
                        <td className="py-1.5 px-3">
                          <input
                            type="number"
                            value={p.valorParcela}
                            onChange={(e) => handleUpdateInstallment(idx, 'valorParcela', parseFloat(e.target.value) || 0)}
                            className="w-full h-8 px-2.5 bg-zinc-50 border border-zinc-200 rounded-md font-mono tabular-nums text-zinc-900 focus:bg-white focus:outline-none focus:border-zinc-400"
                          />
                        </td>
                        <td className="py-1.5 px-3">
                          <input
                            type="date"
                            value={p.dataVencimento}
                            onChange={(e) => handleUpdateInstallment(idx, 'dataVencimento', e.target.value)}
                            className="w-full h-8 px-2.5 bg-zinc-50 border border-zinc-200 rounded-md font-mono text-zinc-900 focus:bg-white focus:outline-none focus:border-zinc-400"
                          />
                        </td>
                        <td className="py-1.5 px-3">
                          <input
                            type="text"
                            value={p.descricao || ''}
                            onChange={(e) => handleUpdateInstallment(idx, 'descricao', e.target.value)}
                            className="w-full h-8 px-2.5 bg-zinc-50 border border-zinc-200 rounded-md text-zinc-700 focus:bg-white focus:outline-none focus:border-zinc-400"
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Inline Feedback */}
            {errorMsg && (
              <div className="px-3.5 py-2.5 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 text-xs font-medium flex items-center gap-2">
                <AlertCircle className="w-4 h-4 flex-shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            {successMsg && (
              <div className="px-3.5 py-2.5 bg-emerald-50 border border-emerald-200 rounded-lg text-emerald-700 text-xs font-medium flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
                <span>{successMsg}</span>
              </div>
            )}

            {/* Footer Action */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-zinc-100">
              <div className="text-xs text-zinc-500">
                Total a registrar: <span className="font-medium text-zinc-900 tabular-nums">{parcelas.length} parcela(s)</span> somando{' '}
                <span className="font-mono tabular-nums font-semibold text-zinc-900">
                  {new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(totalSchedule)}
                </span>
              </div>

              <button
                type="button"
                onClick={handleConfirmAndSave}
                disabled={isProcessing || currentStep > 0}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 h-10 rounded-lg bg-zinc-900 hover:bg-zinc-800 disabled:opacity-40 text-white text-sm font-medium transition cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>Registrar cobrança na planilha</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
