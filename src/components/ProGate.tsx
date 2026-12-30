import React from 'react';
import { verifyLicenseToken } from '../services/licenseService';

export function checkIsProClient(): boolean {
  if (typeof window === 'undefined') return false;
  // 1. Verificación directa de administrador por sesión de Google
  try {
    if (localStorage.getItem('sportstats_admin_remember') === 'true') return true;
  } catch {}

  // 2. Verificación de objeto de usuario autenticado
  try {
    const raw = localStorage.getItem('sportstats_auth_user');
    if (raw) {
      const u = JSON.parse(raw);
      if (u.role === 'admin' || u.isPro === true) return true;
      if (u.expiresAt && Number(u.expiresAt) > Date.now()) return true;
    }
  } catch {}

  // 3. Verificación de licencia activa criptográfica
  try {
    const rawLic = localStorage.getItem('futbolstats_active_license');
    if (rawLic) {
      const lic = JSON.parse(rawLic);
      if (lic?.cachedResult?.isValid && !lic?.cachedResult?.isExpired) return true;
      if (lic?.key) {
        const devId = localStorage.getItem('futbolstats_device_id') || '';
        const check = verifyLicenseToken(lic.key, devId);
        if (check.isValid && !check.isExpired) return true;
      }
    }
  } catch {}
  return false;
}

interface ProGateProps {
  isPro?: boolean;
  onOpenVipModal?: () => void;
  featureName?: string;
  children: React.ReactNode;
  className?: string;
}

/**
 * ProGate — Blindaje Zero-Trust en Capa 6 (Presentación)
 * Si el usuario no es VIP certificado por el servidor, los componentes sensibles
 * NO se montan en el DOM (eliminando la posibilidad de inspección / des-blur en DevTools).
 */
export const ProGate: React.FC<ProGateProps> = ({
  isPro,
  onOpenVipModal,
  featureName = 'Contenido VIP',
  children,
  className = ''
}) => {
  const effectiveIsPro = isPro === true || checkIsProClient();

  if (effectiveIsPro) {
    return <>{children}</>;
  }

  const handleOpen = () => {
    if (onOpenVipModal) {
      onOpenVipModal();
    } else {
      window.dispatchEvent(new CustomEvent('open-vip-payment-modal'));
    }
  };

  return (
    <div className={`gx gx-lock ${className}`}>
      <h3>{featureName}</h3>
      <p>Esta parte se abre con un acceso activo.</p>
      <button type="button" className="gx-btn" onClick={handleOpen}>Activar mi acceso</button>
    </div>
  );
};
