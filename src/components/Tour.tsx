import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

interface Step { target: string; title: string; text: string; textPc?: string }

const STEPS: Step[] = [
  {
    target: 'menu', title: 'Elige el deporte y el torneo',
    text: 'En Menú cambias entre fútbol y baloncesto y ves los torneos que juegan ese día.',
    textPc: 'Cambia entre fútbol y baloncesto. Toca un torneo para ver solo sus partidos.'
  },
  { target: 'days', title: 'Cambia de día', text: 'Mira los partidos de ayer, de hoy y de los próximos tres días.' },
  { target: 'match', title: 'Mira el pronóstico', text: 'El porcentaje dice qué tan probable es. Toca un partido para ver las razones, la cancha, los datos y los jugadores.' },
  { target: 'hits', title: 'Comprueba los aciertos', text: 'En Cumplidos ves cuántos pronósticos acertaron y cuántos fallaron.' },
  { target: 'more', title: 'Descargas y más', text: 'Aquí bajas los partidos en Excel o PDF y ves los resultados de los últimos 7 días. También puedes repetir este recorrido.' }
];

const GAP = 14;
const EDGE = 12;

/** El mismo paso puede señalar algo distinto en el teléfono y en el computador: se usa lo que está a la vista. */
const findTarget = (name: string): HTMLElement | undefined =>
  [...document.querySelectorAll<HTMLElement>(`[data-tour~="${name}"]`)].find((el) => {
    const box = el.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && getComputedStyle(el).visibility !== 'hidden';
  });

type Box = { top: number; left: number; width: number; height: number };

/** Recorrido por la app: señala cada parte en la pantalla real. */
export const Tour: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const [index, setIndex] = useState(0);
  const [hole, setHole] = useState<Box | null>(null);
  const [place, setPlace] = useState<{ top: number; left: number } | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const step = STEPS[index];
  const last = index === STEPS.length - 1;

  const measure = useCallback(() => {
    if (!card.current) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const w = card.current.offsetWidth;
    const h = card.current.offsetHeight;
    const target = findTarget(step.target);
    if (!target) {
      setHole(null);
      setPlace({ top: (vh - h) / 2, left: (vw - w) / 2 });
      return;
    }
    const r = target.getBoundingClientRect();
    const top = Math.max(4, r.top - 5);
    const left = Math.max(4, r.left - 5);
    const box = { top, left, width: Math.min(vw - 4, r.right + 5) - left, height: Math.min(vh - 4, r.bottom + 5) - top };
    const clampX = (x: number) => Math.max(EDGE, Math.min(x, vw - w - EDGE));
    const clampY = (y: number) => Math.max(EDGE, Math.min(y, vh - h - EDGE));
    const right = box.left + box.width;
    const bottom = box.top + box.height;
    setHole(box);
    if (bottom + GAP + h + EDGE <= vh) setPlace({ top: bottom + GAP, left: clampX(box.left + box.width / 2 - w / 2) });
    else if (box.top - GAP - h >= EDGE) setPlace({ top: box.top - GAP - h, left: clampX(box.left + box.width / 2 - w / 2) });
    else setPlace({ top: clampY(box.top + 80), left: clampX(right + GAP) });
  }, [step]);

  useLayoutEffect(() => {
    findTarget(step.target)?.scrollIntoView({ block: 'center', behavior: 'instant' });
    measure();
    card.current?.focus({ preventScroll: true });
  }, [step, measure]);

  // La lista puede terminar de cargar con el recorrido abierto.
  useEffect(() => {
    const watcher = new ResizeObserver(measure);
    watcher.observe(document.body);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => {
      watcher.disconnect();
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [measure]);

  // Los avisos de instalar y de opinar esperan a que termine.
  useEffect(() => {
    const tell = (isOpen: boolean) => window.dispatchEvent(new CustomEvent('gmetrics-tour-status', { detail: { isOpen } }));
    tell(true);
    return () => { tell(false); window.scrollTo(0, 0); };
  }, []);

  const next = useCallback(() => (last ? onClose() : setIndex(index + 1)), [last, index, onClose]);
  const back = useCallback(() => setIndex((i) => Math.max(0, i - 1)), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight') next();
      else if (e.key === 'ArrowLeft') back();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [next, back, onClose]);

  const pc = window.innerWidth >= 1024;
  return (
    <div className={`gx gx-tour${hole ? '' : ' plain'}`} data-tour-active="true">
      {hole && <div className="hole" style={hole} />}
      <div className="card" ref={card} role="dialog" aria-modal="true" aria-labelledby="tour-title" tabIndex={-1}
        style={place ? { top: place.top, left: place.left } : { visibility: 'hidden' }}>
        <div className="top">
          <span>{index + 1} de {STEPS.length}</span>
          <button type="button" onClick={onClose}>Saltar</button>
        </div>
        <h2 id="tour-title">{step.title}</h2>
        <p>{pc && step.textPc ? step.textPc : step.text}</p>
        <div className="acts">
          {index > 0 && <button type="button" className="gx-btn alt" onClick={back}>Atrás</button>}
          <button type="button" className="gx-btn" onClick={next}>{last ? 'Listo' : 'Siguiente'}</button>
        </div>
      </div>
    </div>
  );
};
