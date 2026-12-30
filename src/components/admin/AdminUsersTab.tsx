import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { SupabaseUserItem } from '../AdminLicenseModal';
import { adminRequest, type AdminHeaders } from './adminApi';

const DAY = 24 * 60 * 60 * 1000;
const PAGE = 50;
const ONLINE_MS = 3 * 60 * 1000;
/** Días sin entrar desde los que se avisa que la cuenta se va a borrar sola (a los 30). */
const WARN_DAYS = 20;
const ENDING_DAYS = 3;
const PERIODS: [days: number, label: string][] = [
  [1, '1 día'], [3, '3 días'], [7, '7 días'], [15, '15 días'], [30, '30 días'], [60, '60 días'], [90, '90 días'], [365, '1 año'], [0, 'Sin vencimiento']
];

type Filter = 'ALL' | 'ONLINE' | 'ENDING' | 'LEAVING' | 'ACTIVE' | 'PENDING' | 'SUSPENDED' | 'EXPIRED';
type State = Extract<Filter, 'ACTIVE' | 'PENDING' | 'SUSPENDED' | 'EXPIRED'>;
type Notice = { ok: boolean; text: string };

const days = (n: number) => `${n} ${n === 1 ? 'día' : 'días'}`;
const stateOf = (u: SupabaseUserItem): State => {
  if (u.status === 'pending') return 'PENDING';
  if (u.status === 'suspended') return 'SUSPENDED';
  return u.status === 'expired' || u.isExpired || (u.expiresAt && u.expiresAt < Date.now()) ? 'EXPIRED' : 'ACTIVE';
};

const stateText = (u: SupabaseUserItem): string => {
  const state = stateOf(u);
  if (state === 'PENDING') return 'Pendiente';
  if (state === 'SUSPENDED') return 'En pausa';
  if (state === 'EXPIRED') return 'Vencido';
  if (!u.expiresAt) return 'Sin vencimiento';
  const left = Math.max(1, Math.ceil((u.expiresAt - Date.now()) / DAY));
  return left === 1 ? 'Queda 1 día' : `Quedan ${left} días`;
};

const lastSeen = (u: SupabaseUserItem): { text: string; warn: boolean } => {
  const time = Number(u.lastActiveAt || u.createdAt || 0);
  if (!time) return { text: 'Sin registro de ingreso', warn: false };
  const gone = Math.floor((Date.now() - time) / DAY);
  const hours = Math.floor((Date.now() - time) / 36e5);
  const ago = gone >= 1 ? `hace ${days(gone)}` : hours >= 1 ? `hace ${hours} h` : 'hace menos de 1 h';
  return { text: u.lastActiveAt ? `Entró ${ago}` : `Se registró ${ago}`, warn: gone >= WARN_DAYS };
};

