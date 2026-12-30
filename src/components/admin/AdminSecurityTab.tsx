import React, { useState } from 'react';
import { adminRequest, type AdminHeaders } from './adminApi';

/** Quién puede entrar y el WhatsApp de contacto. */
export const AdminSecurityTab: React.FC<{
  whatsapp: string; onWhatsapp: (value: string) => void;
  freeAccess: boolean; onFreeAccess: (value: boolean) => void;
  headers: AdminHeaders;
}> = ({ whatsapp, onWhatsapp, freeAccess, onFreeAccess, headers }) => {
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);

  const save = async (body: object, done: string) => {
    setBusy(true);
    const res = await adminRequest(headers, '/api/license/config', body);
    setNotice(res.ok ? { ok: true, text: done } : { ok: false, text: `No se guardó. ${'error' in res ? res.error : ''}` });
    setBusy(false);
    setConfirm(false);
    return res.ok;
  };

  const switchAccess = async () => {
    const next = !freeAccess;
    if (await save({ freeAccessMode: next }, next ? 'Ahora cualquiera con cuenta de Google puede usar la app.' : 'Ahora solo entra quien tenga días de acceso.')) {
      localStorage.setItem('gmetrics_free_access_mode', String(next));
      onFreeAccess(next);
    }
  };

  return (
    <div className="gx-config">
      {notice && <p className={`gx-msg${notice.ok ? '' : ' bad'}`} role="status">{notice.text}</p>}
      <section className="gx-box">
        <h3>{freeAccess ? 'La app está abierta para todos' : 'La app es de pago'}</h3>
        <p>{freeAccess ? 'Cualquier persona entra gratis con su cuenta de Google.' : 'Solo entra quien tenga días de acceso. Los das desde Usuarios.'}</p>
        {confirm ? (
          <div className="sure" role="alert">
            <p>{freeAccess ? 'Quienes no tengan días de acceso dejarán de entrar. ¿Seguro?' : 'Cualquiera podrá entrar gratis. ¿Seguro?'}</p>
            <button type="button" className="gx-btn alt" onClick={() => setConfirm(false)}>Cancelar</button>
            <button type="button" className="gx-btn" disabled={busy} onClick={switchAccess}>{freeAccess ? 'Pasar a pago' : 'Abrir para todos'}</button>
          </div>
        ) : <button type="button" className="gx-btn alt" onClick={() => setConfirm(true)}>{freeAccess ? 'Pasar a pago' : 'Abrir para todos'}</button>}
      </section>
      <form className="gx-box" onSubmit={(e) => { e.preventDefault(); void save({ adminWhatsApp: whatsapp.trim() }, 'Guardaste el WhatsApp de contacto.'); }}>
        <h3>WhatsApp de contacto</h3>
        <label>Número con el 57 adelante, sin el signo +
          <input className="gx-in" type="tel" value={whatsapp} required onChange={(e) => onWhatsapp(e.target.value)} />
        </label>
        <button type="submit" className="gx-btn" disabled={busy}>Guardar</button>
      </form>
      <p className="foot">A este panel solo se entra con la cuenta de Google de quien administra.</p>
    </div>
  );
};
