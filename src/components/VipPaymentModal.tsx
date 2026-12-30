import React, { useState } from 'react';
import { Window } from './Window';

const PHONE = '3213902708';
const METHODS: [id: string, name: string, account: string][] = [
  ['nequi', 'Nequi', PHONE],
  ['daviplata', 'Daviplata', PHONE],
  ['breb', 'Llave Bre-B', `@${PHONE}`],
  ['paypal', 'PayPal', 'dgcontrerasb@gmail.com']
];

const savedUser = (): Record<string, any> => {
  try {
    return JSON.parse(localStorage.getItem('sportstats_auth_user') || '{}') || {};
  } catch {
    return {};
  }
};

/** Pago del acceso. No aparece mientras la app esté abierta para todos. */
export const VipPaymentModal: React.FC<{ isOpen: boolean; onClose: () => void; userEmail?: string | null; onCodeRedeemed?: (expiresAt: number) => void }> = ({ isOpen, onClose, userEmail, onCodeRedeemed }) => {
  const [copied, setCopied] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  if (!isOpen || localStorage.getItem('gmetrics_free_access_mode') !== 'false') return null;

  const user = savedUser();
  const email = user.email || user.username || userEmail || '';

  const copy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(id);
      setTimeout(() => setCopied(''), 2200);
    } catch {
      setCopied('');
    }
  };

  const redeem = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch('/api/user/redeem-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: code.trim().toUpperCase(), userIdentifier: email })
      });
      const data = await res.json();
      if (!data.success) {
        setMessage({ ok: false, text: data.message || 'El código no sirve o ya se usó.' });
        return;
      }
      if (user.username || user.email) {
        localStorage.setItem('sportstats_auth_user', JSON.stringify({ ...user, expiresAt: data.newExpiresAt, isPro: true, status: 'active' }));
      }
      if (data.newExpiresAt) onCodeRedeemed?.(data.newExpiresAt);
      setMessage({ ok: true, text: 'Listo, tu acceso está activo. La app se va a recargar.' });
      setTimeout(() => window.location.reload(), 1800);
    } catch {
      setMessage({ ok: false, text: 'No hay conexión. Vuelve a intentarlo.' });
    } finally {
      setBusy(false);
    }
  };

  const whatsapp = `https://wa.me/57${PHONE}?text=${encodeURIComponent(
    `Hola, ya hice el pago de G METRICS por 30 días ($9.900 COP o 3.50 USD). Mi correo es ${email || '(escribe tu correo)'}. Adjunto el comprobante para recibir mi código.`
  )}`;

  return (
    <Window title="Activa tu acceso" note="30 días de pronósticos de fútbol y baloncesto." onClose={onClose} size="sm" className="gx-pay">
      <p className="price"><b className="gx-d">$9.900</b> COP, o 3.50 USD</p>
      <h3>1. Haz el pago</h3>
      {METHODS.map(([id, name, account]) => (
        <div className="way" key={id}>
          <img src={`/payments/${id}.png`} alt="" onError={(e) => { e.currentTarget.onerror = null; e.currentTarget.src = `/payments/${id}.svg`; }} />
          <span>{name}<b>{account}</b></span>
          <button type="button" className="gx-link" onClick={() => copy(id, account)}>{copied === id ? 'Copiado' : 'Copiar'}</button>
        </div>
      ))}
      <h3>2. Envía el comprobante</h3>
      <p>Te respondemos por WhatsApp con tu código.</p>
      <a className="gx-btn wide" href={whatsapp} target="_blank" rel="noopener noreferrer">Enviar por WhatsApp</a>
      <h3>3. Escribe tu código</h3>
      <form onSubmit={redeem}>
        <input className="gx-in" type="text" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="Tu código" aria-label="Tu código" autoComplete="off" />
        <button type="submit" className="gx-btn" disabled={busy || !code.trim()}>{busy ? 'Un momento…' : 'Activar'}</button>
      </form>
      {message && <p className={`gx-msg${message.ok ? '' : ' bad'}`} role="status">{message.text}</p>}
      <p className="small">Cada cuenta funciona en un solo dispositivo a la vez.</p>
    </Window>
  );
};
