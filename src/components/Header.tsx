import React from 'react';
import { Bell, Mail, Sparkles, FileSpreadsheet } from 'lucide-react';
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
  onForceCloudSync?: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  notifications,
  emailSettings,
  sheetSettings,
  onOpenEmailModal,
  onOpenSheetsModal,
  onOpenNotifications,
  unreadCount,
  cloudStatus = 'synced',
  onForceCloudSync,
}) => {
  const isSheetsConnected = Boolean(sheetSettings?.accessToken || sheetSettings?.webAppUrl);

  return (
    <header className="bg-white border-b-4 border-zinc-900 text-zinc-900 sticky top-0 z-30 shadow-md">
      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-3 sm:py-4 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 sm:gap-4">
        {/* Brand & Prominent Logo */}
        <div className="flex items-center space-x-3 sm:space-x-5">
          {/* Bigger, High-Impact Logo Frame */}
          <div className="h-20 sm:h-28 md:h-32 w-56 sm:w-72 md:w-96 bg-white border-3 sm:border-4 border-zinc-900 shadow-[4px_4px_0px_0px_rgba(0,0,0,1)] flex items-center justify-center p-2 sm:p-2.5 overflow-hidden flex-shrink-0 group transition-all">
            <img
              src={mbSportsLogo}
              alt="MB Sports Logo"
              referrerPolicy="no-referrer"
              className="w-full h-full object-contain group-hover:scale-105 transition-transform duration-200"
            />
          </div>

          <div className="flex flex-col justify-center gap-1">
            <span className="inline-flex items-center px-3 py-1.5 font-black text-xs sm:text-sm uppercase tracking-wider bg-zinc-900 text-emerald-400 border-2 border-zinc-900 shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] w-max">
              <Sparkles className="w-3.5 h-3.5 mr-1.5 text-emerald-400" />
              Gestão de Comissões & NFs
            </span>
            <button
              type="button"
              onClick={onForceCloudSync}
              title="Clique para sincronizar com a nuvem e com a planilha agora"
              className={`flex items-center space-x-1.5 px-2 py-0.5 border text-[10px] sm:text-xs font-black uppercase w-max cursor-pointer transition ${
                cloudStatus === 'error'
                  ? 'bg-rose-100 border-rose-500 text-rose-950'
                  : cloudStatus === 'connecting'
                    ? 'bg-amber-100 border-amber-500 text-amber-950'
                    : 'bg-emerald-100 border-emerald-500 text-emerald-950 hover:bg-emerald-200'
              }`}
            >
              <span className="relative flex h-2 w-2">
                <span className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${
                  cloudStatus === 'error' ? 'bg-rose-400' : cloudStatus === 'connecting' ? 'bg-amber-400' : 'bg-emerald-400'
                }`}></span>
                <span className={`relative inline-flex rounded-full h-2 w-2 ${
                  cloudStatus === 'error' ? 'bg-rose-600' : cloudStatus === 'connecting' ? 'bg-amber-600' : 'bg-emerald-600'
                }`}></span>
              </span>
              <span>
                {cloudStatus === 'error'
                  ? 'Reconectando Nuvem...'
                  : cloudStatus === 'connecting'
                    ? 'Sincronizando Nuvem...'
                    : 'Nuvem em Tempo Real (iPhone + iPad + PC)'}
              </span>
            </button>
          </div>
        </div>

        {/* Action Controls - Optimised for touch & mobile */}
        <div className="flex items-center justify-end space-x-2 sm:space-x-3 border-t sm:border-t-0 pt-2 sm:pt-0 border-zinc-200">
          {/* Google Sheets Modal Button */}
          <button
            onClick={onOpenSheetsModal}
            className={`flex-1 sm:flex-initial flex items-center justify-center space-x-1.5 px-3 py-2.5 sm:py-2 border-2 border-zinc-900 text-zinc-950 text-xs font-black uppercase tracking-wider shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] transition active:translate-x-0.5 active:translate-y-0.5 min-h-[44px] sm:min-h-0 cursor-pointer ${
              isSheetsConnected
                ? 'bg-emerald-400 hover:bg-emerald-300 active:bg-emerald-500'
                : 'bg-amber-300 hover:bg-amber-200 active:bg-amber-400'
            }`}
            title={
              isSheetsConnected
                ? 'Google Sheets conectado em 2 vias (App ↔ Planilha)'
                : 'Leitura ativa. Clique para conectar gravação do App na planilha'
            }
          >
            <FileSpreadsheet className="w-4 h-4 text-zinc-950 flex-shrink-0" />
            <span className="inline text-[11px] sm:text-xs">
              {isSheetsConnected ? 'Sheets 2-Vias' : 'Conectar Sheets'}
            </span>
            <span
              className={`w-2.5 h-2.5 rounded-full border border-zinc-900 flex-shrink-0 ${
                isSheetsConnected ? 'bg-emerald-950' : 'bg-rose-600 animate-ping'
              }`}
            />
          </button>

          {/* E-mail configuration status button */}
          <button
            onClick={onOpenEmailModal}
            className="flex-1 sm:flex-initial flex items-center justify-center space-x-1.5 px-3 py-2.5 sm:py-2 bg-white hover:bg-zinc-100 active:bg-zinc-200 border-2 border-zinc-900 text-zinc-900 text-xs font-black uppercase tracking-wider shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] transition active:translate-x-0.5 active:translate-y-0.5 min-h-[44px] sm:min-h-0 cursor-pointer"
            title="Configurações de E-mail"
          >
            <Mail className="w-4 h-4 text-zinc-900 flex-shrink-0" />
            <span className="hidden md:inline max-w-[120px] truncate">{emailSettings.userEmail}</span>
            <span className="inline md:hidden text-[11px]">E-mail</span>
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 border border-zinc-900 flex-shrink-0"></span>
          </button>

          {/* Notifications button */}
          <button
            onClick={onOpenNotifications}
            className="relative p-2.5 sm:p-2 bg-zinc-900 hover:bg-zinc-800 text-white border-2 border-zinc-900 shadow-[2px_2px_0px_0px_rgba(0,0,0,1)] transition min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 flex items-center justify-center cursor-pointer"
            title="Central de Notificações"
          >
            <Bell className="w-5 h-5 text-white" />
            {unreadCount > 0 && (
              <span className="absolute -top-1.5 -right-1.5 w-5 h-5 bg-amber-400 text-zinc-900 font-black text-[10px] flex items-center justify-center border-2 border-zinc-900 animate-bounce">
                {unreadCount}
              </span>
            )}
          </button>
        </div>
      </div>
    </header>
  );
};
