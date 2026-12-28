import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Radio,
  Layers,
  Percent,
  Box,
  BarChart3,
  ShieldCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Sun,
  Moon
} from 'lucide-react';
import { useThemeMode } from '../services/themeService';
import {
  getOrCreateDeviceId,
  saveActiveLicense,
  createLicenseToken,
  LicenseValidationResult
} from '../services/licenseService';
import { SportStatsLogo } from './SportStatsLogo';
import { getBrowserSupabase, signInWithGoogleOAuth } from '../services/supabaseBrowser';
import { MatchFixture, NBAMatchFixture } from '../types';
import { calculateMatchAnalysis } from '../services/mathEngine';
import { calculateNBAAnalysis } from '../services/nbaEngine';
import { getSoccerDidacticAdvice, getNBADidacticAdvice } from '../services/didacticService';
import { getLocalUpcomingCache, getColombiaDateString, fetchUpcomingFixtures } from '../services/apiService';
import { fetchNBAFixtures } from '../services/nbaApiService';
import { useHistoricalAudit } from '../services/historicalAuditService';

interface AccessLockScreenProps {
  fixtures?: MatchFixture[];
  nbaFixtures?: NBAMatchFixture[];
  onUnlock: (result: LicenseValidationResult, key: string) => void;
  onOpenAdmin: () => void;
  onOpenGuide?: (tab: 'GUIDE' | 'GLOSSARY' | 'LEGAL' | 'AUDIT') => void;
}

