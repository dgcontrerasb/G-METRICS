import { useCallback, useEffect, useRef, useState } from 'react';
import { createLicenseToken, getOrCreateDeviceId, saveActiveLicense, type LicenseValidationResult } from '../services/licenseService';
import { getBrowserSupabase, signInWithGoogleOAuth } from '../services/supabaseBrowser';

const IN_PROGRESS = 'gmetrics_oauth_in_progress';

function deviceName(): string {
  const ua = navigator.userAgent || '';
  const platform = navigator.platform || '';
  const browser = /Edg/i.test(ua) ? 'Edge' : /Chrome/i.test(ua) ? 'Chrome' : /Safari/i.test(ua) ? 'Safari' : /Firefox/i.test(ua) ? 'Firefox' : 'Navegador';
  const system = /iPhone|iPad|iPod/i.test(ua) ? 'iPhone' : /Android/i.test(ua) ? 'Android' : /Mac/i.test(platform) ? 'Mac' : /Win/i.test(platform) ? 'Windows' : platform.slice(0, 10);
  return `${system} · ${browser}`;
}

/** Con qué vuelve Google en la dirección de la página, si es que viene de allá. */
function readReturn() {
  const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const search = new URLSearchParams(window.location.search);
  const get = (key: string) => hash.get(key) || search.get(key) || '';
  return { access: get('access_token'), provider: get('provider_token'), code: search.has('code'), failed: Boolean(get('error')) };
}

/** Nombre y correo que trae el pase de Google. El servidor vuelve a comprobar el pase. */
function readIdentity(token: string): { email: string; name: string } {
  try {
    const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const data = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(part), (c) => c.charCodeAt(0))));
    const meta = data.user_metadata || {};
    return { email: data.email || meta.email || '', name: meta.full_name || meta.name || data.name || '' };
  } catch {
    return { email: '', name: '' };
  }
}

type Unlock = (result: LicenseValidationResult, key: string) => void;

/** Entrar con Google: registra a quien es nuevo e inicia sesión a quien ya tiene cuenta. */
export function useGoogleEntry(onUnlock: Unlock) {
  const [loading, setLoading] = useState(() => {
    const back = readReturn();
    return Boolean(back.access || back.provider || back.code);
  });
  const [error, setError] = useState<string | null>(null);
  const unlock = useRef(onUnlock);
  unlock.current = onUnlock;
  const busy = useRef(false);

  const enter = useCallback(async (email: string, name?: string, accessToken = '', providerToken = '') => {
    if (busy.current) return;
    busy.current = true;
    setLoading(true);
    setError(null);
    try {
      const deviceId = getOrCreateDeviceId();
      const clean = email.trim().toLowerCase();
      const res = await fetch('/api/auth/google', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: clean, displayName: (name || clean.split('@')[0]).trim(), deviceId, deviceName: deviceName(), fingerprint: deviceId, accessToken, providerToken
        })
      });
      const data = await res.json();
      if (!data.success || !data.user) {
        setError(data.message || 'No se pudo completar el acceso con Google.');
        return;
      }

      const { user } = data;
      const shownName = user.displayName || user.username;
      localStorage.setItem('sportstats_auth_user', JSON.stringify({ ...user, pin: '[PROTECTED]' }));
      localStorage.setItem('sportstats_client_name', shownName);
      if (data.sessionToken) {
        localStorage.setItem('sportstats_session_jwt', data.sessionToken);
        sessionStorage.setItem('sportstats_session_jwt', data.sessionToken);
      }
      const isAdmin = user.role === 'admin';
      if (isAdmin) localStorage.setItem('sportstats_admin_remember', 'true');
      else {
        localStorage.removeItem('sportstats_admin_saved_pin');
        localStorage.removeItem('sportstats_admin_remember');
        sessionStorage.removeItem('futbolstats_admin_pin');
      }

      const expired = !data.isPro;
      const result: LicenseValidationResult = {
        isValid: true,
        status: expired ? 'EXPIRED' : 'ACTIVE',
        message: data.message || 'Autenticación exitosa',
        isPermanent: user.expiresAt === null,
        isExpired: expired,
        expiryTimestamp: user.expiresAt,
        expiryDateFormatted: user.expiresAt ? new Date(user.expiresAt).toLocaleDateString('es-ES') : 'Permanente (Vitalicio)',
        daysRemaining: user.expiresAt ? Math.max(0, Math.ceil((user.expiresAt - Date.now()) / 86_400_000)) : null,
        targetDeviceId: deviceId,
        planLabel: user.planLabel || 'Acceso Libre Promocional',
        clientName: shownName
      };
      const { key } = createLicenseToken(deviceId, isAdmin ? 'PERMANENT' : user.planType || '30D', user.expiresAt || undefined);
      saveActiveLicense(key, result);
      unlock.current(result, key);
    } catch {
      setError('No hay conexión con el servidor. Intenta de nuevo.');
    } finally {
      busy.current = false;
      setLoading(false);
    }
  }, []);

  // Vuelta desde Google
  useEffect(() => {
    const back = readReturn();
    const waiting = sessionStorage.getItem(IN_PROGRESS) === 'true';
    const finish = () => {
      sessionStorage.removeItem(IN_PROGRESS);
      window.history.replaceState(null, '', window.location.pathname);
    };
    if (back.failed) {
      finish();
      setLoading(false);
      setError('No se completó el ingreso con Google. Intenta de nuevo.');
      return;
    }
    if (back.access || back.provider) {
      const { email, name } = readIdentity(back.access || back.provider);
      if (email) {
        finish();
        enter(email, name, back.access, back.provider);
        return;
      }
    }
    if (!back.access && !back.code && !waiting) return;

    let alive = true;
    let stop = () => {};
    // Si Google no confirma a nadie, la página vuelve a quedar lista para intentar otra vez.
    const giveUp = window.setTimeout(() => { if (alive && !busy.current) setLoading(false); }, 10_000);
    getBrowserSupabase().then((supabase) => {
      if (!supabase || !alive) return;
      type Session = Awaited<ReturnType<typeof supabase.auth.getSession>>['data']['session'];
      const use = (session: Session) => {
        if (!alive || !session?.user?.email) return;
        finish();
        const meta = session.user.user_metadata;
        enter(session.user.email, meta?.full_name || meta?.name, session.access_token, session.provider_token || undefined);
      };
      supabase.auth.getSession().then(({ data }) => use(data.session));
      const { data } = supabase.auth.onAuthStateChange((event, session) => {
        if (event === 'SIGNED_IN' || event === 'USER_UPDATED') use(session);
      });
      stop = () => data.subscription.unsubscribe();
    });
    return () => { alive = false; window.clearTimeout(giveUp); stop(); };
  }, [enter]);

  const start = useCallback(async () => {
    setError(null);
    setLoading(true);
    sessionStorage.setItem(IN_PROGRESS, 'true');
    const { error: failure } = await signInWithGoogleOAuth();
    if (failure) {
      console.warn('Google:', failure);
      sessionStorage.removeItem(IN_PROGRESS);
      setLoading(false);
      setError('No se pudo abrir Google. Intenta de nuevo.');
    }
  }, []);

  return { loading, error, start };
}
