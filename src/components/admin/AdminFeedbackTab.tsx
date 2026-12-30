import React, { useCallback, useEffect, useState } from 'react';
import { adminRequest, type AdminHeaders } from './adminApi';

interface Opinion { id: string; u: string; n: string; r: number; c: string; m: string; t: number }

/** Algunas opiniones viejas guardaron la cuenta entera como texto en vez del nombre. */
const nameOf = ({ u, n }: Opinion): string => {
  for (const raw of [n, u]) {
    const text = String(raw || '').trim();
    if (!text || text.toLowerCase() === 'usuario') continue;
    if (!text.startsWith('{')) return text;
    try {
      const user = JSON.parse(text);
      const name = user.displayName || user.name || user.username || user.email;
      if (name) return name;
    } catch {
      // texto cortado: se prueba el siguiente
    }
  }
  return 'Sin nombre';
};

/** Opiniones que envían las personas desde la app. */
export const AdminFeedbackTab: React.FC<{ headers: AdminHeaders }> = ({ headers }) => {
  const [items, setItems] = useState<Opinion[] | null>(null);
  const [stars, setStars] = useState(0);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState('');

  const send = useCallback(async (method: 'GET' | 'DELETE', body?: object) => {
    setError('');
    setConfirm('');
    const res = await adminRequest<{ items?: Opinion[] }>(headers, '/api/admin/feedback', body, method);
    if (res.ok) setItems(res.data.items || []);
    else setError(`No se pudo ${method === 'GET' ? 'cargar' : 'eliminar'}. ${'error' in res ? res.error : ''}`);
  }, [headers]);
  useEffect(() => void send('GET'), [send]);

  const count = (n: number) => (items || []).filter((i) => Number(i.r) === n).length;
  const total = items?.length || 0;
  const average = total ? items!.reduce((sum, i) => sum + Number(i.r), 0) / total : 0;
  const shown = (items || []).filter((i) => !stars || Number(i.r) === stars);

  return (
    <div className="gx-opin">
      {error && <p className="gx-msg bad" role="alert">{error}</p>}
      {!items ? !error && <p className="gx-blank">Cargando las opiniones…</p> : !total ? (
        <p className="gx-blank">Todavía no hay opiniones. Aquí vas a ver las que envíen desde la app.</p>
      ) : (
        <>
          <p className="big"><b className="gx-d">{average.toLocaleString('es-CO', { maximumFractionDigits: 1 })} de 5</b> en {total} {total === 1 ? 'opinión' : 'opiniones'}</p>
          <div className="gx-chips" role="group" aria-label="Calificación">
            <button type="button" aria-pressed={!stars} onClick={() => setStars(0)}>Todas</button>
            {[5, 4, 3, 2, 1].map((n) => <button type="button" key={n} aria-pressed={stars === n} disabled={!count(n)} onClick={() => setStars(n)}>{n} ★ <b>{count(n)}</b></button>)}
          </div>
          {shown.map((i) => (
            <article className="gx-box" key={i.id}>
              <p className="top"><b>{nameOf(i)}</b><span aria-label={`${i.r} de 5`}>{'★'.repeat(i.r)}<i>{'★'.repeat(Math.max(0, 5 - i.r))}</i></span></p>
              {i.m && <p>{i.m}</p>}
              <p className="low">
                <small>{i.c} · {new Date(i.t).toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric' })}</small>
                {confirm === i.id
                  ? <span><button type="button" className="gx-link" onClick={() => setConfirm('')}>Cancelar</button><button type="button" className="gx-link del" onClick={() => send('DELETE', { id: i.id })}>Sí, eliminar</button></span>
                  : <button type="button" className="gx-link" onClick={() => setConfirm(i.id)}>Eliminar</button>}
              </p>
            </article>
          ))}
          {confirm === 'all' ? (
            <div className="sure" role="alert">
              <p>¿Eliminar las {total} opiniones? No se puede deshacer.</p>
              <button type="button" className="gx-btn alt" onClick={() => setConfirm('')}>Cancelar</button>
              <button type="button" className="gx-btn del" onClick={() => send('DELETE', { clearAll: true })}>Eliminar todas</button>
            </div>
          ) : <button type="button" className="gx-link del" onClick={() => setConfirm('all')}>Eliminar todas las opiniones</button>}
        </>
      )}
    </div>
  );
};