// Cálculo dinámico de la semana ISO actual para la auditoría de certeza
const getISOWeekInfo = () => {
  const d = new Date();
  const date = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((date.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
  return { weekNo, year: date.getUTCFullYear() };
};

// Revelado suave por desvanecido al hacer scroll en móvil (respetando prefers-reduced-motion)
const ScrollFadeReveal: React.FC<{
  children: React.ReactNode;
  delayMs?: number;
  className?: string;
}> = ({ children, delayMs = 0, className = '' }) => {
  const ref = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || window.innerWidth >= 1024;
  });

  useEffect(() => {
    if (visible) return;
    const node = ref.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { threshold: 0.12, rootMargin: '0px 0px -24px 0px' }
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, [visible]);

  return (
    <div
      ref={ref}
      style={delayMs > 0 ? { transitionDelay: `${delayMs}ms` } : undefined}
      className={`transition-[opacity,transform] duration-500 ease-out lg:transition-none lg:opacity-100 lg:translate-y-0 ${
        visible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-4'
      } ${className}`}
    >
      {children}
    </div>
  );
};

const LANDING_FEATURES = [
  {
    icon: Radio,
    title: 'Seguimiento en Vivo',
    desc: 'Marcadores, minuto real y alertas al instante.'
  },
  {
    icon: Layers,
    title: '6 Picks por Partido',
    desc: 'Mercado principal, goles, córners, tarjetas y props.'
  },
  {
    icon: Percent,
    title: 'Probabilidades Reales',
    desc: 'Porcentajes claros por juego frente a las cuotas del mercado.'
  },
  {
    icon: Box,
    title: 'Cancha 2.5D y Radar',
    desc: 'Visualización táctica y ritmo en Fútbol y NBA.'
  },
  {
    icon: BarChart3,
    title: 'Estadísticas por Juego',
    desc: 'Forma reciente, lesiones y rendimiento equipo por equipo.'
  },
  {
    icon: ShieldCheck,
    title: 'Auditoría Inmutable',
    desc: 'Cada pronóstico se sella antes del inicio del partido.'
  }
];

// Duelo real para el dock inferior de la portada (nunca datos inventados)
interface FeaturedMarqueeDuel {
  id: string;
  sport: 'SOCCER' | 'NBA';
  league: string;
  statusText: string;
  isLive: boolean;
  pillLabel: string;
  homeTeam: {
    name: string;
    shortName: string;
    logo: string;
    xg?: number;
    score?: number;
    formation?: string;
    metaTag?: string;
  };
  awayTeam: {
    name: string;
    shortName: string;
    logo: string;
    xg?: number;
    score?: number;
    formation?: string;
    metaTag?: string;
  };
  livePossession?: { home: number; away: number };
  winSplit?: { home: number; away: number };
  topPick: { label: string; odd: number; certainty: number; market: string };
}

export const AccessLockScreen: React.FC<AccessLockScreenProps> = ({
  fixtures,
  nbaFixtures,
  onUnlock,
  onOpenAdmin,
  onOpenGuide
}) => {
  const [deviceId, setDeviceId] = useState('');
  const [friendlyDeviceName, setFriendlyDeviceName] = useState('');
  const [googleLoading, setGoogleLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [acceptedLegal, setAcceptedLegal] = useState<boolean>(false);

  // Control interactivo del Deck deslizable de ventajas (Opción 4)
  const featureDeckRef = useRef<HTMLDivElement | null>(null);
  const [activeFeatureIdx, setActiveFeatureIdx] = useState(0);

  const handleFeatureDeckScroll = () => {
    const el = featureDeckRef.current;
    if (!el) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    if (maxScroll <= 0) {
      setActiveFeatureIdx(0);
      return;
    }
    const ratio = el.scrollLeft / maxScroll;
    const idx = Math.min(
      LANDING_FEATURES.length - 1,
      Math.max(0, Math.round(ratio * (LANDING_FEATURES.length - 1)))
    );
    setActiveFeatureIdx(idx);
  };

  const scrollFeatureDeck = (direction: -1 | 1) => {
    const el = featureDeckRef.current;
    if (!el) return;
    const step = Math.max(240, Math.round(el.clientWidth * 0.65));
    el.scrollBy({ left: direction * step, behavior: 'smooth' });
  };

  // Información semanal y eficiencia auditada calculada en tiempo real
  const weekInfo = getISOWeekInfo();
  const auditSummary = useHistoricalAudit();
  const { isLight, toggleTheme } = useThemeMode();

  // Partidos reales cargados de forma proactiva (hoy, o mañana si hoy ya no quedan partidos)
  const [loadedSoccer, setLoadedSoccer] = useState<MatchFixture[]>([]);
  const [loadedNba, setLoadedNba] = useState<NBAMatchFixture[]>([]);
  const [isSoccerTomorrow, setIsSoccerTomorrow] = useState(false);
  const [isNbaTomorrow, setIsNbaTomorrow] = useState(false);
  const [isLoadingDock, setIsLoadingDock] = useState(true);

  useEffect(() => {
    let active = true;
    const today = getColombiaDateString(0);
    const tomorrow = getColombiaDateString(1);

    const loadSoccer = async () => {
      const cachedToday = getLocalUpcomingCache(today);
      if (cachedToday?.fixtures?.length) {
        if (active) setLoadedSoccer(cachedToday.fixtures);
        return;
      }
      try {
        const resToday = await fetchUpcomingFixtures(today, { forceRefresh: false });
        if (active && resToday.fixtures?.length) {
          setLoadedSoccer(resToday.fixtures);
          return;
        }
        const resTomorrow = await fetchUpcomingFixtures(tomorrow, { forceRefresh: false });
        if (active && resTomorrow.fixtures?.length) {
          setLoadedSoccer(resTomorrow.fixtures);
          setIsSoccerTomorrow(true);
        }
      } catch {
        // ignore network error
      }
    };

    const loadNba = async () => {
      try {
        const nbaCache = localStorage.getItem(`basketstats_nba_v8_${today}`);
        if (nbaCache) {
          const parsed = JSON.parse(nbaCache);
          if (Array.isArray(parsed.fixtures) && parsed.fixtures.length > 0) {
            if (active) setLoadedNba(parsed.fixtures);
            return;
          }
        }
      } catch {
        // ignore
      }
      try {
        const resToday = await fetchNBAFixtures(today, { forceRefresh: false });
        if (active && resToday.fixtures?.length) {
          setLoadedNba(resToday.fixtures);
          return;
        }
        const resTomorrow = await fetchNBAFixtures(tomorrow, { forceRefresh: false });
        if (active && resTomorrow.fixtures?.length) {
          setLoadedNba(resTomorrow.fixtures);
          setIsNbaTomorrow(true);
        }
      } catch {
        // ignore network error
      }
    };

    Promise.all([loadSoccer(), loadNba()]).finally(() => {
      if (active) setIsLoadingDock(false);
    });

    return () => {
      active = false;
    };
  }, []);

  // 1. Obtener partidos reales del día (de props, de estado o de caché local v8)
  const allSoccerFixtures = useMemo<MatchFixture[]>(() => {
    if (fixtures && fixtures.length > 0) return fixtures;
    if (loadedSoccer.length > 0) return loadedSoccer;
    try {
      const targetDate = getColombiaDateString(0);
      const cached = getLocalUpcomingCache(targetDate);
      if (cached && Array.isArray(cached.fixtures) && cached.fixtures.length > 0) {
        return cached.fixtures;
      }
    } catch {
      // ignore
    }
    return [];
  }, [fixtures, loadedSoccer]);

  const allNbaFixtures = useMemo<NBAMatchFixture[]>(() => {
    if (nbaFixtures && nbaFixtures.length > 0) return nbaFixtures;
    if (loadedNba.length > 0) return loadedNba;
    try {
      const targetDate = getColombiaDateString(0);
      const raw = localStorage.getItem(`basketstats_nba_v8_${targetDate}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed.fixtures) && parsed.fixtures.length > 0) {
          return parsed.fixtures;
        }
      }
    } catch {
      // ignore
    }
    return [];
  }, [nbaFixtures, loadedNba]);

  // 2. Joya #1 REAL de Fútbol y NBA usando EXACTAMENTE el mismo motor/ranking que Top Picks dentro de la app
  const topSoccerDuel = useMemo<FeaturedMarqueeDuel | null>(() => {
    if (allSoccerFixtures.length === 0) return null;
    const activeSoccer = allSoccerFixtures.filter((f) => !['FINISHED', 'CANCELLED', 'POSTPONED', 'SUSPENDED'].includes(f.status));
    const pool = activeSoccer.length > 0 ? activeSoccer : allSoccerFixtures;
    const dayPrefix = !fixtures?.length && isSoccerTomorrow ? 'Mañana' : 'Hoy';

    const ranked = pool
      .map((f) => {
        try {
          const analysis = calculateMatchAnalysis(f);
          const advice = getSoccerDidacticAdvice(f, analysis);
          const pick = analysis.verdict?.topSafePick;
          const prob = advice?.topPick?.probability ?? pick?.probability ?? 0;
          const isGreen = advice?.signal === 'GREEN' || prob >= 68;
          return { f, analysis, advice, pick, prob, isGreen };
        } catch {
          return null;
        }
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x && x.prob > 0))
      .sort((a, b) => {
        if (a.isGreen !== b.isGreen) return a.isGreen ? -1 : 1;
        return b.prob - a.prob;
      });

    const best = ranked[0];
    if (!best) return null;

    const { f, analysis, advice, pick, prob } = best;
    const isLive = f.status === 'IN_PLAY';
    const isFT = f.status === 'FINISHED';
    const statusText = isLive
      ? `${f.currentScore?.minute || f.score?.minute || 45}' EN VIVO`
      : isFT
      ? 'FINAL'
      : `${dayPrefix} ${f.time || ''}`.trim();

    const hShort = f.homeTeam.shortName || f.homeTeam.name.slice(0, 3).toUpperCase();
    const aShort = f.awayTeam.shortName || f.awayTeam.name.slice(0, 3).toUpperCase();
    const homePoss = f.liveStats?.home?.possessionPct;
    const awayPoss = f.liveStats?.away?.possessionPct;
    const hasRealPossession =
      typeof homePoss === 'number' &&
      typeof awayPoss === 'number' &&
      homePoss > 0 &&
      awayPoss > 0;
    const pH = Math.round(analysis.dixonColes?.pHomeWin ?? 50);
    const pA = Math.round(analysis.dixonColes?.pAwayWin ?? 50);
    const totalTwoWay = Math.max(1, pH + pA);

    return {
      id: `real-duel-${f.id}`,
      sport: 'SOCCER',
      league: f.league?.name || 'Competición Oficial',
      statusText,
      isLive,
      pillLabel: `${hShort} vs ${aShort}`,
      homeTeam: {
        name: f.homeTeam.name,
        shortName: hShort,
        logo: f.homeTeam.logo || '',
        xg: analysis.dixonColes?.lambdaHome,
        score: isLive || isFT ? (f.currentScore?.home ?? f.score?.home ?? 0) : undefined,
        formation: f.liveRosters?.homeFormation || undefined,
        metaTag: f.homeTeam.form?.length ? f.homeTeam.form.slice(0, 5).join('') : undefined
      },
      awayTeam: {
        name: f.awayTeam.name,
        shortName: aShort,
        logo: f.awayTeam.logo || '',
        xg: analysis.dixonColes?.lambdaAway,
        score: isLive || isFT ? (f.currentScore?.away ?? f.score?.away ?? 0) : undefined,
        formation: f.liveRosters?.awayFormation || undefined,
        metaTag: f.awayTeam.form?.length ? f.awayTeam.form.slice(0, 5).join('') : undefined
      },
      livePossession: hasRealPossession
        ? { home: Math.round(homePoss), away: Math.round(awayPoss) }
        : undefined,
      winSplit: {
        home: Math.round((pH / totalTwoWay) * 100),
        away: 100 - Math.round((pH / totalTwoWay) * 100)
      },
      topPick: {
        label: pick?.plainTitle || advice?.topPick?.label || pick?.label || 'Más de 1.5 Goles',
        odd: advice?.topPick?.fairOdd || pick?.fairOdd || 1.55,
        certainty: prob,
        market: 'Pick Principal'
      }
    };
  }, [allSoccerFixtures, fixtures?.length, isSoccerTomorrow]);

  const topNbaDuel = useMemo<FeaturedMarqueeDuel | null>(() => {
    if (allNbaFixtures.length === 0) return null;
    const activeNba = allNbaFixtures.filter((n) => n.status !== 'FINISHED');
    const pool = activeNba.length > 0 ? activeNba : allNbaFixtures;
    const dayPrefix = !nbaFixtures?.length && isNbaTomorrow ? 'Mañana' : 'Hoy';

    const ranked = pool
      .map((topNba) => {
        try {
          const nbaAnalysis = calculateNBAAnalysis(topNba);
          const advice = getNBADidacticAdvice(topNba, nbaAnalysis);
          const fallbackProb = Math.max(nbaAnalysis.pHomeWin, nbaAnalysis.pAwayWin);
          const prob = advice?.topPick?.probability ?? fallbackProb;
          const isGreen = advice?.signal === 'GREEN' || prob >= 68;
          return { topNba, nbaAnalysis, advice, prob, isGreen };
        } catch {
          return null;
        }
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x && x.prob > 0))
      .sort((a, b) => {
        if (a.isGreen !== b.isGreen) return a.isGreen ? -1 : 1;
        return b.prob - a.prob;
      });

    const best = ranked[0];
    if (!best) return null;

    const { topNba, nbaAnalysis, advice, prob } = best;
    const isLive = topNba.status === 'IN_PLAY';
    const isFT = topNba.status === 'FINISHED';
    const homeFav = nbaAnalysis.pHomeWin >= nbaAnalysis.pAwayWin;
    const favTeam = homeFav ? topNba.homeTeam.shortName : topNba.awayTeam.shortName;
    const realOdd = homeFav
      ? topNba.externalOdds?.homeMoneyline || topNba.consensusOdds?.homeMoneyline
      : topNba.externalOdds?.awayMoneyline || topNba.consensusOdds?.awayMoneyline;

    const pickOdd =
      advice?.topPick?.fairOdd ||
      (typeof realOdd === 'number' && realOdd > 1.05
        ? realOdd
        : Math.max(1.18, Math.round((100 / Math.max(50, prob)) * 100) / 100));

    const nbaHomePct = Math.round(nbaAnalysis.pHomeWin);
    return {
      id: `real-nba-${topNba.id}`,
      sport: 'NBA',
      league: topNba.league?.name || 'NBA · Baloncesto Profesional',
      statusText: isLive ? 'EN VIVO' : isFT ? 'FINAL' : `${dayPrefix} ${topNba.time || ''}`.trim(),
      isLive,
      pillLabel: `${topNba.homeTeam.shortName} vs ${topNba.awayTeam.shortName}`,
      homeTeam: {
        name: topNba.homeTeam.name,
        shortName: topNba.homeTeam.shortName,
        logo: topNba.homeTeam.logo || '',
        score: isLive || isFT ? (topNba.currentScore?.home ?? 0) : undefined,
        metaTag:
          topNba.homeTeam.wins || topNba.homeTeam.losses
            ? `${topNba.homeTeam.wins}-${topNba.homeTeam.losses}`
            : topNba.homeTeam.conference || undefined
      },
      awayTeam: {
        name: topNba.awayTeam.name,
        shortName: topNba.awayTeam.shortName,
        logo: topNba.awayTeam.logo || '',
        score: isLive || isFT ? (topNba.currentScore?.away ?? 0) : undefined,
        metaTag:
          topNba.awayTeam.wins || topNba.awayTeam.losses
            ? `${topNba.awayTeam.wins}-${topNba.awayTeam.losses}`
            : topNba.awayTeam.conference || undefined
      },
      winSplit: {
        home: nbaHomePct,
        away: Math.max(0, 100 - nbaHomePct)
      },
      topPick: {
        label: advice?.topPick?.label || `Gana ${favTeam} (ML)`,
        odd: pickOdd,
        certainty: Math.round(prob * 10) / 10,
        market: 'Pick NBA'
      }
    };
  }, [allNbaFixtures, nbaFixtures?.length, isNbaTomorrow]);

  // Detector secreto de 3 clics en el logo original para abrir el panel de Administrador
  const tapCountRef = useRef(0);
  const tapTimerRef = useRef<NodeJS.Timeout | null>(null);

  const handleSecretLogoClick = () => {
    tapCountRef.current += 1;
    if (tapCountRef.current >= 3) {
      if (tapTimerRef.current) clearTimeout(tapTimerRef.current);
      tapCountRef.current = 0;
      onOpenAdmin();
      return;
    }

    if (tapTimerRef.current) clearTimeout(tapTimerRef.current);
    tapTimerRef.current = setTimeout(() => {
      tapCountRef.current = 0;
    }, 1500);
  };

  // Inicialización de huella de dispositivo
  useEffect(() => {
    const id = getOrCreateDeviceId();
    setDeviceId(id);

    let devName = 'Dispositivo Web';
    if (typeof navigator !== 'undefined') {
      const ua = navigator.userAgent || '';
      const platform = navigator.platform || '';
      const isIOS = /iPhone|iPad|iPod/i.test(ua);
      const isAndroid = /Android/i.test(ua);
      const isMac = /Mac/i.test(platform);
      const isWin = /Win/i.test(platform);

      let browser = 'Navegador';
      if (/Chrome/i.test(ua) && !/Edg/i.test(ua)) browser = 'Chrome';
      else if (/Safari/i.test(ua) && !/Chrome/i.test(ua)) browser = 'Safari';
      else if (/Firefox/i.test(ua)) browser = 'Firefox';
      else if (/Edg/i.test(ua)) browser = 'Edge';

      if (isIOS) devName = `iPhone · ${browser}`;
      else if (isAndroid) devName = `Android · ${browser}`;
      else if (isMac) devName = `Mac · ${browser}`;
      else if (isWin) devName = `Windows · ${browser}`;
      else devName = `${platform.slice(0, 10)} · ${browser}`;
    }
    setFriendlyDeviceName(devName);
  }, []);

  // Procesa el acceso único con Google (Doble propósito: Registro automático si es nuevo + Login instantáneo si ya existe)
  const processGoogleLogin = useCallback(
    async (
      cleanEmail: string,
      cleanName?: string,
      accessToken?: string,
      providerToken?: string
    ) => {
      setGoogleLoading(true);
      setAuthError(null);

      const devId = deviceId || getOrCreateDeviceId();
      const devName = friendlyDeviceName || 'Dispositivo Web';

      try {
        const res = await fetch('/api/auth/google', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: cleanEmail.trim().toLowerCase(),
            displayName: (cleanName || cleanEmail.split('@')[0]).trim(),
            deviceId: devId,
            deviceName: devName,
            fingerprint: devId,
            accessToken: accessToken || '',
            providerToken: providerToken || ''
          })
        });

        const data = await res.json();

        if (data.success && data.user) {
          const safeUser = { ...data.user, pin: '[PROTECTED]' };
          localStorage.setItem('sportstats_auth_user', JSON.stringify(safeUser));
          localStorage.setItem(
            'sportstats_client_name',
            data.user.displayName || data.user.username
          );

          if (data.sessionToken) {
            localStorage.setItem('sportstats_session_jwt', data.sessionToken);
            sessionStorage.setItem('sportstats_session_jwt', data.sessionToken);
          }

          if (data.user.role === 'admin') {
            localStorage.setItem('sportstats_admin_remember', 'true');
          } else {
            localStorage.removeItem('sportstats_admin_saved_pin');
            localStorage.removeItem('sportstats_admin_remember');
            sessionStorage.removeItem('futbolstats_admin_pin');
          }

          const sessionToken = createLicenseToken(
            devId,
            data.user.role === 'admin' ? 'PERMANENT' : (data.user.planType as any) || '30D',
            data.user.expiresAt || undefined
          );
          const expFormatted = data.user.expiresAt
            ? new Date(data.user.expiresAt).toLocaleDateString('es-ES')
            : 'Permanente (Vitalicio)';

          const daysRemaining = data.user.expiresAt
            ? Math.max(0, Math.ceil((data.user.expiresAt - Date.now()) / (24 * 60 * 60 * 1000)))
            : null;

          const isUserExpired = !data.isPro;
          const unlockResult: LicenseValidationResult = {
            isValid: true,
            status: isUserExpired ? 'EXPIRED' : 'ACTIVE',
            message: data.message || 'Autenticación exitosa',
            isPermanent: data.user.expiresAt === null,
            isExpired: isUserExpired,
            expiryTimestamp: data.user.expiresAt,
            expiryDateFormatted: expFormatted,
            daysRemaining,
            targetDeviceId: devId,
            planLabel: data.user.planLabel || 'Acceso Libre Promocional',
            clientName: data.user.displayName || data.user.username
          };

          saveActiveLicense(sessionToken.key, unlockResult);
          onUnlock(unlockResult, sessionToken.key);
          return true;
        } else {
          setAuthError(data.message || 'No se pudo completar el acceso con Google.');
          return false;
        }
      } catch {
        setAuthError('Error de conexión con el servidor. Por favor intenta de nuevo.');
        return false;
      } finally {
        setGoogleLoading(false);
      }
    },
    [deviceId, friendlyDeviceName, onUnlock]
  );

  // Listener automático para el retorno de Google OAuth vía Supabase
  useEffect(() => {
    const rawHash = window.location.hash.startsWith('#')
      ? window.location.hash.substring(1)
      : window.location.hash;
    const hashParams = new URLSearchParams(rawHash);
    const searchParams = new URLSearchParams(window.location.search);

    const hashAccessToken =
      hashParams.get('access_token') || searchParams.get('access_token');
    const providerToken =
      hashParams.get('provider_token') || searchParams.get('provider_token');

    if (hashAccessToken || providerToken) {
      sessionStorage.removeItem('gmetrics_oauth_in_progress');
      sessionStorage.removeItem('gmetrics_registration_pending');
      window.history.replaceState(null, '', window.location.pathname);

      let extractedEmail = '';
      let extractedName = '';

      const tokenForPayload = hashAccessToken || providerToken || '';
      try {
        const parts = tokenForPayload.split('.');
        if (parts.length === 3) {
          const base64Url = parts[1];
          const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
          const jsonPayload = decodeURIComponent(
            atob(base64)
              .split('')
              .map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
              .join('')
          );
          const payload = JSON.parse(jsonPayload);
          extractedEmail = payload.email || payload.user_metadata?.email || '';
          extractedName =
            payload.user_metadata?.full_name ||
            payload.user_metadata?.name ||
            payload.name ||
            '';
        }
      } catch (err) {
        console.warn('Extracción de payload JWT diferida a backend:', err);
      }

      if (extractedEmail) {
        processGoogleLogin(
          extractedEmail,
          extractedName,
          hashAccessToken || undefined,
          providerToken || undefined
        );
        return;
      }
    }

    const hasOAuthParams =
      window.location.hash.includes('access_token') ||
      window.location.search.includes('code') ||
      sessionStorage.getItem('gmetrics_oauth_in_progress') === 'true';

    if (!hasOAuthParams) return;

    let isCancelled = false;
    getBrowserSupabase().then((supabase) => {
      if (!supabase || isCancelled) return;
      supabase.auth.getSession().then(({ data: { session } }) => {
        if (!isCancelled && session?.user?.email) {
          sessionStorage.removeItem('gmetrics_oauth_in_progress');
          sessionStorage.removeItem('gmetrics_registration_pending');
          if (window.location.hash.includes('access_token')) {
            window.history.replaceState(null, '', window.location.pathname);
          }
          processGoogleLogin(
            session.user.email,
            session.user.user_metadata?.full_name || session.user.user_metadata?.name,
            session.access_token,
            session.provider_token || undefined
          );
        }
      });

      const {
        data: { subscription }
      } = supabase.auth.onAuthStateChange((event, session) => {
        if (
          !isCancelled &&
          (event === 'SIGNED_IN' || event === 'USER_UPDATED') &&
          session?.user?.email
        ) {
          sessionStorage.removeItem('gmetrics_oauth_in_progress');
          sessionStorage.removeItem('gmetrics_registration_pending');
          if (window.location.hash.includes('access_token')) {
            window.history.replaceState(null, '', window.location.pathname);
          }
          processGoogleLogin(
            session.user.email,
            session.user.user_metadata?.full_name || session.user.user_metadata?.name,
            session.access_token,
            session.provider_token || undefined
          );
        }
      });

      return () => {
        subscription.unsubscribe();
      };
    });

    return () => {
      isCancelled = true;
    };
  }, [processGoogleLogin]);

  // Acción única: Continuar con Google (Registro + Inicio de Sesión en 1 clic)
  const handleContinueWithGoogle = async () => {
    setAuthError(null);
    if (!acceptedLegal) {
      setAuthError(
        'Por favor acepta los Términos de Servicio y Habeas Data (+18) para ingresar.'
      );
      return;
    }
    setGoogleLoading(true);
    sessionStorage.removeItem('gmetrics_registration_pending');
    sessionStorage.setItem('gmetrics_oauth_in_progress', 'true');
    const { error } = await signInWithGoogleOAuth();
    if (error) {
      setGoogleLoading(false);
      setAuthError(error.message || 'Error al conectar con Google OAuth.');
    }
  };

  // Matchup Spotlight Dual (Opción 4) para Joyas del Día con formación y posesión real en vivo
  const renderDockDuelColumn = (eyebrow: string, duel: FeaturedMarqueeDuel | null) => {
    if (!duel) {
      return (
        <div className="px-5 sm:px-8 lg:px-10 py-4 sm:py-5 flex flex-col justify-between gap-2.5 min-w-0">
          <div className="flex items-center justify-between gap-2 text-[10px] font-mono uppercase tracking-[0.18em]">
            <span className="text-[#e2b95f] font-semibold truncate">{eyebrow}</span>
            <span className="shrink-0 text-[#b0a798]">
              {isLoadingDock ? 'SINCRONIZANDO' : 'EN ESPERA'}
            </span>
          </div>
          <div className="py-2 flex items-center min-w-0">
            <span className="text-[13px] font-medium text-[#b0a798] truncate">
              {isLoadingDock
                ? 'Cargando cartelera oficial en vivo...'
                : 'Sin partidos oficiales activos en esta jornada'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-3 text-xs min-w-0">
            <span className="text-[#b0a798]/80 truncate">
              {isLoadingDock
                ? 'Consultando cuotas y proyecciones reales'
                : 'Ingresa para explorar los próximos 5 días'}
            </span>
            <span className="font-mono text-[11px] text-[#e2b95f] shrink-0">Datos reales</span>
          </div>
        </div>
      );
    }

    const showScore =
      duel.isLive ||
      duel.statusText === 'FINAL' ||
      (duel.homeTeam.score !== undefined && duel.awayTeam.score !== undefined);

    const barValues = duel.livePossession || duel.winSplit;
    const barLabel = duel.livePossession ? 'Posesión en vivo' : 'Dominio proyectado';

    return (
      <div className="px-5 sm:px-8 lg:px-10 py-4 sm:py-5 flex flex-col justify-between gap-3 min-w-0 bg-gradient-to-b from-[#1f1d1a]/35 to-transparent">
        {/* Fila 1: Etiqueta deportiva + liga + estado */}
        <div className="flex items-center justify-between gap-2 text-[10px] font-mono uppercase tracking-[0.16em]">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[#e2b95f] font-bold shrink-0">{eyebrow}</span>
            <span className="text-[#38342e]" aria-hidden="true">·</span>
            <span className="text-[#b0a798] truncate">{duel.league}</span>
          </div>
          <span
            className={`shrink-0 font-bold inline-flex items-center gap-1.5 ${
              duel.isLive ? 'text-rose-400' : 'text-[#b0a798]'
            }`}
          >
            {duel.isLive && <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse" />}
            <span>{duel.statusText}</span>
          </span>
        </div>

        {/* Fila 2: Face-off Spotlight (Escudos protagonistas + Formación / Récord real) */}
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 min-w-0">
          {/* Local */}
          <div className="flex items-center gap-2.5 min-w-0">
            {duel.homeTeam.logo ? (
              <img
                src={duel.homeTeam.logo}
                alt={duel.homeTeam.shortName}
                referrerPolicy="no-referrer"
                onError={(e) => { e.currentTarget.style.display = 'none'; }}
                className="w-8 h-8 sm:w-9 sm:h-9 object-contain shrink-0 drop-shadow-[0_2px_8px_rgba(0,0,0,0.45)]"
              />
            ) : (
              <span className="w-8 h-8 rounded-full bg-[#1f1d1a] border border-[#38342e] text-[10px] font-mono text-[#b0a798] flex items-center justify-center shrink-0">
                {duel.homeTeam.shortName.slice(0, 2)}
              </span>
            )}
            <div className="min-w-0">
              <span className="text-xs sm:text-sm font-bold text-white truncate block leading-tight">
                {duel.homeTeam.name || duel.homeTeam.shortName}
              </span>
              {(duel.homeTeam.formation || duel.homeTeam.metaTag) && (
                <span className="font-mono text-[10px] text-[#b0a798] tracking-wider block mt-0.5 truncate">
                  {duel.homeTeam.formation
                    ? `Form. ${duel.homeTeam.formation}`
                    : duel.homeTeam.metaTag}
                </span>
              )}
            </div>
          </div>

          {/* Marcador Central / VS */}
          <div className="px-2.5 py-1 rounded-lg bg-[#141311] border border-[#38342e]/80 font-mono text-xs sm:text-sm font-black tracking-tight tabular-nums text-center shrink-0">
            {showScore ? (
              <span className={duel.isLive ? 'text-rose-400' : 'text-white'}>
                {duel.homeTeam.score ?? 0} - {duel.awayTeam.score ?? 0}
              </span>
            ) : (
              <span className="text-[#b0a798] text-[11px] font-semibold">VS</span>
            )}
          </div>

          {/* Visitante */}
          <div className="flex items-center justify-end gap-2.5 min-w-0 text-right">
            <div className="min-w-0">
              <span className="text-xs sm:text-sm font-bold text-white truncate block leading-tight">
                {duel.awayTeam.name || duel.awayTeam.shortName}
              </span>
              {(duel.awayTeam.formation || duel.awayTeam.metaTag) && (
                <span className="font-mono text-[10px] text-[#b0a798] tracking-wider block mt-0.5 truncate">
                  {duel.awayTeam.formation
                    ? `Form. ${duel.awayTeam.formation}`
                    : duel.awayTeam.metaTag}
                </span>
              )}
            </div>
            {duel.awayTeam.logo ? (
              <img
                src={duel.awayTeam.logo}
                alt={duel.awayTeam.shortName}
                referrerPolicy="no-referrer"
                onError={(e) => { e.currentTarget.style.display = 'none'; }}
                className="w-8 h-8 sm:w-9 sm:h-9 object-contain shrink-0 drop-shadow-[0_2px_8px_rgba(0,0,0,0.45)]"
              />
            ) : (
              <span className="w-8 h-8 rounded-full bg-[#1f1d1a] border border-[#38342e] text-[10px] font-mono text-[#b0a798] flex items-center justify-center shrink-0">
                {duel.awayTeam.shortName.slice(0, 2)}
              </span>
            )}
          </div>
        </div>

        {/* Fila 3: Barra de Posesión Real en Vivo (o Dominio Proyectado si es pre-partido) */}
        {barValues && (
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[10px] font-mono tabular-nums">
              <span className="text-white font-semibold">{barValues.home}%</span>
              <span className="text-[#b0a798] uppercase tracking-[0.14em] text-[9.5px]">
                {barLabel}
              </span>
              <span className="text-[#b0a798] font-semibold">{barValues.away}%</span>
            </div>
            <div className="h-1 w-full rounded-full bg-[#1e242e] overflow-hidden flex">
              <div
                className="h-full bg-[#e2b95f] transition-all duration-300"
                style={{ width: `${Math.max(8, Math.min(92, barValues.home))}%` }}
              />
              <div
                className="h-full bg-[#5b544a]"
                style={{ width: `${Math.max(8, Math.min(92, barValues.away))}%` }}
              />
            </div>
          </div>
        )}

        {/* Fila 4: Pick destacado + Cuota + Cápsula de Certeza */}
        <div className="flex items-center justify-between gap-3 pt-0.5 text-xs min-w-0">
          <span className="text-[#e2b95f] font-semibold truncate">
            {duel.topPick.label}
          </span>
          <div className="flex items-center gap-2 shrink-0 font-mono tabular-nums">
            <span className="text-[11px] text-[#b0a798]">@{duel.topPick.odd.toFixed(2)}</span>
            <span className="px-2 py-0.5 rounded-full bg-[#94c096]/12 border border-[#94c096]/35 text-[#94c096] font-bold text-[11px]">
              {Math.round(duel.topPick.certainty)}%
            </span>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div
      className="min-h-[100dvh] w-full bg-[#141311] flex flex-col justify-between relative overflow-y-auto text-white font-sans select-none"
      style={{
        backgroundImage:
          'radial-gradient(640px 320px at 50% 42%, rgba(226,185,95, 0.085) 0%, rgba(11, 14, 20, 0) 72%)'
      }}
    >
      {/* ================= BARRA SUPERIOR LIMPIA (SIN CAJAS NI CÁPSULAS) ================= */}
      <header className="relative z-20 w-full px-6 sm:px-10 lg:px-14 pt-4 pb-2 flex items-center justify-between gap-4 shrink-0">
        {/* Logo y Tipografía Original de G METRICS (con 3 clics secretos para Admin) */}
        <div
          onClick={handleSecretLogoClick}
          className="flex items-center gap-2.5 sm:gap-3 cursor-pointer select-none transition-transform active:scale-98"
          title="G METRICS · La Ciencia Detrás de la Victoria"
        >
          <SportStatsLogo size="md" withGlow={false} />
          <div className="min-w-0 flex flex-col justify-center text-left">
            <span className="gmetrics-brand-title text-base sm:text-xl leading-none block whitespace-nowrap text-white">
              G METRICS
            </span>
            <span className="text-[7px] sm:text-[8px] font-extrabold uppercase tracking-[0.14em] text-[#e2b95f] block whitespace-nowrap leading-none mt-1">
              LA CIENCIA DETRÁS DE LA VICTORIA
            </span>
          </div>
        </div>

        {/* Navegación limpia de texto plano */}
        <nav className="flex items-center gap-4 sm:gap-6 text-xs font-medium text-[#b0a798]">
          <button
            type="button"
            onClick={toggleTheme}
            className="inline-flex items-center gap-1.5 hover:text-white transition-colors cursor-pointer"
            title={isLight ? 'Cambiar a modo oscuro' : 'Cambiar a modo claro'}
            aria-label={isLight ? 'Cambiar a modo oscuro' : 'Cambiar a modo claro'}
          >
            {isLight ? (
              <Moon className="w-3.5 h-3.5 text-[#475569]" strokeWidth={2} />
            ) : (
              <Sun className="w-3.5 h-3.5 text-[#e2b95f]" strokeWidth={2} />
            )}
            <span className="hidden sm:inline">{isLight ? 'Oscuro' : 'Claro'}</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenGuide?.('GUIDE')}
            className="hover:text-white transition-colors cursor-pointer"
          >
            Guía Rápida
          </button>
          <button
            type="button"
            onClick={() => onOpenGuide?.('GLOSSARY')}
            className="hidden sm:inline hover:text-white transition-colors cursor-pointer"
          >
            Glosario
          </button>
          <span className="hidden sm:inline text-[#2c2925]" aria-hidden="true">|</span>
          <button
            type="button"
            onClick={() => onOpenGuide?.('LEGAL')}
            className="font-mono text-[11px] text-[#b0a798] hover:text-white transition-colors cursor-pointer"
          >
            +18 Legal
          </button>
        </nav>
      </header>

      {/* ================= HERO 2 COLUMNAS (IZQ: ACCESO / DER: BENEFICIOS + HISTÓRICO PÚBLICO) ================= */}
      <main className="relative z-10 flex-1 w-full max-w-7xl mx-auto px-5 sm:px-8 lg:px-12 py-4 lg:py-5 flex items-center">
        <div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
          {/* COLUMNA IZQUIERDA: Propuesta de Valor + Acceso Google (100% visible arriba en móvil) */}
          <div className="lg:col-span-5 flex flex-col items-center lg:items-start text-center lg:text-left min-h-[76dvh] lg:min-h-0 justify-center">
            <p className="font-mono text-[10.5px] sm:text-[11px] uppercase tracking-[0.28em] text-[#e2b95f]/90 mb-3">
              Software Cuantitativo · Fútbol &amp; NBA
            </p>

            <h1 className="text-4xl sm:text-5xl lg:text-[44px] xl:text-[50px] font-semibold tracking-tighter leading-[1.06] text-white">
              La ventaja matemática
              <span className="block text-[#e2b95f] mt-1">antes del pitazo inicial.</span>
            </h1>

            <p className="mt-3.5 text-sm sm:text-[15px] text-[#b0a798] max-w-md leading-relaxed font-normal">
              Proyecciones probabilísticas auditadas en tiempo real. Sin ruido, sin corazonadas y sin sesgo humano.
            </p>

            {/* Acción principal: Botón oficial de Google */}
            <div className="mt-6 flex flex-col items-center lg:items-start gap-3 w-full max-w-md">
              <button
                type="button"
                onClick={handleContinueWithGoogle}
                disabled={googleLoading}
                className="group relative inline-flex items-center justify-center gap-3.5 px-7 py-3.5 rounded-lg bg-white hover:bg-[#f4f5f7] active:scale-[0.99] text-[#141311] font-semibold text-sm sm:text-[15px] tracking-tight transition-all duration-200 shadow-[0_10px_30px_-8px_rgba(0,0,0,0.65),0_0_0_1px_rgba(255,255,255,0.12)] hover:shadow-[0_14px_36px_-8px_rgba(226,185,95,0.28),0_0_0_1px_rgba(226,185,95,0.6)] cursor-pointer disabled:opacity-65 w-full sm:w-auto sm:min-w-[290px]"
              >
                <svg className="w-[18px] h-[18px] shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
                  />
                </svg>
                <span>{googleLoading ? 'Conectando con Google...' : 'Continuar con Google'}</span>
                <ArrowRight
                  className="w-4 h-4 text-[#6b7280] group-hover:text-[#141311] group-hover:translate-x-0.5 transition-all shrink-0"
                  strokeWidth={2}
                />
              </button>

              {/* Aceptación legal: SIEMPRE desmarcada por defecto */}
              <label className="flex items-center justify-center lg:justify-start gap-2.5 text-xs text-[#b0a798] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={acceptedLegal}
                  onChange={(e) => {
                    const val = e.target.checked;
                    setAcceptedLegal(val);
                    if (val && authError) setAuthError(null);
                  }}
                  className="w-3.5 h-3.5 rounded border border-[#38342e] bg-[#141311] accent-[#e2b95f] cursor-pointer"
                />
                <span>
                  Acepto{' '}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onOpenGuide?.('LEGAL');
                    }}
                    className="text-white underline underline-offset-4 decoration-[#38342e] hover:decoration-[#e2b95f] hover:text-[#e2b95f] transition-colors cursor-pointer"
                  >
                    Términos, Cookies y +18
                  </button>
                </span>
              </label>

              <div className="min-h-[20px] flex items-center justify-center lg:justify-start">
                {authError && (
                  <div className="text-rose-400 text-xs flex items-center justify-center lg:justify-start gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" strokeWidth={2} />
                    <span>{authError}</span>
                  </div>
                )}
              </div>

              {/* Acceso directo móvil al Histórico Semanal + indicador suave de scroll */}
              <div className="lg:hidden pt-3 flex flex-col items-center gap-3 w-full">
                <button
                  type="button"
                  onClick={() => onOpenGuide?.('AUDIT')}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#e2b95f] hover:text-white transition-colors cursor-pointer"
                >
                  <ShieldCheck className="w-3.5 h-3.5" strokeWidth={2} />
                  <span>Ver resultados y estadísticas de los últimos 7 días →</span>
                </button>
                <div className="flex items-center gap-1 text-[10px] font-mono uppercase tracking-[0.18em] text-[#8f8778]">
                  <span>Desliza para conocer la plataforma</span>
                  <ChevronDown className="w-3.5 h-3.5" strokeWidth={2} />
                </div>
              </div>
            </div>
          </div>

          {/* COLUMNA DERECHA (OPCIÓN 4): Deck Deslizable Limpio sin cajas cerradas + Banda Abierta de Histórico Semanal */}
          <div className="lg:col-span-7 flex flex-col gap-6 w-full min-w-0">
            {/* 1. Deck Deslizable Horizontal con controles laterales e indicador de avance */}
            <ScrollFadeReveal delayMs={40} className="w-full min-w-0">
              <div className="flex items-center justify-between gap-3 mb-3.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="font-mono text-[10.5px] uppercase tracking-[0.22em] text-[#b0a798]">
                    Ventajas de la plataforma
                  </span>
                  <span className="font-mono text-[10.5px] text-[#e2b95f] tabular-nums">
                    {String(activeFeatureIdx + 1).padStart(2, '0')} / {String(LANDING_FEATURES.length).padStart(2, '0')}
                  </span>
                </div>

                {/* Controles explícitos para deslizar */}
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => scrollFeatureDeck(-1)}
                    aria-label="Ventaja anterior"
                    className="w-8 h-8 rounded-full border border-[#38342e] hover:border-[#e2b95f]/70 text-[#b0a798] hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" strokeWidth={2} />
                  </button>
                  <button
                    type="button"
                    onClick={() => scrollFeatureDeck(1)}
                    aria-label="Siguiente ventaja"
                    className="w-8 h-8 rounded-full border border-[#38342e] hover:border-[#e2b95f]/70 text-[#b0a798] hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <ChevronRight className="w-4 h-4" strokeWidth={2} />
                  </button>
                </div>
              </div>

              {/* Pista deslizable: tarjetas redondeadas limpias con padding generoso y sin cortes abruptos */}
              <div className="relative">
                <div
                  ref={featureDeckRef}
                  onScroll={handleFeatureDeckScroll}
                  className="flex gap-3.5 overflow-x-auto snap-x snap-mandatory py-1.5 px-0.5 pr-6 scroll-smooth"
                  style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
                >
                  {LANDING_FEATURES.map((feat) => {
                    const Icon = feat.icon;
                    return (
                      <article
                        key={feat.title}
                        className="snap-start shrink-0 w-[82%] sm:w-[60%] xl:w-[48%] p-4 sm:p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] hover:border-[var(--brand-gold-border)] shadow-xs transition-colors flex flex-col gap-3"
                      >
                        <div className="flex items-center gap-3">
                          <div className="w-8 h-8 rounded-xl bg-[var(--brand-gold-subtle)] border border-[var(--brand-gold-border)] flex items-center justify-center shrink-0">
                            <Icon className="w-4 h-4 text-[#e2b95f]" strokeWidth={2} />
                          </div>
                          <h2 className="text-sm sm:text-[15px] font-bold text-[var(--text-primary)] tracking-tight leading-snug">
                            {feat.title}
                          </h2>
                        </div>
                        <p className="text-xs sm:text-[13px] text-[var(--text-muted)] leading-relaxed">
                          {feat.desc}
                        </p>
                      </article>
                    );
                  })}
                </div>
              </div>

              {/* Pista fina de progreso */}
              <div className="mt-2 flex items-center gap-1.5">
                {LANDING_FEATURES.map((feat, idx) => (
                  <button
                    key={feat.title}
                    type="button"
                    aria-label={`Ir a ${feat.title}`}
                    onClick={() => {
                      const el = featureDeckRef.current;
                      if (!el) return;
                      const maxScroll = el.scrollWidth - el.clientWidth;
                      const target = (idx / Math.max(1, LANDING_FEATURES.length - 1)) * maxScroll;
                      el.scrollTo({ left: target, behavior: 'smooth' });
                    }}
                    className={`h-1 rounded-full transition-all cursor-pointer ${
                      idx === activeFeatureIdx
                        ? 'w-7 bg-[#e2b95f]'
                        : 'w-2 bg-[#38342e] hover:bg-[#5b544a]'
                    }`}
                  />
                ))}
              </div>
            </ScrollFadeReveal>

            {/* 2. Banda Abierta de Histórico Semanal (sin recuadro cerrado, accesible sin iniciar sesión) */}
            <ScrollFadeReveal delayMs={100}>
              <div className="pt-5 border-t border-[#1e242e] flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                <div className="min-w-0 space-y-1.5">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <span className="inline-flex items-center gap-1.5 text-[10.5px] font-mono uppercase tracking-[0.2em] text-[#e2b95f] font-semibold">
                      <ShieldCheck className="w-3.5 h-3.5" strokeWidth={2} />
                      <span>Histórico Semanal · SEM {weekInfo.weekNo}</span>
                    </span>
                    <span className="text-[10.5px] font-mono text-[#94c096]">
                      · Abierto sin registro
                    </span>
                  </div>

                  <div className="flex items-baseline gap-3 flex-wrap">
                    <span className="font-mono text-3xl sm:text-4xl font-black text-[#94c096] leading-none tabular-nums">
                      {auditSummary.totalPicksAudited > 0 ? `${auditSummary.globalAccuracy}%` : '—'}
                    </span>
                    <span className="text-xs sm:text-sm font-medium text-white">
                      {auditSummary.totalPicksAudited > 0
                        ? `${auditSummary.totalPicksWon} de ${auditSummary.totalPicksAudited} partidos verificados`
                        : 'Resultados verificados de Fútbol y NBA'}
                    </span>
                  </div>
                  <p className="text-[11px] sm:text-xs text-[#b0a798]">
                    Revisa marcadores, estadísticas reales y minuto a minuto de los últimos 7 días.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => onOpenGuide?.('AUDIT')}
                  className="inline-flex items-center gap-2 text-xs sm:text-[13px] font-bold text-[#e2b95f] hover:text-white transition-colors cursor-pointer shrink-0 group self-start sm:self-end pb-1 border-b border-[#e2b95f]/50 hover:border-white"
                >
                  <span>Ver resultados y stats</span>
                  <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" strokeWidth={2} />
                </button>
              </div>
            </ScrollFadeReveal>
          </div>
        </div>
      </main>

      {/* ================= DOCK INFERIOR: JOYAS DEL DÍA (FÚTBOL & NBA) ================= */}
      <ScrollFadeReveal delayMs={80}>
        <section
          aria-label="Resumen en vivo de Joyas del Día"
          className="relative z-10 w-full border-t border-[#1e242e] shrink-0"
        >
          <div className="w-full grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-[#1e242e]">
            {/* Columna 1: Joya Fútbol Hoy */}
            {renderDockDuelColumn('Joya Fútbol Hoy', topSoccerDuel)}

            {/* Columna 2: Joya NBA Hoy */}
            {renderDockDuelColumn('Joya NBA Hoy', topNbaDuel)}
          </div>

          {/* Pie legal ultra-discreto en 1 línea */}
          <footer className="w-full border-t border-[#1e242e]/60 px-6 py-2 text-center">
            <p className="text-[10px] text-[#b0a798] leading-none">
              <span className="font-bold text-white">+18</span> ·{' '}
              <span className="gmetrics-brand-title text-[10px] text-white">G METRICS</span> es software de
              análisis estadístico deportivo. No somos casa de apuestas ni captamos fondos.
            </p>
          </footer>
        </section>
      </ScrollFadeReveal>

      {/* Overlay Unificado G METRICS durante conexión con Google OAuth */}
      {googleLoading && (
        <div className="fixed inset-0 z-[9999] flex flex-col items-center justify-center bg-[#141311] transition-opacity duration-300 select-none">
          <img
            src="/icon.png?v=4"
            alt="G METRICS"
            className="w-[72px] h-[72px] object-contain mb-3.5 drop-shadow-[0_0_18px_rgba(226,185,95,0.45)]"
          />
          <div className="gmetrics-dark-pulse">G METRICS</div>
          <p className="mt-2.5 text-xs text-[#b0a798] font-medium tracking-wide text-center px-6">
            Verificando credenciales de acceso seguro...
          </p>
        </div>
      )}
    </div>
  );
};
