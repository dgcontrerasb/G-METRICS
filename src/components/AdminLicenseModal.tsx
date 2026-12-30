import React, { useState, useEffect, useCallback } from 'react';
import { Window } from './Window';
import { adminRequest } from './admin/adminApi';
import { AdminMonitorTab } from './admin/AdminMonitorTab';
import { AdminAuditTab } from './admin/AdminAuditTab';
import { AdminFeedbackTab } from './admin/AdminFeedbackTab';
import { AdminUsersTab } from './admin/AdminUsersTab';
import { AdminSecurityTab } from './admin/AdminSecurityTab';
import { AdminBacktestingTab } from './admin/AdminBacktestingTab';
import { AdminTodayTab } from './admin/AdminTodayTab';

type AdminTab = 'TODAY' | 'USERS' | 'AUDIT' | 'BACKTESTING' | 'FEEDBACK' | 'MONITOR' | 'CONFIG';

const TABS: { id: AdminTab; label: string }[] = [
  { id: 'TODAY', label: '¿Qué hago hoy?' },
  { id: 'USERS', label: 'Usuarios' },
  { id: 'AUDIT', label: 'Aciertos' },
  { id: 'BACKTESTING', label: '¿Funciona?' },
  { id: 'FEEDBACK', label: 'Opiniones' },
  { id: 'MONITOR', label: 'Servidor' },
  { id: 'CONFIG', label: 'Ajustes' }
];

export interface SupabaseUserItem {
  id: string;
  username: string;
  displayName?: string;
  email?: string;
  role: 'admin' | 'client';
  status: 'active' | 'pending' | 'suspended' | 'expired' | 'deleted';
  planType: string;
  planLabel: string;
  createdAt: number;
  expiresAt: number | null;
  boundDeviceId?: string | null;
  boundDeviceName?: string | null;
  boundDeviceUpdatedAt?: string | null;
  lastActiveAt?: number | null;
  whatsappNumber?: string | null;
  notes?: string | null;
  daysRemaining?: number | null;
  isExpired?: boolean;
}

