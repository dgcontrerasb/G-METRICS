import React, { useEffect, useRef } from 'react';

/** Detalle a pantalla completa. El botón «atrás» del teléfono lo cierra en vez de salir de la app. */
export const SoccerDetailOverlay: React.FC<{ onClose: () => void; children: React.ReactNode }> = ({ onClose, children }) => {
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    let popped = false;
    window.history.pushState({ gmDetail: true }, '');
    const onPop = (e: PopStateEvent) => {
      if (e.state?.gmDetail) return; // se cerró la ficha de un jugador; el partido sigue abierto
      popped = true;
      close.current();
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close.current(); };
    window.addEventListener('popstate', onPop);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('popstate', onPop);
      window.removeEventListener('keydown', onKey);
      if (!popped && window.history.state?.gmDetail) window.history.back();
    };
  }, []);

  return <div className="gx-full" role="dialog" aria-modal="true">{children}</div>;
};
