import React from 'react';

const Line: React.FC<{ name: string; value: React.ReactNode; bad?: boolean }> = ({ name, value, bad }) => (
  <p className="line"><span>{name}</span><b className={bad ? 'bad' : ''}>{value}</b></p>
);

/** Qué está pasando ahora en el servidor. */
export const AdminMonitorTab: React.FC<{ telemetry: any | null; isLoading: boolean; onRefresh: () => void }> = ({ telemetry: t, isLoading, onRefresh }) => {
  if (!t) return <p className="gx-blank">{isLoading ? 'Consultando el servidor…' : 'El servidor no respondió.'}</p>;
  const online: any[] = Array.isArray(t.onlineUsers) ? t.onlineUsers : [];
  const peak = t.peakOnlineUsers ?? t.onlineNowCount ?? online.length;
  return (
    <div className="gx-status">
      <section className="gx-box">
        <h3>Conectados ahora: {t.onlineNowCount ?? online.length}</h3>
        {online.map((o, i) => <Line key={o.deviceId || i} name={o.displayName || o.username || 'Sin nombre'} value={o.deviceName || 'Navegador'} />)}
        <Line name="Máximo al mismo tiempo" value={`${peak}${t.peakOnlineAt ? ` (${new Date(t.peakOnlineAt).toLocaleDateString('es-CO', { day: 'numeric', month: 'short' })})` : ''}`} />
      </section>
      <section className="gx-box">
        <h3>Servicios</h3>
        <Line name="Base de datos de cuentas" value={t.supabasePersistence ? 'Conectada' : 'Sin conexión'} bad={!t.supabasePersistence} />
        <Line name="Datos de apoyo de fútbol" value={t.footballData ? 'Con clave' : 'Falta la clave'} bad={!t.footballData} />
        <Line name="Cuotas de casas de Europa" value={t.oddsApi ? 'Con clave' : 'Falta la clave'} bad={!t.oddsApi} />
        {t.cacheHitRatePct != null && <Line name="Respuestas sin gastar consultas" value={`${t.cacheHitRatePct}%`} />}
      </section>
      <button type="button" className="gx-btn alt" disabled={isLoading} onClick={onRefresh}>{isLoading ? 'Actualizando…' : 'Actualizar'}</button>
    </div>
  );
};