/** Panel privado de quien administra la app. */
export const AdminLicenseModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const isCurrentGoogleUserAdmin = useCallback((): boolean => {
    try {
      const raw = localStorage.getItem('sportstats_auth_user');
      if (raw) {
        const u = JSON.parse(raw);
        if (u?.role === 'admin') return true;
      }
    } catch {
      // ignore
    }
    return localStorage.getItem('sportstats_admin_remember') === 'true';
  }, []);

  const [isAdminAuthenticated, setIsAdminAuthenticated] = useState(() => isCurrentGoogleUserAdmin());

  const [activeTab, setActiveTab] = useState<AdminTab>('USERS');

  // Server Telemetry & Diagnostic Monitor State
  const [serverTelemetry, setServerTelemetry] = useState<any | null>(null);
  const [isLoadingTelemetry, setIsLoadingTelemetry] = useState(false);

  // Supabase User Management State
  const [appUsersList, setAppUsersList] = useState<SupabaseUserItem[]>([]);
  const [isLoadingUsers, setIsLoadingUsers] = useState(true);
  const [usersError, setUsersError] = useState('');

  // Config
  const [adminWhatsApp, setAdminWhatsApp] = useState('573213902708');
  const [freeAccessMode, setFreeAccessMode] = useState<boolean>(true);

  const buildAdminHeaders = useCallback(
    (_pin?: string, includeJson = false, idempotent = false): Record<string, string> => {
      const headers: Record<string, string> = {};
      if (includeJson) {
        headers['Content-Type'] = 'application/json';
      }
      const jwt = sessionStorage.getItem('sportstats_session_jwt') || localStorage.getItem('sportstats_session_jwt');
      if (jwt) {
        headers['Authorization'] = `Bearer ${jwt}`;
      }
      if (idempotent) {
        headers['Idempotency-Key'] = `adm-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      }
      return headers;
    },
    []
  );

  const loadConfig = useCallback(async () => {
    try {
      const res = await fetch('/api/license/config', {
        headers: buildAdminHeaders()
      });
      const data = await res.json();
      if (data.success) {
        if (data.adminWhatsApp) setAdminWhatsApp(data.adminWhatsApp);
        if (typeof data.freeAccessMode === 'boolean') setFreeAccessMode(data.freeAccessMode);
        if (data.isAdminSession) {
          setIsAdminAuthenticated(true);
        }
      }
    } catch {
      // fallback
    }
  }, [buildAdminHeaders]);

  const loadServerTelemetry = useCallback(async () => {
    setIsLoadingTelemetry(true);
    try {
      const res = await fetch('/api/admin/telemetry', {
        headers: buildAdminHeaders()
      });
      const data = await res.json();
      if (data && (data.status === 'ok' || data.onlineNowCount !== undefined)) {
        setServerTelemetry(data);
      }
    } catch {
      // ignore network error
    } finally {
      setIsLoadingTelemetry(false);
    }
  }, [buildAdminHeaders]);

  const loadAppUsers = useCallback(async () => {
    setIsLoadingUsers(true);
    const res = await adminRequest<{ users?: SupabaseUserItem[] }>(buildAdminHeaders, '/api/admin/users/list', undefined, 'GET');
    if (res.ok && Array.isArray(res.data.users)) {
      setUsersError('');
      setAppUsersList(
        res.data.users
          .filter((u) => u?.username && u.status !== 'deleted' && u.planType !== 'DELETED' && u.notes !== '[DELETED]')
          .map((u) => ({ ...u, username: String(u.username).toLowerCase().trim() }))
          .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
      );
    } else {
      setUsersError(`No se pudieron cargar las cuentas. ${'error' in res ? res.error : ''}`);
    }
    setIsLoadingUsers(false);
  }, [buildAdminHeaders]);

  useEffect(() => {
    // Listas viejas guardadas en el navegador: escondían cuentas que habían vuelto a registrarse.
    localStorage.removeItem('sportstats_deleted_usernames');
    localStorage.removeItem('sportstats_local_users_cache');
    void loadConfig();
    if (!isCurrentGoogleUserAdmin()) return;
    void loadServerTelemetry();
    void loadAppUsers();
    const interval = setInterval(loadServerTelemetry, 15000);
    return () => clearInterval(interval);
  }, [isCurrentGoogleUserAdmin, loadConfig, loadAppUsers, loadServerTelemetry]);

  const openTab = (tab: AdminTab) => {
    setActiveTab(tab);
    if (tab === 'MONITOR') void loadServerTelemetry();
  };

  if (!isAdminAuthenticated) {
    return (
      <Window title="Panel privado" onClose={onClose} size="sm">
        <p>Solo se abre con la cuenta de Google de quien administra la app.</p>
      </Window>
    );
  }

  return (
    <Window title="Panel privado" onClose={onClose} size="lg" tabs={TABS} tab={activeTab} onTab={openTab} className="gx-admin">
      {activeTab === 'TODAY' && <AdminTodayTab buildAdminHeaders={buildAdminHeaders} />}
      {activeTab === 'USERS' && (
        <AdminUsersTab users={appUsersList} isLoading={isLoadingUsers} loadError={usersError} telemetry={serverTelemetry} onRefresh={loadAppUsers} headers={buildAdminHeaders} />
      )}
      {activeTab === 'AUDIT' && <AdminAuditTab />}
      {activeTab === 'BACKTESTING' && <AdminBacktestingTab buildAdminHeaders={buildAdminHeaders} />}
      {activeTab === 'FEEDBACK' && <AdminFeedbackTab headers={buildAdminHeaders} />}
      {activeTab === 'MONITOR' && <AdminMonitorTab telemetry={serverTelemetry} isLoading={isLoadingTelemetry} onRefresh={loadServerTelemetry} />}
      {activeTab === 'CONFIG' && (
        <AdminSecurityTab whatsapp={adminWhatsApp} onWhatsapp={setAdminWhatsApp} freeAccess={freeAccessMode} onFreeAccess={setFreeAccessMode} headers={buildAdminHeaders} />
      )}
    </Window>
  );
};
