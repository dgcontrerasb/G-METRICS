import React, { useEffect, useRef, useState } from 'react';
import { FileSpreadsheet, FileText, History, MoreVertical, Search, Sparkles, X } from 'lucide-react';
import { PWAInstallButton } from './PWAInstallButton';
import type { LicenseValidationResult } from '../services/licenseService';

interface MainAppHeaderProps {
  freeAccessMode: boolean;
  activeLicenseInfo: LicenseValidationResult | null;
  visibleCount: number;
  selectedCount: number;
  onClearSelection: () => void;
  onDownloadExcel: (onlySelected: boolean) => void;
  onDownloadPDF: (onlySelected: boolean) => void;
  onLogoClick: () => void;
  onOpenAudit: () => void;
  onOpenTour: () => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
}

export const MainAppHeader: React.FC<MainAppHeaderProps> = ({
  freeAccessMode, activeLicenseInfo, visibleCount, selectedCount, onClearSelection, onDownloadExcel,
  onDownloadPDF, onLogoClick, onOpenAudit, onOpenTour, searchQuery, onSearchChange
}) => {
  const [isMoreOpen, setIsMoreOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);
  const hasSelection = selectedCount > 0;

  useEffect(() => {
    if (!isMoreOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (!moreRef.current?.contains(e.target as Node)) setIsMoreOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setIsMoreOpen(false);
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onKey);
    };
  }, [isMoreOpen]);

  const userPlanData = React.useMemo(() => {
    // 1. Verificar si es administrador propietario
    let storedUser: any = null;
    try {
      const raw = localStorage.getItem('sportstats_auth_user');
      if (raw) storedUser = JSON.parse(raw);
    } catch {
      // ignore
    }

    const isActualAdmin =
      Boolean(storedUser?.role === 'admin') ||
      (localStorage.getItem('sportstats_admin_remember') === 'true') ||
      Boolean(
        activeLicenseInfo?.clientName &&
        (activeLicenseInfo.clientName.toLowerCase().includes('propietario') ||
         activeLicenseInfo.clientName.toLowerCase().includes('admin'))
      );

    if (isActualAdmin) {
      return { daysRemaining: null, isPermanent: true, isExpired: false, label: 'VIP Vitalicio' };
    }

    // 1b. Acceso Libre Promocional para la comunidad
    const isFreePromoUser = Boolean(
      storedUser?.planType === 'FREE_PROMO' ||
      storedUser?.planLabel === 'Acceso Libre Promocional' ||
      activeLicenseInfo?.planLabel === 'Acceso Libre Promocional'
    );
    if (isFreePromoUser) {
      return {
        daysRemaining: null,
        isPermanent: true,
        isExpired: false,
        isFreePromo: true,
        label: 'Acceso Libre Promocional'
      };
    }

    // 2. Calcular días restantes desde expiryTimestamp o activeLicenseInfo
    let expiryTimestamp: number | null = null;
    if (activeLicenseInfo?.expiryTimestamp) {
      expiryTimestamp = Number(activeLicenseInfo.expiryTimestamp);
    } else if (storedUser?.expiresAt) {
      expiryTimestamp = Number(storedUser.expiresAt);
    }

    if (expiryTimestamp) {
      const nowMs = Date.now();
      const diff = expiryTimestamp - nowMs;
      const days = Math.max(0, Math.ceil(diff / (24 * 60 * 60 * 1000)));
      return {
        daysRemaining: days,
        isPermanent: false,
        isExpired: days <= 0,
        label: activeLicenseInfo?.planLabel || storedUser?.planLabel || `Pase VIP (${days}d)`
      };
    }

    // 3. Si activeLicenseInfo tiene daysRemaining numérico explícito
    if (activeLicenseInfo && activeLicenseInfo.daysRemaining !== null && activeLicenseInfo.daysRemaining !== undefined) {
      return {
        daysRemaining: activeLicenseInfo.daysRemaining,
        isPermanent: false,
        isExpired: Boolean(activeLicenseInfo.isExpired),
        label: activeLicenseInfo.planLabel || 'Plan VIP'
      };
    }

    // 4. Si tiene usuario activo pero sin expiry registrado, calcular por defecto de prueba
    if (storedUser) {
      return {
        daysRemaining: 3,
        isPermanent: false,
        isExpired: false,
        label: 'Prueba Gratuita (3 Días)'
      };
    }

    return null;
  }, [activeLicenseInfo]);

  const option = (icon: React.ReactNode, name: string, action: () => void, disabled = false) => (
    <button type="button" disabled={disabled} onClick={() => { action(); setIsMoreOpen(false); }}>{icon}{name}</button>
  );
  const what = hasSelection ? ` (${selectedCount} elegidos)` : '';
  const daysLeft = userPlanData?.daysRemaining ?? 0;

  return (
    <header className="gx gx-header">
      <div>
        <img className="logo" src="/icon.png" alt="G METRICS" onClick={onLogoClick} />
        <label>
          <Search size={18} aria-hidden="true" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Buscar equipo o torneo"
            aria-label="Buscar equipo o torneo"
          />
          {searchQuery && (
            <button type="button" className="sq" onClick={() => onSearchChange('')} aria-label="Borrar la búsqueda"><X size={18} /></button>
          )}
        </label>

        <div className="acts" ref={moreRef}>
          {!freeAccessMode && userPlanData && (
            userPlanData.isPermanent ? <span className="plan">VIP</span> : (
              <button type="button" className="plan" onClick={() => window.dispatchEvent(new CustomEvent('open-vip-payment-modal'))}>
                {userPlanData.isExpired || daysLeft === 0 ? 'Renovar' : `${daysLeft} ${daysLeft === 1 ? 'día' : 'días'}`}
              </button>
            )
          )}
          <PWAInstallButton />
          <button type="button" className="sq" data-tour="more" aria-expanded={isMoreOpen} aria-label="Más opciones" title="Más opciones" onClick={() => setIsMoreOpen(!isMoreOpen)}>
            <MoreVertical size={22} />
          </button>
          {isMoreOpen && (
            <div className="drop">
              {option(<FileSpreadsheet />, `Descargar Excel${what}`, () => onDownloadExcel(hasSelection), visibleCount === 0)}
              {option(<FileText />, `Descargar PDF${what}`, () => onDownloadPDF(hasSelection), visibleCount === 0)}
              {hasSelection && option(<X />, 'Quitar la selección', onClearSelection)}
              {option(<History />, 'Resultados de los últimos 7 días', onOpenAudit)}
              {option(<Sparkles />, 'Recorrido por la app', onOpenTour)}
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
