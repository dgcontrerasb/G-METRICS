import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { MatchFixture, MatchAnalysis, ActiveSport, NBAMatchFixture, NBAAnalysis } from './types';
import { fetchUpcomingFixtures, getColombiaDateString, syncLivePulseFixtures, fetchMatchLiveTelemetry, sanitizeFixturePlayers, getLocalUpcomingCache, fetchFinishedToday } from './services/apiService';
import { calculateMatchAnalysis, clearAnalysisCacheForFixture } from './services/mathEngine';
import { fetchNBAFixtures } from './services/nbaApiService';
import { calculateNBAAnalysis } from './services/nbaEngine';
import { sealPrematchPicks } from './services/pickLedgerClient';
import type {
  ExportItem,
  NBAExportItem
} from './services/exportService';
import type { HelpTab } from './components/HelpWindow';
import { ResultsWindow } from './components/ResultsWindow';
import { AuditPickItem, resolveAuditMatchFixture } from './services/historicalAuditService';
import { OfflineIndicator } from './components/OfflineIndicator';
import { SubscriptionAlertBanner } from './components/SubscriptionAlertBanner';
import { MobileBottomNav } from './components/MobileBottomNav';
import { MainAppHeader } from './components/MainAppHeader';
import { SideMenu } from './components/SideMenu';
import { groupByLeague, leagueKey } from './components/soccer/leagueLook';
import { Brand } from './components/Brand';
import { AppFooter } from './components/AppFooter';
import { AppModalsContainer } from './components/AppModalsContainer';
import { UserFeedbackWidget } from './components/UserFeedbackWidget';
import { SoccerBoard, SoccerView } from './components/soccer/SoccerBoard';
import { SoccerMatchDetail } from './components/soccer/SoccerMatchDetail';
import { DetailOverlay } from './components/DetailOverlay';
import { BasketBoard } from './components/basket/BasketBoard';
import { BasketMatchDetail } from './components/basket/BasketMatchDetail';
import { basketLeague, basketLeagueKey, groupByBasketLeague } from './components/basket/leagues';
import { isFinishedGame, isLiveGame, isNBA, type BasketballTopic } from './services/basketballTopics';
import { buildMatchPicks, isLiveMatch, offInfo, isFinishedMatch, type TopicKey } from './services/soccerTopics';

type SoccerPayload = { type: 'SOCCER'; fixture: MatchFixture; analysis: MatchAnalysis };
type BasketPayload = { type: 'NBA'; fixture: NBAMatchFixture; analysis: NBAAnalysis };
type DetailMatchPayload = SoccerPayload | BasketPayload;

const Entrance = React.lazy(() => import('./components/entrance/Entrance').then((m) => ({ default: m.Entrance })));
const VipPaymentModal = React.lazy(() =>
  import('./components/VipPaymentModal').then((m) => ({ default: m.VipPaymentModal }))
);
import { LiveAlertsOverlay } from './components/workspace/LiveAlertsOverlay';
import {
  isColombianBookmakerPrimeLeague,
} from './services/leagueCategorizer';
import {
  getActiveStoredLicense,
  getOrCreateDeviceId,
  verifyLicenseToken,
  clearActiveLicense,
  createLicenseToken,
  saveActiveLicense,
  LicenseValidationResult
} from './services/licenseService';
import {
  getStoredFavoriteIds,
  saveStoredFavoriteIds,
  requestBrowserNotificationPermission,
  triggerNativeSystemNotification,
  LiveGoalAlertItem
} from './services/favoritesService';
import {
  registerBackgroundPushSubscription,
  initServiceWorkerAudioBridge,
  syncLiveFavoritesWakeLock
} from './services/pushNotificationService';
import { getBrowserSupabase } from './services/supabaseBrowser';
import { checkIsProClient } from './components/ProGate';

/** Mismo nombre que usaba la casilla «No volver a mostrar», para respetar a quien ya la marcó. */
const TOUR_SEEN_KEY = 'gmetrics_hide_onboarding_tour';

