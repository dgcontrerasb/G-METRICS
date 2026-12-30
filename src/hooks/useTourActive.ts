import { useEffect, useState } from 'react';

/** Dice si el recorrido está abierto, para no mostrar otros avisos encima. */
export function useTourActive(): boolean {
  const [active, setActive] = useState(() => document.querySelector('[data-tour-active]') !== null);
  useEffect(() => {
    const update = (e: Event) => setActive(Boolean((e as CustomEvent<{ isOpen: boolean }>).detail?.isOpen));
    window.addEventListener('gmetrics-tour-status', update);
    return () => window.removeEventListener('gmetrics-tour-status', update);
  }, []);
  return active;
}