const downloadList = (users: SupabaseUserItem[]) => {
  const date = (t?: number | null) => (t ? new Date(t).toLocaleString('es-CO') : '');
  // Un nombre que empiece por = + - @ no debe ejecutarse como fórmula en Excel.
  const cell = (v: unknown) => `"${String(v ?? '').replace(/^(?=[=+\-@\t\r])/, "'").replace(/"/g, '""')}"`;
  const rows = [
    ['Usuario', 'Nombre', 'Correo', 'Tipo', 'Estado', 'Creado', 'Vence', 'Dispositivo', 'WhatsApp', 'Último ingreso'],
    ...users.map((u) => [
      u.username, u.displayName, u.email, u.role === 'admin' ? 'Administración' : 'Cliente', stateText(u), date(u.createdAt),
      date(u.expiresAt) || 'Sin vencimiento', u.boundDeviceName || u.boundDeviceId || 'Libre', u.whatsappNumber, date(u.lastActiveAt)
    ])
  ];
  const url = URL.createObjectURL(new Blob(['\uFEFF' + rows.map((r) => r.map(cell).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8;' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `Usuarios_G_METRICS_${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
  URL.revokeObjectURL(url);
};

const PeriodSelect: React.FC<{ value: number; onChange: (n: number) => void }> = ({ value, onChange }) => (
  <select className="gx-in" value={value} onChange={(e) => onChange(Number(e.target.value))} aria-label="Tiempo de acceso">
    {PERIODS.map(([n, label]) => <option key={n} value={n}>{label}</option>)}
  </select>
);

type Order = 'seen' | 'new' | 'end' | 'name';
const ORDERS: [Order, string][] = [['seen', 'Último ingreso'], ['new', 'Más nuevos'], ['end', 'Vencen primero'], ['name', 'Nombre, A a Z']];
const FILTERS: [Filter, string][] = [
  ['ALL', 'Todas'], ['ONLINE', 'En línea'], ['ENDING', `Vencen en ${ENDING_DAYS} días o menos`], ['LEAVING', 'Se eliminan pronto'],
  ['ACTIVE', 'Activas'], ['PENDING', 'Pendientes'], ['EXPIRED', 'Vencidas'], ['SUSPENDED', 'En pausa']
];

const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const nameOf = (u: SupabaseUserItem) => u.displayName || u.username;

const compare: Record<Order, (a: SupabaseUserItem, b: SupabaseUserItem) => number> = {
  seen: (a, b) => (b.lastActiveAt || 0) - (a.lastActiveAt || 0),
  new: (a, b) => (b.createdAt || 0) - (a.createdAt || 0),
  end: (a, b) => (a.expiresAt || Infinity) - (b.expiresAt || Infinity) || 0,
  name: (a, b) => nameOf(a).localeCompare(nameOf(b), 'es')
};

type Act = (path: string, body: object, done: string) => Promise<boolean>;

/** Ficha de una cuenta con todo lo que se puede hacer. */
const UserCard: React.FC<{ user: SupabaseUserItem; online: boolean; busy: boolean; notice: Notice | null; onClose: () => void; act: Act }> = ({ user: u, online, busy, notice, onClose, act }) => {
  const [period, setPeriod] = useState(30);
  const [confirm, setConfirm] = useState(false);
  const state = stateOf(u);
  const seen = lastSeen(u);
  const who = { userId: u.id, username: u.username };
  const name = nameOf(u);
  const canAdd = state === 'ACTIVE' && period > 0 && Boolean(u.expiresAt);
  const date = (t?: number | null) => (t ? new Date(t).toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
  const renew = (mode: 'SET' | 'ADD') => act('renew', { ...who, addDays: period, mode },
    period === 0 ? `${name} queda sin vencimiento.` : mode === 'ADD' ? `Sumaste ${days(period)} a ${name}.` : `${name} tiene ${days(period)} desde hoy.`);
  const facts: [string, React.ReactNode][] = [
    ['Usuario', u.username], ['Correo', u.email], ['Estado', stateText(u)], ['Vence', date(u.expiresAt)],
    ['Último ingreso', online ? 'En línea ahora' : seen.text], ['Se registró', date(u.createdAt)],
    ['Dispositivo', u.boundDeviceId ? u.boundDeviceName || 'Registrado' : 'Ninguno'], ['WhatsApp', u.whatsappNumber], ['Nota', u.notes]
  ];

  return (
    <section className="card" aria-label={`Cuenta de ${name}`}>
      <button type="button" className="gx-link back" onClick={onClose}>← Volver a la lista</button>
      <h3>{name}</h3>
      {notice && <p className={`gx-msg${notice.ok ? '' : ' bad'}`} role="status">{notice.text}</p>}
      <dl>{facts.filter(([, value]) => value).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      {u.role === 'admin' ? <p>Esta cuenta administra la app. No se puede pausar ni eliminar desde aquí.</p> : (
        <>
          <h4>Tiempo de acceso</h4>
          <div className="time">
            <PeriodSelect value={period} onChange={setPeriod} />
            {canAdd && <button type="button" className="gx-btn" disabled={busy} onClick={() => renew('ADD')}>Sumar</button>}
            <button type="button" className={`gx-btn${canAdd ? ' alt' : ''}`} disabled={busy} onClick={() => renew('SET')}>{state === 'ACTIVE' ? 'Contar desde hoy' : 'Activar'}</button>
          </div>
          <div className="more">
            {state !== 'PENDING' && (
              <button type="button" className="gx-link" disabled={busy} onClick={() => act('toggle-status', { ...who, status: state === 'SUSPENDED' ? 'active' : 'suspended' }, state === 'SUSPENDED' ? `${name} puede entrar otra vez.` : `${name} queda en pausa y no puede entrar.`)}>
                {state === 'SUSPENDED' ? 'Quitar la pausa' : 'Pausar'}
              </button>
            )}
            {u.boundDeviceId && <button type="button" className="gx-link" disabled={busy} onClick={() => act('reset-device', who, `${name} ya puede entrar desde otro dispositivo.`)}>Permitir otro dispositivo</button>}
            {u.whatsappNumber && <a className="gx-link" href={`https://wa.me/${u.whatsappNumber.replace(/\D/g, '')}`} target="_blank" rel="noopener noreferrer">Escribir por WhatsApp</a>}
            {!confirm && <button type="button" className="gx-link del" disabled={busy} onClick={() => setConfirm(true)}>Eliminar</button>}
          </div>
          {confirm && (
            <div className="sure" role="alert">
              <p>¿Eliminar a {name}? No se puede deshacer.</p>
              <button type="button" className="gx-btn alt" onClick={() => setConfirm(false)}>Cancelar</button>
              <button type="button" className="gx-btn del" disabled={busy} onClick={() => act('delete', who, `Eliminaste a ${name}.`)}>Eliminar</button>
            </div>
          )}
        </>
      )}
    </section>
  );
};

/** Cuentas de la app. Pensada para miles: buscar, filtrar, ordenar y pasar de página. */
export const AdminUsersTab: React.FC<{
  users: SupabaseUserItem[]; isLoading: boolean; loadError: string; telemetry: any | null; onRefresh: () => Promise<void>; headers: AdminHeaders;
}> = ({ users, isLoading, loadError, telemetry, onRefresh, headers }) => {
  const [filter, setFilter] = useState<Filter>('ALL');
  const [order, setOrder] = useState<Order>('seen');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [openId, setOpenId] = useState<string | null>(null);
  const [showCode, setShowCode] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);
  const [period, setPeriod] = useState(30);
  const [code, setCode] = useState('');
  const [copied, setCopied] = useState(false);
  const top = useRef<HTMLDivElement>(null);
  const scroll = useRef(0);

  const isOnline = useMemo(() => {
    const live: any[] = Array.isArray(telemetry?.onlineUsers) ? telemetry.onlineUsers : [];
    const names = new Set(live.map((o) => String(o.username || '').toLowerCase()).filter(Boolean));
    const devices = new Set(live.map((o) => o.deviceId).filter(Boolean));
    return (u: SupabaseUserItem) =>
      Boolean(u.lastActiveAt && Date.now() - u.lastActiveAt < ONLINE_MS) || names.has(u.username) || Boolean(u.boundDeviceId && devices.has(u.boundDeviceId));
  }, [telemetry]);

  /** Cada cuenta queda en uno o varios grupos; se calcula una sola vez para toda la lista. */
  const groups = useMemo(() => {
    const map = new Map<Filter, SupabaseUserItem[]>(FILTERS.map(([id]) => [id, []]));
    for (const u of users) {
      const state = stateOf(u);
      map.get('ALL')!.push(u);
      map.get(state)!.push(u);
      if (isOnline(u)) map.get('ONLINE')!.push(u);
      if (state === 'ACTIVE' && u.expiresAt && u.expiresAt - Date.now() <= ENDING_DAYS * DAY) map.get('ENDING')!.push(u);
      if (u.role !== 'admin' && lastSeen(u).warn) map.get('LEAVING')!.push(u);
    }
    return map;
  }, [users, isOnline]);

  const index = useMemo(() => new Map(users.map((u) => [u.id, plain(`${u.displayName || ''} ${u.username} ${u.email || ''} ${u.whatsappNumber || ''} ${u.notes || ''}`)])), [users]);
  const found = useMemo(() => {
    const words = plain(search).split(/\s+/).filter(Boolean);
    return groups.get(filter)!.filter((u) => words.every((w) => index.get(u.id)!.includes(w))).sort(compare[order]);
  }, [groups, index, filter, search, order]);

  const pages = Math.max(1, Math.ceil(found.length / PAGE));
  const current = Math.min(page, pages - 1);
  const rows = found.slice(current * PAGE, (current + 1) * PAGE);
  const open = users.find((u) => u.id === openId);

  // En el teléfono la ficha reemplaza la lista: al volver, la lista queda donde estaba.
  const scroller = () => top.current?.closest('.body');
  const isOpen = Boolean(open);
  useLayoutEffect(() => {
    if (window.innerWidth < 900) scroller()?.scrollTo(0, isOpen ? 0 : scroll.current);
  }, [isOpen]);

  const goTo = (n: number) => {
    setPage(n);
    top.current?.scrollIntoView({ block: 'start' });
  };
  const choose = (id: string | null) => {
    if (id && !openId) scroll.current = scroller()?.scrollTop || 0;
    setOpenId(id);
    setNotice(null);
  };

  const act: Act = async (path, body, done) => {
    setBusy(true);
    setNotice(null);
    const res = await adminRequest(headers, `/api/admin/users/${path}`, body);
    setNotice(res.ok ? { ok: true, text: done } : { ok: false, text: `No se hizo el cambio. ${'error' in res ? res.error : ''}` });
    if (res.ok) await onRefresh();
    setBusy(false);
    return res.ok;
  };

  const createCode = async () => {
    setBusy(true);
    setNotice(null);
    const res = await adminRequest(headers, '/api/admin/codes/generate', { days: period });
    if (res.ok && res.data.code) { setCode(res.data.code); setCopied(false); }
    else setNotice({ ok: false, text: `No se pudo crear el código. ${'error' in res ? res.error : ''}` });
    setBusy(false);
  };

  return (
    <div className={`gx-users${open ? ' has-open' : ''}`}>
      <div className="main">
        <div className="tools">
          <button type="button" className="gx-link" aria-expanded={showCode} onClick={() => setShowCode(!showCode)}>Crear código</button>
          <button type="button" className="gx-link" disabled={!found.length} onClick={() => downloadList(found)}>Descargar esta lista</button>
          <button type="button" className="gx-link" disabled={isLoading} onClick={() => void onRefresh()}>{isLoading ? 'Actualizando…' : 'Actualizar'}</button>
        </div>
        {showCode && (
          <section className="gx-box">
            <h3>Código de acceso</h3>
            <p>Sirve una sola vez. Envíalo a quien ya pagó.</p>
            <div className="time">
              <select className="gx-in" value={period} onChange={(e) => setPeriod(Number(e.target.value))} aria-label="Tiempo de acceso">
                {PERIODS.filter(([n]) => n >= 7 && n <= 90).map(([n, label]) => <option key={n} value={n}>{label}</option>)}
              </select>
              <button type="button" className="gx-btn" disabled={busy} onClick={createCode}>Crear</button>
            </div>
            {code && (
              <p className="code"><b>{code}</b>
                <button type="button" className="gx-link" onClick={() => navigator.clipboard.writeText(code).then(() => setCopied(true), () => setCopied(false))}>{copied ? 'Copiado' : 'Copiar'}</button>
              </p>
            )}
          </section>
        )}
        {loadError && <p className="gx-msg bad" role="alert">{loadError}</p>}
        {notice && !open && <p className={`gx-msg${notice.ok ? '' : ' bad'}`} role="status">{notice.text}</p>}

        <div ref={top} />
        <div className="find">
          <input className="gx-in" type="search" value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); }} placeholder="Nombre, correo o WhatsApp" aria-label="Buscar una cuenta" />
          <label><span>Mostrar</span>
            <select className="gx-in" value={filter} onChange={(e) => { setFilter(e.target.value as Filter); setPage(0); }}>
              {FILTERS.map(([id, label]) => <option key={id} value={id}>{label} ({groups.get(id)!.length})</option>)}
            </select>
          </label>
          <label><span>Ordenar por</span>
            <select className="gx-in" value={order} onChange={(e) => { setOrder(e.target.value as Order); setPage(0); }}>
              {ORDERS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
        </div>

        {!found.length ? (
          <div className="gx-blank">
            <p>{isLoading ? 'Cargando las cuentas…' : users.length ? 'Ninguna cuenta coincide.' : 'No hay cuentas para mostrar.'}</p>
            {users.length > 0 && <button type="button" className="gx-btn alt" onClick={() => { setSearch(''); setFilter('ALL'); }}>Ver todas</button>}
          </div>
        ) : (
          <>
            <ul className="gx-lg">
              {rows.map((u) => {
                const online = isOnline(u);
                const seen = lastSeen(u);
                return (
                  <li key={u.id}>
                    <button type="button" aria-current={u.id === openId || undefined} onClick={() => choose(u.id)}>
                      <b>{nameOf(u)}</b>
                      <small className="mail">{u.email || u.username}</small>
                      <span className={`st ${stateOf(u).toLowerCase()}`}>{stateText(u)}</span>
                      <small className={`seen${online ? ' on' : seen.warn ? ' warn' : ''}`}>{online ? 'En línea' : seen.text}</small>
                    </button>
                  </li>
                );
              })}
            </ul>
            <div className="pages">
              <span>{(current * PAGE + 1).toLocaleString('es-CO')} a {(current * PAGE + rows.length).toLocaleString('es-CO')} de {found.length.toLocaleString('es-CO')}</span>
              {pages > 1 && (
                <>
                  <button type="button" className="gx-btn alt" disabled={!current} onClick={() => goTo(current - 1)}>Anterior</button>
                  <select className="gx-in" value={current} onChange={(e) => goTo(Number(e.target.value))} aria-label="Página">
                    {Array.from({ length: pages }, (_, i) => <option key={i} value={i}>Página {i + 1}</option>)}
                  </select>
                  <button type="button" className="gx-btn alt" disabled={current >= pages - 1} onClick={() => goTo(current + 1)}>Siguiente</button>
                </>
              )}
            </div>
          </>
        )}
        <p className="foot">Las cuentas que pasan más de 30 días sin entrar se eliminan solas.</p>
      </div>
      {open && <UserCard key={open.id} user={open} online={isOnline(open)} busy={busy} notice={notice} onClose={() => choose(null)} act={act} />}
    </div>
  );
};