export default function App() {
  // Animación de entrada y salida de sesión
  const [authTransition, setAuthTransition] = useState<'LOGIN' | 'LOGOUT' | null>(null);

  // Quita la pantalla de arranque de index.html. En la app instalada espera a que el brillo termine de cruzar el logo.
  useEffect(() => {
    const splash = document.getElementById('pwa-critical-splash');
    if (!splash) return;
    let alive = true;
    const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    const light = splash.classList.contains('is-app') &&
      splash.getAnimations({ subtree: true }).find((x) => (x as CSSAnimation).animationName === 'boot-light');
    Promise.race([light ? light.finished.catch(() => undefined) : pause(250), pause(1600)]).then(() => {
      if (!alive) return;
      splash.style.transition = 'opacity 0.25s ease-out';
      splash.style.opacity = '0';
      setTimeout(() => splash.remove(), 250);
    });
    return () => { alive = false; };
  }, []);

  // License & Access Control State
  const [isAppUnlocked, setIsAppUnlocked] = useState<boolean>(() => {
    try {
      const active = getActiveStoredLicense();
      if (!active) return false;
      const devId = getOrCreateDeviceId();
      const check = verifyLicenseToken(active.key, devId);
      return check.isValid;
    } catch {
      return false;
    }
  });

  const [activeLicenseInfo, setActiveLicenseInfo] = useState<LicenseValidationResult | null>(() => {
    try {
      const active = getActiveStoredLicense();
      if (!active) return null;
      const devId = getOrCreateDeviceId();
      const check = verifyLicenseToken(active.key, devId);
      return check.isValid ? check : null;
    } catch {
      return null;
    }
  });

  const [isAdminModalOpen, setIsAdminModalOpen] = useState(false);
  const [isFeedbackModalOpen, setIsFeedbackModalOpen] = useState(false);
  const [isVipModalOpen, setIsVipModalOpen] = useState(false);
  const [isOnboardingTourOpen, setIsOnboardingTourOpen] = useState(false);
  const [freeAccessMode, setFreeAccessMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('gmetrics_free_access_mode') !== 'false';
    } catch {
      return true;
    }
  });

  useEffect(() => {
    const handleOpenVip = () => {
      const isFree = localStorage.getItem('gmetrics_free_access_mode') !== 'false';
      if (!isFree) setIsVipModalOpen(true);
    };
    window.addEventListener('open-vip-payment-modal', handleOpenVip);
    return () => window.removeEventListener('open-vip-payment-modal', handleOpenVip);
  }, []);
  useEffect(() => {
    fetch('/api/license/config')
      .then((r) => r.json())
      .then((d) => {
        if (d && typeof d.freeAccessMode === 'boolean') {
          setFreeAccessMode(d.freeAccessMode);
          localStorage.setItem('gmetrics_free_access_mode', String(d.freeAccessMode));
        }
      })
      .catch(() => {});
  }, []);

  // El recorrido sale solo la primera vez en cada dispositivo. Después está en «Más opciones» y en Ayuda.
  useEffect(() => {
    if (!isAppUnlocked) return;
    let timer: number | undefined;
    try {
      if (localStorage.getItem(TOUR_SEEN_KEY) === 'true') return;
      timer = window.setTimeout(() => {
        localStorage.setItem(TOUR_SEEN_KEY, 'true');
        setIsOnboardingTourOpen(true);
      }, 1200);
    } catch {
      // sin almacenamiento no se puede recordar: mejor no mostrarlo en cada ingreso
    }
    return () => window.clearTimeout(timer);
  }, [isAppUnlocked]);

  const [isDesktopSidebarCollapsed, setIsDesktopSidebarCollapsed] = useState<boolean>(false);
  const [isMobileDrawerOpen, setIsMobileDrawerOpen] = useState<boolean>(false);

  const handleLogoutSession = useCallback(() => {
    setAuthTransition('LOGOUT');

    setTimeout(async () => {
      try {
        const supabase = await getBrowserSupabase();
        if (supabase) {
          await supabase.auth.signOut().catch(() => {});
        }
        clearActiveLicense();
        fetch('/api/auth/logout', { method: 'POST', credentials: 'include' }).catch(() => {});
        localStorage.removeItem('sportstats_session_jwt');
        sessionStorage.removeItem('sportstats_session_jwt');
        localStorage.removeItem('sportstats_admin_remember');
        localStorage.removeItem('sportstats_admin_saved_pin');
        localStorage.removeItem('sportstats_auth_user');
        localStorage.removeItem('sportstats_client_name');
        sessionStorage.clear();

        // Limpiar tokens internos de Supabase para evitar auto-reconexión indeseada
        for (let i = localStorage.length - 1; i >= 0; i--) {
          const k = localStorage.key(i);
          if (k && (k.startsWith('sb-') || k.includes('supabase'))) {
            localStorage.removeItem(k);
          }
        }
      } catch {
        // ignore storage errors
      }

      setIsAdminModalOpen(false);
      setActiveLicenseInfo(null);
      setIsAppUnlocked(false);

      setTimeout(() => {
        setAuthTransition(null);
      }, 400);
    }, 1250);
  }, []);

  // Active sport switcher: Soccer vs NBA
  const [activeSport, setActiveSport] = useState<ActiveSport>(() => {
    try {
      const saved = localStorage.getItem('futbolstats_active_sport');
      return saved === 'NBA' || saved === 'SOCCER' ? (saved as ActiveSport) : 'SOCCER';
    } catch {
      return 'SOCCER';
    }
  });

  const handleSelectSport = (sport: ActiveSport) => {
    setActiveSport(sport);
    setSelectedFixtureIds(new Set());
    setSoccerView('games');
    setShowFavoritesOnly(false);
    setDetailModalPayload(null);
    try {
      localStorage.setItem('futbolstats_active_sport', sport);
    } catch {
      // ignore
    }
  };

  const [currentDate, setCurrentDate] = useState<string>(getColombiaDateString(0));
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [fixtures, setFixtures] = useState<MatchFixture[]>([]);
  const [finishedToday, setFinishedToday] = useState<MatchFixture[]>([]);
  const [soccerView, setSoccerView] = useState<SoccerView>('games');
  const [detailTopic, setDetailTopic] = useState<TopicKey>('rec');
  const [basketTopic, setBasketTopic] = useState<BasketballTopic>('win');
  const [isWide, setIsWide] = useState<boolean>(() => window.matchMedia('(min-width: 1280px)').matches);

  useEffect(() => {
    const query = window.matchMedia('(min-width: 1280px)');
    const onChange = () => setIsWide(query.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);
  const [isLoading, setIsLoading] = useState<boolean>(true);

  // Selection for downloads
  const [selectedFixtureIds, setSelectedFixtureIds] = useState<Set<string>>(new Set());

  // Favorites & Live Score Notifications (100% localStorage, 0 API / 0 DB overhead)
  const [favoriteFixtureIds, setFavoriteFixtureIds] = useState<Set<string>>(() => getStoredFavoriteIds());
  const [showFavoritesOnly, setShowFavoritesOnly] = useState<boolean>(false);
  const [liveGoalAlerts, setLiveGoalAlerts] = useState<LiveGoalAlertItem[]>([]);

  const handleToggleFavorite = useCallback((fixtureId: string) => {
    setFavoriteFixtureIds((prev) => {
      const next = new Set(prev);
      if (next.has(fixtureId)) {
        next.delete(fixtureId);
        // Sincronizar también al quitar un favorito para actualizar la lista en el servidor Push
        registerBackgroundPushSubscription(undefined, next, false).catch(() => {});
      } else {
        next.add(fixtureId);
        // Solicitar permiso de notificación y registrar suscripción Web Push al añadir favorito
        requestBrowserNotificationPermission().catch(() => {});
        registerBackgroundPushSubscription(fixtureId, next, true).catch(() => {});
      }
      saveStoredFavoriteIds(next);
      return next;
    });
  }, []);

  // Puente acústico con Service Worker y re-sincronización de favoritos al abrir la PWA
  useEffect(() => {
    initServiceWorkerAudioBridge();
    if (favoriteFixtureIds.size > 0) {
      registerBackgroundPushSubscription(undefined, favoriteFixtureIds, false).catch(() => {});
    }
  }, [favoriteFixtureIds]);

  // Wake Lock inteligente cuando hay partidos favoritos EN VIVO activos en pantalla
  useEffect(() => {
    const hasLiveSoccerFav = fixtures.some(
      (f) =>
        favoriteFixtureIds.has(f.id) &&
        ['IN_PLAY', 'HALFTIME', 'PAUSED', 'EXTRA_TIME', 'PENALTY_SHOOTOUT'].includes(f.status)
    );
    syncLiveFavoritesWakeLock(hasLiveSoccerFav).catch(() => {});
  }, [fixtures, favoriteFixtureIds]);

  const pushLiveGoalAlert = useCallback((item: LiveGoalAlertItem) => {
    setLiveGoalAlerts((prev) => [item, ...prev.filter((a) => a.fixtureId !== item.fixtureId)].slice(0, 3));
    if (item.isFavorite) {
      triggerNativeSystemNotification(item);
    }
    setTimeout(() => {
      setLiveGoalAlerts((prev) => prev.filter((a) => a.id !== item.id));
    }, 18000);
  }, []);

  // Secret 3-click logo detector for Admin Panel
  const secretAdminTapCountRef = useRef(0);
  const secretAdminTapTimerRef = useRef<NodeJS.Timeout | null>(null);

  const handleSecretAdminLogoClick = () => {
    // Si ya está autenticado como administrador, abrir con 1 solo clic
    if (localStorage.getItem('sportstats_admin_remember') === 'true') {
      setIsAdminModalOpen(true);
      return;
    }

    secretAdminTapCountRef.current += 1;
    if (secretAdminTapCountRef.current >= 3) {
      if (secretAdminTapTimerRef.current) clearTimeout(secretAdminTapTimerRef.current);
      secretAdminTapCountRef.current = 0;
      setIsAdminModalOpen(true);
      return;
    }
    if (secretAdminTapTimerRef.current) clearTimeout(secretAdminTapTimerRef.current);
    secretAdminTapTimerRef.current = setTimeout(() => {
      secretAdminTapCountRef.current = 0;
    }, 1500);
  };

  // Filters (Defaults to PRIME_CO: Ligas Principales disponibles en Casas de Apuestas Colombianas con alta precisión)
  const [selectedLeague, setSelectedLeague] = useState<string>('PRIME_CO');

  // Primary Navigation Tab (🔥 Top Picks | 🌐 Cartelera | 🔴 En Vivo)
  const [mainTab, setMainTab] = useState<'TOP_PICKS' | 'ALL_LEAGUES' | 'LIVE'>(() => {
    try {
      const saved = localStorage.getItem('sportstats_main_tab');
      return saved === 'TOP_PICKS' || saved === 'ALL_LEAGUES' || saved === 'LIVE'
        ? (saved as 'TOP_PICKS' | 'ALL_LEAGUES' | 'LIVE')
        : 'ALL_LEAGUES';
    } catch {
      return 'ALL_LEAGUES';
    }
  });

  const handleSelectMainTab = useCallback((tab: 'TOP_PICKS' | 'ALL_LEAGUES' | 'LIVE') => {
    setMainTab(tab);
    try {
      localStorage.setItem('sportstats_main_tab', tab);
    } catch {
      // ignore
    }
  }, []);

  // Silent Background Revalidation (Capa 5 Sesión - Sincronización en vivo de días)
  const revalidateSession = useCallback(async () => {
    try {
      const token = typeof window !== 'undefined' ? (localStorage.getItem('sportstats_session_jwt') || sessionStorage.getItem('sportstats_session_jwt')) : null;
      const headers: Record<string, string> = {};
      if (token) {
        headers['Authorization'] = `Bearer ${token}`;
      }
      const sessionRes = await fetch('/api/auth/session', { credentials: 'include', headers });
      if (sessionRes.ok) {
        const sessionData = await sessionRes.json();
        if (sessionData?.authenticated && sessionData?.user) {
          if (typeof sessionData.freeAccessMode === 'boolean') {
            setFreeAccessMode(sessionData.freeAccessMode);
            localStorage.setItem('gmetrics_free_access_mode', String(sessionData.freeAccessMode));
          }
          const isVip = Boolean(sessionData.isVip);
          const exp = sessionData.user.expiresAt;
          const expFormatted = exp
            ? new Date(exp).toLocaleDateString('es-ES')
            : 'Permanente (Vitalicio)';
          const daysRemaining = exp
            ? Math.max(0, Math.ceil((exp - Date.now()) / (24 * 60 * 60 * 1000)))
            : null;

          setIsAppUnlocked(true);
          setActiveLicenseInfo({
            isValid: true,
            status: isVip ? 'ACTIVE' : 'EXPIRED',
            message: isVip ? 'Sesión autorizada por el servidor' : 'Tu periodo de prueba ha vencido',
            isPermanent: sessionData.user.role === 'admin' || exp === null,
            isExpired: !isVip,
            expiryTimestamp: exp ?? null,
            expiryDateFormatted: expFormatted,
            daysRemaining,
            targetDeviceId: sessionData.user.deviceId || '',
            planLabel: (typeof window !== 'undefined' && JSON.parse(localStorage.getItem('sportstats_auth_user') || '{}')?.planLabel === 'Acceso Libre Promocional') ? 'Acceso Libre Promocional' : (isVip ? 'Pase Activo (VIP)' : 'Plan Vencido'),
            clientName: sessionData.user.username || ''
          });

          // Sincronizar inmediatamente localStorage para componentes legacy
          try {
            const rawUser = localStorage.getItem('sportstats_auth_user');
            const existing = rawUser ? JSON.parse(rawUser) : {};
            const resolvedUsername = sessionData.user.username || existing.username || '';
            const resolvedDisplayName =
              sessionData.user.displayName || existing.displayName || resolvedUsername;
            const syncedUser = {
              ...existing,
              id: sessionData.user.id || existing.id,
              username: resolvedUsername,
              displayName: resolvedDisplayName,
              expiresAt: exp,
              isPro: isVip,
              role: sessionData.user.role
            };
            localStorage.setItem('sportstats_auth_user', JSON.stringify(syncedUser));
            if (resolvedDisplayName) {
              localStorage.setItem('sportstats_client_name', resolvedDisplayName);
            }
          } catch {
            // ignore
          }
          return;
        } else if (sessionData && !sessionData.authenticated) {
          const hasLocalAdmin = typeof window !== 'undefined' && (
            localStorage.getItem('sportstats_admin_remember') === 'true'
          );
          if (!hasLocalAdmin) {
            try {
              localStorage.removeItem('sportstats_session_jwt');
              sessionStorage.removeItem('sportstats_session_jwt');
              localStorage.removeItem('sportstats_auth_user');
              localStorage.removeItem('sportstats_client_name');
            } catch {
              // ignore
            }
            setIsAppUnlocked(false);
            setActiveLicenseInfo(null);
            return;
          }
        }
      }
    } catch {
      // Fallback para modo offline
    }

    const active = getActiveStoredLicense();
    const devId = getOrCreateDeviceId();
    if (!active) {
      setIsAppUnlocked(false);
      setActiveLicenseInfo(null);
      return;
    }

    // Validación offline criptográfica
    const localCheck = verifyLicenseToken(active.key, devId);
    if (!localCheck.isValid) {
      clearActiveLicense();
      setIsAppUnlocked(false);
      setActiveLicenseInfo(null);
      return;
    }

    try {
      const res = await fetch('/api/license/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: active.key, deviceId: devId })
      });
      if (res.ok) {
        const data = await res.json();
        if (!data.isValid) {
          clearActiveLicense();
          setIsAppUnlocked(false);
          setActiveLicenseInfo(null);
          return;
        }
      }
    } catch {
      // Offline: trust local check
    }

    setIsAppUnlocked(true);
    setActiveLicenseInfo(localCheck);
  }, []);

  // Efecto de ciclo de vida: Revalidar sesión al montar, al cambiar de pestaña o cada 5 minutos
  useEffect(() => {
    revalidateSession();

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        revalidateSession();
      }
    };

    const handleWindowFocus = () => {
      revalidateSession();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', handleWindowFocus);
    window.addEventListener('revalidate-session', revalidateSession);

    // Intervalo de revalidación silenciosa cada 5 minutos
    const intervalTimer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        revalidateSession();
      }
    }, 5 * 60 * 1000);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', handleWindowFocus);
      window.removeEventListener('revalidate-session', revalidateSession);
      clearInterval(intervalTimer);
    };
  }, [revalidateSession]);

  // Silent Heartbeat Ping (presencia en tiempo real)
  useEffect(() => {
    if (!isAppUnlocked) return;

    const sendHeartbeat = async () => {
      // Si la pestaña está oculta o el móvil bloqueado, omitir para ahorrar batería y no saturar la red
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      try {
        const active = getActiveStoredLicense();
        const devId = getOrCreateDeviceId();
        let cleanUsername: string | undefined = undefined;
        try {
          const raw = localStorage.getItem('sportstats_auth_user');
          if (raw) {
            const parsed = JSON.parse(raw);
            cleanUsername = parsed.username || parsed.displayName || parsed.id;
          }
        } catch {
          cleanUsername = localStorage.getItem('sportstats_client_name') || undefined;
        }
        if (!cleanUsername) {
          cleanUsername = localStorage.getItem('sportstats_client_name') || undefined;
        }
        const clientName = localStorage.getItem('sportstats_client_name') || cleanUsername || undefined;
        const deviceInfo = typeof navigator !== 'undefined' ? `${navigator.platform || ''} (${navigator.userAgent.slice(0, 45)})` : undefined;

        const res = await fetch('/api/license/heartbeat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            key: active?.key,
            deviceId: devId,
            username: cleanUsername,
            clientName,
            deviceInfo
          })
        });

        if (res.ok) {
          const data = await res.json();
          if (data.revoked || data.isExpired) {
            clearActiveLicense();
            setIsAppUnlocked(false);
          }
        }
      } catch {
        // ignore offline ping
      }
    };

    sendHeartbeat();
    const interval = setInterval(sendHeartbeat, 45000);
    return () => clearInterval(interval);
  }, [isAppUnlocked]);

  // Reset pagination limit to 5 when any filter, tab, sport, or date changes
  // NBA Specific States & Filters
  const [nbaFixtures, setNbaFixtures] = useState<NBAMatchFixture[]>([]);
  const [nbaLoadIssue, setNbaLoadIssue] = useState<{ failed: boolean; savedAt?: number }>({ failed: false });
  const [isNBALoading, setIsNBALoading] = useState<boolean>(false);
  const [nbaSearchQuery, setNbaSearchQuery] = useState<string>('');
  const [selectedBasketLeague, setSelectedBasketLeague] = useState<string>('ALL');

  // Smart Search & Date Handlers (Universal Search like Flashscore/Sofascore)
  const handleSoccerSearchChange = useCallback(
    (val: string) => {
      setSearchQuery(val);
      if (val.trim().length > 0 && mainTab !== 'ALL_LEAGUES') {
        handleSelectMainTab('ALL_LEAGUES');
      }
    },
    [mainTab, handleSelectMainTab]
  );

  const handleNbaSearchChange = useCallback(
    (val: string) => {
      setNbaSearchQuery(val);
      if (val.trim().length > 0 && mainTab !== 'ALL_LEAGUES') {
        handleSelectMainTab('ALL_LEAGUES');
      }
    },
    [mainTab, handleSelectMainTab]
  );

  const handleSmartDateChange = useCallback(
    (newDate: string) => {
      setCurrentDate(newDate);
      setDetailModalPayload(null);
      const todayStr = getColombiaDateString(0);
      // Prevent staying trapped in LIVE tab when switching to future/past dates
      if (mainTab === 'LIVE' && newDate !== todayStr) {
        handleSelectMainTab('ALL_LEAGUES');
      }
    },
    [mainTab, handleSelectMainTab]
  );

  // Cross-Day 5-Day Fixtures Cache for Global Team Search (0 extra external API cost)
  const [multiDayFixturesMap, setMultiDayFixturesMap] = useState<Record<string, MatchFixture[]>>({});
  const [isSearchingOtherDays, setIsSearchingOtherDays] = useState<boolean>(false);

  useEffect(() => {
    const q = searchQuery.trim().toLowerCase();
    if (q.length < 2 || activeSport !== 'SOCCER') {
      setIsSearchingOtherDays(false);
      return;
    }

    const fiveDates = [0, 1, 2, 3, 4].map((offset) => getColombiaDateString(offset));
    // 1. Synchronous read from localStorage cache for immediate 0ms results
    const immediateMap: Record<string, MatchFixture[]> = {};
    const missingDates: string[] = [];

    fiveDates.forEach((d) => {
      if (d === currentDate) return;
      const cached = getLocalUpcomingCache(d);
      if (cached && cached.fixtures.length > 0) {
        immediateMap[d] = cached.fixtures;
      } else {
        missingDates.push(d);
      }
    });

    setMultiDayFixturesMap((prev) => ({ ...prev, ...immediateMap }));

    // 2. If query >= 3 chars and some days in the 5-day window aren't cached locally yet,
    // query shared server cache (forceRefresh: false -> 0 external API quota impact)
    if (q.length >= 3 && missingDates.length > 0) {
      let cancelled = false;
      const timer = setTimeout(async () => {
        setIsSearchingOtherDays(true);
        try {
          const results = await Promise.all(
            missingDates.map(async (d) => {
              try {
                const res = await fetchUpcomingFixtures(d, { forceRefresh: false });
                return { dateStr: d, list: res.fixtures || [] };
              } catch {
                return { dateStr: d, list: [] as MatchFixture[] };
              }
            })
          );
          if (!cancelled) {
            setMultiDayFixturesMap((prev) => {
              const next = { ...prev };
              results.forEach(({ dateStr, list }) => {
                if (list.length > 0) next[dateStr] = list;
              });
              return next;
            });
          }
        } finally {
          if (!cancelled) setIsSearchingOtherDays(false);
        }
      }, 300);

      return () => {
        cancelled = true;
        clearTimeout(timer);
      };
    }
  }, [searchQuery, currentDate, activeSport]);

  // Beginner Didactic Guide, Glossary & Legal Modal state + Dedicated Weekly Audit Modal
  const [isGuideOpen, setIsGuideOpen] = useState<boolean>(false);
  const [guideInitialTab, setGuideInitialTab] = useState<HelpTab>('GUIDE');
  const [isWeeklyAuditOpen, setIsWeeklyAuditOpen] = useState<boolean>(false);

  const [detailModalPayload, setDetailModalPayload] = useState<DetailMatchPayload | null>(null);

  // El partido que estaba en el panel no debe quedar encima de los resultados.
  const openWeeklyAudit = useCallback(() => {
    setDetailModalPayload(null);
    setIsWeeklyAuditOpen(true);
  }, []);

  // El recorrido señala la lista de partidos: hay que estar en ella.
  const openTour = useCallback(() => {
    setIsGuideOpen(false);
    setDetailModalPayload(null);
    setSoccerView('games');
    setIsOnboardingTourOpen(true);
  }, []);

  const handleOpenGuideModal = useCallback((tab: HelpTab | 'AUDIT' = 'GUIDE') => {
    if (tab === 'AUDIT') {
      openWeeklyAudit();
      return;
    }
    setGuideInitialTab(tab);
    setIsGuideOpen(true);
  }, []);


  const handleOpenSoccerDetail = useCallback(async (fixture: MatchFixture, analysis: MatchAnalysis) => {
    const cleanInitial = sanitizeFixturePlayers(fixture);
    const initialAnalysis = calculateMatchAnalysis(cleanInitial);
    setDetailModalPayload({ type: 'SOCCER', fixture: cleanInitial, analysis: initialAnalysis });
    if (cleanInitial.status === 'IN_PLAY' || cleanInitial.status === 'FINISHED' || cleanInitial.espnEventId) {
      const telemetry = await fetchMatchLiveTelemetry(cleanInitial);
      if (
        telemetry &&
        (telemetry.liveStats ||
          typeof telemetry.homeGoals === 'number' ||
          (telemetry.liveEvents && telemetry.liveEvents.length > 0) ||
          (telemetry.liveRosters && telemetry.liveRosters.homeStarters.length > 0))
      ) {
        clearAnalysisCacheForFixture(cleanInitial.id);
        const nextHomeGoals =
          typeof telemetry.homeGoals === 'number' ? telemetry.homeGoals : (cleanInitial.currentScore?.home ?? 0);
        const nextAwayGoals =
          typeof telemetry.awayGoals === 'number' ? telemetry.awayGoals : (cleanInitial.currentScore?.away ?? 0);
        const nextIsHT =
          telemetry.isHalfTime !== undefined ? telemetry.isHalfTime : Boolean(cleanInitial.currentScore?.isHalfTime);
        const nextMinute =
          typeof telemetry.minute === 'number' ? telemetry.minute : (cleanInitial.currentScore?.minute ?? 45);

        const enrichedFixture = sanitizeFixturePlayers({
          ...cleanInitial,
          espnEventId: telemetry.espnEventId || cleanInitial.espnEventId,
          currentScore: cleanInitial.currentScore
            ? {
                home: nextHomeGoals,
                away: nextAwayGoals,
                minute: nextIsHT ? 45 : nextMinute,
                isHalfTime: nextIsHT,
                statusShort: telemetry.statusShort || cleanInitial.currentScore.statusShort
              }
            : undefined,
          liveStats: telemetry.liveStats || cleanInitial.liveStats,
          liveEvents:
            telemetry.liveEvents && telemetry.liveEvents.length > 0 ? telemetry.liveEvents : cleanInitial.liveEvents,
          liveRosters: telemetry.liveRosters || cleanInitial.liveRosters
        });
        const enrichedAnalysis = calculateMatchAnalysis(enrichedFixture);
        setFixtures((prev) => prev.map((f) => (f.id === cleanInitial.id ? enrichedFixture : f)));
        setDetailModalPayload((prev) =>
          prev && prev.type === 'SOCCER' && prev.fixture.id === cleanInitial.id
            ? { type: 'SOCCER', fixture: enrichedFixture, analysis: enrichedAnalysis }
            : prev
        );
      }
    }
  }, []);

  const handleOpenNBADetail = useCallback((fixture: NBAMatchFixture, analysis: NBAAnalysis) => {
    setDetailModalPayload({ type: 'NBA', fixture, analysis });
  }, []);

  const [loadingAuditPickId, setLoadingAuditPickId] = useState<string | null>(null);

  const handleSelectAuditPick = useCallback(async (pick: AuditPickItem) => {
    setLoadingAuditPickId(pick.id);
    try {
      const resolved = resolveAuditMatchFixture(pick);
      if (!resolved) {
        return;
      }
      if (resolved.type === 'SOCCER') {
        await handleOpenSoccerDetail(resolved.fixture, calculateMatchAnalysis(resolved.fixture));
      } else {
        handleOpenNBADetail(resolved.fixture, calculateNBAAnalysis(resolved.fixture));
      }
    } finally {
      setLoadingAuditPickId(null);
    }
  }, [handleOpenSoccerDetail, handleOpenNBADetail]);


  // En computador el detalle va en el panel derecho, salvo que se abra desde otra ventana.
  const soccerDetail = detailModalPayload?.type === 'SOCCER' ? detailModalPayload : null;
  const basketDetail = detailModalPayload?.type === 'NBA' ? detailModalPayload : null;
  const isDetailOverlayOpen =
    Boolean(detailModalPayload) && (!isWide || isWeeklyAuditOpen || activeSport !== detailModalPayload?.type);

  // Strict Background Scroll Lock whenever any Modal or Mobile Menu Drawer is open
  useEffect(() => {
    const isAnyModalOrMenuOpen =
      isMobileDrawerOpen ||
      isAdminModalOpen ||
      isDetailOverlayOpen ||
      isGuideOpen;

    if (isAnyModalOrMenuOpen) {
      document.body.style.overflow = 'hidden';
      document.documentElement.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
      document.documentElement.style.overflow = '';
    }

    return () => {
      document.body.style.overflow = '';
      document.documentElement.style.overflow = '';
    };
  }, [
    isMobileDrawerOpen,
    isAdminModalOpen,
    isDetailOverlayOpen,
    isGuideOpen
  ]);

  // Load active matches (Scheduled + In-Play)
  const loadMatches = useCallback(async (dateStr: string, forceRefresh = false) => {
    setIsLoading(true);
    try {
      const result = await fetchUpcomingFixtures(dateStr, { forceRefresh });
      const isPastDate = dateStr < getColombiaDateString(0);
      const activeStatuses = new Set([
        'SCHEDULED',
        'TIMED',
        'IN_PLAY',
        'PAUSED',
        'HALFTIME',
        'EXTRA_TIME',
        'PENALTY_SHOOTOUT',
        'CANCELLED', 'POSTPONED', 'SUSPENDED', ...(isPastDate ? ['FINISHED'] : [])
      ]);
      const activeFixtures = result.fixtures.filter((f) => {
        const idStr = String(f.id);
        if (idStr === '991001' || idStr === '991002' || idStr === '991003') return false;
        return activeStatuses.has(f.status);
      });
      if (forceRefresh) {
        activeFixtures.forEach((f) => clearAnalysisCacheForFixture(f.id));
      }
      setFixtures(activeFixtures);
      setSelectedFixtureIds(new Set());

      setDetailModalPayload((prev) => {
        if (!prev || prev.type !== 'SOCCER') return prev;
        const updatedFix = activeFixtures.find((f) => f.id === prev.fixture.id);
        if (!updatedFix) return prev;
        clearAnalysisCacheForFixture(updatedFix.id);
        return {
          type: 'SOCCER',
          fixture: updatedFix,
          analysis: calculateMatchAnalysis(updatedFix)
        };
      });

      // Reconcile against shared live pulse cache only for Today and future dates (never wipe yesterday's FINISHED matches)
      if (activeFixtures.length > 0 && !isPastDate) {
        syncLivePulseFixtures(dateStr, activeFixtures, false)
          .then((pulseRes) => {
            if (pulseRes.changedIds.length > 0 || pulseRes.updatedFixtures.length !== activeFixtures.length) {
              pulseRes.changedIds.forEach((id) => clearAnalysisCacheForFixture(id));
              setFixtures(pulseRes.updatedFixtures);
            }
          })
          .catch(() => {
            // ignore background sync error
          });
      }
    } catch (err) {
      console.error('Error al cargar pronósticos de partidos:', err);
    } finally {
      setIsLoading(false);
    }
  }, []);

  // Clean legacy cache keys and ensure initial date is Today in the user's local country timezone
  useEffect(() => {
    setCurrentDate(getColombiaDateString(0));
    try {
      [
        'sportstats_evaluated_matches_ledger_v1',
        'sportstats_evaluated_matches_ledger_v2',
        'sportstats_evaluated_matches_ledger_v3',
        'sportstats_evaluated_matches_ledger_v4'
      ].forEach((k) => localStorage.removeItem(k));

      Object.keys(localStorage).forEach((k) => {
        if (
          k.startsWith('futbolstats_upcoming_') ||
          k.startsWith('basketstats_nba_') ||
          k.startsWith('futbolstats_fixtures_')
        ) {
          const val = localStorage.getItem(k);
          if (
            !val ||
            val.includes('991001') ||
            val.includes('991002') ||
            val.includes('991003') ||
            val.includes('Llaneros') ||
            val.includes('Alianza FC') ||
            k.startsWith('futbolstats_upcoming_v2_') ||
            k.startsWith('futbolstats_upcoming_v3_') ||
            k.startsWith('futbolstats_upcoming_v4_') ||
            k.startsWith('futbolstats_upcoming_v5_') ||
            k.startsWith('futbolstats_upcoming_v6_') ||
            k.startsWith('futbolstats_upcoming_v7_') ||
            k.startsWith('futbolstats_upcoming_v8_') ||
            k.startsWith('futbolstats_upcoming_v9_') ||
            k.startsWith('futbolstats_upcoming_v10_') ||
            k.startsWith('futbolstats_upcoming_v11_') ||
            k.startsWith('futbolstats_upcoming_v12_') ||
            k.startsWith('futbolstats_upcoming_v13_') ||
            k.startsWith('futbolstats_upcoming_v16_') ||
            k.startsWith('basketstats_nba_v3_')
          ) {
            localStorage.removeItem(k);
          }
        }
      });
    } catch {
      // ignore
    }
  }, []);

  // Only trigger network load on date change, NOT on every keystroke!
  useEffect(() => {
    loadMatches(currentDate, false);
  }, [currentDate, loadMatches]);

  // 20-Second Hybrid Live Update Engine
  const [recentlyUpdatedFixtureIds, setRecentlyUpdatedFixtureIds] = useState<Set<string>>(new Set());

  const triggerLiveFlashEffect = useCallback((ids: string[]) => {
    if (ids.length === 0) return;
    setRecentlyUpdatedFixtureIds((prev) => {
      const next = new Set(prev);
      ids.forEach((id) => next.add(id));
      return next;
    });
    setTimeout(() => {
      setRecentlyUpdatedFixtureIds((prev) => {
        const next = new Set(prev);
        ids.forEach((id) => next.delete(id));
        return next;
      });
    }, 18000);
  }, []);

  const runLivePulseCheck = useCallback(async () => {
    if (activeSport === 'SOCCER' && fixtures.length > 0 && currentDate >= getColombiaDateString(0)) {
      const pulseRes = await syncLivePulseFixtures(currentDate, fixtures, false);
      if (pulseRes.changedIds.length > 0 || pulseRes.updatedFixtures.length !== fixtures.length) {
        pulseRes.changedIds.forEach((id) => clearAnalysisCacheForFixture(id));
        setFixtures(pulseRes.updatedFixtures);

        if (pulseRes.scoreChangedIds && pulseRes.scoreChangedIds.length > 0) {
          triggerLiveFlashEffect(pulseRes.scoreChangedIds);
        }

        // STRICT FAVORITES-ONLY LIVE NOTIFICATIONS (Goals, Disallowed VAR, Red Cards, Half Start/End)
        const fullPool = pulseRes.allUpdatedFixtures || pulseRes.updatedFixtures;
        pulseRes.changedIds.forEach((changedId) => {
          if (!favoriteFixtureIds.has(changedId)) return; // ONLY notify for Favorite matches!

          const oldFix = fixtures.find((f: MatchFixture) => f.id === changedId);
          const newFix = fullPool.find((f: MatchFixture) => f.id === changedId);
          if (!oldFix || !newFix) return;

          const oldH = oldFix.currentScore?.home ?? 0;
          const oldA = oldFix.currentScore?.away ?? 0;
          const newH = newFix.currentScore?.home ?? 0;
          const newA = newFix.currentScore?.away ?? 0;
          const minNum = newFix.currentScore?.minute;
          const minLabel = newFix.currentScore?.isHalfTime ? "MT 45'" : minNum ? `${minNum}'` : 'EN VIVO';

          // 1. Goal Scored
          if (newH > oldH || newA > oldA) {
            const scoringTeam: 'HOME' | 'AWAY' = newA > oldA && newH === oldH ? 'AWAY' : 'HOME';
            const scorerName = scoringTeam === 'HOME' ? newFix.homeTeam.name : newFix.awayTeam.name;
            pushLiveGoalAlert({
              id: `goal-${newFix.id}-${newH}-${newA}-${Date.now()}`,
              sport: 'SOCCER',
              fixtureId: newFix.id,
              leagueName: newFix.league.name,
              homeTeam: newFix.homeTeam.name,
              awayTeam: newFix.awayTeam.name,
              homeLogo: newFix.homeTeam.logo,
              awayLogo: newFix.awayTeam.logo,
              homeScore: newH,
              awayScore: newA,
              scoringTeam,
              minuteOrQuarter: minLabel,
              alertKind: 'GOAL',
              badgeText: '¡GOL EN VIVO!',
              subtitleText: `Anotó: ${scorerName} · Toca para cancha 2D`,
              iconEmoji: '⚽',
              timestamp: Date.now(),
              isFavorite: true
            });
            return;
          }

          // 2. Disallowed Goal / VAR Correction
          if (newH < oldH || newA < oldA) {
            const affectedSide: 'HOME' | 'AWAY' = newA < oldA ? 'AWAY' : 'HOME';
            const affectedTeam = affectedSide === 'HOME' ? newFix.homeTeam.name : newFix.awayTeam.name;
            pushLiveGoalAlert({
              id: `var-${newFix.id}-${newH}-${newA}-${Date.now()}`,
              sport: 'SOCCER',
              fixtureId: newFix.id,
              leagueName: newFix.league.name,
              homeTeam: newFix.homeTeam.name,
              awayTeam: newFix.awayTeam.name,
              homeLogo: newFix.homeTeam.logo,
              awayLogo: newFix.awayTeam.logo,
              homeScore: newH,
              awayScore: newA,
              scoringTeam: affectedSide,
              minuteOrQuarter: minLabel,
              alertKind: 'VAR_DISALLOWED',
              badgeText: 'GOL ANULADO · VAR',
              subtitleText: `Anulado a ${affectedTeam} · Marcador corregido`,
              iconEmoji: '⚠️',
              timestamp: Date.now(),
              isFavorite: true
            });
            return;
          }

          // 3. Red Card / Expulsion
          const oldHomeRed = oldFix.liveStats?.home.redCards ?? 0;
          const oldAwayRed = oldFix.liveStats?.away.redCards ?? 0;
          const newHomeRed = newFix.liveStats?.home.redCards ?? 0;
          const newAwayRed = newFix.liveStats?.away.redCards ?? 0;
          const oldRedEvents = (oldFix.liveEvents || []).filter((e: { type: string }) => e.type === 'RED_CARD').length;
          const newRedEvents = (newFix.liveEvents || []).filter((e: { type: string }) => e.type === 'RED_CARD').length;

          if (newHomeRed > oldHomeRed || newAwayRed > oldAwayRed || newRedEvents > oldRedEvents) {
            const redSide: 'HOME' | 'AWAY' = newAwayRed > oldAwayRed ? 'AWAY' : 'HOME';
            const redTeam = redSide === 'HOME' ? newFix.homeTeam.name : newFix.awayTeam.name;
            pushLiveGoalAlert({
              id: `red-${newFix.id}-${newHomeRed}-${newAwayRed}-${Date.now()}`,
              sport: 'SOCCER',
              fixtureId: newFix.id,
              leagueName: newFix.league.name,
              homeTeam: newFix.homeTeam.name,
              awayTeam: newFix.awayTeam.name,
              homeLogo: newFix.homeTeam.logo,
              awayLogo: newFix.awayTeam.logo,
              homeScore: newH,
              awayScore: newA,
              scoringTeam: redSide,
              minuteOrQuarter: minLabel,
              alertKind: 'RED_CARD',
              badgeText: 'EXPULSIÓN · ROJA',
              subtitleText: `Tarjeta roja en ${redTeam}`,
              iconEmoji: '🟥',
              timestamp: Date.now(),
              isFavorite: true
            });
            return;
          }

          // 4. Start & End of Each Half (1T Start, Halftime, 2T Start, Full Time)
          const oldHT = Boolean(oldFix.currentScore?.isHalfTime || oldFix.status === 'HALFTIME');
          const newHT = Boolean(newFix.currentScore?.isHalfTime || newFix.status === 'HALFTIME');

          if ((oldFix.status === 'SCHEDULED' || oldFix.status === 'TIMED') && newFix.status === 'IN_PLAY') {
            pushLiveGoalAlert({
              id: `p-1t-${newFix.id}-${Date.now()}`,
              sport: 'SOCCER',
              fixtureId: newFix.id,
              leagueName: newFix.league.name,
              homeTeam: newFix.homeTeam.name,
              awayTeam: newFix.awayTeam.name,
              homeLogo: newFix.homeTeam.logo,
              awayLogo: newFix.awayTeam.logo,
              homeScore: newH,
              awayScore: newA,
              scoringTeam: 'NEUTRAL',
              minuteOrQuarter: "1'",
              alertKind: 'PERIOD_CHANGE',
              badgeText: 'INICIO 1ER TIEMPO',
              subtitleText: 'Comienza el partido en vivo',
              iconEmoji: '⏱️',
              timestamp: Date.now(),
              isFavorite: true
            });
          } else if (!oldHT && newHT) {
            pushLiveGoalAlert({
              id: `p-ht-${newFix.id}-${Date.now()}`,
              sport: 'SOCCER',
              fixtureId: newFix.id,
              leagueName: newFix.league.name,
              homeTeam: newFix.homeTeam.name,
              awayTeam: newFix.awayTeam.name,
              homeLogo: newFix.homeTeam.logo,
              awayLogo: newFix.awayTeam.logo,
              homeScore: newH,
              awayScore: newA,
              scoringTeam: 'NEUTRAL',
              minuteOrQuarter: 'MT',
              alertKind: 'PERIOD_CHANGE',
              badgeText: 'FIN 1T · DESCANSO',
              subtitleText: 'Final del primer tiempo (Entretiempo)',
              iconEmoji: '⏸️',
              timestamp: Date.now(),
              isFavorite: true
            });
          } else if (oldHT && !newHT && newFix.status === 'IN_PLAY') {
            pushLiveGoalAlert({
              id: `p-2t-${newFix.id}-${Date.now()}`,
              sport: 'SOCCER',
              fixtureId: newFix.id,
              leagueName: newFix.league.name,
              homeTeam: newFix.homeTeam.name,
              awayTeam: newFix.awayTeam.name,
              homeLogo: newFix.homeTeam.logo,
              awayLogo: newFix.awayTeam.logo,
              homeScore: newH,
              awayScore: newA,
              scoringTeam: 'NEUTRAL',
              minuteOrQuarter: "46'",
              alertKind: 'PERIOD_CHANGE',
              badgeText: 'INICIO 2DO TIEMPO',
              subtitleText: 'Arranca la segunda mitad en vivo',
              iconEmoji: '▶️',
              timestamp: Date.now(),
              isFavorite: true
            });
          } else if (oldFix.status !== 'FINISHED' && newFix.status === 'FINISHED') {
            pushLiveGoalAlert({
              id: `p-ft-${newFix.id}-${Date.now()}`,
              sport: 'SOCCER',
              fixtureId: newFix.id,
              leagueName: newFix.league.name,
              homeTeam: newFix.homeTeam.name,
              awayTeam: newFix.awayTeam.name,
              homeLogo: newFix.homeTeam.logo,
              awayLogo: newFix.awayTeam.logo,
              homeScore: newH,
              awayScore: newA,
              scoringTeam: 'NEUTRAL',
              minuteOrQuarter: 'FINAL',
              alertKind: 'PERIOD_CHANGE',
              badgeText: 'FINAL DEL PARTIDO',
              subtitleText: `Marcador definitivo: ${newH} - ${newA}`,
              iconEmoji: '🏁',
              timestamp: Date.now(),
              isFavorite: true
            });
          }
        });

        setDetailModalPayload((prev) => {
          if (!prev || prev.type !== 'SOCCER') return prev;
          const updatedFix = pulseRes.updatedFixtures.find((f) => f.id === prev.fixture.id);
          if (!updatedFix) return prev;
          return {
            type: 'SOCCER',
            fixture: updatedFix,
            analysis: calculateMatchAnalysis(updatedFix)
          };
        });
      }

      // Direct telemetry refresh for the currently open live Soccer match modal
      const isModalMatchLive =
        detailModalPayload?.type === 'SOCCER' &&
        ['IN_PLAY', 'PAUSED', 'HALFTIME', 'EXTRA_TIME', 'PENALTY_SHOOTOUT'].includes(detailModalPayload.fixture.status);

      if (isModalMatchLive && detailModalPayload?.type === 'SOCCER') {
        const activeFix = detailModalPayload.fixture;
        const telemetry = await fetchMatchLiveTelemetry(activeFix);
        if (telemetry) {
          const nextHome =
            typeof telemetry.homeGoals === 'number' ? telemetry.homeGoals : (activeFix.currentScore?.home ?? 0);
          const nextAway =
            typeof telemetry.awayGoals === 'number' ? telemetry.awayGoals : (activeFix.currentScore?.away ?? 0);
          const nextHT =
            telemetry.isHalfTime !== undefined ? telemetry.isHalfTime : Boolean(activeFix.currentScore?.isHalfTime);
          const nextStatusShort = telemetry.statusShort || activeFix.currentScore?.statusShort;
          const nextStatus =
            nextHT || nextStatusShort === 'HT'
              ? 'HALFTIME'
              : nextStatusShort === 'PEN' || nextStatusShort === 'P'
                ? 'PENALTY_SHOOTOUT'
                : nextStatusShort === 'ET' || nextStatusShort === '1ET' || nextStatusShort === '2ET'
                  ? 'EXTRA_TIME'
                  : activeFix.status;

          const mergedEvents =
            telemetry.liveEvents && telemetry.liveEvents.length > 0 ? telemetry.liveEvents : activeFix.liveEvents;
          const maxEventMin =
            mergedEvents && mergedEvents.length > 0
              ? mergedEvents.reduce((max, ev) => Math.max(max, Number(ev.minute) || 0), 0)
              : 0;
          const nextMin = nextHT
            ? 45
            : typeof telemetry.minute === 'number' && telemetry.minute > 0
              ? Math.max(telemetry.minute, maxEventMin)
              : Math.max(activeFix.currentScore?.minute ?? 1, maxEventMin);

          const enrichedFix = sanitizeFixturePlayers({
            ...activeFix,
            status: nextStatus,
            espnEventId: telemetry.espnEventId || activeFix.espnEventId,
            currentScore: {
              home: nextHome,
              away: nextAway,
              minute: nextMin,
              isHalfTime: nextHT,
              statusShort: nextStatusShort
            },
            liveStats: telemetry.liveStats || activeFix.liveStats,
            liveEvents: mergedEvents,
            liveRosters: telemetry.liveRosters || activeFix.liveRosters
          });

          clearAnalysisCacheForFixture(enrichedFix.id);
          const enrichedAnalysis = calculateMatchAnalysis(enrichedFix);
          setFixtures((prev) => prev.map((f) => (f.id === enrichedFix.id ? enrichedFix : f)));
          setDetailModalPayload((prev) =>
            prev && prev.type === 'SOCCER' && prev.fixture.id === enrichedFix.id
              ? { type: 'SOCCER', fixture: enrichedFix, analysis: enrichedAnalysis }
              : prev
          );
        }
      }
    } else if (activeSport === 'NBA' && nbaFixtures.length > 0) {
      const res = await fetchNBAFixtures(currentDate, { forceRefresh: false });
      const changedNbaIds: string[] = [];
      const fullNbaPool: NBAMatchFixture[] = (res.allFixtures || res.fixtures) || [];

      fullNbaPool.forEach((newFix: NBAMatchFixture) => {
        const oldFix = nbaFixtures.find((f) => f.id === newFix.id);
        if (!oldFix) return;

        const oldH = oldFix.currentScore?.home ?? 0;
        const oldA = oldFix.currentScore?.away ?? 0;
        const newH = newFix.currentScore?.home ?? 0;
        const newA = newFix.currentScore?.away ?? 0;
        const oldScore = `${oldH}-${oldA}`;
        const newScore = `${newH}-${newA}`;
        const quarterOnly =
          newFix.livePeriod === 'HT'
            ? 'MT'
            : newFix.livePeriod || 'Q1';

        if (oldScore !== newScore) {
          changedNbaIds.push(newFix.id);
        }

        // STRICT FAVORITES-ONLY FLOATING NOTIFICATIONS FOR NBA
        if (!favoriteFixtureIds.has(newFix.id)) return;

        // 1. Score Changed (+1 Free Throw, +2 Field Goal, +3 Triple, or Score Rectification)
        if (oldScore !== newScore) {
          const diffH = newH - oldH;
          const diffA = newA - oldA;

          if (diffH > 0 || diffA > 0) {
            const scoringTeam: 'HOME' | 'AWAY' = diffA > diffH ? 'AWAY' : 'HOME';
            const ptsAdded = Math.min(4, Math.max(1, scoringTeam === 'HOME' ? diffH : diffA));
            const scorerTeam =
              scoringTeam === 'HOME'
                ? newFix.homeTeam.shortName || newFix.homeTeam.name
                : newFix.awayTeam.shortName || newFix.awayTeam.name;

            const badgeText =
              ptsAdded >= 3
                ? `¡TRIPLE! (+${ptsAdded} PTS)`
                : ptsAdded === 1
                ? 'TIRO LIBRE (+1 PT)'
                : 'CANASTA (+2 PTS)';
            const iconEmoji = ptsAdded >= 3 ? '🎯' : '🏀';

            pushLiveGoalAlert({
              id: `nba-${newFix.id}-${newH}-${newA}-${Date.now()}`,
              sport: 'NBA',
              fixtureId: newFix.id,
              leagueName: newFix.league?.name || 'NBA',
              homeTeam: newFix.homeTeam.shortName || newFix.homeTeam.name,
              awayTeam: newFix.awayTeam.shortName || newFix.awayTeam.name,
              homeLogo: newFix.homeTeam.logo,
              awayLogo: newFix.awayTeam.logo,
              homeScore: newH,
              awayScore: newA,
              scoringTeam,
              minuteOrQuarter: quarterOnly,
              detailText: `+${ptsAdded} ${ptsAdded === 1 ? 'PT' : 'PTS'}`,
              alertKind: ptsAdded >= 3 ? 'BASKET_3PT' : ptsAdded === 1 ? 'BASKET_1PT' : 'BASKET_2PT',
              badgeText,
              subtitleText: `Anotó: ${scorerTeam} · Toca para cancha 2D`,
              iconEmoji,
              timestamp: Date.now(),
              isFavorite: true
            });
            return;
          } else if (diffH < 0 || diffA < 0) {
            pushLiveGoalAlert({
              id: `nba-corr-${newFix.id}-${newH}-${newA}-${Date.now()}`,
              sport: 'NBA',
              fixtureId: newFix.id,
              leagueName: newFix.league?.name || 'NBA',
              homeTeam: newFix.homeTeam.shortName || newFix.homeTeam.name,
              awayTeam: newFix.awayTeam.shortName || newFix.awayTeam.name,
              homeLogo: newFix.homeTeam.logo,
              awayLogo: newFix.awayTeam.logo,
              homeScore: newH,
              awayScore: newA,
              scoringTeam: 'NEUTRAL',
              minuteOrQuarter: quarterOnly,
              alertKind: 'VAR_DISALLOWED',
              badgeText: 'AJUSTE DE MARCADOR',
              subtitleText: 'Rectificación oficial de mesa NBA',
              iconEmoji: '⚠️',
              timestamp: Date.now(),
              isFavorite: true
            });
            return;
          }
        }

        // 2. Start & End of Quarters (Q1 Start, Q2, Halftime MT, Q3, Q4, OT, Final)
        if (oldFix.status === 'SCHEDULED' && newFix.status === 'IN_PLAY') {
          pushLiveGoalAlert({
            id: `nba-q1-${newFix.id}-${Date.now()}`,
            sport: 'NBA',
            fixtureId: newFix.id,
            leagueName: newFix.league?.name || 'NBA',
            homeTeam: newFix.homeTeam.shortName || newFix.homeTeam.name,
            awayTeam: newFix.awayTeam.shortName || newFix.awayTeam.name,
            homeLogo: newFix.homeTeam.logo,
            awayLogo: newFix.awayTeam.logo,
            homeScore: newH,
            awayScore: newA,
            scoringTeam: 'NEUTRAL',
            minuteOrQuarter: 'Q1',
            alertKind: 'PERIOD_CHANGE',
            badgeText: 'INICIO 1ER CUARTO (Q1)',
            subtitleText: 'Salto inicial en vivo',
            iconEmoji: '⏱️',
            timestamp: Date.now(),
            isFavorite: true
          });
        } else if (oldFix.status === 'IN_PLAY' && newFix.status === 'FINISHED') {
          pushLiveGoalAlert({
            id: `nba-fin-${newFix.id}-${Date.now()}`,
            sport: 'NBA',
            fixtureId: newFix.id,
            leagueName: newFix.league?.name || 'NBA',
            homeTeam: newFix.homeTeam.shortName || newFix.homeTeam.name,
            awayTeam: newFix.awayTeam.shortName || newFix.awayTeam.name,
            homeLogo: newFix.homeTeam.logo,
            awayLogo: newFix.awayTeam.logo,
            homeScore: newH,
            awayScore: newA,
            scoringTeam: 'NEUTRAL',
            minuteOrQuarter: 'FINAL',
            alertKind: 'PERIOD_CHANGE',
            badgeText: 'FINAL DEL PARTIDO',
            subtitleText: `Marcador final: ${newH} - ${newA}`,
            iconEmoji: '🏁',
            timestamp: Date.now(),
            isFavorite: true
          });
        } else if (
          newFix.status === 'IN_PLAY' &&
          oldFix.livePeriod &&
          newFix.livePeriod &&
          oldFix.livePeriod !== newFix.livePeriod
        ) {
          const isHalftime = newFix.livePeriod === 'HT';
          pushLiveGoalAlert({
            id: `nba-per-${newFix.id}-${newFix.livePeriod}-${Date.now()}`,
            sport: 'NBA',
            fixtureId: newFix.id,
            leagueName: newFix.league?.name || 'NBA',
            homeTeam: newFix.homeTeam.shortName || newFix.homeTeam.name,
            awayTeam: newFix.awayTeam.shortName || newFix.awayTeam.name,
            homeLogo: newFix.homeTeam.logo,
            awayLogo: newFix.awayTeam.logo,
            homeScore: newH,
            awayScore: newA,
            scoringTeam: 'NEUTRAL',
            minuteOrQuarter: quarterOnly,
            alertKind: 'PERIOD_CHANGE',
            badgeText: isHalftime ? 'FIN Q2 · MEDIO TIEMPO' : `FIN ${oldFix.livePeriod} · INICIO ${newFix.livePeriod}`,
            subtitleText: isHalftime ? 'Descanso de medio tiempo' : `En juego ${newFix.livePeriod}`,
            iconEmoji: isHalftime ? '⏸️' : '▶️',
            timestamp: Date.now(),
            isFavorite: true
          });
        }
      });

      if (!res.loadFailed) {
        setNbaFixtures(res.fixtures);
        setNbaLoadIssue({ failed: false, savedAt: res.savedAt });
      }
      if (changedNbaIds.length > 0) {
        triggerLiveFlashEffect(changedNbaIds);
      }

      // Keep open NBA modal synchronized in real time (score, quarters)
      setDetailModalPayload((prev) => {
        if (!prev || prev.type !== 'NBA') return prev;
        const updatedNbaFix = res.fixtures.find((f) => f.id === prev.fixture.id);
        if (!updatedNbaFix) return prev;
        return {
          type: 'NBA',
          fixture: updatedNbaFix,
          analysis: calculateNBAAnalysis(updatedNbaFix)
        };
      });
    }
  }, [activeSport, currentDate, fixtures, nbaFixtures, triggerLiveFlashEffect, detailModalPayload, favoriteFixtureIds, pushLiveGoalAlert]);

  useEffect(() => {
    const isModalViewingLiveMatch =
      Boolean(detailModalPayload) &&
      ['IN_PLAY', 'PAUSED', 'HALFTIME', 'EXTRA_TIME', 'PENALTY_SHOOTOUT'].includes(
        detailModalPayload?.fixture.status || ''
      );
    const intervalMs = isModalViewingLiveMatch ? 15000 : 20000;

    const handleTabVisible = () => {
      if (document.visibilityState === 'visible') {
        runLivePulseCheck();
      }
    };
    document.addEventListener('visibilitychange', handleTabVisible);

    const interval = setInterval(() => {
      // Si la app está en segundo plano o el teléfono tiene pantalla apagada, no consumir batería ni red
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      runLivePulseCheck();
    }, intervalMs);
    return () => {
      document.removeEventListener('visibilitychange', handleTabVisible);
      clearInterval(interval);
    };
  }, [runLivePulseCheck, detailModalPayload]);

  // Los partidos de hoy ya terminados se piden aparte: la lista en vivo solo trae los pendientes y en juego.
  useEffect(() => {
    if (currentDate !== getColombiaDateString(0)) {
      setFinishedToday([]);
      return;
    }
    let cancelled = false;
    fetchFinishedToday().then((list) => {
      if (!cancelled) setFinishedToday(list);
    });
    return () => {
      cancelled = true;
    };
  }, [currentDate, fixtures.length]);

  const dayFixtures = useMemo(() => {
    if (finishedToday.length === 0) return fixtures;
    const keyOf = (f: MatchFixture) => f.espnEventId || f.id;
    const finished = new Set(finishedToday.map(keyOf));
    return [...fixtures.filter((f) => !finished.has(keyOf(f))), ...finishedToday];
  }, [fixtures, finishedToday]);

  // Compute analyses for all upcoming matches
  const analysesMap: Record<string, MatchAnalysis> = useMemo(() => {
    const map: Record<string, MatchAnalysis> = {};
    dayFixtures.forEach((fix) => {
      map[fix.id] = calculateMatchAnalysis(fix);
    });
    return map;
  }, [dayFixtures]);

  // Filter based on search query, leagues and simple patterns completely in client memory
  const filteredFixtures = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();

    return dayFixtures.filter((f) => {
      // 1. Instant client-side search (0 API queries, 0 network requests!)
      // When user actively searches by text, search across ALL leagues & filters of the day
      if (q) {
        const homeName = f.homeTeam.name.toLowerCase();
        const awayName = f.awayTeam.name.toLowerCase();
        const leagueName = f.league.name.toLowerCase();
        const countryName = (f.league.country || '').toLowerCase();
        const starHome = (f.homeTeam.starPlayer?.name || '').toLowerCase();
        const starAway = (f.awayTeam.starPlayer?.name || '').toLowerCase();

        return (
          homeName.includes(q) ||
          awayName.includes(q) ||
          leagueName.includes(q) ||
          countryName.includes(q) ||
          starHome.includes(q) ||
          starAway.includes(q)
        );
      }

      // League filter (supports PRIME_CO with automatic fallback if 0 prime matches on a quiet day)
      if (selectedLeague === 'PRIME_CO') {
        const hasAnyPrimeToday = dayFixtures.some((item) => isColombianBookmakerPrimeLeague(item));
        if (hasAnyPrimeToday && !isColombianBookmakerPrimeLeague(f)) {
          return false;
        }
      } else if (selectedLeague !== 'ALL') {
        if (leagueKey(f) !== selectedLeague) {
          return false;
        }
      }

      if (showFavoritesOnly && !favoriteFixtureIds.has(f.id)) {
        return false;
      }

      return true;
    });
  }, [dayFixtures, selectedLeague, searchQuery, showFavoritesOnly, favoriteFixtureIds]);

  // Cross-Day Search Matches (finds when a searched team plays across the other 4 days of the 5-day calendar)
  const crossDaySearchMatches = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    if (q.length < 2) return [];

    const todayStr = getColombiaDateString(0);
    const tomorrowStr = getColombiaDateString(1);
    const day2Str = getColombiaDateString(2);
    const fiveDates = [0, 1, 2, 3, 4].map((offset) => getColombiaDateString(offset));

    const formatDayBadge = (dStr: string) => {
      if (dStr === todayStr) return 'Hoy';
      if (dStr === tomorrowStr) return 'Mañana';
      if (dStr === day2Str) return 'Pasado Mañana';
      try {
        const [y, m, d] = dStr.split('-').map(Number);
        const dateObj = new Date(y, m - 1, d);
        return dateObj.toLocaleDateString('es-CO', { weekday: 'short', day: 'numeric', month: 'short' });
      } catch {
        return dStr;
      }
    };

    const matches: Array<{
      dateStr: string;
      dateLabel: string;
      fixture: MatchFixture;
      analysis: MatchAnalysis;
    }> = [];

    fiveDates.forEach((dStr) => {
      if (dStr === currentDate) return;
      const dayList = multiDayFixturesMap[dStr] || [];
      dayList.forEach((f) => {
        const homeName = f.homeTeam.name.toLowerCase();
        const awayName = f.awayTeam.name.toLowerCase();
        const leagueName = f.league.name.toLowerCase();
        const starHome = (f.homeTeam.starPlayer?.name || '').toLowerCase();
        const starAway = (f.awayTeam.starPlayer?.name || '').toLowerCase();

        if (
          homeName.includes(q) ||
          awayName.includes(q) ||
          leagueName.includes(q) ||
          starHome.includes(q) ||
          starAway.includes(q)
        ) {
          matches.push({
            dateStr: dStr,
            dateLabel: formatDayBadge(dStr),
            fixture: f,
            analysis: calculateMatchAnalysis(f)
          });
        }
      });
    });

    return matches.slice(0, 15);
  }, [searchQuery, currentDate, multiDayFixturesMap]);

  // Torneos del día para el menú
  const dayLeagues = useMemo(() => groupByLeague(dayFixtures), [dayFixtures]);
  const activeLeagueLabel = dayLeagues.find((b) => b.key === selectedLeague)?.league.name || '';

  // Si el torneo elegido no juega el nuevo día, se quita el filtro.
  useEffect(() => {
    if (['ALL', 'PRIME_CO'].includes(selectedLeague) || dayLeagues.length === 0) return;
    if (!dayLeagues.some((b) => b.key === selectedLeague)) setSelectedLeague('ALL');
  }, [dayLeagues, selectedLeague]);

  const loadNBAMatches = useCallback(async (dateStr: string, forceRefresh = false) => {
    setIsNBALoading(true);
    try {
      const res = await fetchNBAFixtures(dateStr, { forceRefresh });
      setNbaFixtures(res.fixtures);
      setNbaLoadIssue({ failed: Boolean(res.loadFailed), savedAt: res.savedAt });
    } catch (err) {
      console.error('Error al cargar partidos de NBA:', err);
    } finally {
      setIsNBALoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeSport === 'NBA') {
      loadNBAMatches(currentDate, false);
    }
  }, [activeSport, currentDate, loadNBAMatches]);

  // Compute NBA analyses map
  const nbaAnalysesMap: Record<string, NBAAnalysis> = useMemo(() => {
    const map: Record<string, NBAAnalysis> = {};
    nbaFixtures.forEach((f) => {
      map[f.id] = calculateNBAAnalysis(f);
    });
    return map;
  }, [nbaFixtures]);

  // Pick Ledger: sella (insert-only) los picks pre-partido para auditoría real. Debounce 5s, 1 petición por lote.
  useEffect(() => {
    if (fixtures.length === 0 && nbaFixtures.length === 0) return;
    const t = window.setTimeout(() => {
      sealPrematchPicks(
        { fixtures, analyses: analysesMap },
        { fixtures: nbaFixtures, analyses: nbaAnalysesMap }
      );
    }, 5000);
    return () => window.clearTimeout(t);
  }, [fixtures, nbaFixtures, analysesMap, nbaAnalysesMap]);

  const basketballMenu = useMemo(() => groupByBasketLeague(nbaFixtures), [nbaFixtures]);

  // Filtered NBA fixtures
  const filteredNBAFixtures = useMemo(() => {
    const q = nbaSearchQuery.toLowerCase().trim();
    return nbaFixtures.filter((f) => {
      const searchable = [f.homeTeam.name, f.awayTeam.name, f.homeTeam.city, f.awayTeam.city, f.league?.name, basketLeague(f).name];
      if (q && !searchable.some((text) => text?.toLowerCase().includes(q))) return false;
      if (selectedBasketLeague !== 'ALL' && basketLeagueKey(f) !== selectedBasketLeague) return false;
      if (showFavoritesOnly && !favoriteFixtureIds.has(f.id)) {
        return false;
      }
      return true;
    });
  }, [nbaFixtures, nbaSearchQuery, selectedBasketLeague, showFavoritesOnly, favoriteFixtureIds]);

  // Toggle selection for a single fixture (memoized with useCallback)
  const handleToggleSelect = useCallback((fixtureId: string) => {
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      try {
        navigator.vibrate(25);
      } catch {
        // ignore
      }
    }
    setSelectedFixtureIds((prev) => {
      const next = new Set(prev);
      if (next.has(fixtureId)) {
        next.delete(fixtureId);
      } else {
        next.add(fixtureId);
      }
      return next;
    });
  }, []);

  // Prepare soccer items for export
  const getItemsForExport = (onlySelected = false): ExportItem[] => {
    let targets = filteredFixtures;
    if (onlySelected && selectedFixtureIds.size > 0) {
      targets = dayFixtures.filter((f) => selectedFixtureIds.has(f.id));
    }
    return targets
      .map((f) => ({ fixture: f, analysis: analysesMap[f.id] }))
      .filter((item): item is ExportItem => Boolean(item.analysis));
  };

  // Prepare NBA items for export
  const getNBAItemsForExport = (onlySelected = false): NBAExportItem[] => {
    let targets = filteredNBAFixtures;
    if (onlySelected && selectedFixtureIds.size > 0) {
      targets = filteredNBAFixtures.filter((f) => selectedFixtureIds.has(f.id));
    }
    return targets
      .map((f) => ({ fixture: f, analysis: nbaAnalysesMap[f.id] }))
      .filter((item): item is NBAExportItem => Boolean(item.analysis));
  };

  // Download handlers
  const handleDownloadExcel = async (onlySelected = false) => {
    const { exportToExcel, exportNBAToExcel } = await import('./services/exportService');
    if (activeSport === 'NBA') {
      const items = getNBAItemsForExport(onlySelected);
      if (items.length === 0) return;
      exportNBAToExcel(items, onlySelected ? 'Pronosticos_NBA_Seleccion' : 'Pronosticos_NBA');
    } else {
      const items = getItemsForExport(onlySelected);
      if (items.length === 0) return;
      exportToExcel(items, onlySelected ? 'Pronosticos_Seleccion' : 'Pronosticos_Futbol');
    }
  };

  const handleDownloadPDF = async (onlySelected = false) => {
    const { exportToPDF, exportNBAToPDF } = await import('./services/exportService');
    if (activeSport === 'NBA') {
      const items = getNBAItemsForExport(onlySelected);
      if (items.length === 0) return;
      const title = onlySelected
        ? `Selección de ${items.length} Partidos NBA`
        : `Partidos NBA (${currentDate})`;
      exportNBAToPDF(items, title);
    } else {
      const items = getItemsForExport(onlySelected);
      if (items.length === 0) return;
      const title = onlySelected
        ? `Selección de ${items.length} Partidos Próximos`
        : `Partidos Próximos (${currentDate})`;
      exportToPDF(items, title);
    }
  };

  const currentTotalVisible = activeSport === 'NBA' ? filteredNBAFixtures.length : filteredFixtures.length;

  const boardFixtures = soccerView === 'favorites' ? dayFixtures : filteredFixtures;
  const openSoccerMatch = (fixture: MatchFixture, analysis: MatchAnalysis, topic: TopicKey) => {
    setDetailTopic(topic);
    handleOpenSoccerDetail(fixture, analysis);
  };

  // En computador el panel nunca queda vacío: si no se ha elegido partido, muestra uno en vivo o el más probable.
  const panelDetail = useMemo(() => {
    if (soccerDetail || !isWide) return soccerDetail;
    const rank = (f: MatchFixture) => (isLiveMatch(f) ? 0 : offInfo(f) ? 3 : isFinishedMatch(f) ? 2 : 1);
    const best = (f: MatchFixture) => (analysesMap[f.id] && buildMatchPicks(f, analysesMap[f.id])?.picks.rec?.prob) || 0;
    const target = [...boardFixtures].sort((a, b) => rank(a) - rank(b) || best(b) - best(a))[0];
    return target ? { type: 'SOCCER' as const, fixture: target, analysis: analysesMap[target.id] || calculateMatchAnalysis(target) } : null;
  }, [soccerDetail, isWide, boardFixtures, analysesMap]);

  const openBasketMatch = (fixture: NBAMatchFixture, analysis: NBAAnalysis, topic: BasketballTopic) => {
    setBasketTopic(topic);
    handleOpenNBADetail(fixture, analysis);
  };

  const basketPanel = useMemo((): BasketPayload | null => {
    if (basketDetail || !isWide) return basketDetail;
    const rank = (f: NBAMatchFixture) => (isLiveGame(f) ? 0 : isFinishedGame(f) ? 2 : 1);
    const best = (f: NBAMatchFixture) => Math.max(nbaAnalysesMap[f.id]?.pHomeWin || 0, nbaAnalysesMap[f.id]?.pAwayWin || 0);
    const target = [...filteredNBAFixtures].sort((a, b) => Number(isNBA(b)) - Number(isNBA(a)) || rank(a) - rank(b) || best(b) - best(a))[0];
    return target ? { type: 'NBA', fixture: target, analysis: nbaAnalysesMap[target.id] || calculateNBAAnalysis(target) } : null;
  }, [basketDetail, isWide, filteredNBAFixtures, nbaAnalysesMap]);

  const isProFor = (status?: string) =>
    Boolean(
      freeAccessMode ||
      status === 'FINISHED' ||
      (activeLicenseInfo?.isValid && !activeLicenseInfo?.isExpired) ||
      activeLicenseInfo?.isPermanent ||
      localStorage.getItem('sportstats_admin_remember') === 'true' ||
      checkIsProClient()
    );

  const selectView = (view: SoccerView) => {
    window.scrollTo({ top: 0 });
    setSoccerView(view);
    setShowFavoritesOnly(view === 'favorites');
    if (view === 'games' && mainTab === 'LIVE') handleSelectMainTab('ALL_LEAGUES');
  };
  const showLive = () => {
    setSoccerView('games');
    setShowFavoritesOnly(false);
    handleSelectMainTab('LIVE');
  };
  const showAllLeagues = () => {
    setSelectedLeague('ALL');
    setSelectedBasketLeague('ALL');
  };
  const sidePanel = activeSport === 'NBA' ? basketPanel : panelDetail;
  const closeMobileDrawer = useCallback(() => setIsMobileDrawerOpen(false), []);

  const renderDetail = (payload: DetailMatchPayload, onClose?: () => void) => payload.type === 'NBA' ? (
    <BasketMatchDetail
      key={payload.fixture.id}
      fixture={payload.fixture}
      analysis={payload.analysis}
      startTopic={basketTopic}
      isPro={isProFor(payload.fixture.status)}
      isFavorite={favoriteFixtureIds.has(payload.fixture.id)}
      onToggleFavorite={handleToggleFavorite}
      onClose={onClose}
    />
  ) : (
    <SoccerMatchDetail
      key={payload.fixture.id}
      fixture={payload.fixture}
      analysis={payload.analysis}
      startTopic={detailTopic}
      isPro={isProFor(payload.fixture.status)}
      isFavorite={favoriteFixtureIds.has(payload.fixture.id)}
      onToggleFavorite={handleToggleFavorite}
      onClose={onClose}
    />
  );

  return (
    <>
      {!isAppUnlocked ? (
        <React.Suspense fallback={<div className="app-canvas min-h-screen" />}>
          <Entrance
          onUnlock={(result) => {
            setAuthTransition('LOGIN');
            setTimeout(() => {
              setIsAppUnlocked(true);
              setActiveLicenseInfo(result);
              setTimeout(() => {
                setAuthTransition(null);
              }, 400);
            }, 600);
          }}
          onOpenAdmin={() => setIsAdminModalOpen(true)}
          onOpenGuide={handleOpenGuideModal}
        />
        </React.Suspense>
      ) : (
        <div
          className="min-h-screen app-canvas flex flex-col lg:flex-row pb-20 lg:pb-0 transition-colors duration-200"
        >
          <SideMenu
            collapsed={isDesktopSidebarCollapsed}
            onToggleCollapsed={() => setIsDesktopSidebarCollapsed((prev) => !prev)}
            open={isMobileDrawerOpen}
            onClose={closeMobileDrawer}
            sport={activeSport}
            onSelectSport={handleSelectSport}
            view={soccerView}
            onSelectView={(view) => {
              if (view === 'games') showAllLeagues();
              selectView(view);
            }}
            isLive={soccerView === 'games' && mainTab === 'LIVE'}
            onSelectLive={() => {
              showAllLeagues();
              showLive();
            }}
            matchesCount={activeSport === 'SOCCER' ? dayFixtures.length : nbaFixtures.length}
            liveCount={activeSport === 'SOCCER' ? dayFixtures.filter(isLiveMatch).length : nbaFixtures.filter(isLiveGame).length}
            leagues={dayLeagues}
            selectedLeague={selectedLeague}
            onSelectLeague={(key) => {
              setSearchQuery('');
              setSelectedLeague(key);
              selectView('games');
            }}
            basketballLeagues={basketballMenu}
            selectedBasketballLeague={selectedBasketLeague}
            onSelectBasketballLeague={setSelectedBasketLeague}
            isAdmin={
              localStorage.getItem('sportstats_admin_remember') === 'true' ||
              Boolean(activeLicenseInfo?.clientName?.toLowerCase().includes('propietario'))
            }
            onLogoClick={handleSecretAdminLogoClick}
            onOpenAdmin={() => setIsAdminModalOpen(true)}
            onOpenGuide={() => handleOpenGuideModal('GUIDE')}
            onLogout={handleLogoutSession}
          />

          {/* Right Column: Minimalist Top Bar + Clean Quantitative Feed */}
          <div className="flex-1 flex flex-col min-w-0 relative z-10">
            {/* 0. Subscription Expiration Alert Banner */}
            <SubscriptionAlertBanner />

            {/* 1. Minimalist Top Bar */}
            <MainAppHeader
              freeAccessMode={freeAccessMode}
              activeLicenseInfo={activeLicenseInfo}
              visibleCount={currentTotalVisible}
              selectedCount={selectedFixtureIds.size}
              onClearSelection={() => setSelectedFixtureIds(new Set())}
              onDownloadExcel={handleDownloadExcel}
              onDownloadPDF={handleDownloadPDF}
              onLogoClick={handleSecretAdminLogoClick}
              onOpenAudit={() => handleOpenGuideModal('AUDIT')}
              onOpenTour={openTour}
              searchQuery={activeSport === 'NBA' ? nbaSearchQuery : searchQuery}
              onSearchChange={activeSport === 'NBA' ? handleNbaSearchChange : handleSoccerSearchChange}
            />

            {/* 2. Responsive Dual-Column Desktop Workspace (Left: Match Feed Slides Left | Right: Spotlight + Tactical Wire Above Footer) */}
            <div className="flex-1 w-full max-w-[1480px] mx-auto px-3 sm:px-5 py-4 sm:py-6 flex flex-col xl:flex-row items-start justify-center gap-4 2xl:gap-5 transition-all duration-300">
              <div className="flex-1 min-w-0 w-full transition-all duration-300 ease-out">
                {activeSport === 'SOCCER' ? (
                  <SoccerBoard
                    view={soccerView}
                    isLoading={isLoading}
                    fixtures={boardFixtures}
                    totalFixtures={dayFixtures.length}
                    analysesMap={analysesMap}
                    isMainLeaguesFilter={selectedLeague === 'PRIME_CO'}
                    leagueLabel={
                      selectedLeague === 'ALL' || filteredFixtures.length === dayFixtures.length
                        ? null
                        : selectedLeague === 'PRIME_CO' ? 'ligas principales' : activeLeagueLabel
                    }
                    onShowMainLeagues={() => setSelectedLeague('PRIME_CO')}
                    onClearFilters={() => {
                      setSearchQuery('');
                      setSelectedLeague('ALL');
                    }}
                    searchQuery={searchQuery}
                    isSearchingOtherDays={isSearchingOtherDays}
                    otherDayMatches={crossDaySearchMatches}
                    currentDate={currentDate}
                    onDateChange={handleSmartDateChange}
                    mainTab={mainTab}
                    onSelectMainTab={handleSelectMainTab}
                    favoriteIds={favoriteFixtureIds}
                    selectedIds={selectedFixtureIds}
                    onToggleSelect={handleToggleSelect}
                    onClearSelection={() => setSelectedFixtureIds(new Set())}
                    onDownloadExcel={handleDownloadExcel}
                    onDownloadPDF={handleDownloadPDF}
                    updatedIds={recentlyUpdatedFixtureIds}
                    activeId={isWide ? panelDetail?.fixture.id || null : null}
                    onOpen={openSoccerMatch}
                    onOpenAudit={openWeeklyAudit}
                  />
                ) : (
                  <BasketBoard
                    view={soccerView}
                    isLoading={isNBALoading}
                    loadIssue={nbaLoadIssue}
                    onRetry={() => loadNBAMatches(currentDate, true)}
                    fixtures={filteredNBAFixtures}
                    totalFixtures={nbaFixtures.length}
                    analysesMap={nbaAnalysesMap}
                    leagueLabel={basketballMenu.find((b) => b.key === selectedBasketLeague)?.league.name || null}
                    onClearFilters={() => {
                      setNbaSearchQuery('');
                      setSelectedBasketLeague('ALL');
                    }}
                    searchQuery={nbaSearchQuery}
                    currentDate={currentDate}
                    onDateChange={handleSmartDateChange}
                    mainTab={mainTab}
                    onSelectMainTab={handleSelectMainTab}
                    selectedIds={selectedFixtureIds}
                    onToggleSelect={handleToggleSelect}
                    onClearSelection={() => setSelectedFixtureIds(new Set())}
                    onDownloadExcel={handleDownloadExcel}
                    onDownloadPDF={handleDownloadPDF}
                    updatedIds={recentlyUpdatedFixtureIds}
                    activeId={isWide ? basketPanel?.fixture.id || null : null}
                    onOpen={openBasketMatch}
                    onOpenAudit={openWeeklyAudit}
                  />
                )}
              </div>

              {/* Panel de detalle en computador */}
              {isWide && sidePanel && soccerView !== 'hits' && (
                <aside className="gx-panel w-[460px] 2xl:w-[520px] shrink-0">{renderDetail(sidePanel)}</aside>
              )}
            </div>

            {/* Two-Tier Institutional & Legal Shield Footer */}
            <AppFooter onOpenHelp={handleOpenGuideModal} onOpenFeedback={() => setIsFeedbackModalOpen(true)} />
          </div>

          {/* Non-intrusive User Feedback & Rating Widget (Admin-Only Inbox) */}
          <UserFeedbackWidget
            isOpen={isFeedbackModalOpen}
            onOpen={() => setIsFeedbackModalOpen(true)}
            onClose={() => setIsFeedbackModalOpen(false)}
          />

          {/* Modal de Pagos y Activación VIP ($9.900 COP / $3.50 USD) */}
          {isVipModalOpen && (
            <React.Suspense fallback={null}>
              <VipPaymentModal
                isOpen={isVipModalOpen}
                onClose={() => setIsVipModalOpen(false)}
                userEmail={(() => {
                  try {
                    const raw = localStorage.getItem('sportstats_auth_user');
                    if (raw) {
                      const u = JSON.parse(raw);
                      return u.email || u.username;
                    }
                  } catch {}
                  return activeLicenseInfo?.clientName;
                })()}
                onCodeRedeemed={(newExpires) => {
                  const devId = getOrCreateDeviceId();
                  const diff = newExpires - Date.now();
                  const calcDays = Math.max(0, Math.ceil(diff / (24 * 60 * 60 * 1000)));
                  const newToken = createLicenseToken(devId, `${calcDays}D` as any, newExpires);
                  const updatedResult: LicenseValidationResult = {
                    isValid: true,
                    status: 'ACTIVE',
                    message: 'Licencia actualizada con éxito',
                    isPermanent: false,
                    isExpired: false,
                    expiryTimestamp: newExpires,
                    expiryDateFormatted: new Date(newExpires).toLocaleDateString('es-ES'),
                    daysRemaining: calcDays,
                    targetDeviceId: devId,
                    planLabel: `Pase VIP (${calcDays} Días)`,
                    clientName: activeLicenseInfo?.clientName
                  };
                  saveActiveLicense(newToken.key, updatedResult);
                  setActiveLicenseInfo(updatedResult);
                }}
              />
            </React.Suspense>
          )}

          {/* Fixed Mobile Bottom Navigation Bar (Thumb Zone) */}
          <MobileBottomNav
            view={soccerView}
            onView={selectView}
            liveMatchesCount={activeSport === 'SOCCER' ? fixtures.filter(isLiveMatch).length : nbaFixtures.filter(isLiveGame).length}
            onOpenDrawer={() => setIsMobileDrawerOpen(true)}
          />

          {/* Offline Connectivity Toast Indicator */}
          <OfflineIndicator />

          {/* Compact Floating In-App Live Alerts (Strictly Favorites-Only) */}
          <LiveAlertsOverlay
            liveGoalAlerts={liveGoalAlerts}
            onAlertClick={(alert) => {
              if (alert.sport === 'SOCCER') {
                const fix = fixtures.find((f) => f.id === alert.fixtureId);
                if (fix) {
                  handleOpenSoccerDetail(fix, analysesMap[fix.id] || calculateMatchAnalysis(fix));
                }
              } else {
                const fix = nbaFixtures.find((f) => f.id === alert.fixtureId);
                if (fix) {
                  handleOpenNBADetail(fix, nbaAnalysesMap[fix.id] || calculateNBAAnalysis(fix));
                }
              }
            }}
            onDismissAlert={(alertId) => setLiveGoalAlerts((prev) => prev.filter((a) => a.id !== alertId))}
          />
        </div>
      )}

      {/* Modal Independiente: Histórico Semanal / Auditoría Verificada (accesible con o sin sesión; debajo de MatchDetailModal) */}
      {isWeeklyAuditOpen && (
        <ResultsWindow onClose={() => setIsWeeklyAuditOpen(false)} onSelectPick={handleSelectAuditPick} loadingPickId={loadingAuditPickId} />
      )}

      {detailModalPayload && isDetailOverlayOpen && (
        <DetailOverlay onClose={() => setDetailModalPayload(null)}>
          {renderDetail(detailModalPayload, () => setDetailModalPayload(null))}
        </DetailOverlay>
      )}

      {/* Ventanas flotantes */}
      <AppModalsContainer
        isAdminModalOpen={isAdminModalOpen}
        onCloseAdminModal={() => setIsAdminModalOpen(false)}
        isGuideOpen={isGuideOpen}
        onCloseGuideModal={() => setIsGuideOpen(false)}
        guideInitialTab={guideInitialTab}
        isOnboardingTourOpen={isOnboardingTourOpen}
        onCloseOnboardingTour={() => setIsOnboardingTourOpen(false)}
        onOpenTour={isAppUnlocked ? openTour : undefined}
      />

      {authTransition && (
        <div className="gx gx-hello" role="status">
          <img className="mark" src="/icon.png" alt="" />
          <Brand />
          <p>{authTransition === 'LOGOUT' ? 'Cerraste sesión' : `Hola${activeLicenseInfo?.clientName ? `, ${activeLicenseInfo.clientName.split(' ')[0]}` : ''}`}</p>
        </div>
      )}
    </>
  );
}

