import React, { useState, useEffect } from 'react';
import { X } from 'lucide-react';

export const SubscriptionAlertBanner: React.FC = () => {
  const [alertInfo, setAlertInfo] = useState<{
    daysLeft: number;
    username: string;
    adminWhatsApp: string;
  } | null>(null);
  const [isDismissed, setIsDismissed] = useState(false);

  useEffect(() => {
    try {
      if (sessionStorage.getItem('sportstats_exp_alert_dismissed') === 'true') {
        return;
      }

      const isFreeMode = typeof window !== 'undefined'
        ? localStorage.getItem('gmetrics_free_access_mode') !== 'false'
        : true;
      if (isFreeMode) return;

      const rawUser = localStorage.getItem('sportstats_auth_user');
      if (!rawUser) return;
      const user = JSON.parse(rawUser);

      // Sin notificación para administradores o cuentas vitalicias/permanentes
      if (!user || user.role === 'admin' || user.expiresAt === null || !user.expiresAt) {
        return;
      }

      // EXCLUSIÓN ESTRICTA: Excepto en pruebas de 1 día (24 horas)
      const planType = String(user.planType || '').toUpperCase();
      const planLabel = String(user.planLabel || '').toLowerCase();
      const is24hTrial =
        planType === '24H' ||
        planType === '1D' ||
        planType === '24-HOURS' ||
        planLabel.includes('24 hora') ||
        planLabel.includes('24h') ||
        planLabel.includes('1 día') ||
        planLabel.includes('prueba');

      if (is24hTrial) {
        return;
      }

      const now = Date.now();
      const expiresAt = Number(user.expiresAt);
      const diffMs = expiresAt - now;

      // Solo notificar si faltan 3 días o menos (0 < diffMs <= 3 * 24 * 60 * 60 * 1000)
      const threeDaysMs = 3 * 24 * 60 * 60 * 1000;
      if (diffMs > 0 && diffMs <= threeDaysMs) {
        const daysLeft = Math.ceil(diffMs / (1000 * 60 * 60 * 24));

        let wa = '573213902708';
        try {
          const rawConfig = localStorage.getItem('sportstats_admin_whatsapp');
          if (rawConfig) wa = rawConfig;
        } catch {
          // ignore
        }

        setAlertInfo({
          daysLeft,
          username: user.username || 'usuario',
          adminWhatsApp: wa
        });
      }
    } catch {
      // ignore
    }
  }, []);

  if (!alertInfo || isDismissed) return null;

  const handleDismiss = () => {
    setIsDismissed(true);
    try {
      sessionStorage.setItem('sportstats_exp_alert_dismissed', 'true');
    } catch {
      // ignore
    }
  };

  const cleanPhone = alertInfo.adminWhatsApp.replace(/[^0-9]/g, '');
  const renewalMsg = `👋 Hola! Mi suscripción de G METRICS (@${alertInfo.username}) vence en ${
    alertInfo.daysLeft === 1 ? '1 día' : `${alertInfo.daysLeft} días`
  }. Me gustaría renovar mi acceso para seguir utilizándolo sin interrupción. ¿Cuáles son los métodos de pago?`;
  const waUrl = `https://wa.me/${cleanPhone}?text=${encodeURIComponent(renewalMsg)}`;

  return (
    <div className="gx gx-strip" role="status">
      <p>{alertInfo.daysLeft === 1 ? 'Tu acceso vence mañana.' : `Tu acceso vence en ${alertInfo.daysLeft} días.`}</p>
      <a className="gx-btn" href={waUrl} target="_blank" rel="noopener noreferrer">Renovar</a>
      <button type="button" className="gx-close" aria-label="Ocultar el aviso" onClick={handleDismiss}><X /></button>
    </div>
  );
};
