import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { useTourActive } from '../hooks/useTourActive';
import { getOrCreateDeviceId } from '../services/licenseService';
import { Window } from './Window';

const SENT_KEY = 'gmetrics_feedback_sent_v1';
const DISMISSED_KEY = 'gmetrics_feedback_dismissed_session';
const PROMPT_DELAY_MS = 22000;
const MAX_COMMENT = 250;

const TOPICS = ['Los pronósticos', 'Es fácil de usar', 'Tengo una idea', 'Algo falla'];
const RATINGS = ['', 'Mala', 'Regular', 'Buena', 'Muy buena', 'Excelente'];

const read = (store: Storage, key: string): string => {
  try {
    return store.getItem(key) || '';
  } catch {
    return '';
  }
};

const currentUser = (): { username: string; displayName: string } => {
  const raw = read(localStorage, 'sportstats_auth_user');
  const savedName = read(localStorage, 'sportstats_client_name');
  let user: Record<string, any> = {};
  try {
    const parsed = JSON.parse(raw || '{}');
    user = parsed && typeof parsed === 'object' ? parsed : { username: String(parsed) };
  } catch {
    user = { username: raw };
  }
  const username = user.username || user.email || savedName || 'usuario';
  return { username, displayName: user.displayName || user.name || savedName || username };
};

/** Si el acceso es de pago, opinar suma un día. Devuelve si se sumó de verdad. */
const claimBonus = async (username: string): Promise<boolean> => {
  try {
    const res = await fetch('/api/user/feedback-bonus', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userIdentifier: username })
    });
    const data = await res.json();
    if (!data.success || !data.newExpiresAt) return false;
    const user = JSON.parse(read(localStorage, 'sportstats_auth_user') || '{}');
    localStorage.setItem('sportstats_auth_user', JSON.stringify({ ...user, expiresAt: data.newExpiresAt, feedbackBonusClaimed: true, isPro: true }));
    return true;
  } catch {
    return false;
  }
};

const Star = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9l-5.2 2.8 1-5.9L3.5 9.7l5.9-.8z" /></svg>;

/** Aviso para opinar y la ventana de opiniones. */
export const UserFeedbackWidget: React.FC<{ isOpen: boolean; onOpen: () => void; onClose: () => void }> = ({ isOpen, onOpen, onClose }) => {
  const [showPrompt, setShowPrompt] = useState(false);
  const [rating, setRating] = useState(0);
  const [topic, setTopic] = useState(TOPICS[0]);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState<'' | 'sent' | 'bonus'>('');
  const tourActive = useTourActive();
  const freeMode = read(localStorage, 'gmetrics_free_access_mode') !== 'false';

  useEffect(() => {
    if (read(localStorage, SENT_KEY) === 'true' || read(sessionStorage, DISMISSED_KEY) === 'true') return;
    const timer = setTimeout(() => setShowPrompt(true), PROMPT_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);

  const hidePrompt = () => {
    setShowPrompt(false);
    try {
      sessionStorage.setItem(DISMISSED_KEY, 'true');
    } catch {
      // sin almacenamiento volverá a salir en la próxima visita
    }
  };

  const close = () => {
    onClose();
    setSent('');
    setError('');
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rating) {
      setError('Toca las estrellas para calificar.');
      return;
    }
    setBusy(true);
    setError('');
    const user = currentUser();
    const jwt = read(localStorage, 'sportstats_session_jwt') || read(sessionStorage, 'sportstats_session_jwt');
    try {
      const res = await fetch('/api/feedback', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...(jwt ? { Authorization: `Bearer ${jwt}` } : {}) },
        body: JSON.stringify({ ...user, rating, category: topic, comment: comment.trim(), deviceId: getOrCreateDeviceId() })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        setError(data.error || 'No se pudo enviar. Vuelve a intentarlo.');
        return;
      }
      localStorage.setItem(SENT_KEY, 'true');
      setShowPrompt(false);
      setSent(!freeMode && (await claimBonus(user.username)) ? 'bonus' : 'sent');
      setComment('');
      setRating(0);
    } catch {
      setError('No hay conexión. Vuelve a intentarlo.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {showPrompt && !isOpen && !tourActive && (
        <div className="gx gx-toast low" role="status">
          <p>¿Te gusta G METRICS?<small>{freeMode ? 'Tu opinión nos ayuda a mejorar.' : 'Opina y suma un día de acceso.'}</small></p>
          <button type="button" className="gx-btn" onClick={() => { hidePrompt(); onOpen(); }}>Opinar</button>
          <button type="button" className="gx-close" aria-label="Cerrar el aviso" onClick={hidePrompt}><X /></button>
        </div>
      )}
      {isOpen && (
        <Window title="Danos tu opinión" note="Solo la lee quien administra la app." onClose={close} size="sm" className="gx-rate">
          {sent ? (
            <div role="status">
              <h3>Gracias por tu opinión</h3>
              <p>{sent === 'bonus' ? 'Sumamos un día a tu acceso.' : 'La vamos a tener en cuenta.'}</p>
              <button type="button" className="gx-btn wide" onClick={close}>Volver a los partidos</button>
            </div>
          ) : (
            <form onSubmit={submit}>
              <h3>¿Qué te parece la app?</h3>
              <div className="stars" role="group" aria-label="Calificación">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button type="button" key={n} className={n <= rating ? 'on' : ''} aria-pressed={n === rating} aria-label={`${n} de 5: ${RATINGS[n]}`} onClick={() => { setRating(n); setError(''); }}><Star /></button>
                ))}
              </div>
              <p className="word">{RATINGS[rating] || 'Toca una estrella'}</p>
              <h3>¿Sobre qué nos quieres contar?</h3>
              <div className="gx-chips" role="group" aria-label="Tema">
                {TOPICS.map((t) => <button type="button" key={t} aria-pressed={t === topic} onClick={() => setTopic(t)}>{t}</button>)}
              </div>
              <label>
                Tu comentario, si quieres
                <textarea className="gx-in" rows={3} maxLength={MAX_COMMENT} value={comment} onChange={(e) => setComment(e.target.value)} />
              </label>
              <p className="word">{comment.length} de {MAX_COMMENT} letras</p>
              {error && <p className="gx-msg bad" role="alert">{error}</p>}
              <button type="submit" className="gx-btn wide" disabled={busy}>{busy ? 'Enviando…' : 'Enviar opinión'}</button>
            </form>
          )}
        </Window>
      )}
    </>
  );
};
