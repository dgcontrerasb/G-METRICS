import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { useTourActive } from '../hooks/useTourActive';
import { Window } from './Window';

const SHOWN_KEY = 'sportstats_pwa_floating_shown_session';
const wasShown = () => {
  try {
    return sessionStorage.getItem(SHOWN_KEY) === 'true';
  } catch {
    return true;
  }
};

/** Instalar la app: botón del pie de página o aviso que sale una vez por visita en el computador. */
export const PWAInstallButton: React.FC<{ variant?: 'floating' | 'footer' }> = ({ variant = 'floating' }) => {
  const { isInstallable, isInstalled, isIOS, isAndroid, isMobile, install, markAsInstalledManually } = usePWAInstall();
  const [showSteps, setShowSteps] = useState(false);
  const [showNotice, setShowNotice] = useState(false);
  const tourActive = useTourActive();
  const phone = isMobile || isAndroid || isIOS;
  const canNotify = variant === 'floating' && isInstallable && !isInstalled && !phone;

  useEffect(() => {
    if (!canNotify || tourActive || wasShown()) return;
    const timer = window.setTimeout(() => {
      sessionStorage.setItem(SHOWN_KEY, 'true');
      setShowNotice(true);
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [canNotify, tourActive]);

  useEffect(() => {
    if (!showNotice) return;
    const timer = window.setTimeout(() => setShowNotice(false), 10000);
    return () => window.clearTimeout(timer);
  }, [showNotice]);

  if (isInstalled) return null;

  const start = async () => {
    setShowNotice(false);
    if (isInstallable) {
      const outcome = await install();
      if (outcome === 'accepted' || outcome === 'dismissed') return;
    }
    setShowSteps(true);
  };

  if (variant === 'floating') {
    if (!canNotify || !showNotice || tourActive) return null;
    return createPortal(
      <div className="gx gx-toast low" role="status">
        <p>Instala G METRICS<small>Ábrela como cualquier otra app.</small></p>
        <button type="button" className="gx-btn" onClick={start}>Instalar</button>
        <button type="button" className="gx-close" aria-label="Cerrar el aviso" onClick={() => setShowNotice(false)}><X /></button>
      </div>,
      document.body
    );
  }

  if (!isInstallable && !phone) return null;
  return (
    <>
      <button type="button" onClick={start}>Instalar la app</button>
      {showSteps && createPortal(
        <Window title="Instalar la app" onClose={() => setShowSteps(false)} size="sm" className="gx-read">
          {isIOS ? (
            <ol>
              <li>Abre G METRICS en Safari y toca el botón <b>Compartir</b>.</li>
              <li>Baja y elige <b>Agregar a inicio</b>.</li>
            </ol>
          ) : (
            <ol>
              <li>Toca los tres puntos del navegador, arriba a la derecha.</li>
              <li>Elige <b>Instalar aplicación</b> o <b>Agregar a la pantalla principal</b>.</li>
            </ol>
          )}
          <button type="button" className="gx-link" onClick={() => { markAsInstalledManually(); setShowSteps(false); }}>Ya la tengo instalada</button>
        </Window>,
        document.body
      )}
    </>
  );
};
