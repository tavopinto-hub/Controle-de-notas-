import React from 'react';
import { Bell, Mail, FileSpreadsheet } from 'lucide-react';
import { AppNotification, EmailSettings, GoogleSheetSettings } from '../types';
import mbSportsLogo from '../assets/images/mb_sports_official_logo_1784828804195.jpg';

interface HeaderProps {
  notifications: AppNotification[];
  emailSettings: EmailSettings;
  sheetSettings?: GoogleSheetSettings;
  onOpenEmailModal: () => void;
  onOpenSheetsModal: () => void;
  onOpenNotifications: () => void;
  unreadCount: number;
  cloudStatus?: 'connecting' | 'synced' | 'error';
  pendingCount?: number;
  onForceCloudSync?: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  emailSettings,
  sheetSettings,
  onOpenEmailModal,
  onOpenSheetsModal,
  onOpenNotifications,
  unreadCount,
  cloudStatus = 'synced',
  pendingCount = 0,
  onForceCloudSync,
}) => {
  const isSheetsConnected = Boolean(sheetSettings?.accessToken || sheetSettings?.webAppUrl);

  const statusLabel =
    cloudStatus === 'connecting'
      ? 'Atualizando'
      : pendingCount > 0
        ? `${pendingCount} pendente${pendingCount === 1 ? '' : 's'}`
        : cloudStatus === 'error'
          ? 'Erro na planilha'
          : isSheetsConnected
            ? 'Planilha ativa'
            : 'Leitura ativa';

  const statusDotClass =
    cloudStatus === 'connecting'
      ? 'bg-amber-500'
      : pendingCount > 0
        ? 'bg-amber-500'
        : cloudStatus === 'error'
          ? 'bg-rose-500'
          : 'bg-emerald-500';

  return (
    <header className="bg-white/95 backdrop-blur-xs border-b border-zinc-200 sticky top-0 z-30">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
        {/* Brand & Compact Logo */}
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="h-9 sm:h-10 w-auto max-w-[148px] flex items-center justify-center flex-shrink-0 overflow-hidden">
            <img
              src={mbSportsLogo}
              alt="MB Sports"
              referrerPolicy="no-referrer"
              className="h-full w-auto object-contain"
            />
          </div>

          <div className="hidden sm:flex items-center gap-3 pl-3.5 border-l border-zinc-200 min-w-0">
            <span className="text-sm font-medium text-zinc-700 whitespace-nowrap">
              Gestão de Comissões
            </span>
            <button
              type="button"
              onClick={onForceCloudSync}
              title="Clique para sincronizar agora com a planilha Google"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-500 hover:text-zinc-900 transition cursor-pointer whitespace-nowrap"
            >
              <span className={`w-1.5 h-1.5 rounded-full ${statusDotClass}`} />
              <span>{statusLabel}</span>
            </button>
          </div>
        </div>

        {/* Action Controls */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onForceCloudSync}
            title="Sincronizar agora com a planilha Google"
            className="sm:hidden inline-flex items-center justify-center w-9 h-9 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-600 cursor-pointer"
          >
            <span className={`w-2 h-2 rounded-full ${statusDotClass}`} />
          </button>

          {/* Google Sheets Button */}
          <button
            type="button"
            onClick={onOpenSheetsModal}
            className="inline-flex items-center gap-2 px-3 h-9 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 hover:text-zinc-900 text-xs font-medium transition cursor-pointer whitespace-nowrap"
            title={
              isSheetsConnected
                ? 'Google Sheets conectado em 2 vias (App ↔ Planilha)'
                : 'Configurar gravação bidirecional no Google Sheets'
            }
          >
            <FileSpreadsheet className="w-4 h-4 text-zinc-500 flex-shrink-0" />
            <span className="hidden xs:inline">Sheets</span>
            <span
              className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${
                isSheetsConnected ? 'bg-emerald-500' : 'bg-amber-500'
              }`}
            />
          </button>

          {/* Email Configuration Button */}
          <button
            type="button"
            onClick={onOpenEmailModal}
            className="inline-flex items-center gap-2 px-3 h-9 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 hover:text-zinc-900 text-xs font-medium transition cursor-pointer whitespace-nowrap"
            title="Configurações de e-mail"
          >
            <Mail className="w-4 h-4 text-zinc-500 flex-shrink-0" />
            <span className="hidden md:inline max-w-[140px] truncate">{emailSettings.userEmail}</span>
            <span className="inline md:hidden">E-mail</span>
          </button>

          {/* Notifications Button */}
          <button
            type="button"
            onClick={onOpenNotifications}
            className="relative inline-flex items-center justify-center w-9 h-9 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-700 hover:text-zinc-900 transition cursor-pointer"
            title="Notificações"
          >
            <Bell className="w-4 h-4" />
            {unreadCount > 0 && (
              <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-zinc-900 text-white text-[10px] font-semibold flex items-center justify-center tabular-nums">
                {unreadCount}
              </span>
            )}
          </button>
        </div>
      </div>
    </header>
  );
};
