import React, { useEffect, useId, useRef } from 'react';

const X = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>;

interface Props<T extends string> {
  title: string;
  note?: string;
  onClose: () => void;
  /** sm: avisos cortos; md: lectura; lg: el panel privado. */
  size?: 'sm' | 'md' | 'lg';
  tabs?: { id: T; label: string }[];
  tab?: T;
  onTab?: (tab: T) => void;
  className?: string;
  children: React.ReactNode;
}

/** Ventana común de la app. Se cierra con la X, tocando fuera, con Escape o con «atrás» en el teléfono. */
export function Window<T extends string>({ title, note, onClose, size = 'md', tabs, tab, onTab, className = '', children }: Props<T>) {
  const root = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const titleId = useId();

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    root.current?.querySelector<HTMLElement>('.box')?.focus();
    let popped = false;
    window.history.pushState({ gmWindow: titleId }, '');
    const onPop = (e: PopStateEvent) => {
      if (e.state?.gmWindow === titleId || e.state?.gmDetail) return; // se cerró algo que estaba encima
      popped = true;
      close.current();
    };
    const onKey = (e: KeyboardEvent) => {
      const open = document.querySelectorAll('.gx-win, .gx-full');
      if (e.key === 'Escape' && open[open.length - 1] === root.current) close.current();
    };
    window.addEventListener('popstate', onPop);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('popstate', onPop);
      window.removeEventListener('keydown', onKey);
      if (!popped && window.history.state?.gmWindow === titleId) window.history.back();
      before?.focus?.({ preventScroll: true });
    };
  }, [titleId]);

  useEffect(() => { body.current?.scrollTo(0, 0); }, [tab]);

  return (
    <div ref={root} className={`gx gx-win ${size} ${className}`} role="dialog" aria-modal="true" aria-labelledby={titleId}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="box" tabIndex={-1}>
        <header>
          <div>
            <h2 id={titleId}>{title}</h2>
            {note && <p>{note}</p>}
          </div>
          <button type="button" aria-label="Cerrar" onClick={onClose}><X /></button>
        </header>
        {tabs && (
          <div className="gx-tabs" role="group" aria-label={title}>
            {tabs.map((t) => (
              <button type="button" key={t.id} aria-pressed={t.id === tab}
                onClick={(e) => { onTab?.(t.id); e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'center' }); }}>{t.label}</button>
            ))}
          </div>
        )}
        <div className="body" ref={body}>{children}</div>
      </div>
    </div>
  );
}
