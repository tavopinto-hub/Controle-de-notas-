import React from 'react';
import { X, AlertTriangle, CheckCircle2, Info } from 'lucide-react';
import { AppNotification } from '../types';

interface NotificationCenterProps {
  isOpen: boolean;
  onClose: () => void;
  notifications: AppNotification[];
  onMarkAllAsRead: () => void;
}

export const NotificationCenter: React.FC<NotificationCenterProps> = ({
  isOpen,
  onClose,
  notifications,
  onMarkAllAsRead
}) => {
  if (!isOpen) return null;

  const unreadCount = notifications.filter(n => !n.lida).length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center sm:justify-end p-3 sm:p-4 bg-zinc-950/40 backdrop-blur-[2px]">
      <div className="bg-white max-w-sm w-full border border-zinc-200 rounded-2xl shadow-xl overflow-hidden h-[82vh] flex flex-col">
        <div className="px-5 py-4 flex items-center justify-between border-b border-zinc-100">
          <div>
            <h3 className="text-base font-semibold text-zinc-900">Notificações</h3>
            <p className="text-xs text-zinc-500 mt-0.5 tabular-nums">{unreadCount} não lida(s)</p>
          </div>
          <div className="flex items-center gap-2">
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={onMarkAllAsRead}
                className="text-xs font-medium text-zinc-500 hover:text-zinc-900 transition cursor-pointer"
              >
                Marcar lidas
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-lg hover:bg-zinc-100 text-zinc-500 hover:text-zinc-900 flex items-center justify-center transition cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-zinc-100">
          {notifications.length === 0 ? (
            <div className="text-center py-14 text-sm text-zinc-400">
              Nenhuma notificação no momento.
            </div>
          ) : (
            notifications.map(notif => (
              <div
                key={notif.id}
                className={`px-5 py-4 transition ${!notif.lida ? 'bg-zinc-50/80' : 'bg-white'}`}
              >
                <div className="flex items-start gap-3">
                  <div className="mt-0.5 flex-shrink-0">
                    {notif.tipo === 'vencimento' || notif.tipo === 'alerta' ? (
                      <AlertTriangle className="w-4 h-4 text-amber-600" />
                    ) : notif.tipo === 'sucesso' ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    ) : (
                      <Info className="w-4 h-4 text-zinc-400" />
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-start justify-between gap-2">
                      <h4 className="text-xs font-semibold text-zinc-900">{notif.titulo}</h4>
                      <span className="text-[11px] font-mono text-zinc-400 whitespace-nowrap">{notif.data}</span>
                    </div>
                    <p className="text-xs text-zinc-600 mt-1 leading-relaxed">{notif.mensagem}</p>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
