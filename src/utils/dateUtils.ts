import { CommissionRecord } from '../types';

export const getRecordYear = (rec: { dataVencimentoNF?: string; dataContrato?: string }): string => {
  const d = rec.dataVencimentoNF || rec.dataContrato;
  if (!d) return 'Outros';
  if (d.includes('-')) {
    const y = d.split('-')[0];
    if (y && y.length === 4) return y;
  }
  if (d.includes('/')) {
    const parts = d.split('/');
    const y = parts[2];
    if (y && y.length === 4) return y;
  }
  return 'Outros';
};

export const isPastDate = (dateStr?: string): boolean => {
  if (!dateStr) return false;
  let isoDate = dateStr;
  if (dateStr.includes('/')) {
    const parts = dateStr.split('/');
    if (parts.length === 3) {
      isoDate = `${parts[2]}-${parts[1].padStart(2, '0')}-${parts[0].padStart(2, '0')}`;
    }
  }
  const todayISO = new Date().toISOString().split('T')[0];
  return isoDate < todayISO;
};

export type InstallmentInterval =
  | 'mensal'
  | 'bimestral'
  | 'trimestral'
  | 'semestral'
  | 'anual'
  | 'quinzenal';

export const INSTALLMENT_INTERVAL_LABELS: Record<InstallmentInterval, string> = {
  mensal: 'Mensal (mês a mês)',
  bimestral: 'Bimestral (a cada 2 meses)',
  trimestral: 'Trimestral (a cada 3 meses)',
  semestral: 'Semestral (a cada 6 meses)',
  anual: 'Anual (a cada 12 meses)',
  quinzenal: 'Quinzenal (a cada 15 dias)',
};

const pad2 = (n: number) => String(n).padStart(2, '0');

const parseIsoParts = (isoDate: string): { year: number; month: number; day: number } | null => {
  if (!isoDate) return null;
  const clean = isoDate.trim().slice(0, 10);
  const match = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  const day = parseInt(match[3], 10);
  if (isNaN(year) || isNaN(month) || isNaN(day) || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  return { year, month, day };
};

export const formatIsoDatePtBr = (isoDate?: string): string => {
  const parts = isoDate ? parseIsoParts(isoDate) : null;
  if (!parts) return isoDate || '';
  return `${pad2(parts.day)}/${pad2(parts.month)}/${parts.year}`;
};

/**
 * Adds months to an ISO date (YYYY-MM-DD) while preserving the anchor day
 * (e.g., 2026-01-31 + 1 month -> 2026-02-28, + 2 months -> 2026-03-31).
 */
export const addMonthsPreservingDay = (isoDate: string, monthsToAdd: number): string => {
  const parts = parseIsoParts(isoDate);
  if (!parts) return isoDate;

  const totalMonths = (parts.year * 12) + (parts.month - 1) + monthsToAdd;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonthIndex = ((totalMonths % 12) + 12) % 12; // 0..11
  const lastDayOfTargetMonth = new Date(Date.UTC(targetYear, targetMonthIndex + 1, 0)).getUTCDate();
  const targetDay = Math.min(parts.day, lastDayOfTargetMonth);

  return `${targetYear}-${pad2(targetMonthIndex + 1)}-${pad2(targetDay)}`;
};

export const addIntervalPreservingDay = (
  isoDate: string,
  steps: number,
  interval: InstallmentInterval
): string => {
  if (steps === 0) return isoDate;
  if (interval === 'quinzenal') {
    const parts = parseIsoParts(isoDate);
    if (!parts) return isoDate;
    const dt = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + steps * 15));
    return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
  }

  const monthsMap: Record<Exclude<InstallmentInterval, 'quinzenal'>, number> = {
    mensal: 1,
    bimestral: 2,
    trimestral: 3,
    semestral: 6,
    anual: 12,
  };
  return addMonthsPreservingDay(isoDate, steps * monthsMap[interval]);
};

export interface GeneratedInstallmentSlot {
  parcela: number;
  date: string;
}

export const generateInstallmentDates = (
  firstDateISO: string,
  startInstallment: number,
  totalInstallments: number,
  interval: InstallmentInterval = 'mensal'
): GeneratedInstallmentSlot[] => {
  const safeStart = Math.max(1, Math.floor(startInstallment) || 1);
  const safeTotal = Math.max(safeStart, Math.floor(totalInstallments) || 1);
  const maxTotal = Math.min(safeTotal, safeStart + 119); // cap at 120 generated installments for safety
  const slots: GeneratedInstallmentSlot[] = [];

  for (let p = safeStart; p <= maxTotal; p++) {
    const step = p - safeStart;
    slots.push({
      parcela: p,
      date: firstDateISO ? addIntervalPreservingDay(firstDateISO, step, interval) : '',
    });
  }

  return slots;
};

