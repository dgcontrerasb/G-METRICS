import React, { useEffect } from 'react';
import { X, ShieldCheck } from 'lucide-react';
import { HistoricalAuditView } from './HistoricalAuditView';
import { AuditPickItem } from '../services/historicalAuditService';

interface WeeklyAuditModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectAuditPick?: (pick: AuditPickItem) => void;
  loadingPickId?: string | null;
}

export const WeeklyAuditModal: React.FC<WeeklyAuditModalProps> = ({
  isOpen,
  onClose,
  onSelectAuditPick,
  loadingPickId = null
}) => {
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-4">
      <div
        onClick={onClose}
        className="fixed inset-0 bg-black/75 modal-backdrop-dim transition-opacity animate-in fade-in duration-150"
      />

      <div
        onClick={(e) => e.stopPropagation()}
        className="relative z-10 w-full max-w-4xl max-h-[90vh] bg-[#161b22] border border-[#30363d] rounded-3xl shadow-2xl flex flex-col overflow-hidden text-white animate-in zoom-in-95 duration-200"
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-[#30363d] bg-[#0b0e14] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-[#161b22] border border-[#d9b114]/40 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4 h-4 sm:w-5 sm:h-5 text-[#d9b114]" strokeWidth={2} />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-extrabold text-white flex items-center gap-2 flex-wrap">
                <span>Histórico Semanal · Auditoría Verificada</span>
                <span className="bento-pill-emerald text-[9px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-full">
                  Acceso Público
                </span>
              </h2>
              <p className="text-[11px] text-[#8b949e] truncate">
                Resultados auditados de la última semana en Fútbol y NBA · Sellado pre-partido.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-xl bg-[#161b22] hover:bg-[#1c2129] border border-[#30363d] flex items-center justify-center text-[#8b949e] hover:text-white transition-colors cursor-pointer shrink-0"
            title="Cerrar histórico semanal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-3.5 sm:p-5 bg-[#0b0e14]/70">
          <HistoricalAuditView
            onSelectAuditPick={onSelectAuditPick}
            loadingPickId={loadingPickId}
          />
        </div>
      </div>
    </div>
  );
};
