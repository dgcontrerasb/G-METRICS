import express from 'express';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import crypto from 'node:crypto';
import { extractFootballDataReferee, parseEspnMatchHistory, rewindTeamContext, type MatchHistory } from './src/services/matchHistory';
import { parseMatchCenter, parsePlayerSeason, type MatchCenter, type SeasonRow } from './src/services/matchCenter';
import { espnLeagueLogo } from './src/services/leagueLogos';
import { fileURLToPath } from 'url';
import webpush from 'web-push';
import {
  isSupabaseConfigured,
  getSupabaseClient,
  upsertSupabaseAdminConfig,
  upsertSupabaseLicense,
  updateSupabaseLicenseStatus,
  verifyAndConsumeRecoveryOtp,
  loginAppUser,
  registerAppUserRequest,
  adminListAppUsers,
  adminResetAppUserDevice,
  adminRenewAppUser,
  adminToggleAppUserStatus,
  adminUpsertAppUser,
  adminDeleteAppUser,
  getInactivityGraceEpochMs,
  isUserInactiveExpired,
  purgeInactiveUserById,
  touchUserLastActiveIfStale,
  sweepInactiveAppUsers,
  getSupabaseKvCache,
  setSupabaseKvCache,
  SUPABASE_SQL_SCHEMA,
  loginOrRegisterGoogleUser,
  redeemActivationCode,
  claimFeedbackBonus,
  adminGenerateActivationCode,
  adminListActivationCodes,
  upsertPushSubscription,
  removePushSubscription,
  getActivePushSubscriptions,
  savePermanentFeedbackList,
  loadPermanentFeedbackList,
  sealPickLedgerRows,
  fetchPendingPickLedger,
  settlePickLedgerRow,
  fetchPickLedgerForStats,
  purgeOldPickLedgerRows,
  loadParlayHistory,
  upsertParlayHistory,
  loadSinglesHistory,
  sealSinglesHistory,
  updateSinglesSettlement,
  purgeOldParlaysAndSingles,
  buildCanonicalSingleId,
  upsertModelPredictions,
  fetchRecentModelPredictions,
  fetchModelPredictionCounts,
  fetchPendingModelPredictions,
  updateModelPredictionResult,
  updateModelPredictionResultsBatch,
  fetchSettledPredictionsForReport,
  fetchPredictionsWithoutClosing,
  saveMatchClosing,
  purgeOldModelPredictions,
  purgeStalePendingModelPredictions,
  listPracticeRows,
  insertPracticeRow,
  updatePracticeRow,
  deletePracticeRow
} from './src/services/supabaseServer';
import {
  buildBacktestReport,
  evaluateModelPredictionOutcome
} from './src/services/backtesting';
import { captureClosingOdds } from './src/services/closingOdds';
import { buildValueOddsReport, type ValueOddsReport } from './src/services/oddsValue';
import {
  buildTodayReport,
  canRemovePick,
  eventsToSettle,
  parseFinalScore,
  settlePick,
  summarizePractice,
  toPracticePick,
  type MatchScore,
  type PracticePick,
  type TodayReport
} from './src/services/todaySignals';
import { addBetplayComparisons, refreshBetplay, type BetplaySnapshots } from './src/services/betplayOdds';
import { addMarketComparisons, creditsAvailableToday, refreshSnapshots, type MarketFixture, type MarketSnapshots } from './src/services/marketOdds';
import { validateLedgerPickShape, settleLedgerPick, computeLedgerMarketStats, LEDGER_MAX_SOCCER_PICKS_PER_MATCH } from './src/services/pickLedger';
import {
  NormalizedFinishedMatch,
  normalizeMatchId,
  getIsoWeekKey,
  findMatchingFinishedMatch,
  evaluatePickAgainstFinishedMatch,
  recomputeParlaySlipSettlement,
  computeParlayEfficiencyStats,
  computeSinglesEfficiencyStats
} from './src/services/parlaySinglesLedger';
import { SmartParlaySlip, BettingMarketSuggestion, GMetricsSingleBetSuggestion } from './src/types';
import {
  generateSmartParlays,
  generateGMetricsSingleValueBets,
  PARLAY_ENGINE_VERSION,
  getCanonicalPickSignature
} from './src/services/mathEngine';
import { mapApiSportsFixture } from './src/services/apiService';
import { convertESPNEventToNBAMatch, americanToDecimal } from './src/services/nbaApiService';
import { fetchWithStrictTimeout } from './src/services/resilientFetch';
import {
  securityHeadersMiddleware,
  parseCookies,
  setSecureSessionCookie,
  clearSecureSessionCookie,
  extractSessionFromRequest,
  calculateSubnetHash,
  getClientIp,
  dataRateLimitMiddleware,
  idempotencyMiddleware,
  checkAuthLockout,
  recordAuthFailure,
  clearAuthFailures,
  timingSafeCompare,
  createSessionJwt,
  verifySessionJwt,
  sanitizeText,
  sanitizePhone,
} from './src/services/securityShield';

dotenv.config();

// Web Push VAPID Configuration ($0 USD/mes - Background Push Notifications)
let vapidPublicKey = process.env.VAPID_PUBLIC_KEY?.trim() || '';
let vapidPrivateKey = process.env.VAPID_PRIVATE_KEY?.trim() || '';
const VAPID_SUBJECT = process.env.VAPID_SUBJECT?.trim() || 'mailto:soporte@g-metrics.com';

if (!vapidPublicKey || !vapidPrivateKey) {
  try {
    // Generación determinística ECDH P-256 para que las suscripciones sobrevivan a Cold Starts en Vercel Serverless
    const vapidSeedMaterial =
      process.env.VAPID_SECRET_SEED ||
      process.env.VITE_SUPABASE_URL ||
      'gmetrics-deterministic-vapid-p256-v2';
    const ecdh = crypto.createECDH('prime256v1');
    const seedHash = crypto.createHash('sha256').update(vapidSeedMaterial).digest();
    ecdh.setPrivateKey(seedHash);
    vapidPublicKey = vapidPublicKey || ecdh.getPublicKey().toString('base64url');
    vapidPrivateKey = vapidPrivateKey || ecdh.getPrivateKey().toString('base64url');
  } catch (err) {
    console.error('[Web-Push] Error generando llaves VAPID determinísticas:', err);
  }
}

try {
  if (vapidPublicKey && vapidPrivateKey) {
    webpush.setVapidDetails(VAPID_SUBJECT, vapidPublicKey, vapidPrivateKey);
    console.log('[Web-Push] Llaves VAPID configuradas para notificaciones en segundo plano.');
  }
} catch (vapidErr) {
  console.error('[Web-Push] Error configurando VAPID:', vapidErr);
}

// Anticaída de proceso Node.js ante excepciones no capturadas o rechazos de promesas
process.on('uncaughtException', (err) => {
  console.error('[Process uncaughtException Protected]:', err);
});

process.on('unhandledRejection', (reason) => {
  console.error('[Process unhandledRejection Protected]:', reason);
});

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = parseInt(process.env.PORT || '3000', 10);

app.disable('x-powered-by');
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ limit: '2mb', extended: true }));

// Global Helmet-grade security headers, CORS validation & payload sanitization
app.use(securityHeadersMiddleware);
// Middleware Zero-Trust: Valida sesión criptográficamente desde Cookie HttpOnly o Header Bearer (0 lecturas BD)
function zeroTrustSessionMiddleware(req: express.Request, _res: express.Response, next: express.NextFunction): void {
  const session = extractSessionFromRequest(req);
  (req as any).userSession = session;
  (req as any).isVipUser = Boolean(
    session && (session.role === 'admin' || session.isVip || (session.expiresAt ? session.expiresAt > Date.now() : false))
  );
  next();
}

app.use(zeroTrustSessionMiddleware);

app.use(idempotencyMiddleware);

// Server-side persistent disk cache + In-Flight request deduplication (Single-Flight coalescing)
const IS_VERCEL = Boolean(process.env.VERCEL || process.env.VERCEL_ENV || process.env.NOW_REGION);
const CACHE_DIR = IS_VERCEL ? path.resolve('/tmp', '.cache') : path.resolve(process.cwd(), '.cache');
const CACHE_FILE = path.resolve(CACHE_DIR, 'sportstats_cache.json');

// Normalize incoming path ONLY for Vercel serverless function (never in local dev mode)
if (IS_VERCEL) {
  app.use((req, _res, next) => {
    if (req.url && !req.url.startsWith('/api')) {
      req.url = '/api' + (req.url.startsWith('/') ? req.url : '/' + req.url);
    }
    next();
  });
}

// Health check ultra liviano para supervisión del entorno de AI Studio
app.get('/api/health', (_req, res) => {
  res.setHeader('Cache-Control', 'no-cache, no-store');
  res.json({
    status: 'ok',
    uptime: Math.round(process.uptime()),
    timestamp: Date.now(),
    memoryMb: Math.round(process.memoryUsage().heapUsed / 1024 / 1024)
  });
});

interface CacheRecord<T = unknown> {
  data: T;
  timestamp: number;
}

const memoryCache = new Map<string, CacheRecord>();
const inFlightRequests = new Map<string, Promise<unknown>>();

// Real-Time Online Presence & Telemetry State
export interface OnlineSessionEntry {
  sessionKey: string;
  username: string;
  displayName: string;
  deviceId: string;
  deviceName?: string;
  deviceInfo: string;
  lastSeenAt: number;
}
const activeOnlineSessions = new Map<string, OnlineSessionEntry>();
const ONLINE_WINDOW_MS = 3 * 60 * 1000; // 3 minutos de ventana activa
let peakOnlineUsers = 1;
let peakOnlineAt = new Date().toISOString();
let serverCacheHits = 0;
let serverCacheMisses = 0;
let espnPulseCallsCount = 0;
let footballDataRequestsSinceBoot = 0;
let footballDataCacheHits = 0;
let footballDataLastSuccessAt: string | null = null;
let supabaseTelemetryHydrated = false;
const serverBootTimeIso = new Date().toISOString();

function purgeExpiredOnlineSessions(): void {
  const now = Date.now();
  activeOnlineSessions.forEach((entry, key) => {
    if (now - entry.lastSeenAt > ONLINE_WINDOW_MS) {
      activeOnlineSessions.delete(key);
    }
  });
}

async function hydrateTelemetryFromSupabaseIfNeeded(): Promise<void> {
  if (supabaseTelemetryHydrated) return;
  supabaseTelemetryHydrated = true;
  if (!isSupabaseConfigured()) return;
  try {
    const remote = await getSupabaseKvCache<any>('__server_telemetry_v1__');
    if (remote && remote.data && typeof remote.data === 'object') {
      const d = remote.data;
      if (typeof d.peakOnlineUsers === 'number' && d.peakOnlineUsers > peakOnlineUsers) {
        peakOnlineUsers = d.peakOnlineUsers;
        if (d.peakOnlineAt) peakOnlineAt = d.peakOnlineAt;
      }
      if (typeof d.serverCacheHits === 'number' && serverCacheHits < d.serverCacheHits) {
        serverCacheHits = d.serverCacheHits;
      }
      if (typeof d.serverCacheMisses === 'number' && serverCacheMisses < d.serverCacheMisses) {
        serverCacheMisses = d.serverCacheMisses;
      }
      if (typeof d.espnPulseCallsCount === 'number' && espnPulseCallsCount < d.espnPulseCallsCount) {
        espnPulseCallsCount = d.espnPulseCallsCount;
      }
      if (typeof d.footballDataRequestsSinceBoot === 'number') {
        footballDataRequestsSinceBoot = Math.max(footballDataRequestsSinceBoot, d.footballDataRequestsSinceBoot);
      }
      if (typeof d.footballDataCacheHits === 'number') {
        footballDataCacheHits = Math.max(footballDataCacheHits, d.footballDataCacheHits);
      }
      if (typeof d.footballDataLastSuccessAt === 'string') {
        footballDataLastSuccessAt = d.footballDataLastSuccessAt;
      }
    }
  } catch {
    // ignore
  }
}

function saveTelemetrySnapshotToCache(syncToSupabase = false): void {
  const snapshot = {
    peakOnlineUsers,
    peakOnlineAt,
    serverCacheHits,
    serverCacheMisses,
    espnPulseCallsCount,
    footballDataRequestsSinceBoot,
    footballDataCacheHits,
    footballDataLastSuccessAt
  };
  setCacheItem('__server_telemetry_v1__', snapshot);
  if (syncToSupabase && isSupabaseConfigured()) {
    setSupabaseKvCache('__server_telemetry_v1__', snapshot).catch(() => {});
  }
}

function recordOnlinePresence(opts: {
  username?: string;
  displayName?: string;
  deviceId?: string;
  deviceInfo?: string;
}): void {
  purgeExpiredOnlineSessions();
  let rawUser = (opts.username || '').trim();
  if (rawUser.startsWith('{') || rawUser.includes('"username"') || rawUser.includes('admin-owner')) {
    try {
      const parsed = JSON.parse(rawUser);
      rawUser = parsed.username || parsed.displayName || parsed.id || 'admin';
    } catch {
      const m = rawUser.match(/"username"\s*:\s*"([^"]+)"/) || rawUser.match(/"id"\s*:\s*"([^"]+)"/);
      if (m && m[1]) rawUser = m[1];
    }
  }
  const cleanUser = rawUser.toLowerCase();
  const cleanDev = (opts.deviceId || '').trim().toUpperCase();
  const sessionKey = cleanDev || cleanUser || `anon_${Date.now()}`;
  const existing = activeOnlineSessions.get(sessionKey);

  activeOnlineSessions.set(sessionKey, {
    sessionKey,
    username: cleanUser || existing?.username || 'usuario',
    displayName: (opts.displayName || '').trim() || existing?.displayName || cleanUser || 'Cliente Activo',
    deviceId: cleanDev || existing?.deviceId || 'WEB',
    deviceInfo: (opts.deviceInfo || '').trim() || existing?.deviceInfo || 'Navegador Web',
    lastSeenAt: Date.now()
  });

  const currentCount = activeOnlineSessions.size;
  if (currentCount > peakOnlineUsers) {
    peakOnlineUsers = currentCount;
    peakOnlineAt = new Date().toISOString();
    saveTelemetrySnapshotToCache(true);
  }
}

function getActiveOnlineUsersList(): Array<OnlineSessionEntry & { secondsAgo: number }> {
  purgeExpiredOnlineSessions();
  const now = Date.now();
  return Array.from(activeOnlineSessions.values())
    .map((s) => ({
      ...s,
      deviceName: s.deviceInfo || s.deviceId,
      secondsAgo: Math.max(0, Math.round((now - s.lastSeenAt) / 1000))
    }))
    .sort((a, b) => b.lastSeenAt - a.lastSeenAt);
}

// Initialize cache from disk on server startup
function initDiskCache(): void {
  try {
    if (!fs.existsSync(CACHE_DIR)) {
      fs.mkdirSync(CACHE_DIR, { recursive: true });
    }
    if (fs.existsSync(CACHE_FILE)) {
      const raw = fs.readFileSync(CACHE_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        for (const [k, v] of Object.entries(parsed)) {
          if (v && typeof v === 'object' && 'timestamp' in (v as any) && 'data' in (v as any)) {
            const dataVal = (v as any).data;
            if (Array.isArray(dataVal) && dataVal.length === 0) {
              continue;
            }
            memoryCache.set(k, v as CacheRecord);
          }
        }
      }
      const savedTele = memoryCache.get('__server_telemetry_v1__')?.data as any;
      if (savedTele && typeof savedTele === 'object') {
        if (typeof savedTele.peakOnlineUsers === 'number' && savedTele.peakOnlineUsers > peakOnlineUsers) {
          peakOnlineUsers = savedTele.peakOnlineUsers;
          if (savedTele.peakOnlineAt) peakOnlineAt = savedTele.peakOnlineAt;
        }
        if (typeof savedTele.serverCacheHits === 'number') serverCacheHits = savedTele.serverCacheHits;
        if (typeof savedTele.serverCacheMisses === 'number') serverCacheMisses = savedTele.serverCacheMisses;
        if (typeof savedTele.espnPulseCallsCount === 'number') espnPulseCallsCount = savedTele.espnPulseCallsCount;
      }
      console.log(`[Cache] Cargadas ${memoryCache.size} entradas de caché persistente en disco.`);
    }
  } catch (err) {
    console.warn('[Cache] No se pudo cargar caché desde disco:', err);
  }
}

initDiskCache();

let persistTimeout: NodeJS.Timeout | null = null;
function writeDiskCacheNow(): void {
  try {
    if (!fs.existsSync(CACHE_DIR)) {
      fs.mkdirSync(CACHE_DIR, { recursive: true });
    }
    const dump: Record<string, CacheRecord> = {};
    memoryCache.forEach((val, key) => {
      if (Array.isArray(val.data) && val.data.length === 0) return;
      dump[key] = val;
    });
    fs.writeFileSync(CACHE_FILE, JSON.stringify(dump), 'utf8');
  } catch (err) {
    console.warn('[Cache] Error al guardar caché en disco:', err);
  }
}

function persistCacheToDisk(): void {
  // En Vercel Serverless la CPU se congela al enviar res.json(), por lo que debemos escribir de inmediato sin setTimeout
  if (IS_VERCEL) {
    writeDiskCacheNow();
    return;
  }
  if (persistTimeout) clearTimeout(persistTimeout);
  persistTimeout = setTimeout(writeDiskCacheNow, 250);
}

function getCacheItem<T = unknown>(key: string): CacheRecord<T> | undefined {
  const rec = memoryCache.get(key) as CacheRecord<T> | undefined;
  if (rec && Array.isArray(rec.data) && rec.data.length === 0) {
    memoryCache.delete(key);
    return undefined;
  }
  return rec;
}

function setCacheItem<T = unknown>(key: string, data: T): void {
  if (Array.isArray(data) && data.length === 0) {
    return;
  }
  // Control estricto de memoria en memoria compartida (max 250 llaves)
  if (memoryCache.size >= 250 && !memoryCache.has(key)) {
    const iter = memoryCache.keys();
    let nextKey = iter.next().value;
    while (nextKey && (nextKey.startsWith('__gmetrics_') || nextKey.startsWith('__server_'))) {
      nextKey = iter.next().value;
    }
    if (nextKey) memoryCache.delete(nextKey);
  }
  memoryCache.set(key, { data, timestamp: Date.now() });
  persistCacheToDisk();
}

async function runSingleFlight<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const existing = inFlightRequests.get(key);
  if (existing) {
    return existing as Promise<T>;
  }
  const promise = (async () => {
    try {
      return await fn();
    } finally {
      inFlightRequests.delete(key);
    }
  })();
  inFlightRequests.set(key, promise);
  return promise;
}

function getSecretKey(keyName: string): string {
  const envVal = process.env[keyName];
  if (envVal && envVal.trim()) {
    return envVal.trim();
  }
  try {
    const envPath = path.resolve(process.cwd(), '.env');
    if (fs.existsSync(envPath)) {
      const content = fs.readFileSync(envPath, 'utf8');
      const regex = new RegExp(`${keyName}=["']?([^"'\\r\\n]+)["']?`);
      const match = content.match(regex);
      if (match && match[1]) {
        return match[1].trim();
      }
    }
  } catch {
    // ignore
  }
  return '';
}

function getColombiaDateStr(offsetDays = 0, timeZone = 'America/Bogota'): string {
  const d = new Date();
  if (offsetDays !== 0) {
    d.setDate(d.getDate() + offsetDays);
  }
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(d);
  } catch {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Bogota',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(d);
  }
}

const ESPN_LEAGUE_CATALOG: Record<string, { id: number; name: string; country: string; flag: string }> = {
  '775': { id: 2, name: 'UEFA Champions League', country: 'Internacional', flag: '⭐' },
  '776': { id: 3, name: 'UEFA Europa League', country: 'Internacional', flag: '⭐' },
  '20296': { id: 848, name: 'UEFA Conference League', country: 'Internacional', flag: '⭐' },
  '783': { id: 13, name: 'Copa Libertadores', country: 'Internacional', flag: '🌎' },
  '5454': { id: 11, name: 'Copa Sudamericana', country: 'Internacional', flag: '🌎' },
  '3929': { id: 3929, name: 'Copa Centroamericana CONCACAF', country: 'Internacional', flag: '🌎' },
  '2466': { id: 2466, name: 'AFC Champions League Two', country: 'Internacional', flag: '🌏' },
  '787': { id: 29, name: 'Eliminatorias CONMEBOL', country: 'Internacional', flag: '🌎' },
  '789': { id: 30, name: 'Eliminatorias AFC', country: 'Internacional', flag: '🌏' },
  '2395': { id: 5, name: 'UEFA Nations League', country: 'Internacional', flag: '⭐' },
  '19267': { id: 14, name: 'CONCACAF Nations League', country: 'Internacional', flag: '🌎' },
  '8315': { id: 29, name: 'Clasificación AFCON', country: 'Internacional', flag: '🌍' },
  '3922': { id: 10, name: 'Amistosos FIFA', country: 'Internacional', flag: '🌍' },
  '700': { id: 39, name: 'Premier League', country: 'Inglaterra', flag: '🏴󠁧󠁢󠁥󠁮󠁧󠁿' },
  '3920': { id: 48, name: 'EFL Cup (Carabao Cup)', country: 'Inglaterra', flag: '🏴󠁧󠁢󠁥󠁮󠁧󠁿' },
  '3914': { id: 40, name: 'EFL Championship', country: 'Inglaterra', flag: '🏴󠁧󠁢󠁥󠁮󠁧󠁿' },
  '3915': { id: 40, name: 'EFL League One', country: 'Inglaterra', flag: '🏴󠁧󠁢󠁥󠁮󠁧󠁿' },
  '740': { id: 140, name: 'LaLiga EA Sports', country: 'España', flag: '🇪🇸' },
  '3951': { id: 143, name: 'Copa del Rey', country: 'España', flag: '🇪🇸' },
  '3921': { id: 141, name: 'LaLiga Hypermotion', country: 'España', flag: '🇪🇸' },
  '730': { id: 135, name: 'Serie A', country: 'Italia', flag: '🇮🇹' },
  '3931': { id: 136, name: 'Serie B', country: 'Italia', flag: '🇮🇹' },
  '720': { id: 78, name: 'Bundesliga', country: 'Alemania', flag: '🇩🇪' },
  '3954': { id: 81, name: 'DFB-Pokal', country: 'Alemania', flag: '🇩🇪' },
  '3927': { id: 79, name: '2. Bundesliga', country: 'Alemania', flag: '🇩🇪' },
  '710': { id: 61, name: 'Ligue 1', country: 'Francia', flag: '🇫🇷' },
  '3926': { id: 62, name: 'Ligue 2', country: 'Francia', flag: '🇫🇷' },
  '715': { id: 94, name: 'Primeira Liga', country: 'Portugal', flag: '🇵🇹' },
  '725': { id: 88, name: 'Eredivisie', country: 'Países Bajos', flag: '🇳🇱' },
  '3957': { id: 90, name: 'KNVB Beker', country: 'Países Bajos', flag: '🇳🇱' },
  '735': { id: 179, name: 'Scottish Premiership', country: 'Escocia', flag: '🏴󠁧󠁢󠁳󠁣󠁴󠁿' },
  '3901': { id: 144, name: 'Pro League', country: 'Bélgica', flag: '🇧🇪' },
  '3946': { id: 203, name: 'Süper Lig', country: 'Turquía', flag: '🇹🇷' },
  '650': { id: 239, name: 'Liga BetPlay Dimayor', country: 'Colombia', flag: '🇨🇴' },
  '8313': { id: 239, name: 'Copa BetPlay Dimayor', country: 'Colombia', flag: '🇨🇴' },
  '745': { id: 128, name: 'Liga Profesional Argentina', country: 'Argentina', flag: '🇦🇷' },
  '8107': { id: 130, name: 'Copa Argentina', country: 'Argentina', flag: '🇦🇷' },
  '630': { id: 71, name: 'Brasileirão Série A', country: 'Brasil', flag: '🇧🇷' },
  '4007': { id: 72, name: 'Brasileirão Série B', country: 'Brasil', flag: '🇧🇷' },
  '8306': { id: 73, name: 'Copa do Brasil', country: 'Brasil', flag: '🇧🇷' },
  '640': { id: 265, name: 'Primera División', country: 'Chile', flag: '🇨🇱' },
  '8312': { id: 266, name: 'Copa Chile', country: 'Chile', flag: '🇨🇱' },
  '670': { id: 281, name: 'Liga 1', country: 'Perú', flag: '🇵🇪' },
  '660': { id: 242, name: 'LigaPro', country: 'Ecuador', flag: '🇪🇨' },
  '680': { id: 268, name: 'Campeonato Uruguayo', country: 'Uruguay', flag: '🇺🇾' },
  '3934': { id: 250, name: 'Primera División', country: 'Paraguay', flag: '🇵🇾' },
  '3949': { id: 299, name: 'Liga FUTVE', country: 'Venezuela', flag: '🇻🇪' },
  '620': { id: 344, name: 'División Profesional', country: 'Bolivia', flag: '🇧🇴' },
  '760': { id: 262, name: 'Liga MX', country: 'México', flag: '🇲🇽' },
  '3932': { id: 263, name: 'Liga de Expansión MX', country: 'México', flag: '🇲🇽' },
  '770': { id: 253, name: 'MLS', country: 'Estados Unidos', flag: '🇺🇸' },
  '21231': { id: 307, name: 'Saudi Pro League', country: 'Arabia Saudita', flag: '🇸🇦' },
  '750': { id: 98, name: 'J1 League', country: 'Japón', flag: '🇯🇵' },
  '3960': { id: 103, name: 'Eliteserien', country: 'Noruega', flag: '🇳🇴' },
  '3945': { id: 113, name: 'Allsvenskan', country: 'Suecia', flag: '🇸🇪' },
  '3902': { id: 17, name: 'AFC Champions League Elite', country: 'Internacional', flag: '🌏' },
  '2391': { id: 12, name: 'CAF Champions League', country: 'Internacional', flag: '🌍' },
  '18000': { id: 20, name: 'CAF Confederation Cup', country: 'Internacional', flag: '🌍' }
};

function resolveEspnInternationalLeague(name: string): { name: string; flag: string } | null {
  const normalized = name.toLowerCase().replace(/[._-]+/g, ' ');
  const knownTournaments: Array<[RegExp, string, string]> = [
    [/\b(caf champions league)\b/, 'CAF Champions League', '🌍'],
    [/\b(caf confederation cup)\b/, 'CAF Confederation Cup', '🌍'],
    [/\b(afcon|africa cup of nations).*(qualifiers|qualifying)\b/, 'Clasificación AFCON', '🌍'],
    [/\b(africa cup of nations|afcon)\b/, 'Africa Cup of Nations', '🌍'],
    [/\b(afc champions league elite)\b/, 'AFC Champions League Elite', '🌏'],
    [/\b(afc champions league (two|2))\b/, 'AFC Champions League Two', '🌏'],
    [/\b(afc champions league)\b/, 'AFC Champions League', '🌏'],
    [/\b(afc asian cup)\b/, 'AFC Asian Cup', '🌏'],
    [/\b(concacaf champions cup)\b/, 'CONCACAF Champions Cup', '🌎'],
    [/\b(copa centroamericana|concacaf central american cup)\b/, 'Copa Centroamericana CONCACAF', '🌎'],
    [/\b(copa centroamericana|concacaf central american cup)\b/, 'Copa Centroamericana CONCACAF', '🌎'],
    [/\b(concacaf champions league)\b/, 'CONCACAF Champions League', '🌎'],
    [/\b(gold cup|copa oro)\b/, 'CONCACAF Gold Cup', '🌎'],
    [/\b(concacaf nations league)\b/, 'CONCACAF Nations League', '🌎'],
    [/\b(eliminatorias|qualifiers|qualifying).*conmebol\b|\bconmebol.*(qualifiers|qualifying)\b/, 'Eliminatorias CONMEBOL', '🌎'],
    [/\b(eliminatorias|qualifiers|qualifying).*afc\b|\bafc.*(qualifiers|qualifying)\b/, 'Eliminatorias AFC', '🌏'],
    [/\b(clasificacion afcon|qualification afcon|qualifiers afcon)\b/, 'Clasificación AFCON', '🌍'],
    [/\b(afcon|africa cup of nations).*(qualifiers|qualifying)\b/, 'Clasificación AFCON', '🌍'],
    [/\b(fifa friendlies|international friendlies|amistosos internacionales)\b/, 'Amistosos FIFA', '🌍'],
    [/\b(leagues cup)\b/, 'Leagues Cup', '🌎'],
    [/\b(copa libertadores|libertadores)\b/, 'Copa Libertadores', '🌎'],
    [/\b(copa sudamericana|sudamericana)\b/, 'Copa Sudamericana', '🌎'],
    [/\b(recopa sudamericana|recopa)\b/, 'Recopa Sudamericana', '🌎'],
    [/\b(copa america|copa am[eé]rica)\b/, 'Copa América', '🌎'],
    [/\b(uefa )?champions league\b|\buefa champions\b/, 'UEFA Champions League', '⭐'],
    [/\b(uefa )?europa league\b/, 'UEFA Europa League', '⭐'],
    [/\b(uefa )?conference league\b/, 'UEFA Conference League', '⭐'],
    [/\b(uefa super cup)\b/, 'UEFA Super Cup', '⭐'],
    [/\b(uefa nations league)\b/, 'UEFA Nations League', '⭐'],
    [/\b(eliminatorias|qualifiers|qualifying).*conmebol\b|\bconmebol.*(qualifiers|qualifying)\b/, 'Eliminatorias CONMEBOL', '🌎'],
    [/\b(eliminatorias|qualifiers|qualifying).*afc\b|\bafc.*(qualifiers|qualifying)\b/, 'Eliminatorias AFC', '🌏'],
    [/\b(fifa friendlies|international friendlies|amistosos internacionales)\b/, 'Amistosos FIFA', '🌍'],
    [/\b(uefa european championship|european championship|uefa euro|eurocopa)\b/, 'UEFA European Championship', '⭐'],
    [/\b(fifa club world cup|club world cup|mundial de clubes)\b/, 'FIFA Club World Cup', '🌍'],
    [/\b(fifa world cup|world cup|copa mundial)\b/, 'FIFA World Cup', '🌍']
  ];

  for (const [pattern, tournamentName, flag] of knownTournaments) {
    if (pattern.test(normalized)) return { name: tournamentName, flag };
  }
  return null;
}

const COUNTRY_TRANSLATION_MAP: Record<string, { country: string; flag: string }> = {
  England: { country: 'Inglaterra', flag: '🏴󠁧󠁢󠁥󠁮󠁧󠁿' },
  Spain: { country: 'España', flag: '🇪🇸' },
  Italy: { country: 'Italia', flag: '🇮🇹' },
  Germany: { country: 'Alemania', flag: '🇩🇪' },
  France: { country: 'Francia', flag: '🇫🇷' },
  Netherlands: { country: 'Países Bajos', flag: '🇳🇱' },
  Portugal: { country: 'Portugal', flag: '🇵🇹' },
  Scotland: { country: 'Escocia', flag: '🏴󠁧󠁢󠁳󠁣󠁴󠁿' },
  Belgium: { country: 'Bélgica', flag: '🇧🇪' },
  Colombia: { country: 'Colombia', flag: '🇨🇴' },
  Argentina: { country: 'Argentina', flag: '🇦🇷' },
  Brazil: { country: 'Brasil', flag: '🇧🇷' },
  Chile: { country: 'Chile', flag: '🇨🇱' },
  Peru: { country: 'Perú', flag: '🇵🇪' },
  Ecuador: { country: 'Ecuador', flag: '🇪🇨' },
  Uruguay: { country: 'Uruguay', flag: '🇺🇾' },
  Paraguay: { country: 'Paraguay', flag: '🇵🇾' },
  Venezuela: { country: 'Venezuela', flag: '🇻🇪' },
  Bolivia: { country: 'Bolivia', flag: '🇧🇴' },
  Mexico: { country: 'México', flag: '🇲🇽' },
  USA: { country: 'Estados Unidos', flag: '🇺🇸' },
  Japan: { country: 'Japón', flag: '🇯🇵' },
  Norway: { country: 'Noruega', flag: '🇳🇴' },
  Sweden: { country: 'Suecia', flag: '🇸🇪' }
};

function normalizeTeamKey(name: string): string {
  return (name || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(fc|cf|sc|ac|cd|ud|sd|rcd|fk|pfk|sk|bk|if|ik|sv|vfb|tsg|fsv|club|deportivo|atletico|athletic|real|sporting|unidos|united|city|town|rovers|wanderers|al|el|de|del|la|las|los|sad|baku|jeddah|riyadh)\b/g, '')
    .replace(/[^a-z0-9]/g, '')
    .trim();
}

function singleTeamFuzzyMatch(k1: string, k2: string): boolean {
  if (!k1 || !k2) return false;
  if (k1 === k2 || k1.includes(k2) || k2.includes(k1)) return true;
  if (k1.length >= 5 && k2.length >= 5 && k1.slice(0, 5) === k2.slice(0, 5)) return true;
  return false;
}

function teamsFuzzyMatch(hKey1: string, aKey1: string, hKey2: string, aKey2: string): boolean {
  if (!hKey1 || !aKey1 || !hKey2 || !aKey2) return false;
  const homeMatch = singleTeamFuzzyMatch(hKey1, hKey2);
  const awayMatch = singleTeamFuzzyMatch(aKey1, aKey2);
  return homeMatch && awayMatch;
}

function estimateRealisticSoccerClock(
  minsSinceStart: number,
  rawStatusShort?: string,
  reportedElapsed?: number | null
): { minute: number; isHalfTime: boolean; statusShort: string } {
  const st = String(rawStatusShort || '').toUpperCase().trim();
  if (st === 'HT' || st === 'BT' || st === 'INT') {
    return { minute: 45, isHalfTime: true, statusShort: 'HT' };
  }
  if (['FT', 'AET', 'PEN'].includes(st)) {
    return { minute: 90, isHalfTime: false, statusShort: 'FT' };
  }

  if ((st === '1H' || st === '2H' || st === 'ET' || st === 'LIVE') && typeof reportedElapsed === 'number' && reportedElapsed > 0) {
    return {
      minute: Math.min(90, Math.max(1, reportedElapsed)),
      isHalfTime: false,
      statusShort: st
    };
  }

  if (minsSinceStart <= 0) {
    return { minute: 1, isHalfTime: false, statusShort: 'NS' };
  }
  if (minsSinceStart <= 47) {
    return { minute: Math.min(45, Math.max(1, Math.floor(minsSinceStart))), isHalfTime: false, statusShort: '1H' };
  }
  if (minsSinceStart <= 64) {
    return { minute: 45, isHalfTime: true, statusShort: 'HT' };
  }
  const secondHalfMin = 45 + Math.floor(minsSinceStart - 64);
  return {
    minute: Math.min(90, Math.max(46, secondHalfMin)),
    isHalfTime: false,
    statusShort: '2H'
  };
}

function parseClockMinute(rawClock: unknown, fallbackMin = 45): { minute: number; displayMinute: string } {
  const str = String(rawClock || '').trim();
  if (!str) return { minute: fallbackMin, displayMinute: `${fallbackMin}'` };
  if (/^(ht|half|descanso|entretiempo)$/i.test(str)) {
    return { minute: 45, displayMinute: "45'" };
  }
  const match = str.match(/(\d+)/);
  const min = match ? parseInt(match[1], 10) : fallbackMin;
  const cleanDisplay = str.includes("'") ? str : `${min}'`;
  return {
    minute: Math.min(120, Math.max(1, isNaN(min) ? fallbackMin : min)),
    displayMinute: cleanDisplay
  };
}

function getStatNumber(statsArr: any[], statName: string, fallback = 0): number {
  if (!Array.isArray(statsArr)) return fallback;
  const item = statsArr.find(
    (s: any) =>
      String(s?.name || '').toLowerCase() === statName.toLowerCase() ||
      String(s?.abbreviation || '').toLowerCase() === statName.toLowerCase()
  );
  if (!item) return fallback;
  const val = parseFloat(String(item.displayValue ?? item.value ?? fallback));
  return isNaN(val) ? fallback : val;
}

function reconcileCornerEvents(
  existingEvents: any[],
  homeCorners: number,
  awayCorners: number,
  homeName: string,
  awayName: string,
  currentMinute: number
): any[] {
  const currentHomeCorners = existingEvents.filter((e) => e.type === 'CORNER' && e.teamSide === 'HOME').length;
  const currentAwayCorners = existingEvents.filter((e) => e.type === 'CORNER' && e.teamSide === 'AWAY').length;

  const missingHome = Math.max(0, homeCorners - currentHomeCorners);
  const missingAway = Math.max(0, awayCorners - currentAwayCorners);
  const maxMin = Math.max(10, currentMinute || 45);

  const added: any[] = [];
  for (let i = 0; i < missingHome; i++) {
    const min = Math.max(3, Math.min(maxMin, Math.round(((i + 1) / (missingHome + 1)) * maxMin)));
    added.push({
      id: `corner_home_sync_${i + 1}_${min}`,
      minute: min,
      displayMinute: `${min}'`,
      type: 'CORNER',
      teamSide: 'HOME',
      teamName: homeName,
      detail: `Tiro de esquina a favor de ${homeName}`
    });
  }
  for (let i = 0; i < missingAway; i++) {
    const min = Math.max(4, Math.min(maxMin, Math.round(((i + 1) / (missingAway + 1)) * maxMin)));
    added.push({
      id: `corner_away_sync_${i + 1}_${min}`,
      minute: min,
      displayMinute: `${min}'`,
      type: 'CORNER',
      teamSide: 'AWAY',
      teamName: awayName,
      detail: `Tiro de esquina a favor de ${awayName}`
    });
  }

  return [...existingEvents, ...added].sort((a, b) => b.minute - a.minute);
}

/** Nombre entregado por el proveedor, o '' si no lo dio. Nunca inventa jugadores. */
function resolveServerPlayerName(rawName: any, teamName: string): string {
  const candidate = String(rawName || '').trim();
  const cleanTeam = String(teamName || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const cleanCand = candidate.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (
    candidate.length >= 3 &&
    !/^(jugador|goleador|player|titular|suplente|delantero|local|visitante)\b/i.test(candidate) &&
    !/#\d+/.test(candidate) &&
    cleanCand !== cleanTeam
  ) {
    return candidate;
  }
  return '';
}

function extractEspnScoreboardTelemetry(
  ev: any,
  comp: any,
  homeComp: any,
  awayComp: any,
  homeName: string,
  awayName: string,
  elapsedMin: number,
  isFinished: boolean
): { liveStats: any; liveEvents: any[] } {
  const homeStatsArr = Array.isArray(homeComp?.statistics) ? homeComp.statistics : [];
  const awayStatsArr = Array.isArray(awayComp?.statistics) ? awayComp.statistics : [];

  const homeTeamIdStr = String(homeComp?.team?.id || homeComp?.id || '');
  const awayTeamIdStr = String(awayComp?.team?.id || awayComp?.id || '');

  const details = Array.isArray(comp?.details) ? comp.details : [];
  let detailHomeYellow = 0;
  let detailAwayYellow = 0;
  let detailHomeRed = 0;
  let detailAwayRed = 0;

  const events: any[] = [
    {
      id: `kickoff_${ev?.id || 'match'}`,
      minute: 1,
      displayMinute: "1'",
      type: 'PERIOD_START',
      teamSide: 'NEUTRAL',
      detail: 'Inicio del primer tiempo'
    }
  ];

  details.forEach((d: any, idx: number) => {
    const teamId = String(d?.team?.id || '');
    const side: 'HOME' | 'AWAY' =
      teamId === homeTeamIdStr ? 'HOME' : teamId === awayTeamIdStr ? 'AWAY' : 'HOME';
    const teamLabel = side === 'HOME' ? homeName : awayName;
    const clockInfo = parseClockMinute(d?.clock?.displayValue, 30);
    const rawAthlete =
      d?.athletesInvolved?.[0]?.displayName ||
      d?.athletesInvolved?.[0]?.fullName ||
      d?.athletesInvolved?.[0]?.shortName;
    const athleteName = resolveServerPlayerName(rawAthlete, teamLabel);
    const assistName = d?.athletesInvolved?.[1]?.displayName;

    if (d?.scoringPlay || /goal/i.test(String(d?.type?.text || ''))) {
      const isPen = Boolean(d?.penaltyKick);
      const isOG = Boolean(d?.ownGoal);
      events.push({
        id: `goal_${ev?.id}_${idx}_${clockInfo.minute}`,
        minute: clockInfo.minute,
        displayMinute: clockInfo.displayMinute,
        type: 'GOAL',
        teamSide: side,
        teamName: teamLabel,
        playerPrimary: athleteName || undefined,
        playerSecondary: assistName,
        detail: isPen
          ? `Gol de penal convertido por ${athleteName || teamLabel}`
          : isOG
          ? athleteName ? `Gol en propia puerta (${athleteName})` : 'Gol en propia puerta'
          : assistName
          ? `Gol de ${athleteName || teamLabel} · Asistencia de ${assistName}`
          : athleteName
          ? `Gol de ${athleteName} para ${teamLabel}`
          : `Gol de ${teamLabel}`
      });
    } else if (d?.redCard || /red card/i.test(String(d?.type?.text || ''))) {
      if (side === 'HOME') detailHomeRed++;
      else detailAwayRed++;
      events.push({
        id: `rc_${ev?.id}_${idx}_${clockInfo.minute}`,
        minute: clockInfo.minute,
        displayMinute: clockInfo.displayMinute,
        type: 'RED_CARD',
        teamSide: side,
        teamName: teamLabel,
        playerPrimary: athleteName || undefined,
        detail: `Tarjeta roja directa / expulsión para ${athleteName || teamLabel}`
      });
    } else if (d?.yellowCard || /yellow card/i.test(String(d?.type?.text || ''))) {
      if (side === 'HOME') detailHomeYellow++;
      else detailAwayYellow++;
      events.push({
        id: `yc_${ev?.id}_${idx}_${clockInfo.minute}`,
        minute: clockInfo.minute,
        displayMinute: clockInfo.displayMinute,
        type: 'YELLOW_CARD',
        teamSide: side,
        teamName: teamLabel,
        playerPrimary: athleteName || undefined,
        detail: `Amonestación con tarjeta amarilla para ${athleteName || teamLabel}`
      });
    }
  });

  if (elapsedMin >= 45 || isFinished) {
    events.push({
      id: `halftime_${ev?.id || 'match'}`,
      minute: 45,
      displayMinute: "45'",
      type: 'PERIOD_HALF',
      teamSide: 'NEUTRAL',
      detail: 'Entretiempo reglamentario'
    });
  }

  if (isFinished) {
    const hScore = parseInt(String(homeComp?.score || '0'), 10) || 0;
    const aScore = parseInt(String(awayComp?.score || '0'), 10) || 0;
    events.push({
      id: `fulltime_${ev?.id || 'match'}`,
      minute: 90,
      displayMinute: "90'",
      type: 'PERIOD_END',
      teamSide: 'NEUTRAL',
      detail: `Final del encuentro (${hScore} - ${aScore})`
    });
  }

  const homeCorners = getStatNumber(homeStatsArr, 'wonCorners', 0);
  const awayCorners = getStatNumber(awayStatsArr, 'wonCorners', 0);
  const homeYellows = Math.max(detailHomeYellow, getStatNumber(homeStatsArr, 'yellowCards', detailHomeYellow));
  const awayYellows = Math.max(detailAwayYellow, getStatNumber(awayStatsArr, 'yellowCards', detailAwayYellow));
  const homeReds = Math.max(detailHomeRed, getStatNumber(homeStatsArr, 'redCards', detailHomeRed));
  const awayReds = Math.max(detailAwayRed, getStatNumber(awayStatsArr, 'redCards', detailAwayRed));

  const liveStats = {
    home: {
      corners: homeCorners,
      yellowCards: homeYellows,
      redCards: homeReds,
      shots: getStatNumber(homeStatsArr, 'totalShots', 0),
      shotsOnTarget: getStatNumber(homeStatsArr, 'shotsOnTarget', 0),
      possessionPct: getStatNumber(homeStatsArr, 'possessionPct', 50),
      foulsCommitted: getStatNumber(homeStatsArr, 'foulsCommitted', 0)
    },
    away: {
      corners: awayCorners,
      yellowCards: awayYellows,
      redCards: awayReds,
      shots: getStatNumber(awayStatsArr, 'totalShots', 0),
      shotsOnTarget: getStatNumber(awayStatsArr, 'shotsOnTarget', 0),
      possessionPct: getStatNumber(awayStatsArr, 'possessionPct', 50),
      foulsCommitted: getStatNumber(awayStatsArr, 'foulsCommitted', 0)
    },
    updatedAt: Date.now()
  };

  const liveEvents = reconcileCornerEvents(
    events,
    homeCorners,
    awayCorners,
    homeName,
    awayName,
    elapsedMin || 45
  );

  return { liveStats, liveEvents };
}

function mapEspnPosition(posAbbr: string): 'POR' | 'DEF' | 'MED' | 'DEL' {
  const p = (posAbbr || '').toUpperCase();
  if (p === 'G' || p === 'GK' || p.includes('GOAL')) return 'POR';
  if (p.includes('D') || p === 'CB' || p === 'LB' || p === 'RB' || p === 'CD' || p === 'CD-L' || p === 'CD-R') return 'DEF';
  if (p.includes('F') || p === 'ST' || p === 'CF' || p === 'LW' || p === 'RW') return 'DEL';
  return 'MED';
}

/** ESPN marca los partidos cancelados o aplazados como "post" con 0-0: no son un resultado. */
function wasNotPlayed(ev: any): boolean {
  return /POSTPONED|CANCEL|ABANDON/i.test(String(ev?.status?.type?.name || ''));
}

function parseEspnMatchStatusAndClock(ev: any): {
  isLive: boolean;
  isPost: boolean;
  isHalfTime: boolean;
  statusShort: string;
  elapsedMin: number | null;
} {
  const state = String(ev?.status?.type?.state || 'pre').toLowerCase();
  const isLive = state === 'in';
  const isPost = !wasNotPlayed(ev) && (state === 'post' || ev?.status?.type?.completed === true);
  const period = Number(ev?.status?.period || 1);
  const statusTypeName = String(ev?.status?.type?.name || '').toUpperCase();
  const statusDetail = String(ev?.status?.type?.detail || '').toUpperCase();
  const statusShortDetail = String(ev?.status?.type?.shortDetail || '').toUpperCase();
  const rawClock = String(ev?.status?.displayClock || '').trim();
  const clockSeconds = Number(ev?.status?.clock || 0);

  if (isPost) {
    return {
      isLive: false,
      isPost: true,
      isHalfTime: false,
      statusShort: 'FT',
      elapsedMin: 90
    };
  }

  if (statusTypeName.includes('POSTPONED')) {
    return { isLive: false, isPost: false, isHalfTime: false, statusShort: 'PST', elapsedMin: null };
  }
  if (statusTypeName.includes('ABANDON')) {
    return { isLive: false, isPost: false, isHalfTime: false, statusShort: 'ABD', elapsedMin: null };
  }
  if (statusTypeName.includes('CANCEL')) {
    return { isLive: false, isPost: false, isHalfTime: false, statusShort: 'CANC', elapsedMin: null };
  }
  if (statusTypeName.includes('SUSPEND') || statusTypeName.includes('DELAY')) {
    return { isLive: false, isPost: false, isHalfTime: false, statusShort: 'SUSP', elapsedMin: null };
  }

  if (!isLive) {
    return {
      isLive: false,
      isPost: false,
      isHalfTime: false,
      statusShort: 'NS',
      elapsedMin: null
    };
  }

  const isHalfTime =
    statusTypeName.includes('HALFTIME') ||
    statusShortDetail === 'HT' ||
    statusDetail === 'HT' ||
    statusShortDetail.includes('HALF') ||
    statusShortDetail.includes('DESCANSO');

  if (isHalfTime) {
    return {
      isLive: true,
      isPost: false,
      isHalfTime: true,
      statusShort: 'HT',
      elapsedMin: 45
    };
  }

  const isShootout =
    statusTypeName.includes('SHOOTOUT') ||
    statusTypeName.includes('PENALT') ||
    statusTypeName.includes('END_OF_EXTRATIME') ||
    statusShortDetail.includes('PEN') ||
    statusDetail.includes('PENS') ||
    period >= 5;

  if (isShootout) {
    return {
      isLive: true,
      isPost: false,
      isHalfTime: false,
      statusShort: 'P',
      elapsedMin: 120
    };
  }

  const isOvertime =
    statusTypeName.includes('OVERTIME') ||
    statusTypeName.includes('EXTRA') ||
    period === 3 ||
    period === 4;

  const isFirstHalf = !isOvertime && (period === 1 || statusTypeName.includes('FIRST_HALF'));
  const statusShort = isOvertime ? (period === 3 ? '1ET' : '2ET') : isFirstHalf ? '1H' : '2H';

  let parsedMin = isOvertime ? 95 : isFirstHalf ? 20 : 60;
  const plusMatch = rawClock.match(/(\d+)\s*'?\s*\+\s*(\d+)/);
  const colonMatch = rawClock.match(/^(\d+):(\d+)$/);
  const numMatch = rawClock.match(/(\d+)/);

  if (plusMatch) {
    const base = parseInt(plusMatch[1], 10);
    const extra = parseInt(plusMatch[2], 10);
    parsedMin = base + extra;
  } else if (colonMatch) {
    parsedMin = Math.max(1, parseInt(colonMatch[1], 10));
  } else if (numMatch) {
    parsedMin = parseInt(numMatch[1], 10);
  } else if (clockSeconds > 0) {
    parsedMin = Math.max(1, Math.ceil(clockSeconds / 60));
  }

  if (isOvertime) {
    parsedMin = Math.min(125, Math.max(91, parsedMin));
  } else if (isFirstHalf) {
    parsedMin = Math.min(55, Math.max(1, parsedMin));
  } else {
    parsedMin = Math.min(105, Math.max(46, parsedMin));
  }

  return {
    isLive: true,
    isPost: false,
    isHalfTime: false,
    statusShort,
    elapsedMin: parsedMin
  };
}

async function fetchEspnMatchSummaryTelemetry(
  espnEventId: string,
  homeName: string,
  awayName: string,
  elapsedMin: number,
  isFinished: boolean,
  fallbackTelemetry: { liveStats: any; liveEvents: any[] }
): Promise<{ liveStats: any; liveEvents: any[]; liveRosters?: any }> {
  if (!espnEventId) return fallbackTelemetry;
  const cacheKey = `espn_summary_v3_${espnEventId}`;
  const cached = getCacheItem<{ liveStats: any; liveEvents: any[]; liveRosters?: any }>(cacheKey);
  if (cached && Date.now() - cached.timestamp < 15 * 1000) {
    return cached.data;
  }

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 3000);
    const res = await fetch(
      `https://site.api.espn.com/apis/site/v2/sports/soccer/all/summary?event=${encodeURIComponent(espnEventId)}`,
      {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) FutbolStatsPro/3.0'
        },
        signal: controller.signal
      }
    );
    clearTimeout(timeoutId);

    if (!res.ok) return fallbackTelemetry;
    const sumData = await res.json();

    const hKey = normalizeTeamKey(homeName);
    const aKey = normalizeTeamKey(awayName);

    const boxTeams = Array.isArray(sumData?.boxscore?.teams) ? sumData.boxscore.teams : [];
    const homeBox =
      boxTeams.find((t: any) => {
        const tk = normalizeTeamKey(t?.team?.displayName || t?.team?.name || '');
        return tk && hKey && (tk.includes(hKey) || hKey.includes(tk));
      }) || boxTeams[0];
    const awayBox =
      boxTeams.find((t: any) => {
        const tk = normalizeTeamKey(t?.team?.displayName || t?.team?.name || '');
        return tk && aKey && (tk.includes(aKey) || aKey.includes(tk));
      }) || boxTeams[1];

    const homeBoxStats = Array.isArray(homeBox?.statistics) ? homeBox.statistics : [];
    const awayBoxStats = Array.isArray(awayBox?.statistics) ? awayBox.statistics : [];

    const keyEvents = Array.isArray(sumData?.keyEvents) ? sumData.keyEvents : [];
    const parsedEvents: any[] = [
      {
        id: `kickoff_${espnEventId}`,
        minute: 1,
        displayMinute: "1'",
        type: 'PERIOD_START',
        teamSide: 'NEUTRAL',
        detail: 'Inicio del primer tiempo'
      }
    ];

    let keyHomeYellow = 0;
    let keyAwayYellow = 0;
    let keyHomeRed = 0;
    let keyAwayRed = 0;
    let hasHalftimeEvent = false;

    keyEvents.forEach((ke: any, idx: number) => {
      const typeKey = String(ke?.type?.type || ke?.type?.text || '').toLowerCase();
      const clockInfo = parseClockMinute(ke?.clock?.displayValue, 45);
      const evTeamName = String(ke?.team?.displayName || '');
      const evTeamKey = normalizeTeamKey(evTeamName);
      const side: 'HOME' | 'AWAY' =
        evTeamKey && aKey && (evTeamKey.includes(aKey) || aKey.includes(evTeamKey)) ? 'AWAY' : 'HOME';
      const teamLabel = side === 'HOME' ? homeName : awayName;

      const rawP1 = ke?.participants?.[0]?.athlete?.displayName || ke?.participants?.[0]?.displayName;
      const rawP2 = ke?.participants?.[1]?.athlete?.displayName || ke?.participants?.[1]?.displayName;

      if (typeKey.includes('halftime') || typeKey === 'end-1st-half') {
        if (!hasHalftimeEvent) {
          hasHalftimeEvent = true;
          parsedEvents.push({
            id: `ht_${espnEventId}`,
            minute: 45,
            displayMinute: clockInfo.displayMinute || "45'",
            type: 'PERIOD_HALF',
            teamSide: 'NEUTRAL',
            detail: 'Entretiempo reglamentario'
          });
        }
      } else if (
        typeKey === 'goal' ||
        typeKey.includes('penalty---scored') ||
        typeKey.includes('own-goal') ||
        (ke?.scoringPlay === true)
      ) {
        const isOwnGoal = typeKey.includes('own-goal');
        const isPen = typeKey.includes('penalty');
        const p1 = resolveServerPlayerName(rawP1, teamLabel);
        const p2 = rawP2 ? resolveServerPlayerName(rawP2, teamLabel) : undefined;
        parsedEvents.push({
          id: `goal_${espnEventId}_${idx}`,
          minute: clockInfo.minute,
          displayMinute: clockInfo.displayMinute,
          type: 'GOAL',
          teamSide: side,
          teamName: teamLabel,
          playerPrimary: p1 || undefined,
          playerSecondary: p2 || undefined,
          detail: isPen
            ? `Gol de penal convertido por ${p1 || teamLabel}`
            : isOwnGoal
            ? p1 ? `Gol en propia puerta (${p1})` : 'Gol en propia puerta'
            : p2
            ? `Gol de ${p1 || teamLabel} · Asistencia de ${p2}`
            : p1
            ? `Gol de ${p1} para ${teamLabel}`
            : `Gol de ${teamLabel}`
        });
      } else if (typeKey.includes('red-card') || typeKey.includes('second-yellow')) {
        if (side === 'HOME') keyHomeRed++;
        else keyAwayRed++;
        const p1 = resolveServerPlayerName(rawP1, teamLabel);
        parsedEvents.push({
          id: `rc_${espnEventId}_${idx}`,
          minute: clockInfo.minute,
          displayMinute: clockInfo.displayMinute,
          type: 'RED_CARD',
          teamSide: side,
          teamName: teamLabel,
          playerPrimary: p1 || undefined,
          detail: `Tarjeta roja / expulsión para ${p1 || teamLabel}`
        });
      } else if (typeKey.includes('yellow-card')) {
        if (side === 'HOME') keyHomeYellow++;
        else keyAwayYellow++;
        const p1 = resolveServerPlayerName(rawP1, teamLabel);
        parsedEvents.push({
          id: `yc_${espnEventId}_${idx}`,
          minute: clockInfo.minute,
          displayMinute: clockInfo.displayMinute,
          type: 'YELLOW_CARD',
          teamSide: side,
          teamName: teamLabel,
          playerPrimary: p1 || undefined,
          detail: `Tarjeta amarilla mostrada a ${p1 || teamLabel}`
        });
      } else if (typeKey.includes('substitution')) {
        const p1 = resolveServerPlayerName(rawP1, teamLabel);
        const p2 = resolveServerPlayerName(rawP2, teamLabel);
        parsedEvents.push({
          id: `sub_${espnEventId}_${idx}`,
          minute: clockInfo.minute,
          displayMinute: clockInfo.displayMinute,
          type: 'SUBSTITUTION',
          teamSide: side,
          teamName: teamLabel,
          playerPrimary: p1 || undefined,
          playerSecondary: p2 || undefined,
          detail: p1 && p2 ? `Ingresa ${p1} en reemplazo de ${p2}` : `Cambio en ${teamLabel}`
        });
      }
    });

    if (!hasHalftimeEvent && (elapsedMin >= 45 || isFinished)) {
      parsedEvents.push({
        id: `ht_fallback_${espnEventId}`,
        minute: 45,
        displayMinute: "45'",
        type: 'PERIOD_HALF',
        teamSide: 'NEUTRAL',
        detail: 'Entretiempo reglamentario'
      });
    }

    const commentary = Array.isArray(sumData?.commentary) ? sumData.commentary : [];
    commentary.forEach((c: any, idx: number) => {
      const playType = String(c?.play?.type?.type || c?.play?.type?.text || '').toLowerCase();
      const rawText = String(c?.text || '');
      if (playType.includes('corner') || /^corner,/i.test(rawText)) {
        const clockInfo = parseClockMinute(c?.time?.displayValue || c?.play?.clock?.displayValue, 30);
        const playTeamName = String(c?.play?.team?.displayName || '');
        const concededMatch = rawText.match(/Conceded by ([^.]+)\.?/i);
        const concededBy = concededMatch ? concededMatch[1].trim() : '';

        let side: 'HOME' | 'AWAY' = 'HOME';
        if (playTeamName) {
          const pk = normalizeTeamKey(playTeamName);
          if (pk && aKey && (pk.includes(aKey) || aKey.includes(pk))) side = 'AWAY';
        } else {
          const headerMatch = rawText.match(/^Corner,\s*([^.]+)\./i);
          if (headerMatch) {
            const pk = normalizeTeamKey(headerMatch[1]);
            if (pk && aKey && (pk.includes(aKey) || aKey.includes(pk))) side = 'AWAY';
          }
        }
        const teamLabel = side === 'HOME' ? homeName : awayName;
        parsedEvents.push({
          id: `corner_${espnEventId}_${idx}_${clockInfo.minute}`,
          minute: clockInfo.minute,
          displayMinute: clockInfo.displayMinute,
          type: 'CORNER',
          teamSide: side,
          teamName: teamLabel,
          playerPrimary: concededBy || undefined,
          detail: concededBy
            ? `Tiro de esquina para ${teamLabel} (cedido por ${concededBy})`
            : `Tiro de esquina ejecutado por ${teamLabel}`
        });
      }
    });

    const homeCorners = getStatNumber(homeBoxStats, 'wonCorners', fallbackTelemetry.liveStats.home.corners);
    const awayCorners = getStatNumber(awayBoxStats, 'wonCorners', fallbackTelemetry.liveStats.away.corners);
    const homeYellows = getStatNumber(
      homeBoxStats,
      'yellowCards',
      Math.max(keyHomeYellow, fallbackTelemetry.liveStats.home.yellowCards)
    );
    const awayYellows = getStatNumber(
      awayBoxStats,
      'yellowCards',
      Math.max(keyAwayYellow, fallbackTelemetry.liveStats.away.yellowCards)
    );
    const homeReds = getStatNumber(
      homeBoxStats,
      'redCards',
      Math.max(keyHomeRed, fallbackTelemetry.liveStats.home.redCards)
    );
    const awayReds = getStatNumber(
      awayBoxStats,
      'redCards',
      Math.max(keyAwayRed, fallbackTelemetry.liveStats.away.redCards)
    );

    const liveStats = {
      home: {
        corners: homeCorners,
        yellowCards: homeYellows,
        redCards: homeReds,
        shots: getStatNumber(homeBoxStats, 'totalShots', fallbackTelemetry.liveStats.home.shots),
        shotsOnTarget: getStatNumber(homeBoxStats, 'shotsOnTarget', fallbackTelemetry.liveStats.home.shotsOnTarget),
        possessionPct: getStatNumber(homeBoxStats, 'possessionPct', fallbackTelemetry.liveStats.home.possessionPct),
        foulsCommitted: getStatNumber(homeBoxStats, 'foulsCommitted', fallbackTelemetry.liveStats.home.foulsCommitted)
      },
      away: {
        corners: awayCorners,
        yellowCards: awayYellows,
        redCards: awayReds,
        shots: getStatNumber(awayBoxStats, 'totalShots', fallbackTelemetry.liveStats.away.shots),
        shotsOnTarget: getStatNumber(awayBoxStats, 'shotsOnTarget', fallbackTelemetry.liveStats.away.shotsOnTarget),
        possessionPct: getStatNumber(awayBoxStats, 'possessionPct', fallbackTelemetry.liveStats.away.possessionPct),
        foulsCommitted: getStatNumber(awayBoxStats, 'foulsCommitted', fallbackTelemetry.liveStats.away.foulsCommitted)
      },
      updatedAt: Date.now()
    };

    if (isFinished) {
      parsedEvents.push({
        id: `ft_${espnEventId}`,
        minute: 90,
        displayMinute: "90'",
        type: 'PERIOD_END',
        teamSide: 'NEUTRAL',
        detail: 'Final del encuentro'
      });
    }

    const finalEvents = reconcileCornerEvents(
      parsedEvents.length > 1 ? parsedEvents : fallbackTelemetry.liveEvents,
      homeCorners,
      awayCorners,
      homeName,
      awayName,
      elapsedMin || 45
    );

    let liveRosters: any = undefined;
    const rawRosters = Array.isArray(sumData?.rosters) ? sumData.rosters : [];
    if (rawRosters.length >= 2) {
      const homeRosterObj = rawRosters.find((r: any) => r.homeAway === 'home') || rawRosters[0];
      const awayRosterObj = rawRosters.find((r: any) => r.homeAway === 'away') || rawRosters[1];

      const mapRosterList = (list: any[], isStarter: boolean, teamName: string) =>
        (Array.isArray(list) ? list : [])
          .filter((item: any) => Boolean(item?.starter) === isStarter)
          .map((item: any, idx: number) => {
            const pStats = Array.isArray(item?.stats) ? item.stats : [];
            const yc = getStatNumber(pStats, 'yellowCards', 0);
            const rc = getStatNumber(pStats, 'redCards', 0);
            const rawAthleteName = item?.athlete?.displayName || item?.athlete?.fullName;
            return {
              id: String(item?.athlete?.id || `p_${idx}`),
              name: resolveServerPlayerName(rawAthleteName, teamName),
              number: parseInt(String(item?.jersey || idx + 1), 10) || idx + 1,
              position: mapEspnPosition(String(item?.position?.abbreviation || '')),
              isCaptain: Boolean(item?.captain),
              matchYellowCards: yc,
              matchRedCards: rc,
              subbedIn: Boolean(item?.subbedIn),
              subbedOut: Boolean(item?.subbedOut)
            };
          });

      const homeStarters = mapRosterList(homeRosterObj?.roster, true, homeName);
      const awayStarters = mapRosterList(awayRosterObj?.roster, true, awayName);
      if (homeStarters.length >= 7 && awayStarters.length >= 7) {
        liveRosters = {
          homeFormation: homeRosterObj?.formation || '4-3-3',
          awayFormation: awayRosterObj?.formation || '4-3-3',
          homeStarters,
          awayStarters,
          homeSubstitutes: mapRosterList(homeRosterObj?.roster, false, homeName),
          awaySubstitutes: mapRosterList(awayRosterObj?.roster, false, awayName)
        };
      }
    }

    const result = { liveStats, liveEvents: finalEvents, liveRosters };
    setCacheItem(cacheKey, result);
    return result;
  } catch {
    return fallbackTelemetry;
  }
}

async function fetchEspnSoccerFixtures(
  targetDate: string,
  clientTz = 'America/Bogota',
  onlyFinished = false
): Promise<any[]> {
  const espnDateStr = targetDate.replace(/-/g, '');
  try {
    const res = await fetchWithStrictTimeout(
      `https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard?dates=${espnDateStr}&limit=300`,
      {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) FutbolStatsPro/3.0'
        },
        timeoutMs: 4500
      }
    );
    if (!res.ok) return [];
    const data = await res.json();
    const events = Array.isArray(data?.events) ? data.events : [];
    const espnLeagues = new Map<string, any>(
      (Array.isArray(data?.leagues) ? data.leagues : []).map((league: any) => [String(league?.id || ''), league])
    );
    const mapped: any[] = [];
    const now = Date.now();
    const todayLocal = getColombiaDateStr(0, clientTz);
    const isPastDate = targetDate < todayLocal;

    for (const ev of events) {
      const comp = ev?.competitions?.[0];
      if (!comp) continue;
      const competitors = Array.isArray(comp.competitors) ? comp.competitors : [];
      const homeComp = competitors.find((c: any) => c.homeAway === 'home') || competitors[0];
      const awayComp = competitors.find((c: any) => c.homeAway === 'away') || competitors[1];
      if (!homeComp || !awayComp) continue;

      const state = String(ev?.status?.type?.state || 'pre').toLowerCase();
      const isCompleted = ev?.status?.type?.completed === true;
      if (onlyFinished) {
        if (!isCompleted) continue;
      } else if (!isPastDate && !wasNotPlayed(ev) && (state === 'post' || isCompleted)) {
        continue;
      }

      const matchDateObj = new Date(ev.date);
      const matchTimestampMs = matchDateObj.getTime();
      if (isNaN(matchTimestampMs)) continue;

      if (!onlyFinished && !isPastDate && !wasNotPlayed(ev) && state !== 'in' && matchTimestampMs < now - 120 * 60 * 1000) {
        continue;
      }

      let eventLocalDate = targetDate;
      try {
        eventLocalDate = new Intl.DateTimeFormat('en-CA', {
          timeZone: clientTz,
          year: 'numeric',
          month: '2-digit',
          day: '2-digit'
        }).format(matchDateObj);
      } catch {
        // fallback to targetDate
      }
      if (eventLocalDate !== targetDate) {
        continue;
      }

      const rawUid = String(ev?.uid || '');
      const espnLeagueId = rawUid.match(/~l:(\d+)/)?.[1] || '0';
      const rawCountry = String(comp?.venue?.address?.country || 'Internacional');
      const catalogEntry = ESPN_LEAGUE_CATALOG[espnLeagueId];
      const espnLeague = espnLeagues.get(espnLeagueId);
      const countryTranslated = COUNTRY_TRANSLATION_MAP[rawCountry];

      const clockParsed = parseEspnMatchStatusAndClock(ev);
      const isLive = clockParsed.isLive;
      const elapsedMin = clockParsed.elapsedMin;

      const homeName = String(homeComp?.team?.displayName || homeComp?.team?.name || 'Local');
      const awayName = String(awayComp?.team?.displayName || awayComp?.team?.name || 'Visitante');
      const espnEventId = String(ev.id || '');
      const slug = String(ev?.season?.slug || 'Jornada Regular').replace(/-/g, ' ');
      const rawLeagueName = String(
        espnLeague?.displayName ||
          espnLeague?.name ||
          ev?.league?.displayName ||
          ev?.league?.name ||
          comp?.league?.displayName ||
          comp?.league?.name ||
          comp?.notes?.[0]?.headline ||
          ev?.season?.displayName ||
          ev?.season?.name ||
          espnLeague?.slug ||
          slug
      );
      const internationalLeague = resolveEspnInternationalLeague(`${rawLeagueName} ${espnLeague?.slug || ''} ${slug} ${rawUid}`);

      const isNatTeamMatch =
        !catalogEntry && isServerNationalTeamSub17PlusMatch(slug, rawCountry, homeName, awayName);

      const leagueId = catalogEntry?.id || parseInt(espnLeagueId, 10) || 1;
      const countryName = internationalLeague
        ? 'Internacional'
        : isNatTeamMatch
        ? 'Internacional'
        : catalogEntry?.country || countryTranslated?.country || rawCountry;
      const flag = internationalLeague?.flag || (isNatTeamMatch
        ? '🌍'
        : catalogEntry?.flag || countryTranslated?.flag || '⚽');

      let leagueName = internationalLeague?.name || catalogEntry?.name || rawLeagueName || `Liga ${countryName}`;
      if (isNatTeamMatch) {
        const natCtx = `${slug} ${homeName} ${awayName}`.toLowerCase();
        const isW = /\b(women'?s?|femenin[ao]s?|femenil|frauen|femminile|w)\b/i.test(natCtx);
        if (/\b(u-?17|sub-?17)\b/i.test(natCtx)) {
          leagueName = isW ? 'Selecciones Sub-17 Femenino' : 'Selecciones Sub-17 (FIFA)';
        } else if (/\b(u-?20|sub-?20)\b/i.test(natCtx)) {
          leagueName = isW ? 'Selecciones Sub-20 Femenino' : 'Selecciones Sub-20 (FIFA)';
        } else if (/\b(u-?19|sub-?19)\b/i.test(natCtx)) {
          leagueName = isW ? 'Selecciones Sub-19 Femenino' : 'Selecciones Sub-19';
        } else if (/\b(u-?21|sub-?21)\b/i.test(natCtx)) {
          leagueName = 'Selecciones Sub-21';
        } else if (/\b(u-?23|sub-?23|ol[ií]mpic|olympic)\b/i.test(natCtx)) {
          leagueName = 'Selecciones Sub-23 / Olímpico';
        } else if (isW) {
          leagueName = 'Selecciones Nacionales Femenino';
        } else {
          leagueName = 'Selecciones Nacionales (FIFA)';
        }
      }

      const sbTelemetry = isLive || clockParsed.isPost
        ? extractEspnScoreboardTelemetry(
            ev,
            comp,
            homeComp,
            awayComp,
            homeName,
            awayName,
            clockParsed.isPost ? 90 : elapsedMin || 45,
            clockParsed.isPost
          )
        : undefined;

      // Extraer forma real (L5), récord de temporada y cuotas reales de mercado que ESPN ya incluye ($0 USD)
      const americanToDecimal = (val: any): number | undefined => {
        const n = typeof val === 'number' ? val : parseFloat(String(val ?? ''));
        if (!isFinite(n) || n === 0) return undefined;
        if (n >= 1.01 && n <= 35 && Math.abs(n) < 100) return Math.round(n * 100) / 100; // ya es decimal
        if (n > 0) return Math.round((1 + n / 100) * 100) / 100;
        return Math.round((1 + 100 / Math.abs(n)) * 100) / 100;
      };
      const rawOddsObj = Array.isArray(comp?.odds) && comp.odds.length > 0 ? comp.odds[0] : null;
      const parsedHomeOdds = americanToDecimal(rawOddsObj?.homeTeamOdds?.moneyLine ?? rawOddsObj?.moneyline?.home?.close?.odds);
      const parsedAwayOdds = americanToDecimal(rawOddsObj?.awayTeamOdds?.moneyLine ?? rawOddsObj?.moneyline?.away?.close?.odds);
      const parsedDrawOdds = americanToDecimal(rawOddsObj?.drawOdds?.moneyLine ?? rawOddsObj?.moneyline?.draw?.close?.odds);
      const parsedOverUnder = typeof rawOddsObj?.overUnder === 'number' && isFinite(rawOddsObj.overUnder) ? rawOddsObj.overUnder : undefined;
      const externalOdds =
        parsedHomeOdds && parsedAwayOdds
          ? {
              homeOdds: parsedHomeOdds,
              drawOdds: parsedDrawOdds,
              awayOdds: parsedAwayOdds,
              overUnder: parsedOverUnder,
              provider: String(rawOddsObj?.provider?.name || 'Consenso ESPN Market')
            }
          : undefined;

      const homeRecordSummary =
        (Array.isArray(homeComp?.records)
          ? (homeComp.records.find((r: any) => r?.type === 'total') || homeComp.records[0])?.summary
          : undefined) || undefined;
      const awayRecordSummary =
        (Array.isArray(awayComp?.records)
          ? (awayComp.records.find((r: any) => r?.type === 'total') || awayComp.records[0])?.summary
          : undefined) || undefined;

      // ESPN ya suma este resultado en la forma y el récord: se descuenta para no predecir mirando el marcador.
      const homePre = isCompleted
        ? rewindTeamContext(homeComp?.form, homeRecordSummary, homeComp?.score, awayComp?.score)
        : { form: homeComp?.form, record: homeRecordSummary };
      const awayPre = isCompleted
        ? rewindTeamContext(awayComp?.form, awayRecordSummary, awayComp?.score, homeComp?.score)
        : { form: awayComp?.form, record: awayRecordSummary };

      mapped.push({
        espnEventId,
        espnLeagueId,
        liveStats: sbTelemetry?.liveStats,
        liveEvents: sbTelemetry?.liveEvents,
        externalOdds,
        espnForm: {
          home: typeof homePre.form === 'string' ? homePre.form : undefined,
          away: typeof awayPre.form === 'string' ? awayPre.form : undefined
        },
        espnRecords: {
          home: typeof homePre.record === 'string' ? homePre.record : undefined,
          away: typeof awayPre.record === 'string' ? awayPre.record : undefined
        },
        fixture: {
          id: parseInt(espnEventId || '0', 10) || Math.floor(Math.random() * 900000 + 100000),
          date: ev.date,
          timestamp: Math.floor(matchTimestampMs / 1000),
          venue: {
            name: comp?.venue?.fullName || 'Estadio Oficial',
            city: comp?.venue?.address?.city || countryName
          },
          status: {
            short: clockParsed.statusShort,
            elapsed: elapsedMin
          }
        },
        league: {
          id: leagueId,
          name: leagueName,
          country: countryName,
          flag,
          logo: espnLeagueLogo(espnLeagueId),
          round: slug
        },
        teams: {
          home: {
            id: parseInt(String(homeComp?.team?.id || homeComp?.id || '1'), 10) || 1,
            name: homeName,
            logo: String(homeComp?.team?.logo || homeComp?.team?.logos?.[0]?.href || '').replace(/^http:\/\//i, 'https://'),
            color: homeComp?.team?.color,
            alternateColor: homeComp?.team?.alternateColor
          },
          away: {
            id: parseInt(String(awayComp?.team?.id || awayComp?.id || '2'), 10) || 2,
            name: awayName,
            logo: String(awayComp?.team?.logo || awayComp?.team?.logos?.[0]?.href || '').replace(/^http:\/\//i, 'https://'),
            color: awayComp?.team?.color,
            alternateColor: awayComp?.team?.alternateColor
          }
        },
        goals: {
          home: isLive || clockParsed.isPost ? parseInt(String(homeComp?.score || '0'), 10) || 0 : null,
          away: isLive || clockParsed.isPost ? parseInt(String(awayComp?.score || '0'), 10) || 0 : null
        },
        sourceProviders: ['ESPN']
      });
    }

    const liveItems = mapped
      .filter(
        (m) =>
          ['1H', '2H', 'HT', '1ET', '2ET', 'ET', 'P', 'PEN'].includes(String(m.fixture?.status?.short || '')) &&
          m.espnEventId
      )
      .slice(0, 25);
    if (liveItems.length > 0) {
      await Promise.allSettled(
        liveItems.map(async (item) => {
          const enriched = await fetchEspnMatchSummaryTelemetry(
            item.espnEventId,
            item.teams.home.name,
            item.teams.away.name,
            item.fixture.status.elapsed || 45,
            false,
            { liveStats: item.liveStats, liveEvents: item.liveEvents || [] }
          );
          item.liveStats = enriched.liveStats;
          item.liveEvents = enriched.liveEvents;
          if (enriched.liveRosters) {
            item.liveRosters = enriched.liveRosters;
          }
          // Garantizar que el reloj oficial nunca sea menor al último evento real reportado
          if (item.fixture.status.short !== 'HT' && Array.isArray(enriched.liveEvents)) {
            const maxEvMin = enriched.liveEvents.reduce((acc: number, evItem: any) => {
              if (evItem?.type === 'PERIOD_HALF' || evItem?.type === 'PERIOD_END' || evItem?.type === 'PERIOD_START') {
                return acc;
              }
              return Math.max(acc, Number(evItem?.minute || 0));
            }, 0);
            if (maxEvMin > (item.fixture.status.elapsed || 0)) {
              item.fixture.status.elapsed = maxEvMin;
            }
          }
        })
      );
    }

    return mapped;
  } catch (err) {
    console.warn('[ESPN Soccer Fallback Error]:', err);
    return [];
  }
}

function mapFootballDataMatch(match: any): any | null {
  const competition = match?.competition;
  const home = match?.homeTeam;
  const away = match?.awayTeam;
  const timestampMs = match?.utcDate ? new Date(match.utcDate).getTime() : 0;
  if (!competition?.name || !home?.name || !away?.name || !timestampMs) return null;

  const statusMap: Record<string, string> = {
    SCHEDULED: 'NS',
    TIMED: 'NS',
    IN_PLAY: 'LIVE',
    PAUSED: 'HT',
    FINISHED: 'FT',
    POSTPONED: 'PST',
    SUSPENDED: 'SUSP',
    CANCELLED: 'CANC',
    AWARDED: 'AWD'
  };
  const area = match?.area || competition?.area || {};
  const competitionCode = String(competition?.code || '').toUpperCase();
  const isLibertadores = competitionCode === 'CLI' || /libertadores/i.test(competition.name);
  const country = isLibertadores ? 'South America' : String(area?.name || 'Europe');

  return {
    fixture: {
      id: match.id,
      date: match.utcDate,
      timestamp: Math.floor(timestampMs / 1000),
      status: { short: statusMap[String(match.status || '').toUpperCase()] || 'NS', elapsed: null },
      referee: extractFootballDataReferee(match),
      venue: { name: match.venue || 'Estadio oficial', city: country }
    },
    league: {
      id: Number(competition.id) || 1,
      name: isLibertadores ? 'Copa Libertadores' : String(competition.name),
      country,
      flag: String(area.flag || (isLibertadores ? '🌎' : '⚽')).replace(/^http:\/\//i, 'https://'),
      round: match.matchday ? `Jornada ${match.matchday}` : String(match.stage || 'Jornada Regular')
    },
    teams: {
      home: { id: Number(home.id) || 1, name: String(home.name), logo: String(home.crest || '').replace(/^http:\/\//i, 'https://') },
      away: { id: Number(away.id) || 2, name: String(away.name), logo: String(away.crest || '').replace(/^http:\/\//i, 'https://') }
    },
    goals: { home: match.score?.fullTime?.home ?? null, away: match.score?.fullTime?.away ?? null },
    sourceProviders: ['Football-Data.org']
  };
}

async function fetchFootballDataFixtures(targetDate: string): Promise<any[]> {
  const token = getSecretKey('FOOTBALL_DATA_KEY');
  if (!token) return [];

  const cacheKey = `footballdata_schedule_v2_${targetDate}`;
  // El árbitro se publica cerca del partido: hoy y ayer se refrescan cada hora; el resto, cada 6.
  const isNearDate = targetDate === getColombiaDateStr(0) || targetDate === getColombiaDateStr(-1);
  const cacheTtlMs = (isNearDate ? 1 : 6) * 60 * 60 * 1000;
  const cached = getCacheItem<{ items: any[]; complete: boolean }>(cacheKey);
  if (cached && Date.now() - cached.timestamp < cacheTtlMs) {
    footballDataCacheHits++;
    serverCacheHits++;
    return cached.data.items;
  }

  if (isSupabaseConfigured()) {
    try {
      const remote = await getSupabaseKvCache<{ items: any[]; complete: boolean }>(cacheKey);
      if (remote && Array.isArray(remote.data?.items) && Date.now() - remote.timestamp < cacheTtlMs) {
        memoryCache.set(cacheKey, { data: remote.data, timestamp: remote.timestamp });
        persistCacheToDisk();
        footballDataCacheHits++;
        serverCacheHits++;
        return remote.data.items;
      }
    } catch {
      // Continue with the local source if Supabase is unavailable.
    }
  }

  return runSingleFlight(cacheKey, async () => {
    const params = new URLSearchParams({
      dateFrom: targetDate,
      dateTo: targetDate
    });
    let matches: any[] = [];
    let complete = false;
    serverCacheMisses++;
    footballDataRequestsSinceBoot++;
    try {
      const response = await fetchWithStrictTimeout(`https://api.football-data.org/v4/matches?${params.toString()}`, {
        headers: {
          'X-Auth-Token': token,
          'User-Agent': 'SportStatsPro/3.0 (Zero-Cost Analytics Engine)'
        },
        timeoutMs: 4500
      });
      if (response.ok) {
        const payload = await response.json();
        matches = Array.isArray(payload?.matches) ? payload.matches : [];
        complete = true;
        footballDataLastSuccessAt = new Date().toISOString();
      }
    } catch {
      // The same cache lifetime protects the free provider's request budget.
    }
    const fixtures = matches.map(mapFootballDataMatch).filter(Boolean);
    setCacheItem(cacheKey, { items: fixtures, complete });
    if (isSupabaseConfigured()) {
      await setSupabaseKvCache(cacheKey, { items: fixtures, complete }).catch(() => false);
    }
    saveTelemetrySnapshotToCache(true);
    return fixtures;
  });
}

function mergeProviderFixtures(fixtures: any[]): any[] {
  const merged: any[] = [];
  for (const fixture of fixtures) {
    const home = normalizeTeamKey(fixture?.teams?.home?.name || '');
    const away = normalizeTeamKey(fixture?.teams?.away?.name || '');
    if (!home || !away) continue;
    const duplicate = merged.find((existing) => {
      const existingHome = normalizeTeamKey(existing?.teams?.home?.name || '');
      const existingAway = normalizeTeamKey(existing?.teams?.away?.name || '');
      return (
        teamsFuzzyMatch(home, away, existingHome, existingAway) ||
        teamsFuzzyMatch(home, away, existingAway, existingHome)
      );
    });
    if (!duplicate) {
      merged.push(fixture);
      continue;
    }

    duplicate.sourceProviders = Array.from(
      new Set([...(duplicate.sourceProviders || []), ...(fixture.sourceProviders || [])])
    );
    duplicate.league.round = duplicate.league.round || fixture.league.round;
    if (duplicate.fixture && !duplicate.fixture.referee && fixture.fixture?.referee) {
      duplicate.fixture.referee = fixture.fixture.referee;
    }
    duplicate.teams.home.logo ||= fixture.teams.home.logo;
    duplicate.teams.away.logo ||= fixture.teams.away.logo;
    duplicate.league.name = duplicate.league.name || fixture.league.name;

    const primaryHomeScore = duplicate.goals?.home;
    const primaryAwayScore = duplicate.goals?.away;
    const secondaryHomeScore = fixture.goals?.home;
    const secondaryAwayScore = fixture.goals?.away;
    if (Number.isFinite(primaryHomeScore) && Number.isFinite(primaryAwayScore) &&
        Number.isFinite(secondaryHomeScore) && Number.isFinite(secondaryAwayScore)) {
      duplicate.footballDataCrossCheck = {
        homeScore: secondaryHomeScore,
        awayScore: secondaryAwayScore,
        matchesPrimary: primaryHomeScore === secondaryHomeScore && primaryAwayScore === secondaryAwayScore
      };
    } else if (!Number.isFinite(primaryHomeScore) && Number.isFinite(secondaryHomeScore)) {
      duplicate.goals = { ...duplicate.goals, home: secondaryHomeScore, away: secondaryAwayScore };
    }
  }
  return merged;
}

const SERVER_ALLOWED_PRIME_COUNTRIES: Record<string, {
  countryMatches: string[];
  allowedLeaguesPattern: RegExp;
  excludedLeaguesPattern?: RegExp;
}> = {
  COLOMBIA: {
    countryMatches: ['colombia'],
    allowedLeaguesPattern: /\b(primera a|liga betplay|copa betplay|copa colombia|superliga)\b/i
  },
  ENGLAND: {
    countryMatches: ['england', 'inglaterra'],
    allowedLeaguesPattern: /\b(premier league|championship|efl league one|fa cup|efl cup|carabao cup|community shield)\b/i,
    excludedLeaguesPattern: /\b(premier league 2|u18|u21|u23|national league|league two|efl trophy|isthmian|southern|northern|women|femenina)\b/i
  },
  SPAIN: {
    countryMatches: ['spain', 'espana', 'españa'],
    allowedLeaguesPattern: /\b(la liga|laliga|primera divisi[oó]n|segunda divisi[oó]n|hypermotion|copa del rey|supercopa)\b/i,
    excludedLeaguesPattern: /\b(rfef|tercera|federaci[oó]n|juvenil|women|femenina)\b/i
  },
  ITALY: {
    countryMatches: ['italy', 'italia'],
    allowedLeaguesPattern: /\b(serie a|serie b|coppa italia|supercoppa)\b/i,
    excludedLeaguesPattern: /\b(serie c|serie d|primavera|coppa italia serie|women|femminile)\b/i
  },
  GERMANY: {
    countryMatches: ['germany', 'alemania'],
    allowedLeaguesPattern: /\b(bundesliga|2\. bundesliga|dfb pokal|dfb-pokal|supercup)\b/i,
    excludedLeaguesPattern: /\b(3\. liga|regionalliga|oberliga|junioren|u19|u17|women|frauen)\b/i
  },
  FRANCE: {
    countryMatches: ['france', 'francia'],
    allowedLeaguesPattern: /\b(ligue 1|ligue 2|coupe de france|troph[eé]e des champions)\b/i,
    excludedLeaguesPattern: /\b(national|championnat national|u19|feminine|f[eé]minine)\b/i
  },
  ARGENTINA: {
    countryMatches: ['argentina'],
    allowedLeaguesPattern: /\b(liga profesional|primera divisi[oó]n|copa de la liga|copa argentina|trofeo de campeones)\b/i,
    excludedLeaguesPattern: /\b(primera b|primera c|primera d|torneo federal|reserva|proyecci[oó]n|femenino)\b/i
  },
  BRAZIL: {
    countryMatches: ['brazil', 'brasil'],
    allowedLeaguesPattern: /\b(serie a|s[eé]rie a|serie b|s[eé]rie b|brasileir[aã]o|copa do brasil|supercopa|paulista a1|paulist[aã]o|carioca)\b/i,
    excludedLeaguesPattern: /\b(serie c|s[eé]rie c|serie d|s[eé]rie d|paulista a2|paulista a3|copa verde|sub-20|u20|feminino)\b/i
  },
  MEXICO: {
    countryMatches: ['mexico', 'méxico'],
    allowedLeaguesPattern: /\b(liga mx|expansi[oó]n mx|copa mx|campe[oó]n de campeones)\b/i,
    excludedLeaguesPattern: /\b(liga premier|tdp|sub-23|u23|femenil)\b/i
  },
  USA: {
    countryMatches: ['usa', 'united states', 'estados unidos'],
    allowedLeaguesPattern: /\b(major league soccer|mls|us open cup)\b/i,
    excludedLeaguesPattern: /\b(mls next|usl|nisa|npsl|ncaa)\b/i
  },
  PORTUGAL: {
    countryMatches: ['portugal'],
    allowedLeaguesPattern: /\b(primeira liga|liga portugal|ta[cç]a de portugal|ta[cç]a da liga|superta[cç]a)\b/i,
    excludedLeaguesPattern: /\b(liga 3|campeonato de portugal|revela[cç][aã]o|u23)\b/i
  },
  NETHERLANDS: {
    countryMatches: ['netherlands', 'paises bajos', 'países bajos', 'holanda'],
    allowedLeaguesPattern: /\b(eredivisie|eerste divisie|knvb beker|johan cruijff)\b/i,
    excludedLeaguesPattern: /\b(tweede divisie|derde divisie|u21)\b/i
  },
  SAUDI_ARABIA: {
    countryMatches: ['saudi arabia', 'saudi-arabia', 'arabia saudita'],
    allowedLeaguesPattern: /\b(pro league|professional league|saudi league|king'?s cup|super cup)\b/i,
    excludedLeaguesPattern: /\b(division 1|division 2|youth)\b/i
  },
  TURKEY: {
    countryMatches: ['turkey', 'turquia', 'turquía'],
    allowedLeaguesPattern: /\b(s[uü]per lig|1\. lig|turkish cup|kupasi)\b/i,
    excludedLeaguesPattern: /\b(2\. lig|3\. lig|u19)\b/i
  },
  CHILE: {
    countryMatches: ['chile'],
    allowedLeaguesPattern: /\b(primera divisi[oó]n|copa chile|supercopa)\b/i,
    excludedLeaguesPattern: /\b(segunda divisi[oó]n|tercera)\b/i
  },
  URUGUAY: {
    countryMatches: ['uruguay'],
    allowedLeaguesPattern: /\b(primera divisi[oó]n|campeonato uruguayo|torneo apertura|torneo clausura|intermedio)\b/i,
    excludedLeaguesPattern: /\b(segunda divisi[oó]n|reserva)\b/i
  },
  ECUADOR: {
    countryMatches: ['ecuador'],
    allowedLeaguesPattern: /\b(liga ?pro|serie a|copa ecuador)\b/i,
    excludedLeaguesPattern: /\b(serie b|segunda)\b/i
  },
  PERU: {
    countryMatches: ['peru', 'perú'],
    allowedLeaguesPattern: /\b(liga 1|primera divisi[oó]n)\b/i,
    excludedLeaguesPattern: /\b(liga 2|copa per[uú]|reserva)\b/i
  },
  PARAGUAY: {
    countryMatches: ['paraguay'],
    allowedLeaguesPattern: /\b(divisi[oó]n profesional|primera divisi[oó]n|copa de primera|copa paraguay)\b/i,
    excludedLeaguesPattern: /\b(intermedia|reserva)\b/i
  },
  BOLIVIA: {
    countryMatches: ['bolivia'],
    allowedLeaguesPattern: /\b(divisi[oó]n profesional|primera divisi[oó]n)\b/i,
    excludedLeaguesPattern: /\b(sim[oó]n bol[ií]var)\b/i
  },
  VENEZUELA: {
    countryMatches: ['venezuela'],
    allowedLeaguesPattern: /\b(primera divisi[oó]n|liga futve|copa venezuela)\b/i,
    excludedLeaguesPattern: /\b(segunda divisi[oó]n)\b/i
  },
  BELGIUM: {
    countryMatches: ['belgium', 'belgica', 'bélgica'],
    allowedLeaguesPattern: /\b(pro league|jupiler|first division a|beker van belgie|croky cup)\b/i,
    excludedLeaguesPattern: /\b(challenger|amateur|u21)\b/i
  },
  SCOTLAND: {
    countryMatches: ['scotland', 'escocia'],
    allowedLeaguesPattern: /\b(premiership|scottish cup|league cup)\b/i,
    excludedLeaguesPattern: /\b(championship|league one|league two|highland|lowland)\b/i
  },
  JAPAN: {
    countryMatches: ['japan', 'japon', 'japón'],
    allowedLeaguesPattern: /\b(j1 league|j\.league|emperor cup|j-league cup)\b/i,
    excludedLeaguesPattern: /\b(j2 league|j3 league|we league|university)\b/i
  },
  NORWAY: {
    countryMatches: ['norway', 'noruega'],
    allowedLeaguesPattern: /\b(eliteserien)\b/i,
    excludedLeaguesPattern: /\b(obos ligaen|2\. divisjon|3\. divisjon|women|u19|u21)\b/i
  },
  SWEDEN: {
    countryMatches: ['sweden', 'suecia'],
    allowedLeaguesPattern: /\b(allsvenskan)\b/i,
    excludedLeaguesPattern: /\b(superettan|ettan|women|u19|u21)\b/i
  }
};

const SERVER_NATIONAL_TEAM_COUNTRIES = new Set([
  'colombia', 'argentina', 'brazil', 'brasil', 'uruguay', 'chile', 'ecuador', 'peru', 'paraguay', 'bolivia', 'venezuela',
  'spain', 'espana', 'england', 'inglaterra', 'france', 'francia', 'germany', 'alemania', 'italy', 'italia', 'portugal',
  'netherlands', 'paises bajos', 'holanda', 'belgium', 'belgica', 'croatia', 'croacia', 'switzerland', 'suiza', 'austria',
  'denmark', 'dinamarca', 'sweden', 'suecia', 'norway', 'noruega', 'poland', 'polonia', 'serbia', 'ukraine', 'ucrania',
  'turkey', 'turquia', 'turkiye', 'scotland', 'escocia', 'wales', 'gales', 'ireland', 'republic of ireland', 'irlanda',
  'northern ireland', 'irlanda del norte', 'czech republic', 'czechia', 'republica checa', 'hungary', 'hungria',
  'romania', 'rumania', 'greece', 'grecia', 'slovakia', 'eslovaquia', 'slovenia', 'eslovenia', 'finland', 'finlandia',
  'iceland', 'islandia', 'georgia', 'albania', 'north macedonia', 'macedonia del norte', 'montenegro',
  'bosnia and herzegovina', 'bosnia', 'israel', 'bulgaria', 'kosovo', 'LUXEMBOURG'.toLowerCase(), 'belarus', 'armenia',
  'azerbaijan', 'kazakhstan', 'cyprus', 'estonia', 'latvia', 'lithuania', 'malta', 'moldova',
  'usa', 'u.s.', 'us', 'united states', 'estados unidos', 'ee. uu.', 'ee.uu.', 'mexico', 'canada', 'costa rica',
  'panama', 'honduras', 'jamaica', 'el salvador', 'guatemala', 'nicaragua', 'dominican republic', 'republica dominicana',
  'haiti', 'cuba', 'trinidad and tobago', 'puerto rico', 'curacao', 'suriname',
  'japan', 'japon', 'south korea', 'korea republic', 'corea del sur', 'rep. of korea', 'north korea', 'korea dpr',
  'corea del norte', 'australia', 'new zealand', 'nueva zelanda', 'saudi arabia', 'arabia saudita', 'qatar', 'catar',
  'iran', 'iraq', 'irak', 'uzbekistan', 'jordan', 'jordania', 'united arab emirates', 'uae', 'emiratos arabes unidos',
  'bahrain', 'oman', 'syria', 'siria', 'palestine', 'palestina', 'china', 'china pr', 'thailand', 'tailandia',
  'vietnam', 'indonesia', 'malaysia', 'philippines', 'filipinas', 'india', 'tajikistan',
  'morocco', 'marruecos', 'senegal', 'nigeria', 'ghana', 'cameroon', 'camerun', 'egypt', 'egipto', 'algeria', 'argelia',
  'tunisia', 'tunez', 'ivory coast', 'cote d ivoire', 'costa de marfil', 'south africa', 'sudafrica', 'mali', 'zambia',
  'kenya', 'kenia', 'guinea', 'burkina faso', 'cape verde', 'dr congo', 'congo dr', 'angola', 'tanzania', 'uganda', 'zimbabwe'
]);

function isServerNationalTeamName(teamName: string): boolean {
  const norm = (teamName || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’`]/g, ' ')
    .trim();
  if (!norm) return false;

  // Reject any name containing club markers
  if (
    /\b(fc|cf|sc|ac|cd|ud|sd|rcd|ca|club|sporting|atletico|real|deportivo|dynamo|dinamo|borussia|bayern|inter|milan|juventus|arsenal|chelsea|liverpool|barcelona|madrid|psg|benfica|porto|ajax|boca|river|flamengo|palmeiras|corinthians|santos|gremio|nacional|millonarios|junior|medellin|cali|tolima|once caldas|santa fe|pachuca|chivas|tigres|monterrey|cruz azul|pumas|al ahly|al hilal|al nassr)\b/i.test(
      norm
    )
  ) {
    return false;
  }

  const base = norm
    .replace(
      /\b(u-?17|u-?18|u-?19|u-?20|u-?21|u-?22|u-?23|sub-?17|sub-?18|sub-?19|sub-?20|sub-?21|sub-?22|sub-?23|women s?|femenin[ao]s?|femenil|frauen|femminile|feminino|olimpic[oa]|olympic|national team|seleccion|selecao|w)\b/gi,
      ' '
    )
    .replace(/[()[\]\-_/.,]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return SERVER_NATIONAL_TEAM_COUNTRIES.has(base);
}

function isServerNationalTeamSub17PlusMatch(
  leagueName: string,
  countryName: string,
  homeName: string,
  awayName: string
): boolean {
  const combined = `${leagueName || ''} ${countryName || ''} ${homeName || ''} ${awayName || ''}`.toLowerCase();
  // Exclude categories below U-17 (U-12, U-13, U-14, U-15, U-16)
  if (/\b(u-?1[1-6]|sub-?1[1-6])\b/i.test(combined)) {
    return false;
  }
  return isServerNationalTeamName(homeName) && isServerNationalTeamName(awayName);
}

function isServerYouthOrLowTierMatch(leagueName: string, countryName: string, homeName: string, awayName: string): boolean {
  const lName = (leagueName || '').toLowerCase().trim();
  const cName = (countryName || '').toLowerCase().trim();
  const combined = `${lName} ${cName} ${homeName || ''} ${awayName || ''}`.toLowerCase();

  // 0. Always exclude categories below Sub-17 (Sub-15, Sub-16, etc.)
  if (/\b(u-?1[1-6]|sub-?1[1-6])\b/i.test(combined)) {
    return true;
  }

  // 1. Allow National Team matches from Sub-17 and above (Sub-17, Sub-19, Sub-20, Sub-21, Sub-23, Senior — Men & Women)
  if (isServerNationalTeamSub17PlusMatch(lName, cName, homeName, awayName)) {
    return false;
  }

  // 2. Block all club youth, reserve, amateur, regional, lower divisions, and club women's leagues
  if (
    /\b(u15|u16|u17|u18|u19|u20|u21|u22|u23|sub-15|sub-17|sub-19|sub-20|sub-21|sub-23|youth|juvenil|reservas|reserve|amateur|regional|tercera|fourth division|national league north|national league south|non-league|oberliga|regionalliga|primavera|premier league 2|femenin[ao]|women|frauen|femminile|femenil)\b/i.test(
      combined
    )
  ) {
    return true;
  }

  const isEliteIntlCountry = ['world', 'europe', 'south america', 'north & central america', 'asia', 'africa', 'international', 'europa', 'uefa', 'conmebol', 'concacaf', 'afc', 'caf', 'sudamérica', 'sudamerica', 'internacional'].some(
    (ic) => cName === ic || cName.includes(ic)
  );
  const isEliteIntlTournament =
    /\b(uefa champions league|champions league|uefa europa league|europa league|uefa conference league|conference league|uefa super cup|uefa nations league|european championship|eurocopa|caf champions league|caf confederation cup|africa cup of nations|afcon|afc champions league|afc asian cup|copa libertadores|libertadores|copa sudamericana|sudamericana|recopa|copa america|copa am[eé]rica|world cup|mundial|nations league|eliminatorias|wc qualification|world cup qualification|concacaf champions cup|concacaf champions league|leagues cup|gold cup|copa oro|club world cup|fifa intercontinental cup)\b/i.test(
      lName
    ) &&
    !/\b(ofc|afc cup|asean|cosafa|cecafa|wafcon|u17|u20|u23|women|youth)\b/i.test(`${lName} ${cName}`);

  if (isEliteIntlTournament && (isEliteIntlCountry || !cName)) {
    return false;
  }

  for (const rule of Object.values(SERVER_ALLOWED_PRIME_COUNTRIES)) {
    const countryMatches = rule.countryMatches.some((cm) => {
      if (cName === cm) return true;
      if (cm === 'england' && (cName.includes('new') || cName.includes('northern'))) return false;
      return cName === cm;
    });

    if (countryMatches) {
      if (rule.excludedLeaguesPattern && rule.excludedLeaguesPattern.test(lName)) {
        return true;
      }
      if (rule.allowedLeaguesPattern.test(lName)) {
        return false;
      }
      return true;
    }
  }

  if (!cName) {
    if (
      /\b(betplay|laliga|bundesliga|eredivisie|primeira liga|brasileir[aã]o|liga mx|mls|s[uü]per lig|campeonato uruguayo|liga futve|j1 league)\b/i.test(
        lName
      )
    ) {
      return false;
    }
  }

  return true;
}

function filterActiveUpcomingFixtures(list: any[], targetDate: string, clientTz: string): any[] {
  const now = Date.now();
  const todayLocal = getColombiaDateStr(0, clientTz);
  const isPastDate = targetDate < todayLocal;
  const activeFinishedShorts = isPastDate
    ? ['AWD', 'WO']
    : ['FT', 'AET', 'PEN', 'AWD', 'WO'];

  return list.filter((f: any) => {
    const id = f?.fixture?.id;
    if (id === 991001 || id === 991002 || id === 991003) return false;

    const lName = String(f?.league?.name || '');
    const cName = String(f?.league?.country || '');
    const hName = String(f?.teams?.home?.name || '');
    const aName = String(f?.teams?.away?.name || '');
    if (isServerYouthOrLowTierMatch(lName, cName, hName, aName)) {
      return false;
    }

    const statusShort = String(f.fixture?.status?.short || '').toUpperCase();
    if (activeFinishedShorts.includes(statusShort)) return false;

    const matchTime = f.fixture?.timestamp
      ? f.fixture.timestamp * 1000
      : new Date(f.fixture?.date || 0).getTime();

    // Con alargue y penales un partido pasa de las dos horas: si ESPN lo da en juego, sigue en la lista.
    const isLive = ['1H', '2H', 'HT', 'ET', '1ET', '2ET', 'LIVE', 'BT', 'P', 'INT'].includes(statusShort);
    // Cancelados, aplazados y suspendidos se quedan todo el día en la lista, marcados como tales.
    const isOff = ['PST', 'CANC', 'ABD', 'SUSP'].includes(statusShort);
    if (!isPastDate && !isOff && matchTime > 0 && (now - matchTime) / 60000 >= (isLive ? 240 : 120)) {
      return false;
    }

    if (matchTime > 0) {
      try {
        const localDate = new Intl.DateTimeFormat('en-CA', {
          timeZone: clientTz,
          year: 'numeric',
          month: '2-digit',
          day: '2-digit'
        }).format(new Date(matchTime));
        if (localDate !== targetDate) return false;
      } catch {
        // ignore invalid timezone
      }
    }

    if (isPastDate) return true;

    if (isLive || isOff) return true;
    return matchTime > now - 115 * 60 * 1000;
  });
}

// ESPN retira las cuotas al empezar el partido. Se guardan las previas para que el pronóstico
// de un partido terminado sea el mismo que se mostró antes de jugarse.
type PrematchOdds = Record<string, any>;
const prematchOddsSavedAt = new Map<string, number>();

async function loadPrematchOdds(targetDate: string): Promise<PrematchOdds> {
  const key = `soccer_prematch_odds_v1_${targetDate}`;
  const local = getCacheItem<PrematchOdds>(key);
  if (local?.data && Object.keys(local.data).length > 0) return local.data;
  if (!isSupabaseConfigured()) return {};
  try {
    const remote = await getSupabaseKvCache<PrematchOdds>(key);
    if (remote?.data && typeof remote.data === 'object') {
      setCacheItem(key, remote.data);
      return remote.data;
    }
  } catch {
    // Sin copia remota se sigue sin cuotas previas.
  }
  return {};
}

async function savePrematchOdds(targetDate: string, fixtures: any[]): Promise<void> {
  const key = `soccer_prematch_odds_v1_${targetDate}`;
  const fresh: PrematchOdds = {};
  for (const f of fixtures) {
    if (f?.espnEventId && f.externalOdds && String(f.fixture?.status?.short) === 'NS') {
      fresh[String(f.espnEventId)] = f.externalOdds;
    }
  }
  if (Object.keys(fresh).length === 0) return;
  const merged = { ...(await loadPrematchOdds(targetDate)), ...fresh };
  setCacheItem(key, merged);
  if (isSupabaseConfigured() && Date.now() - (prematchOddsSavedAt.get(key) || 0) > 15 * 60 * 1000) {
    prematchOddsSavedAt.set(key, Date.now());
    await setSupabaseKvCache(key, merged).catch(() => false);
  }
}

async function restorePrematchOdds(targetDate: string, fixtures: any[]): Promise<any[]> {
  const odds = await loadPrematchOdds(targetDate);
  for (const f of fixtures) {
    if (!f.externalOdds && f.espnEventId && odds[f.espnEventId]) f.externalOdds = odds[f.espnEventId];
  }
  return fixtures;
}

async function fetchHybridSoccerFixtures(targetDate: string, clientTz: string): Promise<any[]> {
  const [espnFixtures, footballDataFixtures] = await Promise.all([
    fetchEspnSoccerFixtures(targetDate, clientTz),
    fetchFootballDataFixtures(targetDate)
  ]);
  const fixtures = filterActiveUpcomingFixtures(
    mergeProviderFixtures([...espnFixtures, ...footballDataFixtures]),
    targetDate,
    clientTz
  );
  if (targetDate >= getColombiaDateStr(0, clientTz)) await savePrematchOdds(targetDate, fixtures);
  await restorePrematchOdds(targetDate, fixtures);

  fixtures.sort((a, b) => {
    const aLive = ['1H', '2H', 'HT', 'ET', '1ET', '2ET', 'P', 'PEN', 'LIVE'].includes(
      String(a.fixture?.status?.short || '').toUpperCase()
    );
    const bLive = ['1H', '2H', 'HT', 'ET', '1ET', '2ET', 'P', 'PEN', 'LIVE'].includes(
      String(b.fixture?.status?.short || '').toUpperCase()
    );
    if (aLive !== bLive) return aLive ? -1 : 1;
    return Number(a.fixture?.timestamp || 0) - Number(b.fixture?.timestamp || 0);
  });

  return fixtures;
}

// 0. Upcoming & Matches Endpoint: BLINDADO PARA ALTA CONCURRENCIA ($0 Free Tier)
app.get(['/api/upcoming', '/api/matches'], dataRateLimitMiddleware, async (req, res) => {
  res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=120');
  const requestedDate = (req.query.date as string) || '';
  const clientTz = ((req.query.tz as string) || 'America/Bogota').trim() || 'America/Bogota';
  const query = ((req.query.q as string) || '').toLowerCase().trim();
  const force = req.query.force === 'true' && isValidAdminPin(extractAdminCredential(req), getAdminConfig());

  const todayLocal = getColombiaDateStr(0, clientTz);
  const targetDate = requestedDate || todayLocal;

  const cacheKey = `upcoming_v15_${targetDate}`;
  const cached = getCacheItem<any[]>(cacheKey);

  // TTL inteligente: 20 segundos si hay partidos en vivo o cuya hora de inicio ya llegó;
  // 2 horas para partidos futuros programados del día; 24 horas para fechas futuras.
  const nowMs = Date.now();
  const hasLiveOrStartedInCache =
    cached &&
    Array.isArray(cached.data) &&
    cached.data.some((f: any) => {
      const s = String(f?.fixture?.status?.short || '').toUpperCase();
      if (['1H', '2H', 'HT', 'ET', '1ET', '2ET', 'LIVE', 'BT', 'P', 'PEN', 'INT'].includes(s)) return true;
      const mTime = f?.fixture?.timestamp
        ? f.fixture.timestamp * 1000
        : new Date(f?.fixture?.date || 0).getTime();
      return mTime > 0 && mTime <= nowMs;
    });

  const cacheTTL =
    targetDate === todayLocal
      ? hasLiveOrStartedInCache
        ? 20 * 1000
        : 2 * 60 * 1000
      : 6 * 60 * 60 * 1000;

  // 1. Check persistent cache: Serve immediately if fresh and not forced
  if (cached && Array.isArray(cached.data) && cached.data.length > 0 && !query && !force) {
    const cacheAge = nowMs - cached.timestamp;
    if (cacheAge < cacheTTL) {
      const activeList = filterActiveUpcomingFixtures(cached.data, targetDate, clientTz);
      if (activeList.length > 0) {
        serverCacheHits++;
        return res.json({
          success: true,
          source: 'persistent_disk_cache',
          cachedAt: cached.timestamp,
          count: activeList.length,
          fixtures: activeList
        });
      }
    }
  }

  // Single-flight prevents duplicate ESPN and Football-Data requests for concurrent visitors.
  try {
    const resultList = await runSingleFlight(cacheKey, async () => {
      const fixtures = await fetchHybridSoccerFixtures(targetDate, clientTz);
      // Sin ESPN la lista llega incompleta y sin detalle: se usa la anterior y no se guarda la nueva.
      if (!fixtures.some((f: any) => f.espnEventId)) return cached?.data?.length ? cached.data : fixtures;
      setCacheItem(cacheKey, fixtures);
      return fixtures;
    });

    if (targetDate === todayLocal && resultList.length >= 2 && lastAutoSealDate !== todayLocal) {
      autoSealDailyParlaysAndSingles(resultList).catch(() => {});
    }

    let filtered = resultList;
    if (query) {
      filtered = resultList.filter((f: any) => {
        const hName = (f.teams?.home?.name || '').toLowerCase();
        const aName = (f.teams?.away?.name || '').toLowerCase();
        const lName = (f.league?.name || '').toLowerCase();
        return hName.includes(query) || aName.includes(query) || lName.includes(query);
      });
    }

    return res.json({
      success: true,
      source: 'hybrid_official_coalesced',
      count: filtered.length,
      fixtures: filtered
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    if (cached && Array.isArray(cached.data) && cached.data.length > 0) {
      return res.json({
        success: true,
        source: 'fallback_disk_cache',
        fixtures: cached.data
      });
    }
    return res.json({ success: false, error: msg, fixtures: [] });
  }
});

// Partidos de hoy ya terminados: alimentan el conteo de pronósticos cumplidos del día.
app.get('/api/finished-today', dataRateLimitMiddleware, async (req, res) => {
  res.setHeader('Cache-Control', 'public, s-maxage=120, stale-while-revalidate=240');
  const clientTz = ((req.query.tz as string) || 'America/Bogota').trim() || 'America/Bogota';
  try {
    const targetDate = getColombiaDateStr(0, clientTz);
    const cacheKey = `finished_today_v1_${targetDate}`;
    const cached = getCacheItem<any[]>(cacheKey);
    if (cached && Date.now() - cached.timestamp < 2 * 60 * 1000) {
      serverCacheHits++;
      return res.json({ success: true, date: targetDate, fixtures: cached.data });
    }
    const fixtures = await runSingleFlight(cacheKey, async () => {
      const [finished, footballData] = await Promise.all([
        fetchEspnSoccerFixtures(targetDate, clientTz, true),
        fetchFootballDataFixtures(targetDate)
      ]);
      const list = mergeProviderFixtures([...finished, ...footballData]).filter(
        (f: any) =>
          f.espnEventId &&
          ['FT', 'AET', 'PEN'].includes(String(f.fixture?.status?.short || '').toUpperCase()) &&
          !isServerYouthOrLowTierMatch(
            String(f?.league?.name || ''),
            String(f?.league?.country || ''),
            String(f?.teams?.home?.name || ''),
            String(f?.teams?.away?.name || '')
          )
      );
      await restorePrematchOdds(targetDate, list);
      setCacheItem(cacheKey, list);
      return list;
    });
    return res.json({ success: true, date: targetDate, fixtures });
  } catch (err: unknown) {
    return res.json({ success: false, fixtures: [], error: err instanceof Error ? err.message : String(err) });
  }
});

// Todo el detalle de un partido en una sola consulta a ESPN: jugadas, alineaciones, números e historial.
interface MatchDetailData { center: MatchCenter; history: MatchHistory }
const savedMatchDetails = new Set<string>();

app.get('/api/match-center', dataRateLimitMiddleware, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const espnId = String(req.query.espnId || '').trim();
  if (!/^\d{5,12}$/.test(espnId)) return res.status(400).json({ success: false, error: 'Partido no válido' });

  const cacheKey = `match_detail_v1_${espnId}`;
  const freshFor = { in: 15, pre: 120, post: 600 };
  const reply = (detail: MatchDetailData) => {
    const seconds = freshFor[detail.center.state];
    res.setHeader('Cache-Control', `public, s-maxage=${seconds}, stale-while-revalidate=${seconds}`);
    return res.json({ success: true, ...detail });
  };
  const cached = getCacheItem<MatchDetailData>(cacheKey);
  if (cached && Date.now() - cached.timestamp < freshFor[cached.data.center.state] * 1000) {
    serverCacheHits++;
    return reply(cached.data);
  }
  try {
    return reply(await runSingleFlight(cacheKey, async () => {
      const response = await fetchWithStrictTimeout(
        `https://site.api.espn.com/apis/site/v2/sports/soccer/all/summary?event=${espnId}`,
        { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) FutbolStatsPro/3.0' }, timeoutMs: 6000 }
      );
      if (!response.ok) throw new Error(`ESPN respondió ${response.status}`);
      const summary = await response.json();
      const detail = { center: parseMatchCenter(summary), history: parseEspnMatchHistory(summary, espnId) };
      setCacheItem(cacheKey, detail);
      // Copia de los terminados por si ESPN no responde después; la tabla borra sola lo que pasa de 3 días.
      if (detail.center.state === 'post' && detail.center.plays.length > 0 && isSupabaseConfigured() && !savedMatchDetails.has(espnId)) {
        savedMatchDetails.add(espnId);
        await setSupabaseKvCache(cacheKey, detail).catch(() => false);
      }
      return detail;
    }));
  } catch (err: unknown) {
    const kept = cached?.data
      || (isSupabaseConfigured() ? (await getSupabaseKvCache<MatchDetailData>(cacheKey).catch(() => null))?.data : undefined);
    if (kept?.center) return res.json({ success: true, ...kept });
    return res.json({ success: false, error: err instanceof Error ? err.message : String(err) });
  }
});

// Números de la temporada de un futbolista, por torneo (ESPN).
app.get('/api/player-season', dataRateLimitMiddleware, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const id = String(req.query.id || '').trim();
  if (!/^\d{1,10}$/.test(id)) return res.status(400).json({ success: false, error: 'Jugador no válido' });

  const cacheKey = `player_season_v1_${id}`;
  const reply = (rows: SeasonRow[]) => {
    res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=21600');
    return res.json({ success: true, rows });
  };
  const cached = getCacheItem<SeasonRow[]>(cacheKey);
  if (cached && Date.now() - cached.timestamp < 6 * 60 * 60 * 1000) {
    serverCacheHits++;
    return reply(cached.data);
  }
  try {
    return reply(await runSingleFlight(cacheKey, async () => {
      const response = await fetchWithStrictTimeout(
        `https://site.web.api.espn.com/apis/common/v3/sports/soccer/all/athletes/${id}/overview`,
        { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) FutbolStatsPro/3.0' }, timeoutMs: 6000 }
      );
      if (!response.ok) throw new Error(`ESPN respondió ${response.status}`);
      const rows = parsePlayerSeason(await response.json());
      setCacheItem(cacheKey, rows);
      return rows;
    }));
  } catch (err: unknown) {
    return res.json({ success: false, error: err instanceof Error ? err.message : String(err) });
  }
});

// 0.15 Finished Matches Audit Endpoint (Modalidad Día Vencido: Consulta 100% oficial y consolidada)
// =========================================================================
// PICK LEDGER: sellado pre-partido inmutable + liquidación + estadísticas reales
// =========================================================================
const ledgerSealRateMap = new Map<string, { count: number; resetAt: number }>();
let ledgerLastSettleAt = 0;

app.post('/api/pick-ledger/seal', dataRateLimitMiddleware, async (req, res) => {
  const session = (req as any).userSession;
  if (!session) return res.status(401).json({ success: false, error: 'Sesión requerida' });
  if (!isSupabaseConfigured()) return res.json({ success: true, sealed: 0 });

  // Límite por usuario: 20 envíos/hora (cada envío ≤ 60 picks)
  const uKey = String(session.sub || session.username || 'anon');
  const now = Date.now();
  const bucket = ledgerSealRateMap.get(uKey);
  if (bucket && bucket.resetAt > now) {
    if (bucket.count >= 20) return res.status(429).json({ success: false, error: 'Demasiados envíos' });
    bucket.count += 1;
  } else {
    ledgerSealRateMap.set(uKey, { count: 1, resetAt: now + 3600_000 });
    if (ledgerSealRateMap.size > 2000) ledgerSealRateMap.clear();
  }

  const raw = Array.isArray(req.body?.picks) ? req.body.picks.slice(0, 60) : [];
  const valid = raw
    .map((p: unknown) => validateLedgerPickShape(p, now))
    .filter((p: ReturnType<typeof validateLedgerPickShape>): p is NonNullable<typeof p> => p !== null);

  // Tope por partido (fútbol 4 / NBA 2) para evitar inflar la muestra
  const perMatch = new Map<string, number>();
  const accepted = valid.filter((p: NonNullable<ReturnType<typeof validateLedgerPickShape>>) => {
    const c = (perMatch.get(p.matchKey) || 0) + 1;
    perMatch.set(p.matchKey, c);
    return c <= (p.sport === 'NBA' ? 2 : LEDGER_MAX_SOCCER_PICKS_PER_MATCH);
  });

  const sealed = await sealPickLedgerRows(accepted);
  return res.json({ success: true, sealed });
});

async function settlePickLedgerWithFinished(finishedFixtures: any[], finishedNBAEvents: any[]): Promise<void> {
  if (!isSupabaseConfigured()) return;
  if (Date.now() - ledgerLastSettleAt < 10 * 60 * 1000) return; // máx. 1 lectura de BD cada 10 min
  ledgerLastSettleAt = Date.now();

  const pending = await fetchPendingPickLedger();
  if (pending.length === 0) return;

  const finals = new Map<string, { home: number; away: number; corners: number | null; cards: number | null }>();
  for (const f of finishedFixtures || []) {
    const id = String(f?.espnEventId || f?.fixture?.id || '');
    if (!id) continue;
    const hs = f?.liveStats?.home;
    const as = f?.liveStats?.away;
    const corners = hs && as ? (hs.corners || 0) + (as.corners || 0) : null;
    const cards = hs && as ? (hs.yellowCards || 0) + (as.yellowCards || 0) + (hs.redCards || 0) + (as.redCards || 0) : null;
    finals.set(`S:${id}`, {
      home: Number(f?.goals?.home ?? 0),
      away: Number(f?.goals?.away ?? 0),
      corners,
      cards
    });
  }
  for (const bev of finishedNBAEvents || []) {
    const comp = bev?.competitions?.[0];
    const competitors = Array.isArray(comp?.competitors) ? comp.competitors : [];
    const h = competitors.find((c: any) => c.homeAway === 'home');
    const a = competitors.find((c: any) => c.homeAway === 'away');
    if (!h || !a || !bev?.id) continue;
    const hp = parseInt(String(h.score ?? ''), 10);
    const ap = parseInt(String(a.score ?? ''), 10);
    if (isNaN(hp) || isNaN(ap) || hp + ap < 100) continue;
    finals.set(`N:${bev.id}`, { home: hp, away: ap, corners: null, cards: null });
  }

  for (const row of pending) {
    const fin = finals.get(row.match_key);
    if (!fin) continue;
    const status = settleLedgerPick(row.market_key, row.line < 0 ? null : Number(row.line), fin);
    if (!status) continue;
    await settlePickLedgerRow(row.id, status, fin);
  }

  // Auto-purga rodante de 35 días para mantener la BD en costo $0 y espacio < 600 KB en Supabase
  purgeOldPickLedgerRows(35).catch(() => {});
}

// Purga manual / mensual de registros antiguos del libro de picks (Solo Admin)
app.post('/api/admin/pick-ledger/purge', async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  const pin = extractAdminCredential(req);
  const cfg = getAdminConfig();
  if (!isValidAdminPin(pin, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: 'No autorizado' });
  }
  clearAuthFailures(req);
  try {
    const maxDays = Math.max(1, parseInt(String(req.body?.maxDays || '30'), 10) || 30);
    const purged = await purgeOldPickLedgerRows(maxDays);
    return res.json({ success: true, purged });
  } catch {
    return res.status(500).json({ success: false, error: 'Error al purgar registros antiguos' });
  }
});

// Estadísticas reales (solo admin): eficiencia + calibración por mercado, separando PRE de rank
app.get('/api/admin/pick-ledger/stats', async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  const pin = extractAdminCredential(req);
  const cfg = getAdminConfig();
  if (!isValidAdminPin(pin, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: 'No autorizado' });
  }
  clearAuthFailures(req);

  const cacheKey = '__pick_ledger_stats_v1__';
  const cached = getCacheItem<any>(cacheKey);
  if (cached && Date.now() - cached.timestamp < 5 * 60 * 1000) {
    return res.json({ success: true, cached: true, ...cached.data });
  }
  try {
    const days = Math.min(120, Math.max(1, parseInt(String(req.query.days || '60'), 10) || 60));
    const rows = await fetchPickLedgerForStats(Date.now() - days * 86400_000);
    const primary = rows.filter((r) => r.rank === 1);
    const payload = {
      totalSealed: rows.length,
      pending: rows.filter((r) => r.status === 'PENDING').length,
      primaryByMarket: computeLedgerMarketStats(primary),
      allRanksByMarket: computeLedgerMarketStats(rows),
      minSampleForCalibration: 30
    };
    setCacheItem(cacheKey, payload);
    return res.json({ success: true, cached: false, ...payload });
  } catch {
    return res.status(500).json({ success: false, error: 'Error al consultar el libro de picks' });
  }
});

// =========================================================================
// BACKTESTING & CALIBRACIÓN (Brier Score & CLV · model_predictions)
// =========================================================================
const backtestingRateMap = new Map<string, { count: number; resetAt: number }>();

app.post('/api/backtesting/predictions', dataRateLimitMiddleware, async (req, res) => {
  const session = (req as any).userSession;
  if (!session) return res.status(401).json({ success: false, error: 'Sesión requerida' });
  if (!isSupabaseConfigured()) return res.json({ success: true, saved: 0 });

  const uKey = String(session.sub || session.username || 'anon');
  const now = Date.now();
  const bucket = backtestingRateMap.get(uKey);
  if (bucket && bucket.resetAt > now) {
    if (bucket.count >= 30) return res.status(429).json({ success: false, error: 'Límite de envíos alcanzado' });
    bucket.count += 1;
  } else {
    backtestingRateMap.set(uKey, { count: 1, resetAt: now + 3600_000 });
    if (backtestingRateMap.size > 2000) backtestingRateMap.clear();
  }

  const raw = Array.isArray(req.body?.predictions) ? req.body.predictions.slice(0, 50) : [];
  const valid = raw
    .map((item: any) => {
      if (!item || typeof item !== 'object') return null;
      const match_id = String(item.match_id || '').trim().slice(0, 64);
      const market = String(item.market || '').trim().slice(0, 48);
      const prob = Number(item.predicted_probability);
      const odd = Number(item.odds_at_pick);
      if (!match_id || !market) return null;
      if (!Number.isFinite(prob) || prob < 0 || prob > 1) return null;
      if (!Number.isFinite(odd) || odd <= 1.0 || odd > 100) return null;
      return {
        match_id,
        market,
        predicted_probability: Number(prob.toFixed(4)),
        odds_at_pick: Number(odd.toFixed(2)),
        has_real_odds: item.has_real_odds === true,
        model_version: /^[\w.-]{1,32}$/.test(String(item.model_version || '')) ? String(item.model_version) : null
      };
    })
    .filter((r: any): r is NonNullable<typeof r> => r !== null);

  const saved = await upsertModelPredictions(valid);
  return res.json({ success: true, saved });
});

/** Busca en ESPN el cierre real de los picks ya liquidados, hasta agotar el tiempo dado. */
async function captureSettledClosingOdds(deadlineMs: number) {
  const queue = await fetchPredictionsWithoutClosing();
  const result = await captureClosingOdds({
    rows: queue.rows,
    normalizeId: normalizeMatchId,
    fetchJson: (url) => fetchWithStrictTimeout(url, { timeoutMs: 3000 }),
    save: saveMatchClosing,
    deadlineMs
  });
  return { ...result, picksWithoutClosing: queue.total };
}

app.post('/api/admin/backtesting/closing-odds', async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  if (!isValidAdminPin(extractAdminCredential(req), getAdminConfig())) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: 'No autorizado' });
  }
  clearAuthFailures(req);
  try {
    const result = await captureSettledClosingOdds(Date.now() + 6000);
    const { total: remaining } = await fetchPredictionsWithoutClosing(1);
    return res.json({ success: true, ...result, remaining });
  } catch {
    return res.status(500).json({ success: false, error: 'Error al consultar cuotas de cierre' });
  }
});

interface ValueOddsSource {
  remaining: number;
  spendableToday: number;
  pendingLeagues: number;
}

interface AdminValueOdds extends ValueOddsReport {
  /** Cupo de cada servicio; null si no hay clave o no respondió. */
  market: ValueOddsSource | null;
  betplay: ValueOddsSource | null;
}

const MARKET_SNAPSHOTS_KEY = 'value_odds_market_v1';
const BETPLAY_SNAPSHOTS_KEY = 'value_odds_betplay_v1';

async function loadSharedSnapshots<T>(key: string): Promise<T> {
  // Supabase manda: así el local y el publicado no pagan dos veces la misma liga
  const remote = isSupabaseConfigured() ? await getSupabaseKvCache<T>(key) : null;
  return remote?.data ?? getCacheItem<T>(key)?.data ?? ({} as T);
}

async function saveSharedSnapshots<T>(key: string, snapshots: T): Promise<void> {
  setCacheItem(key, snapshots);
  if (isSupabaseConfigured()) await setSupabaseKvCache(key, snapshots);
}

function describeSource(
  source: { quota: { remaining: number; used: number } | null; pendingLeagues: number } | null
): ValueOddsSource | null {
  if (!source?.quota) return null;
  const { remaining, used } = source.quota;
  return { remaining, spendableToday: creditsAvailableToday(remaining, used, new Date()), pendingLeagues: source.pendingLeagues };
}

async function buildAdminValueOdds(): Promise<{ report: AdminValueOdds; complete: boolean }> {
  const deadlineMs = Date.now() + 8000;
  const days = await Promise.all([0, 1, 2].map((offset) => fetchEspnSoccerFixtures(getColombiaDateStr(offset))));
  const byId = new Map<string, MarketFixture>();
  for (const f of days.flat()) {
    if (!f?.espnEventId || String(f.fixture?.status?.short) !== 'NS') continue;
    byId.set(String(f.espnEventId), {
      eventId: String(f.espnEventId),
      espnLeagueId: String(f.espnLeagueId || ''),
      kickoffAt: String(f.fixture.date || ''),
      league: String(f.league?.name || ''),
      home: String(f.teams?.home?.name || ''),
      away: String(f.teams?.away?.name || ''),
      homeLogo: String(f.teams?.home?.logo || ''),
      awayLogo: String(f.teams?.away?.logo || '')
    });
  }
  const fixtures = Array.from(byId.values());
  const apiKey = getSecretKey('ODDS_API_KEY');

  const betplayKey = getSecretKey('ODDSPAPI_KEY');

  const [espn, market, betplay] = await Promise.all([
    buildValueOddsReport({
      fixtures: fixtures.map(({ espnLeagueId: _league, ...fixture }) => fixture),
      fetchJson: (url) => fetchWithStrictTimeout(url, { timeoutMs: 3000 }),
      deadlineMs
    }),
    apiKey
      ? loadSharedSnapshots<MarketSnapshots>(MARKET_SNAPSHOTS_KEY).then((snapshots) =>
          refreshSnapshots({
            apiKey,
            fixtures,
            snapshots,
            now: Date.now(),
            fetchJson: (url) => fetchWithStrictTimeout(url, { timeoutMs: 4500 })
          })
        )
      : null,
    betplayKey
      ? loadSharedSnapshots<BetplaySnapshots>(BETPLAY_SNAPSHOTS_KEY).then((snapshots) =>
          refreshBetplay({
            apiKey: betplayKey,
            fixtures,
            snapshots,
            now: Date.now(),
            fetchJson: (url) => fetchWithStrictTimeout(url, { timeoutMs: 4500 })
          })
        )
      : null
  ]);

  await Promise.all([
    market?.changed ? saveSharedSnapshots(MARKET_SNAPSHOTS_KEY, market.snapshots) : null,
    betplay?.changed ? saveSharedSnapshots(BETPLAY_SNAPSHOTS_KEY, betplay.snapshots) : null
  ]);
  let matches = espn.matches;
  if (market) matches = addMarketComparisons(matches, fixtures, market.snapshots);
  if (betplay) matches = addBetplayComparisons(matches, fixtures, betplay.snapshots);
  const betplayStatus = describeSource(betplay);
  // Betplay va por grupos: si aún quedan ligas y hay cupo, la próxima actualización sigue con ellas
  const hasMoreBetplay = Boolean(betplay?.changed && betplayStatus!.pendingLeagues > 0 && betplayStatus!.spendableToday >= 2);
  return {
    report: {
      ...espn,
      matches,
      matchesWithBothBooks: matches.length,
      market: describeSource(market),
      betplay: betplayStatus
    },
    complete: espn.matchesChecked > 0 && espn.matchesFailed === 0 && !hasMoreBetplay
  };
}

const VALUE_ODDS_CACHE_KEY = 'admin_value_odds_v3';

/** Informe de cuotas con valor, guardado 5 minutos y sin los partidos ya empezados. */
async function getAdminValueOdds(): Promise<AdminValueOdds> {
  const cached = getCacheItem<AdminValueOdds>(VALUE_ODDS_CACHE_KEY);
  const isFresh = cached && Date.now() - cached.timestamp < 5 * 60 * 1000;
  const report = isFresh
    ? cached.data
    : await runSingleFlight(VALUE_ODDS_CACHE_KEY, async () => {
        const built = await buildAdminValueOdds();
        // Una consulta incompleta no se guarda: la siguiente vuelve a intentarlo
        if (built.complete) setCacheItem(VALUE_ODDS_CACHE_KEY, built.report);
        return built.report;
      });
  return { ...report, matches: report.matches.filter((m) => Date.parse(m.kickoffAt) > Date.now()) };
}

async function requireAdmin(req: express.Request, res: express.Response): Promise<boolean> {
  if (checkAuthLockout(req, res)) return false;
  if (!isValidAdminPin(extractAdminCredential(req), getAdminConfig())) {
    await recordAuthFailure(req);
    res.status(403).json({ success: false, error: 'No autorizado' });
    return false;
  }
  clearAuthFailures(req);
  return true;
}

// Busca cuotas que paguen más de lo justo hoy y los dos días siguientes
app.get('/api/admin/value-odds', async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  try {
    return res.json({ success: true, ...(await getAdminValueOdds()) });
  } catch {
    return res.status(500).json({ success: false, error: 'Error al comparar cuotas' });
  }
});

// "¿Qué hago hoy?": señales de Betplay y apuestas de práctica (sin dinero)
const PRACTICE_LOCAL_KEY = '__gmetrics_practice_v1__';
/** Lo último que se mostró: al anotar se guarda esa misma cuota y no se gasta cupo. */
const TODAY_SHOWN_KEY = '__gmetrics_today_shown_v1__';

const localPractice = () => getCacheItem<Record<string, PracticePick>>(PRACTICE_LOCAL_KEY)?.data ?? {};

async function loadPractice(): Promise<PracticePick[]> {
  const picks = isSupabaseConfigured()
    ? await listPracticeRows<PracticePick>()
    : Object.values(localPractice());
  return picks.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

async function savePracticeUpdate(pick: PracticePick): Promise<void> {
  if (isSupabaseConfigured()) await updatePracticeRow(pick.id, pick);
  else setCacheItem(PRACTICE_LOCAL_KEY, { ...localPractice(), [pick.id]: pick });
}

/** Pone el resultado a las apuestas de práctica cuyos partidos ya terminaron. */
async function settlePractice(picks: PracticePick[]): Promise<PracticePick[]> {
  const scores = new Map<string, MatchScore>();
  await Promise.all(
    eventsToSettle(picks, Date.now()).slice(0, 25).map(async (eventId) => {
      try {
        const res = await fetchWithStrictTimeout(
          `https://site.api.espn.com/apis/site/v2/sports/soccer/all/summary?event=${eventId}`,
          { timeoutMs: 4500 }
        );
        const score = res.ok ? parseFinalScore(await res.json()) : null;
        if (score) scores.set(eventId, score);
      } catch {
        // Sin respuesta: sigue pendiente y se reintenta la próxima vez
      }
    })
  );
  const settled = picks.map((pick) => settlePick(pick, scores));
  for (const [i, pick] of settled.entries()) {
    if (pick !== picks[i]) await savePracticeUpdate(pick);
  }
  return settled;
}

async function practiceResponse() {
  const picks = await settlePractice(await loadPractice());
  return { picks, summary: summarizePractice(picks) };
}

app.get('/api/admin/today', async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  const [today, practice] = await Promise.all([
    getAdminValueOdds()
      .then((odds) => {
        const report = buildTodayReport(odds.matches, Date.now());
        setCacheItem(TODAY_SHOWN_KEY, report);
        return { ...report, betplay: odds.betplay };
      })
      .catch(() => null),
    practiceResponse().catch(() => null)
  ]);
  return res.json({ success: true, today, practice });
});

app.post('/api/admin/practice', async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  try {
    const id = String(req.body?.id || '');
    const report =
      getCacheItem<TodayReport>(TODAY_SHOWN_KEY)?.data ??
      buildTodayReport((await getAdminValueOdds()).matches, Date.now());
    const signal = [...report.signals, report.parlay].find((s) => s?.id === id);
    if (!signal || signal.legs.some((leg) => Date.parse(leg.kickoffAt) <= Date.now())) {
      return res.status(409).json({ success: false, error: 'Esa señal ya no está disponible. Actualiza la pantalla.' });
    }
    const pick = toPracticePick(signal, Date.now());
    if (isSupabaseConfigured()) await insertPracticeRow(id, pick);
    else if (!localPractice()[id]) await savePracticeUpdate(pick);
    return res.json({ success: true, practice: await practiceResponse() });
  } catch {
    return res.status(500).json({ success: false, error: 'No se pudo anotar. Inténtalo de nuevo.' });
  }
});

app.delete('/api/admin/practice/:id', async (req, res) => {
  if (!(await requireAdmin(req, res))) return;
  try {
    const id = String(req.params.id);
    const pick = (await loadPractice()).find((p) => p.id === id);
    if (pick && !canRemovePick(pick, Date.now())) {
      return res.status(409).json({ success: false, error: 'El partido ya empezó: no se puede quitar.' });
    }
    if (pick && isSupabaseConfigured()) await deletePracticeRow(id);
    else if (pick) {
      const { [id]: _removed, ...rest } = localPractice();
      setCacheItem(PRACTICE_LOCAL_KEY, rest);
    }
    return res.json({ success: true, practice: await practiceResponse() });
  } catch {
    return res.status(500).json({ success: false, error: 'No se pudo quitar. Inténtalo de nuevo.' });
  }
});

app.get('/api/admin/backtesting/summary', async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  const pin = extractAdminCredential(req);
  const cfg = getAdminConfig();
  if (!isValidAdminPin(pin, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: 'No autorizado' });
  }
  clearAuthFailures(req);

  try {
    const limit = Math.min(500, Math.max(10, parseInt(String(req.query.limit || '100'), 10) || 100));
    const rawStatus = String(req.query.status || 'settled').toLowerCase();
    const status = rawStatus === 'pending' || rawStatus === 'all' ? rawStatus : 'settled';
    const [predictions, counts, settled, closingQueue] = await Promise.all([
      fetchRecentModelPredictions(limit, status),
      fetchModelPredictionCounts(),
      fetchSettledPredictionsForReport(),
      fetchPredictionsWithoutClosing(1)
    ]);
    // Los picks sin versión son anteriores a la corrección de los motores
    const versionOf = (row: any) => String(row.model_version || 'anterior');
    const versions = Array.from(new Set(settled.rows.map(versionOf))).sort().reverse();
    const version = versions.includes(String(req.query.version)) ? String(req.query.version) : 'all';
    const report = buildBacktestReport(
      version === 'all' ? settled.rows : settled.rows.filter((row) => versionOf(row) === version)
    );
    return res.json({
      success: true,
      total: counts.total,
      settledTotal: counts.settled,
      pendingTotal: counts.pending,
      status,
      limit,
      migrationPending: settled.migrationPending,
      picksWithoutClosing: closingQueue.total,
      versions,
      version,
      report,
      predictions
    });
  } catch {
    return res.status(500).json({ success: false, error: 'Error al calcular métricas de backtesting' });
  }
});

// Cron diario gratuito (Vercel Hobby) o disparo manual de Admin para liquidar `actual_result` en `model_predictions`
app.get('/api/cron/settle-model-predictions', async (req, res) => {
  const cronSecret = (process.env.CRON_SECRET || '').trim();
  const authHeader = String(req.headers.authorization || '').trim();
  const isVercelCron = Boolean(cronSecret && authHeader === `Bearer ${cronSecret}`);
  const cfg = getAdminConfig();
  const adminCred = extractAdminCredential(req);
  const isAdminAuth = isValidAdminPin(adminCred, cfg);
  const userAgent = String(req.headers['user-agent'] || '').toLowerCase();
  const isVercelHeader = Boolean(
    process.env.VERCEL &&
      !cronSecret &&
      (req.headers['x-vercel-cron'] === '1' || userAgent.startsWith('vercel-cron/'))
  );

  if (!isVercelCron && !isAdminAuth && !isVercelHeader) {
    return res.status(403).json({ success: false, error: 'No autorizado' });
  }

  if (!isSupabaseConfigured()) {
    return res.json({ success: true, pendingChecked: 0, matchedFinished: 0, settled: 0, skipped: 0 });
  }

  try {
    // Retención móvil de 6 meses (180 días) + limpieza de pendientes vencidos (>14 días sin liquidar)
    const [purgedOld, purgedStalePending] = await Promise.all([
      purgeOldModelPredictions(180),
      purgeStalePendingModelPredictions(14)
    ]);

    const pending = await fetchPendingModelPredictions(14);
    if (pending.length === 0) {
      const autoSeal = await autoSealDailyParlaysAndSingles().catch(() => ({
        parlaysSealed: 0,
        singlesSealed: 0,
        skipped: true
      }));
      return res.json({
        success: true,
        pendingChecked: 0,
        matchedFinished: 0,
        settled: 0,
        skipped: 0,
        purgedOld,
        purgedStalePending,
        closing: await captureSettledClosingOdds(Date.now() + 5000),
        autoSeal
      });
    }

    // Un pick se sella hasta 4 días antes de jugarse: se revisa toda esa ventana, no solo el día siguiente
    const datesFor = (rows: typeof pending, maxDates: number): string[] => {
      const dates = new Set<string>();
      for (const row of rows) {
        const createdMs = Date.parse(row.created_at);
        if (!Number.isFinite(createdMs)) continue;
        for (let day = -1; day <= 5; day++) {
          const ms = createdMs + day * 86_400_000;
          if (ms <= Date.now()) dates.add(new Date(ms).toISOString().slice(0, 10));
        }
      }
      return Array.from(dates).sort((x, y) => y.localeCompare(x)).slice(0, maxDates);
    };
    const isNbaRow = (r: (typeof pending)[number]) => String(r.market || '').toLowerCase().startsWith('nba_');
    const targetDates = datesFor(pending.filter((r) => !isNbaRow(r)), 15);
    const nbaDates = datesFor(pending.filter(isNbaRow), 8);

    const byNormId = new Map<
      string,
      {
        rawEventId?: string;
        homeName?: string;
        awayName?: string;
        homeScore: number;
        awayScore: number;
        corners?: number | null;
        yellowCards?: number | null;
        redCards?: number | null;
        wentToExtraTime?: boolean;
      }
    >();
    const fetchTasks: Promise<void>[] = targetDates.map(async (dStr) => {
      const espnDate = dStr.replace(/-/g, '');
      try {
        const sbRes = await fetchWithStrictTimeout(
          `https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard?dates=${espnDate}&limit=300`,
          { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) FutbolStatsPro/3.0' }, timeoutMs: 4500 }
        );
        if (!sbRes.ok) return;
        const sbData = await sbRes.json();
        const evs = Array.isArray(sbData?.events) ? sbData.events : [];
        for (const ev of evs) {
          // Cancelados y aplazados llegan como 'post' con 0-0: solo cuentan los completados
          if (ev?.status?.type?.completed !== true) continue;
          const comp = ev?.competitions?.[0];
          if (!comp) continue;
          const competitors = Array.isArray(comp.competitors) ? comp.competitors : [];
          const homeComp = competitors.find((c: any) => c.homeAway === 'home') || competitors[0];
          const awayComp = competitors.find((c: any) => c.homeAway === 'away') || competitors[1];
          if (!homeComp || !awayComp) continue;
          const hName = String(homeComp?.team?.displayName || homeComp?.team?.name || 'Local');
          const aName = String(awayComp?.team?.displayName || awayComp?.team?.name || 'Visitante');
          const tel = extractEspnScoreboardTelemetry(ev, comp, homeComp, awayComp, hName, aName, 90, true);
          const hs = tel?.liveStats?.home;
          const as = tel?.liveStats?.away;
          const hasCorners = Boolean(hs && as && (hs.corners !== undefined || as.corners !== undefined));
          const hasCards = Boolean(hs && as && (hs.yellowCards !== undefined || as.yellowCards !== undefined));
          const normId = normalizeMatchId(String(ev.id || ''));
          if (!normId) continue;
          byNormId.set(normId, {
            rawEventId: String(ev.id || ''),
            homeName: hName,
            awayName: aName,
            homeScore: parseInt(String(homeComp?.score), 10),
            awayScore: parseInt(String(awayComp?.score), 10),
            corners: hasCorners ? (hs.corners || 0) + (as.corners || 0) : null,
            yellowCards: hasCards ? (hs.yellowCards || 0) + (as.yellowCards || 0) : null,
            redCards: hasCards ? (hs.redCards || 0) + (as.redCards || 0) : null,
            wentToExtraTime: /AET|PEN|EXTRA/.test(String(ev?.status?.type?.name || ''))
          });
        }
      } catch {
        // ignore individual date error
      }
    });

    if (nbaDates.length > 0) {
      const bballLeagues = ['nba', 'mens-college-basketball', 'womens-college-basketball', 'wnba', 'fiba'];
      for (const dStr of nbaDates) {
        const espnDate = dStr.replace(/-/g, '');
        for (const lg of bballLeagues) {
          fetchTasks.push(
            (async () => {
              try {
                const sbRes = await fetchWithStrictTimeout(
                  `https://site.api.espn.com/apis/site/v2/sports/basketball/${lg}/scoreboard?dates=${espnDate}&limit=200`,
                  { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) FutbolStatsPro/3.0' }, timeoutMs: 4000 }
                );
                if (!sbRes.ok) return;
                const sbData = await sbRes.json();
                const evs = Array.isArray(sbData?.events) ? sbData.events : [];
                for (const ev of evs) {
                  // Cancelados y aplazados llegan como 'post' con 0-0: solo cuentan los completados
                  if (ev?.status?.type?.completed !== true) continue;
                  const comp = ev?.competitions?.[0];
                  if (!comp) continue;
                  const competitors = Array.isArray(comp.competitors) ? comp.competitors : [];
                  const homeComp = competitors.find((c: any) => c.homeAway === 'home') || competitors[0];
                  const awayComp = competitors.find((c: any) => c.homeAway === 'away') || competitors[1];
                  if (!homeComp || !awayComp) continue;
                  const normId = normalizeMatchId(String(ev.id || ''));
                  if (!normId || byNormId.has(normId)) continue;
                  byNormId.set(normId, {
                    homeScore: parseInt(String(homeComp?.score), 10),
                    awayScore: parseInt(String(awayComp?.score), 10)
                  });
                }
              } catch {
                // ignore individual basketball date error
              }
            })()
          );
        }
      }
    }

    await Promise.all(fetchTasks);

    // Enriquecer hasta 20 partidos de fútbol finalizados con pendientes de córners/tarjetas sin telemetría en scoreboard
    const needsTelemetryIds = new Set<string>();
    for (const row of pending) {
      const m = String(row.market || '').toLowerCase();
      if (!m.startsWith('corners_') && !m.startsWith('cards_')) continue;
      const nId = normalizeMatchId(row.match_id);
      const fin = byNormId.get(nId);
      if (!fin || !fin.rawEventId) continue;
      if ((m.startsWith('corners_') && fin.corners == null) || (m.startsWith('cards_') && fin.yellowCards == null)) {
        needsTelemetryIds.add(nId);
        if (needsTelemetryIds.size >= 20) break;
      }
    }
    if (needsTelemetryIds.size > 0) {
      await Promise.allSettled(
        Array.from(needsTelemetryIds).map(async (nId) => {
          const fin = byNormId.get(nId);
          if (!fin || !fin.rawEventId) return;
          const enriched = await fetchEspnMatchSummaryTelemetry(
            fin.rawEventId,
            fin.homeName || 'Local',
            fin.awayName || 'Visitante',
            90,
            true,
            { liveStats: undefined, liveEvents: [] }
          );
          const hs = enriched?.liveStats?.home;
          const as = enriched?.liveStats?.away;
          if (hs && as) {
            if (fin.corners == null && (hs.corners !== undefined || as.corners !== undefined)) {
              fin.corners = (hs.corners || 0) + (as.corners || 0);
            }
            if (fin.yellowCards == null && (hs.yellowCards !== undefined || as.yellowCards !== undefined)) {
              fin.yellowCards = (hs.yellowCards || 0) + (as.yellowCards || 0);
              fin.redCards = (hs.redCards || 0) + (as.redCards || 0);
            }
          }
        })
      );
    }

    let matchedFinished = 0;
    let skipped = 0;
    const wonIds: number[] = [];
    const lostIds: number[] = [];

    for (const row of pending) {
      const fin = byNormId.get(normalizeMatchId(row.match_id));
      if (!fin) {
        skipped += 1;
        continue;
      }
      matchedFinished += 1;
      const outcome = evaluateModelPredictionOutcome(row.market, fin);
      if (outcome === null) {
        skipped += 1;
        continue;
      }
      if (outcome === 1) wonIds.push(row.id);
      else lostIds.push(row.id);
    }

    const settled = await updateModelPredictionResultsBatch(wonIds, lostIds);
    const closing = await captureSettledClosingOdds(Date.now() + 5000);

    // Auto-sellado diario garantizado de Parlays y Singles (costo $0, sin crear 3er cron en Vercel Hobby)
    const autoSeal = await autoSealDailyParlaysAndSingles().catch(() => ({
      parlaysSealed: 0,
      singlesSealed: 0,
      skipped: true
    }));

    return res.json({
      success: true,
      datesChecked: Array.from(new Set([...targetDates, ...nbaDates])),
      pendingChecked: pending.length,
      matchedFinished,
      settled,
      closing,
      skipped,
      purgedOld,
      purgedStalePending,
      autoSeal
    });
  } catch (err: any) {
    console.error('[Cron settle-model-predictions] error:', err?.message || err);
    return res.status(500).json({ success: false, error: 'Error al liquidar predicciones del modelo' });
  }
});

app.get('/api/audit-finished', dataRateLimitMiddleware, async (_req, res) => {
  res.setHeader('Cache-Control', 'public, s-maxage=1800, stale-while-revalidate=3600');
  const yesterdayStr = getColombiaDateStr(-1);
  const auditCacheKey = `audit_finished_dia_vencido_v8_${yesterdayStr}`;
  const cachedAudit = getCacheItem<{ fixtures: any[]; nbaEvents: any[] }>(auditCacheKey);

  // Caché de 30 minutos para partidos de días vencidos (son resultados finales inmutables)
  if (
    cachedAudit &&
    cachedAudit.data &&
    Array.isArray(cachedAudit.data.fixtures) &&
    cachedAudit.data.fixtures.length > 0 &&
    Date.now() - cachedAudit.timestamp < 30 * 60 * 1000
  ) {
    settlePickLedgerWithFinished(cachedAudit.data.fixtures, cachedAudit.data.nbaEvents || []).catch(() => {});
    return res.json({
      success: true,
      source: 'audit_cache_dia_vencido',
      fixtures: cachedAudit.data.fixtures,
      nbaEvents: cachedAudit.data.nbaEvents || []
    });
  }

  try {
    const auditPayload = await runSingleFlight(auditCacheKey, async () => {
      const results: any[] = [];
      const nbaFinishedEvents: any[] = [];
      // Modalidad Día Vencido: Escaneamos ayer (-1) y los 4 días anteriores (-2, -3, -4, -5)
      const datesToScan = [
        getColombiaDateStr(-1),
        getColombiaDateStr(-2),
        getColombiaDateStr(-3),
        getColombiaDateStr(-4),
        getColombiaDateStr(-5)
      ];

      await Promise.all(datesToScan.map(async (dStr) => {
        const espnDate = dStr.replace(/-/g, '');
        // A y B en paralelo por fecha (Fútbol + NBA vía ESPN a $0 costo)
        const fetchSoccerDay = async () => {
        try {
          const sbRes = await fetch(
            `https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard?dates=${espnDate}&limit=300`,
            {
              headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) FutbolStatsPro/3.0'
              }
            }
          );
          if (sbRes.ok) {
            const sbData = await sbRes.json();
            const events = Array.isArray(sbData?.events) ? sbData.events : [];

            for (const ev of events) {
              const state = String(ev?.status?.type?.state || '').toLowerCase();
              if (wasNotPlayed(ev) || (state !== 'post' && ev?.status?.type?.completed !== true)) continue;

              const comp = ev?.competitions?.[0];
              if (!comp) continue;
              const competitors = Array.isArray(comp.competitors) ? comp.competitors : [];
              const homeComp = competitors.find((c: any) => c.homeAway === 'home') || competitors[0];
              const awayComp = competitors.find((c: any) => c.homeAway === 'away') || competitors[1];
              if (!homeComp || !awayComp) continue;

              const homeName = String(homeComp?.team?.displayName || homeComp?.team?.name || 'Local');
              const awayName = String(awayComp?.team?.displayName || awayComp?.team?.name || 'Visitante');

              const rawUid = String(ev?.uid || '');
              const espnLeagueId = rawUid.match(/~l:(\d+)/)?.[1] || '0';
              const catalogEntry = ESPN_LEAGUE_CATALOG[espnLeagueId];

              const rawCountry = String(comp?.venue?.address?.country || 'Internacional');
              const countryTranslated = COUNTRY_TRANSLATION_MAP[rawCountry];
              const resolvedCountry = catalogEntry?.country || countryTranslated?.country || rawCountry || 'Internacional';
              const resolvedFlag = catalogEntry?.flag || countryTranslated?.flag || '🌍';
              const rawSlug = String(ev?.season?.slug || 'Liga Oficial').replace(/-/g, ' ');
              const resolvedLeagueName =
                catalogEntry?.name ||
                String(ev?.league?.name || comp?.league?.name || `Torneo ${resolvedCountry}`);
              const resolvedLeagueId = catalogEntry?.id || parseInt(espnLeagueId, 10) || 10500;

              // Excluir únicamente fútbol infantil/juvenil Sub-15/Sub-16 o reservas amateurs
              const combinedCheck = `${resolvedLeagueName} ${rawSlug} ${homeName} ${awayName}`.toLowerCase();
              if (/\b(u-?1[1-6]|sub-?1[1-6]|primavera|premier league 2|youth|juvenil|reservas|reserve)\b/i.test(combinedCheck)) {
                continue;
              }

              const espnEventId = String(ev.id || '');
              const sbTelemetry = extractEspnScoreboardTelemetry(
                ev,
                comp,
                homeComp,
                awayComp,
                homeName,
                awayName,
                90,
                true
              );

              results.push({
                espnEventId,
                liveStats: sbTelemetry.liveStats,
                liveEvents: sbTelemetry.liveEvents,
                fixture: {
                  id: parseInt(espnEventId || '0', 10) || Math.floor(Math.random() * 900000 + 100000),
                  date: ev.date,
                  timestamp: Math.floor(new Date(ev.date).getTime() / 1000),
                  venue: {
                    name: comp?.venue?.fullName || 'Estadio Oficial',
                    city: comp?.venue?.address?.city || resolvedCountry
                  },
                  status: {
                    short: 'FT',
                    elapsed: 90
                  }
                },
                league: {
                  id: resolvedLeagueId,
                  name: resolvedLeagueName,
                  country: resolvedCountry,
                  flag: resolvedFlag,
                  round: 'Jornada Oficial'
                },
                teams: {
                  home: {
                    id: parseInt(String(homeComp?.team?.id || '1'), 10) || 1,
                    name: homeName,
                    logo: String(homeComp?.team?.logo || homeComp?.team?.logos?.[0]?.href || '').replace(/^http:\/\//i, 'https://')
                  },
                  away: {
                    id: parseInt(String(awayComp?.team?.id || '2'), 10) || 2,
                    name: awayName,
                    logo: String(awayComp?.team?.logo || awayComp?.team?.logos?.[0]?.href || '').replace(/^http:\/\//i, 'https://')
                  }
                },
                goals: {
                  home: parseInt(String(homeComp?.score || '0'), 10) || 0,
                  away: parseInt(String(awayComp?.score || '0'), 10) || 0
                }
              });
            }
          }
        } catch {
          // continue to next mature date
        }
        };

        // B. Baloncesto NBA (Scoreboard finalizado oficial de ESPN a $0 costo)
        const fetchNBADay = async () => {
        try {
          const nbaSnapMap = await loadNBAPreMatchSnapshotsForDate(espnDate);
          const nbaRes = await fetch(
            `https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=${espnDate}`,
            {
              headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) BasketStats/2.0'
              }
            }
          );
          if (nbaRes.ok) {
            const nbaData = await nbaRes.json();
            const bEvents = Array.isArray(nbaData?.events) ? nbaData.events : [];
            for (const bev of bEvents) {
              const bState = String(bev?.status?.type?.state || '').toLowerCase();
              const bDesc = String(bev?.status?.type?.description || '').toLowerCase();
              if (bState === 'post' || bev?.status?.type?.completed === true || bDesc.includes('final')) {
                bev._sportstatsLeague = { name: 'NBA', country: 'Estados Unidos' };
                bev._auditDateStr = dStr;
                const snap = nbaSnapMap[String(bev?.id || '')];
                if (snap) {
                  bev._preMatchSnapshot = snap;
                }
                nbaFinishedEvents.push(bev);
              }
            }
          }
        } catch {
          // ignore NBA date error
        }
        };

        await Promise.all([fetchSoccerDay(), fetchNBADay()]);
      }));

      // Enriquecer en lotes paralelos los partidos finalizados que requieran telemetría de córners/tarjetas
      const toEnrich = results.filter((item) => {
        if (!item.espnEventId) return false;
        const cHome = item.liveStats?.home?.corners ?? 0;
        const cAway = item.liveStats?.away?.corners ?? 0;
        return cHome + cAway === 0;
      }).slice(0, 60);

      if (toEnrich.length > 0) {
        await Promise.allSettled(
          toEnrich.map(async (item) => {
            try {
              const enriched = await fetchEspnMatchSummaryTelemetry(
                item.espnEventId,
                item.teams.home.name,
                item.teams.away.name,
                90,
                true,
                { liveStats: item.liveStats, liveEvents: item.liveEvents || [] }
              );
              if (enriched && enriched.liveStats) {
                item.liveStats = enriched.liveStats;
                item.liveEvents = enriched.liveEvents;
              }
            } catch {
              // ignore single match enrichment error
            }
          })
        );
      }

      const payload = { fixtures: results, nbaEvents: nbaFinishedEvents };
      if (results.length > 0 || nbaFinishedEvents.length > 0) {
        setCacheItem(auditCacheKey, payload);
        auditPendingParlaysAndSingles(results, nbaFinishedEvents, false).catch(() => {});
      }
      return payload;
    });

    if (auditPayload) {
      auditPendingParlaysAndSingles(auditPayload.fixtures || [], auditPayload.nbaEvents || [], false).catch(() => {});
      settlePickLedgerWithFinished(auditPayload.fixtures || [], auditPayload.nbaEvents || []).catch(() => {});
    }
    return res.json({
      success: true,
      source: 'espn_prime_and_secondary_finished_dia_vencido',
      fixtures: auditPayload.fixtures,
      nbaEvents: auditPayload.nbaEvents
    });
  } catch (err: unknown) {
    return res.json({
      success: false,
      fixtures: [],
      nbaEvents: [],
      error: err instanceof Error ? err.message : String(err)
    });
  }
});

// 0.25 Hybrid Live Pulse Endpoint (15s poll con feed oficial de ESPN)
app.get('/api/live-pulse', dataRateLimitMiddleware, async (req, res) => {
  res.setHeader('Cache-Control', 'public, s-maxage=15, stale-while-revalidate=30');
  const requestedDate = (req.query.date as string) || '';
  const force = req.query.force === 'true' && isValidAdminPin(extractAdminCredential(req), getAdminConfig());
  const todayColombia = getColombiaDateStr(0);
  const targetDate = requestedDate || todayColombia;
  const espnDateStr = targetDate.replace(/-/g, '');

  const pulseCacheKey = `live_pulse_v6_${espnDateStr}`;
  const cachedPulse = getCacheItem<any[]>(pulseCacheKey);

  if (!force && cachedPulse && Date.now() - cachedPulse.timestamp < 15 * 1000) {
    serverCacheHits++;
    return res.json({
      success: true,
      source: 'hybrid_memory_pulse',
      timestamp: cachedPulse.timestamp,
      deltas: cachedPulse.data
    });
  }

  try {
    const deltas = await runSingleFlight(pulseCacheKey, async () => {
      espnPulseCallsCount++;
      const liveDeltas: Array<{
        id?: string;
        espnEventId?: string;
        homeKey: string;
        awayKey: string;
        homeName: string;
        awayName: string;
        homeScore: number;
        awayScore: number;
        minute: number;
        isHalfTime?: boolean;
        statusShort?: string;
        status: 'IN_PLAY' | 'FINISHED' | 'SCHEDULED';
        liveStats?: any;
        liveEvents?: any[];
        liveRosters?: any;
      }> = [];

      // ESPN is the sole soccer source for live scores and telemetry.
      try {
        const espnRes = await fetchWithStrictTimeout(
          `https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard?dates=${espnDateStr}&limit=300`,
          {
            headers: {
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) FutbolStatsPro/3.0'
            },
            timeoutMs: 4500
          }
        );

        if (espnRes.ok) {
          const espnData = await espnRes.json();
          const events = Array.isArray(espnData?.events) ? espnData.events : [];

          for (const ev of events) {
            const comp = ev?.competitions?.[0];
            if (!comp) continue;
            const competitors = Array.isArray(comp.competitors) ? comp.competitors : [];
            const homeComp = competitors.find((c: any) => c.homeAway === 'home') || competitors[0];
            const awayComp = competitors.find((c: any) => c.homeAway === 'away') || competitors[1];
            if (!homeComp || !awayComp) continue;

            const clockParsed = parseEspnMatchStatusAndClock(ev);
            if (!clockParsed.isLive && !clockParsed.isPost) continue;

            const isLive = clockParsed.isLive;
            const isPost = clockParsed.isPost;
            const isHalfTime = clockParsed.isHalfTime;
            const parsedMin = clockParsed.elapsedMin ?? 45;
            const statusShort = clockParsed.statusShort;

            const homeName = String(homeComp?.team?.displayName || homeComp?.team?.name || '');
            const awayName = String(awayComp?.team?.displayName || awayComp?.team?.name || '');
            const homeScore = parseInt(String(homeComp?.score || '0'), 10) || 0;
            const awayScore = parseInt(String(awayComp?.score || '0'), 10) || 0;
            const espnEventId = String(ev.id || '');
            const hKey = normalizeTeamKey(homeName);
            const aKey = normalizeTeamKey(awayName);

            const sbTelemetry = extractEspnScoreboardTelemetry(
              ev,
              comp,
              homeComp,
              awayComp,
              homeName,
              awayName,
              parsedMin,
              isPost
            );

            const existingDelta = liveDeltas.find((d) => teamsFuzzyMatch(hKey, aKey, d.homeKey, d.awayKey));
            if (existingDelta) {
              existingDelta.espnEventId = espnEventId;
              existingDelta.homeScore = Math.max(existingDelta.homeScore, homeScore);
              existingDelta.awayScore = Math.max(existingDelta.awayScore, awayScore);
              existingDelta.isHalfTime = isHalfTime;
              existingDelta.statusShort = statusShort;
              existingDelta.minute = isHalfTime ? 45 : parsedMin;
              existingDelta.liveStats = sbTelemetry.liveStats;
              existingDelta.liveEvents = sbTelemetry.liveEvents;
            } else {
              liveDeltas.push({
                espnEventId,
                homeKey: hKey,
                awayKey: aKey,
                homeName,
                awayName,
                homeScore,
                awayScore,
                minute: parsedMin,
                isHalfTime,
                statusShort,
                status: isLive ? 'IN_PLAY' : 'FINISHED',
                liveStats: sbTelemetry.liveStats,
                liveEvents: sbTelemetry.liveEvents
              });
            }
          }

          const activeInPlay = liveDeltas.filter((d) => d.status === 'IN_PLAY' && d.espnEventId).slice(0, 25);
          if (activeInPlay.length > 0) {
            await Promise.allSettled(
              activeInPlay.map(async (delta) => {
                const enriched = await fetchEspnMatchSummaryTelemetry(
                  delta.espnEventId!,
                  delta.homeName,
                  delta.awayName,
                  delta.minute,
                  false,
                  { liveStats: delta.liveStats, liveEvents: delta.liveEvents || [] }
                );
                delta.liveStats = enriched.liveStats;
                delta.liveEvents = enriched.liveEvents;
                if (enriched.liveRosters) {
                  delta.liveRosters = enriched.liveRosters;
                }
                if (!delta.isHalfTime && Array.isArray(enriched.liveEvents)) {
                  const maxEvMin = enriched.liveEvents.reduce((acc: number, evItem: any) => {
                    if (
                      evItem?.type === 'PERIOD_HALF' ||
                      evItem?.type === 'PERIOD_END' ||
                      evItem?.type === 'PERIOD_START'
                    ) {
                      return acc;
                    }
                    return Math.max(acc, Number(evItem?.minute || 0));
                  }, 0);
                  if (maxEvMin > delta.minute) {
                    delta.minute = maxEvMin;
                  }
                }
              })
            );
          }
        }
      } catch {
        // Fallback to cached live state
      }

      // 2. Sync inside persistent cache
      const upcomingCache = getCacheItem<any[]>(`upcoming_v10_${targetDate}`);
      if (upcomingCache && Array.isArray(upcomingCache.data)) {
        for (const f of upcomingCache.data) {
          const fId = String(f?.fixture?.id || '');
          const hName = String(f?.teams?.home?.name || '');
          const aName = String(f?.teams?.away?.name || '');
          const hKey = normalizeTeamKey(hName);
          const aKey = normalizeTeamKey(aName);

          const matched = liveDeltas.find(
            (d) =>
              (d.id && String(d.id) === fId) ||
              (d.espnEventId && String(d.espnEventId) === fId) ||
              teamsFuzzyMatch(hKey, aKey, d.homeKey, d.awayKey)
          );

          const matchTimestamp = f?.fixture?.timestamp ? f.fixture.timestamp * 1000 : new Date(f?.fixture?.date || 0).getTime();
          const minsSinceStart = Math.floor((Date.now() - matchTimestamp) / 60000);

          if (matched) {
            matched.id = fId;
            if (matched.espnEventId) f.espnEventId = matched.espnEventId;
            if (matched.liveStats) f.liveStats = matched.liveStats;
            if (matched.liveEvents) f.liveEvents = matched.liveEvents;
            if (matched.liveRosters) f.liveRosters = matched.liveRosters;
            if (f.goals) {
              f.goals.home = matched.homeScore;
              f.goals.away = matched.awayScore;
            }
            if (f.fixture?.status) {
              f.fixture.status.short =
                matched.status === 'FINISHED' ? 'FT' : matched.isHalfTime ? 'HT' : matched.statusShort || '2H';
              f.fixture.status.elapsed = matched.minute;
            }
            continue;
          }

          if (minsSinceStart > 115) {
            if (f.fixture?.status) {
              f.fixture.status.short = 'FT';
            }
            liveDeltas.push({
              id: fId,
              espnEventId: f.espnEventId,
              homeKey: hKey,
              awayKey: aKey,
              homeName: hName,
              awayName: aName,
              homeScore: Number(f?.goals?.home ?? 0),
              awayScore: Number(f?.goals?.away ?? 0),
              minute: 90,
              isHalfTime: false,
              statusShort: 'FT',
              status: 'FINISHED'
            });
            continue;
          }

          const statusShort = String(f?.fixture?.status?.short || '').toUpperCase();
          if (['1H', '2H', 'HT', 'ET', 'LIVE', 'BT', 'P', 'INT'].includes(statusShort) && minsSinceStart <= 115) {
            const clockEst = estimateRealisticSoccerClock(
              minsSinceStart,
              statusShort,
              f?.fixture?.status?.elapsed
            );
            const homeScore = Number(f?.goals?.home ?? 0);
            const awayScore = Number(f?.goals?.away ?? 0);
            liveDeltas.push({
              id: fId,
              espnEventId: f.espnEventId,
              homeKey: hKey,
              awayKey: aKey,
              homeName: hName,
              awayName: aName,
              homeScore,
              awayScore,
              minute: clockEst.minute,
              isHalfTime: clockEst.isHalfTime,
              statusShort: clockEst.statusShort,
              status: clockEst.minute >= 90 && minsSinceStart > 108 ? 'FINISHED' : 'IN_PLAY',
              liveStats: f.liveStats,
              liveEvents: f.liveEvents || [],
              liveRosters: f.liveRosters
            });
          }
        }
      }

      setCacheItem(pulseCacheKey, liveDeltas);
      // Disparar notificaciones Web Push en segundo plano para partidos favoritos sin bloquear la respuesta
      dispatchLivePushNotifications(liveDeltas).catch((pushErr) => {
        console.warn('[Live-Pulse Push Dispatcher Warning]:', pushErr);
      });
      return liveDeltas;
    });

    return res.json({
      success: true,
      source: 'hybrid_live_pulse',
      timestamp: Date.now(),
      deltas
    });
  } catch (err: unknown) {
    return res.json({
      success: false,
      timestamp: Date.now(),
      deltas: [],
      error: err instanceof Error ? err.message : String(err)
    });
  }
});

// 0.35 Deep Match Telemetry Endpoint
app.get('/api/match-telemetry', dataRateLimitMiddleware, async (req, res) => {
  res.setHeader('Cache-Control', 'public, s-maxage=30, stale-while-revalidate=60');
  const fixtureId = String(req.query.id || '').trim();
  const espnIdParam = String(req.query.espnId || req.query.eventId || '').trim();
  const dateStr = String(req.query.date || getColombiaDateStr(0)).trim();
  const homeName = String(req.query.home || '').trim();
  const awayName = String(req.query.away || '').trim();

  try {
    let resolvedEspnId = espnIdParam || (/^\d{9,}$/.test(fixtureId) ? fixtureId : '');
    let fallbackTelemetry: { liveStats: any; liveEvents: any[] } = {
      liveStats: {
        home: { corners: 0, yellowCards: 0, redCards: 0, shots: 0, shotsOnTarget: 0, possessionPct: 50, foulsCommitted: 0 },
        away: { corners: 0, yellowCards: 0, redCards: 0, shots: 0, shotsOnTarget: 0, possessionPct: 50, foulsCommitted: 0 },
        updatedAt: Date.now()
      },
      liveEvents: []
    };
    let elapsedMin = 45;
    let isFinished = false;
    let isHalfTime = false;
    let statusShort = '2H';
    let homeGoals: number | undefined = undefined;
    let awayGoals: number | undefined = undefined;

    const espnDateStr = dateStr.replace(/-/g, '');
    const hKey = normalizeTeamKey(homeName);
    const aKey = normalizeTeamKey(awayName);

    try {
      const sbRes = await fetchWithStrictTimeout(
            `https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard?dates=${espnDateStr}&limit=300`,
            {
              headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) FutbolStatsPro/3.0'
              },
              timeoutMs: 4500
            }
          );

      if (sbRes.ok) {
        const sbData = await sbRes.json();
        const events = Array.isArray(sbData?.events) ? sbData.events : [];

        const matchedEv = events.find((ev: any) => {
          if (resolvedEspnId && String(ev.id) === resolvedEspnId) return true;
          const comp = ev?.competitions?.[0];
          const competitors = Array.isArray(comp?.competitors) ? comp.competitors : [];
          const hc = competitors.find((c: any) => c.homeAway === 'home') || competitors[0];
          const ac = competitors.find((c: any) => c.homeAway === 'away') || competitors[1];
          return teamsFuzzyMatch(
            hKey,
            aKey,
            normalizeTeamKey(hc?.team?.displayName || hc?.team?.name || ''),
            normalizeTeamKey(ac?.team?.displayName || ac?.team?.name || '')
          );
        });

        if (matchedEv) {
          resolvedEspnId = String(matchedEv.id);
          const comp = matchedEv.competitions?.[0];
          const competitors = Array.isArray(comp?.competitors) ? comp.competitors : [];
          const hc = competitors.find((c: any) => c.homeAway === 'home') || competitors[0];
          const ac = competitors.find((c: any) => c.homeAway === 'away') || competitors[1];
          const clockParsed = parseEspnMatchStatusAndClock(matchedEv);
          isFinished = clockParsed.isPost;
          isHalfTime = clockParsed.isHalfTime;
          statusShort = clockParsed.statusShort;
          elapsedMin = clockParsed.elapsedMin ?? 45;
          if (clockParsed.isLive || clockParsed.isPost) {
            homeGoals = parseInt(String(hc?.score || '0'), 10) || 0;
            awayGoals = parseInt(String(ac?.score || '0'), 10) || 0;
          }
          fallbackTelemetry = extractEspnScoreboardTelemetry(
            matchedEv,
            comp,
            hc,
            ac,
            homeName || String(hc?.team?.displayName || 'Local'),
            awayName || String(ac?.team?.displayName || 'Visitante'),
            elapsedMin,
            isFinished
          );
        }
      }
    } catch {
      // continuar con telemetría de respaldo
    }

    if (resolvedEspnId) {
      const enriched = await fetchEspnMatchSummaryTelemetry(
        resolvedEspnId,
        homeName || 'Local',
        awayName || 'Visitante',
        elapsedMin,
        isFinished,
        fallbackTelemetry
      );

      if (!isHalfTime && Array.isArray(enriched.liveEvents)) {
        const maxEvMin = enriched.liveEvents.reduce((acc: number, evItem: any) => {
          if (
            evItem?.type === 'PERIOD_HALF' ||
            evItem?.type === 'PERIOD_END' ||
            evItem?.type === 'PERIOD_START'
          ) {
            return acc;
          }
          return Math.max(acc, Number(evItem?.minute || 0));
        }, 0);
        if (maxEvMin > elapsedMin) {
          elapsedMin = maxEvMin;
        }
      }

      return res.json({
        success: true,
        found: true,
        espnEventId: resolvedEspnId,
        homeGoals,
        awayGoals,
        minute: isHalfTime ? 45 : elapsedMin,
        isHalfTime,
        statusShort,
        liveStats: enriched.liveStats,
        liveEvents: enriched.liveEvents,
        liveRosters: enriched.liveRosters
      });
    }

    return res.json({ success: true, found: false, message: 'El evento no aparece en el scoreboard de ESPN.' });
  } catch (err: unknown) {
    return res.json({
      success: false,
      error: err instanceof Error ? err.message : String(err)
    });
  }
});

interface ServerNBAPreMatchSnapItem {
  eventId: string;
  capturedAt: number;
  homeRecord: string;
  awayRecord: string;
  odds?: any;
}

const hydratedNbaSnapDates = new Set<string>();

function compactEspnOddsForSnapshot(rawOdds: any): any | undefined {
  if (!rawOdds || typeof rawOdds !== 'object') return undefined;
  return {
    provider: rawOdds.provider ? { name: rawOdds.provider.name } : undefined,
    details: rawOdds.details,
    spread: rawOdds.spread,
    overUnder: rawOdds.overUnder,
    moneyline: rawOdds.moneyline,
    pointSpread: rawOdds.pointSpread,
    total: rawOdds.total,
    homeTeamOdds: rawOdds.homeTeamOdds ? { moneyLine: rawOdds.homeTeamOdds.moneyLine } : undefined,
    awayTeamOdds: rawOdds.awayTeamOdds ? { moneyLine: rawOdds.awayTeamOdds.moneyLine } : undefined
  };
}

async function loadNBAPreMatchSnapshotsForDate(espnDateStr: string): Promise<Record<string, ServerNBAPreMatchSnapItem>> {
  const snapKey = `nba_prematch_snap_v1_${espnDateStr}`;
  const mem = getCacheItem<Record<string, ServerNBAPreMatchSnapItem>>(snapKey);
  if (mem && mem.data && typeof mem.data === 'object') {
    return mem.data;
  }
  if (!hydratedNbaSnapDates.has(espnDateStr) && isSupabaseConfigured()) {
    hydratedNbaSnapDates.add(espnDateStr);
    try {
      const remote = await getSupabaseKvCache<Record<string, ServerNBAPreMatchSnapItem>>(snapKey);
      if (remote && remote.data && typeof remote.data === 'object') {
        setCacheItem(snapKey, remote.data);
        return remote.data;
      }
    } catch {
      // fallback to empty snapshot map
    }
  }
  return {};
}

async function mergeAndPersistNBAPreMatchSnapshots(espnDateStr: string, events: any[]): Promise<void> {
  if (!Array.isArray(events) || events.length === 0) return;
  const snapKey = `nba_prematch_snap_v1_${espnDateStr}`;
  const snapMap = { ...(await loadNBAPreMatchSnapshotsForDate(espnDateStr)) };
  let dirty = false;

  for (const ev of events) {
    const eventId = String(ev?.id || '');
    if (!eventId) continue;

    const state = String(ev?.status?.type?.state || '').toLowerCase();
    const comp = ev?.competitions?.[0];
    const homeComp = comp?.competitors?.find((c: any) => c.homeAway === 'home');
    const awayComp = comp?.competitors?.find((c: any) => c.homeAway === 'away');
    const homeRecord = String(homeComp?.records?.find((r: any) => r.type === 'total')?.summary || '');
    const awayRecord = String(awayComp?.records?.find((r: any) => r.type === 'total')?.summary || '');
    const rawOdds = comp?.odds?.[0];

    if (state === 'pre') {
      if (!snapMap[eventId]) {
        snapMap[eventId] = {
          eventId,
          capturedAt: Date.now(),
          homeRecord,
          awayRecord,
          odds: compactEspnOddsForSnapshot(rawOdds)
        };
        dirty = true;
      } else if (!snapMap[eventId].odds && rawOdds) {
        snapMap[eventId] = {
          ...snapMap[eventId],
          odds: compactEspnOddsForSnapshot(rawOdds)
        };
        dirty = true;
      }
    }

    if (snapMap[eventId]) {
      ev._preMatchSnapshot = snapMap[eventId];
    }
  }

  if (dirty) {
    setCacheItem(snapKey, snapMap);
    hydratedNbaSnapDates.add(espnDateStr);
    if (isSupabaseConfigured()) {
      setSupabaseKvCache(snapKey, snapMap).catch(() => {});
    }
  }
}

// 0.5 NBA Live & Scheduled Scoreboard endpoint (ESPN 100% gratuito)
app.get('/api/nba/scoreboard', dataRateLimitMiddleware, async (req, res) => {
  res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=120');
  const dateQuery = (req.query.date as string) || '';
  const force = req.query.force === 'true' && isValidAdminPin(extractAdminCredential(req), getAdminConfig());
  const todayColombia = getColombiaDateStr(0);
  const targetDate = dateQuery || todayColombia;

  const espnDateStr = targetDate.replace(/-/g, '');
  const cacheKey = `nba_sb_v3_${espnDateStr}`;
  const cached = getCacheItem<any[]>(cacheKey);

  const hasLiveNbaInCache =
    cached &&
    Array.isArray(cached.data) &&
    cached.data.some((ev: any) => String(ev?.status?.type?.state || '').toLowerCase() === 'in');
  const cacheTTL =
    targetDate === todayColombia
      ? hasLiveNbaInCache
        ? 25 * 1000
        : 3 * 60 * 1000
      : 24 * 60 * 60 * 1000;
  if (cached && !force && Date.now() - cached.timestamp < cacheTTL) {
    await mergeAndPersistNBAPreMatchSnapshots(espnDateStr, cached.data);
    return res.json({
      success: true,
      source: 'persistent_disk_cache',
      date: targetDate,
      events: cached.data
    });
  }

  try {
    const rawEvents = await runSingleFlight(cacheKey, async () => {
      const endpoints = [
        {
          url: `https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=${espnDateStr}`,
          league: 'NBA',
          country: 'Estados Unidos'
        },
        {
          url: `https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/scoreboard?dates=${espnDateStr}&limit=50`,
          league: 'NCAA Baloncesto',
          country: 'Estados Unidos'
        },
        {
          url: `https://site.api.espn.com/apis/site/v2/sports/basketball/wnba/scoreboard?dates=${espnDateStr}`,
          league: 'WNBA',
          country: 'Estados Unidos'
        },
        {
          url: `https://site.api.espn.com/apis/site/v2/sports/basketball/fiba/scoreboard?dates=${espnDateStr}`,
          league: 'FIBA Internacional',
          country: 'Mundial'
        },
        {
          url: `https://site.api.espn.com/apis/site/v2/sports/basketball/womens-college-basketball/scoreboard?dates=${espnDateStr}&limit=50`,
          league: 'NCAA Femenil',
          country: 'Estados Unidos'
        }
      ];

      const targetRefMs = new Date(`${targetDate}T12:00:00-05:00`).getTime();

      const responses = await Promise.allSettled(
        endpoints.map(async (ep) => {
          let evs: any[] = [];
          try {
            const apiRes = await fetchWithStrictTimeout(ep.url, {
              headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) FutbolStatsPro/3.0'
              },
              timeoutMs: 4500
            });
            if (apiRes.ok) {
              const data = await apiRes.json();
              const rawList = Array.isArray(data.events) ? data.events : [];
              evs = rawList.filter((ev: any) => {
                if (!ev?.date) return false;
                const evMs = new Date(ev.date).getTime();
                if (isNaN(evMs)) return false;
                return Math.abs(evMs - targetRefMs) <= 36 * 60 * 60 * 1000;
              });
            }
          } catch {
            // ignore network error on individual league
          }

          evs.forEach((ev: any) => {
            ev._sportstatsLeague = {
              name: ep.league,
              country: ep.country
            };
          });
          return evs;
        })
      );

      const allEvents: any[] = [];
      responses.forEach((r) => {
        if (r.status === 'fulfilled' && Array.isArray(r.value)) {
          allEvents.push(...r.value);
        }
      });

      if (allEvents.length === 0 && cached) {
        await mergeAndPersistNBAPreMatchSnapshots(espnDateStr, cached.data);
        return cached.data;
      }
      await mergeAndPersistNBAPreMatchSnapshots(espnDateStr, allEvents);
      setCacheItem(cacheKey, allEvents);
      return allEvents;
    });

    return res.json({
      success: true,
      source: 'espn_official_coalesced',
      date: targetDate,
      events: rawEvents
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    if (cached) {
      await mergeAndPersistNBAPreMatchSnapshots(espnDateStr, cached.data);
      return res.json({ success: true, source: 'fallback_disk_cache', date: targetDate, events: cached.data });
    }
    return res.json({ success: false, error: msg, events: [] });
  }
});

// 1. Secret Proxy Endpoint: GET /api/fixtures (Unificado a caché compartida, motor híbrido ESPN + Football-Data.org)
app.get('/api/fixtures', dataRateLimitMiddleware, async (req, res) => {
  res.setHeader('Cache-Control', 'public, s-maxage=120, stale-while-revalidate=300');
  const date = (req.query.date as string) || getColombiaDateStr(0);
  const sharedUpcoming = getCacheItem<any[]>(`upcoming_v8_${date}`);
  if (sharedUpcoming && Array.isArray(sharedUpcoming.data) && sharedUpcoming.data.length > 0) {
    return res.status(200).json({
      success: true,
      source: 'persistent_disk_cache',
      fixtures: sharedUpcoming.data
    });
  }

  try {
    const espnFallback = await fetchEspnSoccerFixtures(date, 'America/Bogota');
    return res.status(200).json({
      success: true,
      source: 'espn_official_coalesced',
      fixtures: espnFallback
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return res.status(200).json({
      success: false,
      error: message,
      fixtures: []
    });
  }
});

// 2. Status Check público mínimo + Real-Time Telemetry (SOLO ADMINISTRADOR)
app.get('/api/status', dataRateLimitMiddleware, (_req, res) => {
  return res.json({
    success: true,
    status: 'ok',
    serverReady: true,
    supabasePersistence: isSupabaseConfigured()
  });
});

app.get('/api/admin/telemetry', dataRateLimitMiddleware, async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  const pin = extractAdminCredential(req);
  const cfg = getAdminConfig();
  if (!isValidAdminPin(pin, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: 'No autorizado' });
  }
  clearAuthFailures(req);

  await hydrateTelemetryFromSupabaseIfNeeded();
  const hasFootballData = Boolean(getSecretKey('FOOTBALL_DATA_KEY'));
  const hasOddsApi = Boolean(getSecretKey('ODDS_API_KEY'));
  const hasBallDontLie = Boolean(getSecretKey('BALLDONTLIE_API_KEY'));
  const onlineUsers = getActiveOnlineUsersList();
  const totalRequests = serverCacheHits + serverCacheMisses;
  const cacheHitRatePct = totalRequests > 0 ? Math.round((serverCacheHits / totalRequests) * 1000) / 10 : 100;

  return res.json({
    success: true,
    status: 'ok',
    soccerEngine: 'ESPN + Football-Data.org',
    espnSoccer: true,
    footballData: hasFootballData,
    footballDataRequestsSinceBoot,
    footballDataCacheHits,
    footballDataLastSuccessAt,
    footballDataCacheTtlHours: 6,
    oddsApi: hasOddsApi,
    ballDontLie: hasBallDontLie,
    cachedEntriesCount: memoryCache.size,
    cacheTtlMinutes: 120,
    scheduleTTLHours: 6,
    onlineNowCount: onlineUsers.length,
    onlineUsers,
    peakOnlineUsers: Math.max(peakOnlineUsers, onlineUsers.length),
    peakOnlineAt,
    serverCacheHits,
    serverCacheMisses,
    cacheHitRatePct,
    espnPulseCallsCount,
    uptimeMinutes: Math.max(1, Math.round(process.uptime() / 60)),
    memoryMb: Math.round(process.memoryUsage().heapUsed / 1024 / 1024),
    serverBootTimeIso,
    bundleVersion: 'v3.0-official-soccer-hybrid-6h',
    isVercel: IS_VERCEL,
    supabasePersistence: isSupabaseConfigured(),
    serverReady: true
  });
});

// 2b-2. ESPN NBA Match Summary (Boxscore, Lesiones oficiales y PickCenter cuotas reales)
app.get('/api/nba/summary', dataRateLimitMiddleware, async (req, res) => {
  res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=180');
  const eventId = sanitizeText((req.query.eventId as string) || (req.query.id as string) || '', 32);
  if (!eventId) {
    return res.status(400).json({ success: false, error: 'Se requiere eventId de ESPN' });
  }

  const cacheKey = `nba_summary_${eventId}`;
  const cached = getCacheItem<any>(cacheKey);

  // Si el partido está guardado y es reciente (30s si está vivo, 5m si está programado)
  const isFinished = cached?.data?.header?.competitions?.[0]?.status?.type?.completed;
  const isLive = cached?.data?.header?.competitions?.[0]?.status?.type?.state === 'in';
  const ttl = isFinished ? 24 * 60 * 60 * 1000 : isLive ? 25 * 1000 : 5 * 60 * 1000;

  if (cached && Date.now() - cached.timestamp < ttl) {
    return res.json({ success: true, source: 'persistent_disk_cache', data: cached.data });
  }

  try {
    const summary = await runSingleFlight(cacheKey, async () => {
      const url = `https://site.api.espn.com/apis/site/v2/sports/basketball/nba/summary?event=${eventId}`;
      const apiRes = await fetchWithStrictTimeout(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) FutbolStatsPro/3.0'
        },
        timeoutMs: 4500
      });
      if (!apiRes.ok) {
        if (cached) return cached.data;
        return null;
      }
      const data = await apiRes.json();
      setCacheItem(cacheKey, data);
      return data;
    });

    if (!summary && cached) {
      return res.json({ success: true, source: 'fallback_disk_cache', data: cached.data });
    }

    return res.json({
      success: true,
      source: 'espn_official_summary',
      data: summary
    });
  } catch (err: unknown) {
    if (cached) return res.json({ success: true, source: 'fallback_disk_cache', data: cached.data });
    return res.json({ success: false, error: err instanceof Error ? err.message : String(err) });
  }
});

// 2b-3. ESPN NBA Official Team Rosters (Plantillas oficiales de los 30 equipos con dorsales y posiciones)
app.get('/api/nba/rosters', dataRateLimitMiddleware, async (req, res) => {
  res.setHeader('Cache-Control', 'public, s-maxage=86400, stale-while-revalidate=86400');
  const teamIdParam = sanitizeText((req.query.teamId as string) || (req.query.teamIds as string) || '', 64);
  if (!teamIdParam) {
    return res.status(400).json({ success: false, error: 'Se requiere teamId o teamIds' });
  }

  const teamIds = teamIdParam.split(',').map((id) => id.trim()).filter(Boolean);
  const results: Record<string, any> = {};

  try {
    await Promise.all(
      teamIds.map(async (tId) => {
        const cacheKey = `nba_roster_${tId}`;
        const cached = getCacheItem<any>(cacheKey);
        // Rosters cambian poco durante el día -> TTL de 2 horas
        if (cached && Date.now() - cached.timestamp < 2 * 60 * 60 * 1000) {
          results[tId] = cached.data;
          return;
        }

        try {
          const url = `https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/${tId}/roster`;
          const apiRes = await fetchWithStrictTimeout(url, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) FutbolStatsPro/3.0'
          },
          timeoutMs: 4500
        });
          if (apiRes.ok) {
            const data = await apiRes.json();
            setCacheItem(cacheKey, data);
            results[tId] = data;
          } else if (cached) {
            results[tId] = cached.data;
          }
        } catch {
          if (cached) results[tId] = cached.data;
        }
      })
    );

    return res.json({
      success: true,
      source: 'espn_official_rosters',
      rosters: results
    });
  } catch (err: unknown) {
    return res.json({ success: false, error: err instanceof Error ? err.message : String(err), rosters: {} });
  }
});

// 2b-4. BallDontLie API Proxy (Refuerzo opcional de estadísticas y jugadores NBA)
app.get('/api/nba/bdl/*', dataRateLimitMiddleware, async (req, res) => {
  const bdlKey = getSecretKey('BALLDONTLIE_API_KEY');
  const rawSubPath = String(req.params[0] || 'teams').replace(/^\/+|\/+$/g, '');
  if (!/^(teams|players|games|stats)(\/[a-zA-Z0-9_-]{1,32})?$/.test(rawSubPath) || rawSubPath.includes('..')) {
    return res.status(400).json({ success: false, error: 'Ruta de consulta NBA no permitida.' });
  }
  const subPath = rawSubPath;
  const queryStr = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';

  if (!bdlKey) {
    return res.json({
      success: false,
      hasKey: false,
      message: 'BALLDONTLIE_API_KEY no configurada. Usando base de datos interna y ESPN como refuerzo principal.'
    });
  }

  const cacheKey = `bdl_${subPath}_${queryStr}`;
  const cached = getCacheItem<any>(cacheKey);
  if (cached && Date.now() - cached.timestamp < 30 * 60 * 1000) {
    return res.json({ success: true, source: 'persistent_disk_cache', data: cached.data });
  }

  try {
    const targetUrl = `https://api.balldontlie.io/v1/${subPath}${queryStr}`;
    const apiRes = await fetch(targetUrl, {
      headers: {
        Authorization: bdlKey
      }
    });
    if (!apiRes.ok) {
      if (cached) return res.json({ success: true, source: 'fallback_disk_cache', data: cached.data });
      return res.status(apiRes.status).json({ success: false, error: 'Error consultando proveedor de datos NBA.' });
    }
    const data = await apiRes.json();
    setCacheItem(cacheKey, data);
    return res.json({ success: true, source: 'balldontlie_live', data });
  } catch {
    if (cached) return res.json({ success: true, source: 'fallback_disk_cache', data: cached.data });
    return res.status(500).json({ success: false, error: 'Error interno al consultar estadísticas NBA.' });
  }
});

// 2c. Football-Data.org
app.get('/api/standings', dataRateLimitMiddleware, async (req, res) => {
  res.setHeader('Cache-Control', 'public, s-maxage=21600, stale-while-revalidate=43200');
  const fdKey = getSecretKey('FOOTBALL_DATA_KEY');
  const league = sanitizeText((req.query.league as string) || 'PD', 10) || 'PD';
  const cacheKey = `standings_${league}`;
  const cached = getCacheItem<any>(cacheKey);

  if (cached && Date.now() - cached.timestamp < 2 * 60 * 60 * 1000) {
    return res.json({ success: true, source: 'persistent_disk_cache', standings: cached.data });
  }

  if (!fdKey) {
    return res.json({ success: false, message: 'No Football-Data key configured.', standings: cached?.data || [] });
  }

  try {
    const data = await runSingleFlight(cacheKey, async () => {
      const apiRes = await fetchWithStrictTimeout(`https://api.football-data.org/v4/competitions/${encodeURIComponent(league)}/standings`, {
        headers: {
          'X-Auth-Token': fdKey,
          'User-Agent': 'SportStatsPro/3.0 (Zero-Cost Analytics Engine)'
        },
        timeoutMs: 4500
      });
      if (!apiRes.ok) {
        if (cached) return cached.data;
        return [];
      }
      const fetched = await apiRes.json();
      setCacheItem(cacheKey, fetched);
      return fetched;
    });
    return res.json({ success: true, source: 'football_data_coalesced', standings: data });
  } catch {
    if (cached) return res.json({ success: true, source: 'fallback_disk_cache', standings: cached.data });
    return res.json({ success: false, error: 'Error al consultar clasificaciones', standings: [] });
  }
});

const LICENSES_FILE = IS_VERCEL ? path.resolve('/tmp', 'licenses_db.json') : path.resolve(__dirname, 'licenses_db.json');
const ADMIN_CONFIG_FILE = IS_VERCEL ? path.resolve('/tmp', 'admin_config.json') : path.resolve(__dirname, 'admin_config.json');
const BUNDLED_ADMIN_CONFIG_FILE = path.resolve(__dirname, 'admin_config.json');
const LICENSE_MASTER_SECRET =
  process.env.LICENSE_MASTER_SECRET ||
  (process.env.SUPABASE_SERVICE_ROLE_KEY
    ? crypto.createHash('sha256').update(`${process.env.SUPABASE_SERVICE_ROLE_KEY}::GMETRICS_LICENSE_V5`).digest('hex')
    : IS_VERCEL || process.env.NODE_ENV === 'production'
      ? crypto.randomBytes(32).toString('hex')
      : 'DEV_ONLY_LOCAL_LICENSE_HMAC_SALT');

interface AdminConfig {
  adminPin: string;
  adminWhatsApp: string;
  supportName: string;
  customLogoUrl?: string;
  colorTheme?: string;
  freeAccessMode?: boolean;
}

const MASTER_RECOVERY_CODE = process.env.ADMIN_MASTER_KEY || (!IS_VERCEL && process.env.NODE_ENV !== 'production' ? 'MASTER-2708' : '');
let memoryAdminConfig: AdminConfig | null = null;

function getAdminConfig(): AdminConfig {
  const defaultConfig: AdminConfig = {
    adminPin: '', // Desactivado: acceso admin exclusivo vía Google OAuth
    adminWhatsApp: process.env.ADMIN_WHATSAPP || '573213902708',
    supportName: 'Administrador G METRICS',
    customLogoUrl: '/custom-logo.png',
    colorTheme: 'cyan-emerald',
    freeAccessMode: process.env.FREE_ACCESS_MODE === 'false' ? false : true // Por defecto activo para acceso libre promocional
  };
  if (memoryAdminConfig) {
    return memoryAdminConfig;
  }
  try {
    if (fs.existsSync(ADMIN_CONFIG_FILE)) {
      const data = JSON.parse(fs.readFileSync(ADMIN_CONFIG_FILE, 'utf8'));
      const resolved: AdminConfig = { ...defaultConfig, ...data };
      memoryAdminConfig = resolved;
      return resolved;
    }
    if (fs.existsSync(BUNDLED_ADMIN_CONFIG_FILE)) {
      const data = JSON.parse(fs.readFileSync(BUNDLED_ADMIN_CONFIG_FILE, 'utf8'));
      const resolved: AdminConfig = { ...defaultConfig, ...data };
      memoryAdminConfig = resolved;
      return resolved;
    }
  } catch {
    // fallback
  }
  return defaultConfig;
}

function extractAdminCredential(req: express.Request, _bodyPinField?: unknown): string {
  const session = (req as any).userSession || extractSessionFromRequest(req);
  if (session && session.role === 'admin') {
    return '__VALID_ADMIN_JWT__';
  }
  const authHeader = req.headers['authorization'];
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    const verified = verifySessionJwt(token);
    if (verified && verified.role === 'admin') {
      return '__VALID_ADMIN_JWT__';
    }
  }
  return '';
}

function isValidAdminPin(pin: unknown, _cfg?: AdminConfig): boolean {
  return pin === '__VALID_ADMIN_JWT__';
}

app.post('/api/set-secret-key', async (req, res) => {
  if (checkAuthLockout(req, res)) return;

  const cfg = getAdminConfig();
  const cred = extractAdminCredential(req, req.body?.adminPin || req.body?.pin);
  if (!isValidAdminPin(cred, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: 'No autorizado para modificar claves de servidor' });
  }
  clearAuthFailures(req);

  const { key, footballDataKey, oddsApiKey, ballDontLieKey } = req.body || {};

  try {
    const envPath = path.resolve(process.cwd(), '.env');
    let envContent = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';

    if (footballDataKey && typeof footballDataKey === 'string' && footballDataKey.trim()) {
      const clean = sanitizeText(footballDataKey.trim(), 128);
      process.env.FOOTBALL_DATA_KEY = clean;
      if (envContent.includes('FOOTBALL_DATA_KEY=')) {
        envContent = envContent.replace(/FOOTBALL_DATA_KEY=.*/g, `FOOTBALL_DATA_KEY="${clean}"`);
      } else {
        envContent += `\nFOOTBALL_DATA_KEY="${clean}"\n`;
      }
    }

    if (oddsApiKey && typeof oddsApiKey === 'string' && oddsApiKey.trim()) {
      const clean = sanitizeText(oddsApiKey.trim(), 128);
      process.env.ODDS_API_KEY = clean;
      if (envContent.includes('ODDS_API_KEY=')) {
        envContent = envContent.replace(/ODDS_API_KEY=.*/g, `ODDS_API_KEY="${clean}"`);
      } else {
        envContent += `\nODDS_API_KEY="${clean}"\n`;
      }
    }

    if (ballDontLieKey && typeof ballDontLieKey === 'string' && ballDontLieKey.trim()) {
      const clean = sanitizeText(ballDontLieKey.trim(), 128);
      process.env.BALLDONTLIE_API_KEY = clean;
      if (envContent.includes('BALLDONTLIE_API_KEY=')) {
        envContent = envContent.replace(/BALLDONTLIE_API_KEY=.*/g, `BALLDONTLIE_API_KEY="${clean}"`);
      } else {
        envContent += `\nBALLDONTLIE_API_KEY="${clean}"\n`;
      }
    }

    fs.writeFileSync(envPath, envContent, 'utf8');

    return res.json({
      success: true,
      message: 'Claves configuradas en el servidor de forma 100% segura y privada.'
    });
  } catch {
    return res.status(500).json({ success: false, error: 'Error interno al guardar configuración' });
  }
});

function saveAdminConfig(cfg: AdminConfig): void {
  memoryAdminConfig = { ...cfg };
  try {
    fs.writeFileSync(ADMIN_CONFIG_FILE, JSON.stringify(cfg, null, 2), 'utf8');
  } catch (e) {
    console.error('Error saving admin config:', e);
  }
  if (isSupabaseConfigured()) {
    upsertSupabaseAdminConfig(cfg).catch((err) => console.warn('[Supabase Sync Config Error]:', err));
  }
}

interface ServerLicenseRecord {
  id: string;
  key: string;
  deviceId: string;
  clientNote?: string;
  clientName?: string;
  planType: string;
  planLabel: string;
  createdAt: number;
  expiresAt: number | null;
  lastActiveTimestamp?: number;
  deviceInfo?: string;
  revoked: boolean;
}

function getLicensesDb(): ServerLicenseRecord[] {
  try {
    if (fs.existsSync(LICENSES_FILE)) {
      return JSON.parse(fs.readFileSync(LICENSES_FILE, 'utf8'));
    }
  } catch {
    // fallback
  }
  return [];
}

function saveLicensesDb(list: ServerLicenseRecord[]): void {
  try {
    fs.writeFileSync(LICENSES_FILE, JSON.stringify(list, null, 2), 'utf8');
  } catch (e) {
    console.error('Error saving licenses db:', e);
  }
}

function serverGenerateToken(deviceId: string, planType: string, customExpiryMs?: number): { key: string; expiresAt: number | null; planLabel: string } {
  const cleanDev = deviceId.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().replace(/^DEV/, '');
  const nowMs = Date.now();
  let expiresAt: number | null = null;
  let planTag = '30D';
  let planLabel = 'Pase 30 Días';

  switch (planType) {
    case '24H':
      expiresAt = nowMs + 24 * 60 * 60 * 1000;
      planTag = '24H';
      planLabel = 'Prueba 24 Horas';
      break;
    case '7D':
      expiresAt = nowMs + 7 * 24 * 60 * 60 * 1000;
      planTag = '7D';
      planLabel = 'Pase Semanal (7 Días)';
      break;
    case '15D':
      expiresAt = nowMs + 15 * 24 * 60 * 60 * 1000;
      planTag = '15D';
      planLabel = 'Pase Quincenal (15 Días)';
      break;
    case '30D':
      expiresAt = nowMs + 30 * 24 * 60 * 60 * 1000;
      planTag = '30D';
      planLabel = 'Pase Mensual (30 Días)';
      break;
    case '90D':
      expiresAt = nowMs + 90 * 24 * 60 * 60 * 1000;
      planTag = '90D';
      planLabel = 'Pase Trimestral (90 Días)';
      break;
    case 'PERMANENT':
      expiresAt = null;
      planTag = 'VIP';
      planLabel = 'Pase Permanente Vitalicio';
      break;
    case 'CUSTOM':
      expiresAt = customExpiryMs || (nowMs + 30 * 24 * 60 * 60 * 1000);
      planTag = 'CUS';
      const days = Math.max(1, Math.round((expiresAt - nowMs) / (24 * 60 * 60 * 1000)));
      planLabel = `Pase Personalizado (${days} días)`;
      break;
  }

  const expSeconds = expiresAt === null ? 0 : Math.floor(expiresAt / 1000);
  const expHex = expSeconds.toString(16).toUpperCase().padStart(8, '0');

  const message = `${cleanDev}:${planTag}:${expHex}`;
  const fullHmac = crypto.createHmac('sha256', LICENSE_MASTER_SECRET).update(message).digest('hex');
  const sig8 = fullHmac.substring(0, 8).toUpperCase();

  const key = `FS-${planTag}-${cleanDev}-${expHex}-${sig8}`;
  return { key, expiresAt, planLabel };
}

app.get('/api/license/config', (req, res) => {
  const pin = extractAdminCredential(req);
  const cfg = getAdminConfig();
  const isAuthenticated = pin ? isValidAdminPin(pin, cfg) : false;

  return res.json({
    success: true,
    adminWhatsApp: cfg.adminWhatsApp,
    supportName: cfg.supportName,
    customLogoUrl: cfg.customLogoUrl,
    colorTheme: cfg.colorTheme || 'cyan-emerald',
    freeAccessMode: cfg.freeAccessMode !== undefined ? Boolean(cfg.freeAccessMode) : true,
    isAdminSession: isAuthenticated,
    requiresAuth: true
  });
});

app.post('/api/license/config', async (req, res) => {
  if (checkAuthLockout(req, res)) return;

  const { currentPin, newPin, adminWhatsApp, supportName, customLogoUrl, colorTheme, freeAccessMode } = req.body || {};
  const currentCfg = getAdminConfig();
  const cred = extractAdminCredential(req, currentPin);

  if (!isValidAdminPin(cred, currentCfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: 'Credenciales de administrador inválidas' });
  }
  clearAuthFailures(req);

  if (newPin && String(newPin).trim().length >= 4) {
    currentCfg.adminPin = sanitizeText(String(newPin).trim(), 32);
  }
  if (adminWhatsApp && typeof adminWhatsApp === 'string') {
    currentCfg.adminWhatsApp = sanitizePhone(adminWhatsApp);
  }
  if (supportName && typeof supportName === 'string') {
    currentCfg.supportName = sanitizeText(supportName, 60);
  }
  if (typeof customLogoUrl === 'string' || customLogoUrl === null) {
    currentCfg.customLogoUrl = customLogoUrl ? sanitizeText(customLogoUrl, 200) : undefined;
  }
  if (typeof colorTheme === 'string') {
    currentCfg.colorTheme = sanitizeText(colorTheme, 32);
  }
  if (typeof freeAccessMode === 'boolean') {
    currentCfg.freeAccessMode = freeAccessMode;
  }

  saveAdminConfig(currentCfg);
  return res.json({
    success: true,
    message: 'Configuración actualizada con éxito',
    config: {
      adminPin: currentCfg.adminPin,
      adminWhatsApp: currentCfg.adminWhatsApp,
      supportName: currentCfg.supportName,
      customLogoUrl: currentCfg.customLogoUrl,
      colorTheme: currentCfg.colorTheme,
      freeAccessMode: Boolean(currentCfg.freeAccessMode)
    }
  });
});

app.post('/api/license/generate', async (req, res) => {
  if (checkAuthLockout(req, res)) return;

  const { adminPin, deviceId, clientNote, planType = '30D', customExpiryMs } = req.body || {};
  const cfg = getAdminConfig();
  const cred = extractAdminCredential(req, adminPin);

  if (!isValidAdminPin(cred, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: 'PIN de administrador no válido' });
  }
  clearAuthFailures(req);

  if (!deviceId || typeof deviceId !== 'string' || deviceId.trim().length < 4) {
    return res.status(400).json({ success: false, error: 'Código de dispositivo no válido' });
  }

  const cleanNote = clientNote ? sanitizeText(String(clientNote), 80) : undefined;
  const { key, expiresAt, planLabel } = serverGenerateToken(deviceId.trim(), planType, customExpiryMs);
  const db = getLicensesDb();

  const record: ServerLicenseRecord = {
    id: `LIC-${Date.now().toString(36).toUpperCase()}`,
    key,
    deviceId: sanitizeText(deviceId.trim(), 32).toUpperCase(),
    clientNote: cleanNote,
    clientName: cleanNote,
    planType: sanitizeText(planType, 16),
    planLabel,
    createdAt: Date.now(),
    expiresAt,
    lastActiveTimestamp: Date.now(),
    revoked: false
  };

  const filtered = db.filter(item => item.key !== key);
  filtered.unshift(record);
  saveLicensesDb(filtered);

  if (isSupabaseConfigured()) {
    upsertSupabaseLicense(record).catch((err) => console.warn('[Supabase Sync License Error]:', err));
  }

  const formattedDate = expiresAt ? new Date(expiresAt).toLocaleDateString('es-ES', { day: '2-digit', month: 'short', year: 'numeric' }) : 'Permanente (Sin Vencimiento)';
  const whatsappReply = `🔥 *G METRICS - Acceso Autorizado*\n\nHola! Tu acceso al software *G METRICS* ha sido activado con éxito.\n📌 *Plan:* ${planLabel}\n⏳ *Vigencia:* ${formattedDate}\n🔑 *Tu Clave de Acceso:*\n${key}\n\n*Instrucciones:*\n1. Abre la aplicación.\n2. Pega tu clave de acceso en la casilla.\n3. Presiona "Ingresar a G METRICS". ¡Listo!`;

  return res.json({
    success: true,
    record,
    whatsappReply
  });
});

app.post('/api/license/heartbeat', (req, res) => {
  const { key, deviceId, username, clientName, deviceInfo } = req.body || {};
  if (!key && !deviceId && !username) {
    return res.json({ success: false, error: 'No se enviaron datos de identificación' });
  }

  const db = getLicensesDb();
  const cleanKey = key ? sanitizeText(String(key), 64).toUpperCase() : '';
  const cleanDev = deviceId ? sanitizeText(String(deviceId), 32).toUpperCase() : '';
  let rawIncomingUser = String(username || '');
  if (rawIncomingUser.startsWith('{') || rawIncomingUser.includes('"username"') || rawIncomingUser.includes('admin-owner')) {
    try {
      const parsed = JSON.parse(rawIncomingUser);
      rawIncomingUser = parsed.username || parsed.displayName || parsed.id || 'admin';
    } catch {
      const m = rawIncomingUser.match(/"username"\s*:\s*"([^"]+)"/) || rawIncomingUser.match(/"id"\s*:\s*"([^"]+)"/);
      if (m && m[1]) rawIncomingUser = m[1];
    }
  }
  const cleanUsername = rawIncomingUser ? sanitizeText(rawIncomingUser, 40).toLowerCase() : '';
  const cleanClientName = clientName ? sanitizeText(String(clientName), 60) : '';
  const cleanDevInfo = deviceInfo ? sanitizeText(String(deviceInfo), 80) : '';

  recordOnlinePresence({
    username: cleanUsername || cleanClientName || undefined,
    displayName: cleanClientName || cleanUsername || undefined,
    deviceId: cleanDev || undefined,
    deviceInfo: cleanDevInfo || undefined
  });

  // Persistir última conexión real en Supabase (throttle 15 min en RAM)
  const hbSession = extractSessionFromRequest(req);
  if (hbSession?.sub && hbSession.sub !== 'admin-owner') {
    touchUserLastActiveIfStale(hbSession.sub, null, Date.now(), hbSession.username || cleanUsername);
  } else if (cleanUsername && cleanUsername !== 'admin') {
    touchUserLastActiveIfStale('', null, Date.now(), cleanUsername);
  }

  const found = db.find(item => item.key === cleanKey || item.deviceId === cleanDev);

  if (found) {
    if (cleanKey && cleanDev && found.deviceId && !found.deviceId.includes('ALL')) {
      const normFoundDev = found.deviceId.replace(/[^A-Z0-9]/g, '').replace(/^DEV/, '');
      const normIncomingDev = cleanDev.replace(/[^A-Z0-9]/g, '').replace(/^DEV/, '');
      if (normFoundDev && normIncomingDev && normFoundDev !== normIncomingDev) {
        return res.json({
          success: false,
          revoked: true,
          deviceMismatch: true,
          error: 'Dispositivo no coincide con el titular de la licencia'
        });
      }
    }

    found.lastActiveTimestamp = Date.now();
    if (cleanClientName) {
      found.clientName = cleanClientName;
      if (!found.clientNote) found.clientNote = cleanClientName;
    }
    if (cleanDevInfo) {
      found.deviceInfo = cleanDevInfo;
    }
    saveLicensesDb(db);
    return res.json({
      success: true,
      revoked: found.revoked,
      expiresAt: found.expiresAt,
      isExpired: found.expiresAt ? found.expiresAt < Date.now() : false
    });
  }

  return res.json({ success: true, unregistered: true });
});

app.post('/api/license/validate', async (req, res) => {
  if (checkAuthLockout(req, res)) return;

  const { key, deviceId, clientName, deviceInfo } = req.body || {};
  if (!key || typeof key !== 'string') {
    return res.status(400).json({ isValid: false, error: 'Clave no proporcionada' });
  }

  const cfg = getAdminConfig();
  if (isValidAdminPin(key, cfg)) {
    clearAuthFailures(req);
    return res.json({
      isValid: true,
      isAdminUnlock: true,
      status: 'ACTIVE',
      message: 'Acceso de Administrador verificado',
      isPermanent: true,
      isExpired: false,
      expiryTimestamp: null,
      daysRemaining: null,
      planLabel: 'Pase Permanente Vitalicio'
    });
  }

  const db = getLicensesDb();
  const cleanKey = sanitizeText(key, 64).toUpperCase();
  const cleanDev = deviceId ? sanitizeText(String(deviceId), 32).toUpperCase() : '';

  let found = db.find(item => item.key === cleanKey);

  if (found) {
    found.lastActiveTimestamp = Date.now();
    if (clientName && typeof clientName === 'string' && clientName.trim()) {
      const cleanName = sanitizeText(clientName, 60);
      found.clientName = cleanName;
      if (!found.clientNote) found.clientNote = cleanName;
    }
    if (deviceInfo && typeof deviceInfo === 'string') {
      found.deviceInfo = sanitizeText(deviceInfo, 80);
    }
    saveLicensesDb(db);

    if (found.revoked) {
      return res.json({
        isValid: false,
        status: 'REVOKED',
        message: 'Esta licencia ha sido revocada o suspendida por el administrador.',
        isPermanent: false,
        isExpired: false,
        expiryTimestamp: found.expiresAt,
        daysRemaining: 0,
        planLabel: found.planLabel
      });
    }
  }

  const parts = cleanKey.split('-');
  if (parts.length !== 5 || parts[0] !== 'FS') {
    await recordAuthFailure(req);
    return res.json({
      isValid: false,
      status: 'MALFORMED',
      message: 'Formato de clave no válido.'
    });
  }

  const [, planTag, devClean, expHex, givenSig] = parts;
  const message = `${devClean}:${planTag}:${expHex}`;
  const expectedHmac = crypto.createHmac('sha256', LICENSE_MASTER_SECRET).update(message).digest('hex').substring(0, 8).toUpperCase();

  if (!timingSafeCompare(givenSig, expectedHmac)) {
    await recordAuthFailure(req);
    return res.json({
      isValid: false,
      status: 'INVALID_SIGNATURE',
      message: 'Firma criptográfica inválida. La clave no es auténtica.'
    });
  }

  if (deviceId) {
    const cleanCurrentDev = cleanDev.replace(/[^a-zA-Z0-9]/g, '').replace(/^DEV/, '');
    if (devClean !== 'ALL' && devClean !== cleanCurrentDev) {
      return res.json({
        isValid: false,
        status: 'INVALID_DEVICE',
        message: 'Esta clave fue emitida para otro dispositivo.'
      });
    }
  }

  clearAuthFailures(req);
  const expSeconds = parseInt(expHex, 16);
  const isPermanent = expSeconds === 0;
  const nowMs = Date.now();
  const expiryTimestamp = isPermanent ? null : expSeconds * 1000;
  const isExpired = !isPermanent && (expiryTimestamp! < nowMs);

  if (!found && !isExpired) {
    const cleanName = clientName ? sanitizeText(String(clientName), 60) : 'Cliente Registrado';
    const autoRecord: ServerLicenseRecord = {
      id: `LIC-${Date.now().toString(36).toUpperCase()}`,
      key: cleanKey,
      deviceId: cleanDev || `DEV-${devClean}`,
      clientNote: cleanName,
      clientName: cleanName,
      planType: planTag,
      planLabel: isPermanent ? 'Pase Permanente Vitalicio' : `Pase ${planTag}`,
      createdAt: Date.now(),
      expiresAt: expiryTimestamp,
      lastActiveTimestamp: Date.now(),
      deviceInfo: typeof deviceInfo === 'string' ? sanitizeText(deviceInfo, 80) : undefined,
      revoked: false
    };
    db.unshift(autoRecord);
    saveLicensesDb(db);
    found = autoRecord;
  }

  return res.json({
    isValid: !isExpired,
    status: isExpired ? 'EXPIRED' : 'ACTIVE',
    message: isExpired ? 'Licencia expirada' : 'Licencia activa',
    isPermanent,
    isExpired,
    expiryTimestamp,
    daysRemaining: expiryTimestamp ? Math.max(0, Math.ceil((expiryTimestamp - nowMs) / (24 * 60 * 60 * 1000))) : null,
    planLabel: found?.planLabel || 'Pase Activo',
    clientName: found?.clientName || found?.clientNote
  });
});

app.get('/api/license/list', async (req, res) => {
  if (checkAuthLockout(req, res)) return;

  const pin = extractAdminCredential(req);
  const cfg = getAdminConfig();

  if (!isValidAdminPin(pin, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: 'No autorizado' });
  }
  clearAuthFailures(req);

  const list = getLicensesDb();
  const nowMs = Date.now();

  const enriched = list.map(item => {
    const isOnline = item.lastActiveTimestamp ? (nowMs - item.lastActiveTimestamp) < (3 * 60 * 1000) : false;
    const daysRemaining = item.expiresAt ? Math.max(0, Math.ceil((item.expiresAt - nowMs) / (24 * 60 * 60 * 1000))) : null;
    const isExpired = item.expiresAt ? item.expiresAt < nowMs : false;

    return {
      ...item,
      isOnline,
      daysRemaining,
      isExpired
    };
  });

  return res.json({
    success: true,
    licenses: enriched,
    currentPin: cfg.adminPin
  });
});

app.post('/api/license/renew', async (req, res) => {
  if (checkAuthLockout(req, res)) return;

  const { adminPin, key, deviceId, addDays = 30 } = req.body || {};
  const cfg = getAdminConfig();
  const cred = extractAdminCredential(req, adminPin);

  if (!isValidAdminPin(cred, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: 'PIN de administrador no válido' });
  }
  clearAuthFailures(req);

  const db = getLicensesDb();
  const cleanKey = key ? sanitizeText(String(key), 64).toUpperCase() : '';
  const cleanDev = deviceId ? sanitizeText(String(deviceId), 32).toUpperCase() : '';

  const record = db.find(item => item.key === cleanKey || item.deviceId === cleanDev);

  if (!record) {
    return res.status(404).json({ success: false, error: 'No se encontró el registro de la licencia' });
  }

  const nowMs = Date.now();
  const daysToAddMs = Number(addDays) * 24 * 60 * 60 * 1000;

  if (!record.expiresAt || record.expiresAt < nowMs) {
    record.expiresAt = nowMs + daysToAddMs;
  } else {
    record.expiresAt += daysToAddMs;
  }

  record.revoked = false;
  record.planLabel = `Extensión +${addDays} Días`;
  saveLicensesDb(db);

  const formattedDate = new Date(record.expiresAt).toLocaleDateString('es-ES', { day: '2-digit', month: 'short', year: 'numeric' });

  return res.json({
    success: true,
    message: `Acceso renovado exitosamente por +${addDays} días (Nuevo vencimiento: ${formattedDate})`,
    record
  });
});

app.post('/api/license/recover', async (_req, res) => {
  return res.status(410).json({
    success: false,
    error: 'La recuperación por PIN o clave maestra ha sido eliminada por seguridad. Inicia sesión con tu cuenta de Google de administrador.'
  });
});

app.get('/api/admin/supabase-status', async (req, res) => {
  if (checkAuthLockout(req, res)) return;

  const pin = extractAdminCredential(req);
  const cfg = getAdminConfig();

  if (!isValidAdminPin(pin, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: 'No autorizado' });
  }
  clearAuthFailures(req);

  const isConfigured = isSupabaseConfigured();
  const rawUrl = process.env.SUPABASE_URL || '';
  const maskedUrl = rawUrl ? rawUrl.replace(/^https?:\/\//, '').split('.')[0] + '.supabase.co' : null;

  return res.json({
    success: true,
    configured: isConfigured,
    supabaseProject: maskedUrl,
    sqlSchema: SUPABASE_SQL_SCHEMA
  });
});

app.post('/api/license/revoke', async (req, res) => {
  if (checkAuthLockout(req, res)) return;

  const { adminPin, key, revoke = true } = req.body || {};
  const cfg = getAdminConfig();
  const cred = extractAdminCredential(req, adminPin);

  if (!isValidAdminPin(cred, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: 'No autorizado' });
  }
  clearAuthFailures(req);

  const db = getLicensesDb();
  let updated = false;
  const modified = db.map(item => {
    if (item.key === key) {
      item.revoked = !!revoke;
      updated = true;
    }
    return item;
  });

  if (updated) {
    saveLicensesDb(modified);
    if (isSupabaseConfigured()) {
      updateSupabaseLicenseStatus(key, !!revoke).catch((err) => console.warn('[Supabase Sync Revoke Error]:', err));
    }
  }

  return res.json({ success: true, message: revoke ? 'Licencia revocada' : 'Licencia reactivada', updated });
});

app.post('/api/admin/logo', async (req, res) => {
  if (checkAuthLockout(req, res)) return;

  const { adminPin, imageData, pwa512, pwa192, pwaMaskable } = req.body || {};
  const cfg = getAdminConfig();
  const cred = extractAdminCredential(req, adminPin);

  if (!isValidAdminPin(cred, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: 'PIN de administrador no válido' });
  }
  clearAuthFailures(req);

  if (!imageData || typeof imageData !== 'string' || !imageData.startsWith('data:image/')) {
    return res.status(400).json({ success: false, error: 'Formato de imagen inválido' });
  }

  const saveBase64File = (dataUrl: string, targetFile: string) => {
    const m = dataUrl.match(/^data:([A-Za-z-+/]+);base64,(.+)$/);
    if (m && m.length === 3) {
      const buf = Buffer.from(m[2], 'base64');
      fs.writeFileSync(path.resolve(__dirname, 'public', targetFile), buf);
    }
  };

  try {
    const matches = imageData.match(/^data:([A-Za-z-+/]+);base64,(.+)$/);
    if (!matches || matches.length !== 3) {
      return res.status(400).json({ success: false, error: 'Datos de imagen corruptos' });
    }

    const ext = matches[1].includes('jpeg') || matches[1].includes('jpg') ? 'jpg' : 'png';
    const filename = `custom-logo.${ext}`;
    saveBase64File(imageData, filename);

    saveBase64File(pwa512 || imageData, 'pwa-512x512.png');
    saveBase64File(pwa192 || imageData, 'pwa-192x192.png');
    saveBase64File(pwa192 || imageData, 'apple-touch-icon.png');
    saveBase64File(pwaMaskable || pwa512 || imageData, 'pwa-maskable-512x512.png');

    const logoUrl = `/${filename}?t=${Date.now()}`;

    cfg.customLogoUrl = logoUrl;
    saveAdminConfig(cfg);

    return res.json({ success: true, logoUrl, message: 'Logo e icono móvil de Chrome/iPhone actualizados con éxito' });
  } catch {
    return res.status(500).json({ success: false, error: 'Error al procesar y guardar la imagen' });
  }
});

app.delete('/api/admin/logo', async (req, res) => {
  if (checkAuthLockout(req, res)) return;

  const pin = extractAdminCredential(req, req.body?.adminPin);
  const cfg = getAdminConfig();

  if (!isValidAdminPin(pin, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: 'No autorizado' });
  }
  clearAuthFailures(req);

  try {
    cfg.customLogoUrl = undefined;
    saveAdminConfig(cfg);

    ['custom-logo.png', 'custom-logo.jpg'].forEach(f => {
      const p = path.resolve(__dirname, 'public', f);
      if (fs.existsSync(p)) {
        try { fs.unlinkSync(p); } catch { /* ignore */ }
      }
    });

    return res.json({ success: true, message: 'Logo restaurado al predeterminado' });
  } catch {
    return res.status(500).json({ success: false, error: 'Error al restaurar logo' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  if (checkAuthLockout(req, res)) return;

  try {
    const { username, pin, deviceId, deviceName } = req.body || {};
    const cfg = getAdminConfig();
    const isFreeMode = cfg.freeAccessMode !== undefined ? Boolean(cfg.freeAccessMode) : true;
    const result = await loginAppUser(username, pin, deviceId, deviceName, isFreeMode);
    if (!result.success && (result.code === 'INVALID_PIN' || result.code === 'USER_NOT_FOUND')) {
      await recordAuthFailure(req);
    } else if (result.success) {
      clearAuthFailures(req);
      if (result.sessionToken) {
        setSecureSessionCookie(res, result.sessionToken, req);
      }
      recordOnlinePresence({
        username: String(username || '').toLowerCase(),
        displayName: result.user?.displayName || String(username || ''),
        deviceId: String(deviceId || ''),
        deviceInfo: String(deviceName || '')
      });
    }
    return res.json(result);
  } catch {
    return res.status(500).json({ success: false, message: 'Error interno en inicio de sesión' });
  }
});

app.post('/api/auth/register-request', dataRateLimitMiddleware, async (req, res) => {
  try {
    const { username, pin, displayName, whatsapp, deviceId, deviceName } = req.body || {};
    const result = await registerAppUserRequest(username, pin, displayName, whatsapp, deviceId, deviceName);
    return res.json(result);
  } catch {
    return res.status(500).json({ success: false, message: 'Error al procesar solicitud' });
  }
});


app.get('/api/auth/session', async (req, res) => {
  const session = extractSessionFromRequest(req);
  if (!session) {
    return res.json({
      success: true,
      authenticated: false,
      isVip: false,
      user: null
    });
  }

  let latestExpiresAt = session.expiresAt;
  let latestRole = session.role;
  let latestUsername = session.username;
  let latestDisplayName: string | undefined = undefined;
  let isSuspended = false;
  let inactivePurged = false;
  const cfg = getAdminConfig();
  const isFreePromoActive = cfg.freeAccessMode !== undefined ? Boolean(cfg.freeAccessMode) : true;

  // Consulta autoritativa en vivo a Supabase si no es el admin propietario
  if (isSupabaseConfigured() && session.sub && session.sub !== 'admin-owner') {
    try {
      const client = getSupabaseClient();
      if (client) {
        const { data: dbUser } = await client
          .from('sportstats_users')
          .select('expires_at, role, status, username, display_name, last_active_at, created_at, plan_type')
          .eq('id', session.sub)
          .maybeSingle();

        if (!dbUser) {
          // La cuenta ya fue eliminada de la base de datos (por inactividad o por el admin)
          isSuspended = true;
        } else if (dbUser.status === 'suspended' || dbUser.status === 'deleted') {
          isSuspended = true;
        } else {
          const nowMs = Date.now();
          const graceEpochMs = await getInactivityGraceEpochMs();
          if (isUserInactiveExpired(dbUser, nowMs, graceEpochMs, isFreePromoActive)) {
            await purgeInactiveUserById(session.sub, dbUser.username || session.username);
            activeOnlineSessions.forEach((entry, key) => {
              if (
                (dbUser.username && entry.username.toLowerCase() === String(dbUser.username).toLowerCase()) ||
                (session.deviceId && entry.deviceId.toUpperCase() === session.deviceId.toUpperCase())
              ) {
                activeOnlineSessions.delete(key);
              }
            });
            inactivePurged = true;
          } else {
            latestExpiresAt = dbUser.expires_at ? Number(dbUser.expires_at) : null;
            latestRole = dbUser.role || session.role;
            if (dbUser.username) latestUsername = dbUser.username;
            if (dbUser.display_name) latestDisplayName = dbUser.display_name;
            // Actualizar última conexión en Supabase (máx. 1 escritura cada 6h por usuario)
            touchUserLastActiveIfStale(session.sub, dbUser.last_active_at, nowMs);
          }
        }
      }
    } catch (err) {
      console.warn('[Session Sync Warning]: Fallback a claims de JWT por error de BD:', err);
    }
  }

  if (inactivePurged || isSuspended) {
    clearSecureSessionCookie(res);
    return res.json({
      success: true,
      authenticated: false,
      isVip: false,
      user: null,
      code: inactivePurged ? 'INACTIVE_EXPIRED' : 'ACCOUNT_REMOVED',
      message: inactivePurged
        ? 'Tu cuenta fue eliminada automáticamente por más de 30 días sin conexión. Por favor regístrate nuevamente.'
        : 'Cuenta suspendida o eliminada'
    });
  }

  const isVip = Boolean(
    latestRole === 'admin' ||
    (latestExpiresAt !== null && latestExpiresAt !== undefined && Number(latestExpiresAt) > Date.now()) ||
    (isFreePromoActive && (session.authProvider === 'google' || latestRole === 'client'))
  );

  // Si los datos de suscripción cambiaron en Supabase, re-emitir la Cookie con el JWT actualizado
  if (latestExpiresAt !== session.expiresAt || latestRole !== session.role) {
    const refreshedJwt = createSessionJwt({
      userId: session.sub,
      username: latestUsername,
      role: latestRole,
      deviceId: session.deviceId,
      isVip,
      expiresAt: latestExpiresAt,
      ttlDays: 30
    });
    setSecureSessionCookie(res, refreshedJwt, req);
  }

  return res.json({
    success: true,
    authenticated: true,
    isVip,
    freeAccessMode: isFreePromoActive,
    user: {
      id: session.sub,
      username: latestUsername,
      displayName: latestDisplayName || latestUsername,
      role: latestRole,
      deviceId: session.deviceId,
      isVip,
      expiresAt: latestExpiresAt ?? null
    }
  });
});

app.post('/api/auth/logout', (_req, res) => {
  clearSecureSessionCookie(res);
  return res.json({ success: true, message: 'Sesión cerrada exitosamente.' });
});

app.get('/api/auth/config', (req, res) => {
  return res.json({
    success: true,
    supabaseUrl: process.env.SUPABASE_URL || null,
    supabaseAnonKey: process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || null
  });
});

app.post('/api/auth/google', async (req, res) => {
  try {
    const { email, displayName, deviceId, deviceName, fingerprint, accessToken, providerToken, customUsername, customPin } = req.body || {};
    const clientIp = getClientIp(req);
    const subnetHash = calculateSubnetHash(clientIp);
    const cfg = getAdminConfig();
    const isFreeMode = cfg.freeAccessMode !== undefined ? Boolean(cfg.freeAccessMode) : true;
    const result = await loginOrRegisterGoogleUser(
      email,
      displayName,
      deviceId,
      deviceName,
      fingerprint,
      accessToken,
      providerToken,
      subnetHash,
      isFreeMode,
      customUsername,
      customPin
    );
    if (result.success && result.user) {
      if (result.sessionToken) {
        setSecureSessionCookie(res, result.sessionToken, req);
      }
      recordOnlinePresence({
        username: String(result.user.username || result.user.email || '').toLowerCase(),
        displayName: result.user.displayName || String(result.user.email || ''),
        deviceId: String(deviceId || ''),
        deviceInfo: String(deviceName || '')
      });
    }
    return res.json(result);
  } catch {
    return res.status(500).json({ success: false, message: 'Error al procesar autenticación con Google' });
  }
});

app.post('/api/user/redeem-code', async (req, res) => {
  try {
    const session = (req as any).userSession || extractSessionFromRequest(req);
    if (!session || !session.username) {
      return res.status(401).json({ success: false, message: 'Debes iniciar sesión para canjear un código.' });
    }
    const { code, userIdentifier } = req.body || {};
    const targetUser = session.role === 'admin' && userIdentifier ? String(userIdentifier) : session.username;
    const result = await redeemActivationCode(code, targetUser);
    if (result.success && result.user) {
      const cleanDev = sanitizeText(String(result.user.boundDeviceId || req.headers['x-device-id'] || ''), 48).toUpperCase();
      const updatedJwt = createSessionJwt({
        userId: result.user.id || 'client',
        username: result.user.username || 'user',
        role: (result.user.role === 'admin' ? 'admin' : 'client') as 'admin' | 'client',
        deviceId: cleanDev,
        isVip: true,
        expiresAt: result.user.expiresAt,
        ttlDays: 30
      });
      setSecureSessionCookie(res, updatedJwt, req);
      result.sessionToken = updatedJwt;
    }
    return res.json(result);
  } catch {
    return res.status(500).json({ success: false, message: 'Error al canjear código' });
  }
});

app.post('/api/user/feedback-bonus', async (req, res) => {
  try {
    const session = (req as any).userSession || extractSessionFromRequest(req);
    if (!session || !session.username) {
      return res.status(401).json({ success: false, message: 'Debes iniciar sesión para reclamar el bono.' });
    }
    const result = await claimFeedbackBonus(session.username);
    return res.json(result);
  } catch {
    return res.status(500).json({ success: false, message: 'Error al aplicar bono de feedback' });
  }
});

app.post('/api/admin/codes/generate', async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  const pin = extractAdminCredential(req);
  const cfg = getAdminConfig();
  if (!isValidAdminPin(pin, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: 'No autorizado' });
  }
  clearAuthFailures(req);

  try {
    const { days = 30 } = req.body || {};
    const result = await adminGenerateActivationCode(Number(days) || 30);
    return res.json(result);
  } catch {
    return res.status(500).json({ success: false, error: 'Error al generar código de activación' });
  }
});

app.get('/api/admin/codes/list', async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  const pin = extractAdminCredential(req);
  const cfg = getAdminConfig();
  if (!isValidAdminPin(pin, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: 'No autorizado' });
  }
  clearAuthFailures(req);

  try {
    const codes = await adminListActivationCodes();
    return res.json({ success: true, codes });
  } catch {
    return res.status(500).json({ success: false, error: 'Error al listar códigos de activación' });
  }
});

app.get('/api/admin/users/list', async (req, res) => {
  if (checkAuthLockout(req, res)) return;

  const pin = extractAdminCredential(req);
  const cfg = getAdminConfig();

  if (!isValidAdminPin(pin, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: 'No autorizado' });
  }
  clearAuthFailures(req);

  try {
    const isFreeMode = cfg.freeAccessMode !== undefined ? Boolean(cfg.freeAccessMode) : true;
    // Barrido automático con throttle (máx. 1 vez cada 12h) para limpiar cuentas > 30 días sin conexión
    const sweep = await sweepInactiveAppUsers({ freeAccessMode: isFreeMode });
    if (sweep.purgedUsernames.length > 0) {
      const purgedSet = new Set(sweep.purgedUsernames);
      activeOnlineSessions.forEach((entry, key) => {
        if (purgedSet.has(entry.username.toLowerCase())) {
          activeOnlineSessions.delete(key);
        }
      });
    }

    const users = await adminListAppUsers();
    const onlineList = getActiveOnlineUsersList();
    const enrichedUsers = users.map((u) => {
      const uname = String(u.username || '').toLowerCase().trim();
      const devId = String(u.boundDeviceId || '').toUpperCase().trim();
      const onlineMatch = onlineList.find(
        (o) =>
          (uname && o.username.toLowerCase() === uname) ||
          (devId && o.deviceId.toUpperCase() === devId)
      );
      if (onlineMatch && (!u.lastActiveAt || onlineMatch.lastSeenAt > u.lastActiveAt)) {
        return {
          ...u,
          lastActiveAt: onlineMatch.lastSeenAt
        };
      }
      return u;
    });
    return res.json({ success: true, users: enrichedUsers });
  } catch {
    return res.status(500).json({ success: false, error: 'Error al consultar listado de usuarios' });
  }
});

app.post('/api/admin/users/reset-device', async (req, res) => {
  if (checkAuthLockout(req, res)) return;

  const { pin, userId, username } = req.body || {};
  const cfg = getAdminConfig();
  const cred = extractAdminCredential(req, pin);

  if (!isValidAdminPin(cred, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: 'No autorizado' });
  }
  clearAuthFailures(req);

  if (!userId && !username) {
    return res.status(400).json({ success: false, error: 'ID o nombre de usuario requerido' });
  }

  const ok = await adminResetAppUserDevice(
    sanitizeText(String(userId || ''), 64),
    username ? sanitizeText(String(username), 40) : undefined
  );
  return res.json({
    success: ok,
    message: ok
      ? 'Dispositivo desvinculado con éxito. El usuario ahora puede ingresar desde su nuevo equipo.'
      : 'No se pudo desvincular el dispositivo.'
  });
});

app.post('/api/admin/users/renew', async (req, res) => {
  if (checkAuthLockout(req, res)) return;

  const { pin, userId, username, addDays = 30, mode = 'SET' } = req.body || {};
  const cfg = getAdminConfig();
  const cred = extractAdminCredential(req, pin);

  if (!isValidAdminPin(cred, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: 'No autorizado' });
  }
  clearAuthFailures(req);

  if (!userId && !username) {
    return res.status(400).json({ success: false, error: 'ID o nombre de usuario requerido' });
  }

  const ok = await adminRenewAppUser(
    sanitizeText(String(userId || ''), 64),
    Number(addDays),
    username ? sanitizeText(String(username), 40) : undefined,
    mode === 'ADD' ? 'ADD' : 'SET'
  );
  return res.json({
    success: ok,
    message: ok
      ? mode === 'ADD'
        ? `Suscripción extendida +${addDays} días`
        : `Días del usuario fijados a ${addDays} días`
      : 'Error al actualizar días'
  });
});

app.post('/api/admin/users/toggle-status', async (req, res) => {
  if (checkAuthLockout(req, res)) return;

  const { pin, userId, username, status } = req.body || {};
  const cfg = getAdminConfig();
  const cred = extractAdminCredential(req, pin);

  if (!isValidAdminPin(cred, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: 'No autorizado' });
  }
  clearAuthFailures(req);

  const ok = await adminToggleAppUserStatus(
    sanitizeText(String(userId || ''), 64),
    status === 'suspended' ? 'suspended' : 'active',
    username ? sanitizeText(String(username), 40) : undefined
  );
  return res.json({ success: ok, message: ok ? 'Estado actualizado' : 'Error al cambiar estado' });
});

app.post('/api/admin/users/upsert', async (req, res) => {
  if (checkAuthLockout(req, res)) return;

  const { pin, user } = req.body || {};
  const cfg = getAdminConfig();
  const cred = extractAdminCredential(req, pin);

  if (!isValidAdminPin(cred, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: 'No autorizado' });
  }
  clearAuthFailures(req);

  const ok = await adminUpsertAppUser(user);
  return res.json({ success: ok, message: ok ? 'Usuario guardado' : 'Error al guardar usuario' });
});

app.post('/api/admin/users/delete', async (req, res) => {
  if (checkAuthLockout(req, res)) return;

  const { pin, userId, username } = req.body || {};
  const cfg = getAdminConfig();
  const cred = extractAdminCredential(req, pin);

  if (!isValidAdminPin(cred, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: 'No autorizado' });
  }
  clearAuthFailures(req);

  if (!userId && !username) {
    return res.status(400).json({ success: false, error: 'ID o nombre de usuario requerido' });
  }

  const cleanId = sanitizeText(String(userId || ''), 64);
  const cleanUser = username ? sanitizeText(String(username), 40).toLowerCase().trim() : undefined;

  const ok = await adminDeleteAppUser(cleanId, cleanUser);

  // Purgar cualquier sesión activa en memoria RAM para el usuario eliminado
  activeOnlineSessions.forEach((entry, key) => {
    if (
      (cleanUser && entry.username.toLowerCase() === cleanUser) ||
      (cleanId && (entry.username.toLowerCase() === cleanId.toLowerCase() || entry.deviceId.toUpperCase() === cleanId.toUpperCase()))
    ) {
      activeOnlineSessions.delete(key);
    }
  });

  return res.json({
    success: ok,
    message: ok ? 'Usuario eliminado permanentemente' : 'No se pudo eliminar el usuario'
  });
});

// Cron diario gratuito (Vercel Hobby) o disparo manual de Admin para purgar cuentas > 30 días sin conexión
app.get('/api/cron/cleanup-inactive-users', async (req, res) => {
  const cronSecret = (process.env.CRON_SECRET || '').trim();
  const authHeader = String(req.headers.authorization || '').trim();
  const isVercelCron = Boolean(cronSecret && authHeader === `Bearer ${cronSecret}`);
  const cfg = getAdminConfig();
  const adminCred = extractAdminCredential(req);
  const isAdminAuth = isValidAdminPin(adminCred, cfg);

  // En Vercel Hobby sin CRON_SECRET configurado, aceptar únicamente si trae el header x-vercel-cron
  const isVercelHeader = Boolean(process.env.VERCEL && req.headers['x-vercel-cron'] === '1' && !cronSecret);

  if (!isVercelCron && !isAdminAuth && !isVercelHeader) {
    return res.status(403).json({ success: false, error: 'No autorizado' });
  }

  try {
    const isFreeMode = cfg.freeAccessMode !== undefined ? Boolean(cfg.freeAccessMode) : true;
    const result = await sweepInactiveAppUsers({ force: true, freeAccessMode: isFreeMode });
    if (result.purgedUsernames.length > 0) {
      const purgedSet = new Set(result.purgedUsernames);
      activeOnlineSessions.forEach((entry, key) => {
        if (purgedSet.has(entry.username.toLowerCase())) {
          activeOnlineSessions.delete(key);
        }
      });
    }
    return res.json({
      success: true,
      purgedCount: result.purgedCount,
      graceEpochIso: new Date(result.graceEpochMs).toISOString(),
      skipped: Boolean(result.skipped)
    });
  } catch {
    return res.status(500).json({ success: false, error: 'Error al ejecutar limpieza de inactivos' });
  }
});

// ============================================================================
// REPORTE MENSUAL ULTRA-COMPACTO DE EFECTIVIDAD DE PARLAYS (AUTO-RESET MENSUAL)
// ============================================================================
const ADMIN_MONTHLY_PARLAYS_CACHE_KEY = '__admin_monthly_parlays_v2__';

interface CompactParlayLegAudit {
  m: string; // matchTitle
  p: string; // pick label
  h: boolean; // hit
}

interface CompactParlayAuditRecord {
  id: string;
  d: string; // YYYY-MM-DD
  t: string; // title
  l: 2 | 3; // legs count (2 or 3)
  o: number; // combinedEstimatedOdd
  f: number; // combinedFairMinOdd
  s: 'HIT' | 'MISS';
  legs: CompactParlayLegAudit[];
}

interface MonthlyParlayEffectivenessLedger {
  monthKey: string; // YYYY-MM
  updatedAt: number;
  records: CompactParlayAuditRecord[];
}

function getColombiaCurrentMonthKey(): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Bogota',
      year: 'numeric',
      month: '2-digit'
    }).formatToParts(new Date());
    const y = parts.find((p) => p.type === 'year')?.value || '2026';
    const m = parts.find((p) => p.type === 'month')?.value || '01';
    return `${y}-${m}`;
  } catch {
    return new Date().toISOString().slice(0, 7);
  }
}

async function loadAndPruneMonthlyParlayLedger(): Promise<MonthlyParlayEffectivenessLedger> {
  const currentMonth = getColombiaCurrentMonthKey();
  const now = Date.now();
  let ledger: MonthlyParlayEffectivenessLedger = {
    monthKey: currentMonth,
    updatedAt: now,
    records: []
  };

  const cached = getCacheItem<MonthlyParlayEffectivenessLedger>(ADMIN_MONTHLY_PARLAYS_CACHE_KEY);
  if (cached && cached.data && typeof cached.data === 'object') {
    ledger = cached.data;
  } else if (isSupabaseConfigured()) {
    const remote = await getSupabaseKvCache<MonthlyParlayEffectivenessLedger>(ADMIN_MONTHLY_PARLAYS_CACHE_KEY);
    if (remote && remote.data && typeof remote.data === 'object') {
      ledger = remote.data;
    }
  }

  // Auto-borrado mensual (igual que Eficiencia +EV): si cambió el mes, purgar registros del mes anterior
  if (ledger.monthKey !== currentMonth || !Array.isArray(ledger.records)) {
    ledger = {
      monthKey: currentMonth,
      updatedAt: now,
      records: []
    };
    setCacheItem(ADMIN_MONTHLY_PARLAYS_CACHE_KEY, ledger);
    if (isSupabaseConfigured()) {
      setSupabaseKvCache(ADMIN_MONTHLY_PARLAYS_CACHE_KEY, ledger).catch(() => {});
    }
  } else {
    // Filtrar solo registros válidos del mes en curso y limitar a 120 máx (~14 KB en BD)
    const cleanRecords = ledger.records
      .filter((r) => r && typeof r === 'object' && r.id && String(r.d || '').startsWith(currentMonth))
      .slice(0, 120);
    if (cleanRecords.length !== ledger.records.length) {
      ledger.records = cleanRecords;
      ledger.updatedAt = now;
      setCacheItem(ADMIN_MONTHLY_PARLAYS_CACHE_KEY, ledger);
    } else if (!cached) {
      setCacheItem(ADMIN_MONTHLY_PARLAYS_CACHE_KEY, ledger);
    }
  }

  return ledger;
}

app.get('/api/admin/parlays-beta', async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  const pin = extractAdminCredential(req);
  const cfg = getAdminConfig();
  if (!isValidAdminPin(pin, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: 'No autorizado' });
  }
  clearAuthFailures(req);

  try {
    const ledger = await loadAndPruneMonthlyParlayLedger();
    return res.json({ success: true, ledger });
  } catch {
    return res.status(500).json({ success: false, error: 'Error al consultar efectividad mensual de parlays' });
  }
});

app.post('/api/admin/parlays-beta', async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  const { pin, records, resetMonth } = req.body || {};
  const cfg = getAdminConfig();
  const cred = extractAdminCredential(req, pin);
  if (!isValidAdminPin(cred, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: 'No autorizado' });
  }
  clearAuthFailures(req);

  try {
    const currentMonth = getColombiaCurrentMonthKey();
    const now = Date.now();
    let ledger = await loadAndPruneMonthlyParlayLedger();

    if (resetMonth === true) {
      ledger = {
        monthKey: currentMonth,
        updatedAt: now,
        records: []
      };
    } else if (Array.isArray(records) && records.length > 0) {
      const map = new Map<string, CompactParlayAuditRecord>();
      for (const existing of ledger.records) {
        if (existing && existing.id) map.set(existing.id, existing);
      }
      for (const incoming of records) {
        if (!incoming || typeof incoming !== 'object' || !incoming.id) continue;
        const cleanDate = sanitizeText(String(incoming.d || ''), 10);
        if (!cleanDate.startsWith(currentMonth)) continue;
        const compactRec: CompactParlayAuditRecord = {
          id: sanitizeText(String(incoming.id), 90),
          d: cleanDate,
          t: sanitizeText(String(incoming.t || 'Parlay G METRICS'), 55),
          l: Number(incoming.l) === 3 ? 3 : 2,
          o: Number(Number(incoming.o || 1.6).toFixed(2)),
          f: Number(Number(incoming.f || 1.5).toFixed(2)),
          s: incoming.s === 'HIT' ? 'HIT' : 'MISS',
          legs: Array.isArray(incoming.legs)
            ? incoming.legs.slice(0, 3).map((leg: any) => ({
                m: sanitizeText(String(leg?.m || ''), 45),
                p: sanitizeText(String(leg?.p || ''), 45),
                h: Boolean(leg?.h)
              }))
            : []
        };
        map.set(compactRec.id, compactRec);
      }
      ledger = {
        monthKey: currentMonth,
        updatedAt: now,
        records: Array.from(map.values())
          .sort((a, b) => b.d.localeCompare(a.d))
          .slice(0, 120)
      };
    }

    setCacheItem(ADMIN_MONTHLY_PARLAYS_CACHE_KEY, ledger);
    if (isSupabaseConfigured()) {
      await setSupabaseKvCache(ADMIN_MONTHLY_PARLAYS_CACHE_KEY, ledger);
    }

    return res.json({ success: true, ledger });
  } catch {
    return res.status(500).json({ success: false, error: 'Error al actualizar efectividad mensual de parlays' });
  }
});

// ============================================================================
// SISTEMA DE PARLAYS INTELIGENTES G METRICS (TRACKING, EVALUACIÓN & MÉTRICAS)
// ============================================================================

const SMART_PARLAYS_STORAGE_KEY = '__gmetrics_smart_parlays_v3__';

interface SmartParlaysStore {
  updatedAt: number;
  slips: SmartParlaySlip[];
}

let smartParlaysLastRemoteSync = 0;

async function loadSmartParlaysStore(forceRemote = false): Promise<SmartParlaysStore> {
  let loadedStore: SmartParlaysStore | null = null;
  const cached = getCacheItem<SmartParlaysStore>(SMART_PARLAYS_STORAGE_KEY);
  if (cached && cached.data && Array.isArray(cached.data.slips)) {
    loadedStore = cached.data;
  }

  // Sincronización con Supabase (máx. 1 lectura / 30s por instancia, o forzada al generar) para evitar
  // que una instancia serverless con memoria vieja sirva boletos obsoletos.
  const needsRemote =
    isSupabaseConfigured() && (!loadedStore || forceRemote || Date.now() - smartParlaysLastRemoteSync > 30000);
  if (needsRemote) {
    try {
      const remote = await getSupabaseKvCache<SmartParlaysStore>(SMART_PARLAYS_STORAGE_KEY);
      smartParlaysLastRemoteSync = Date.now();
      if (remote && remote.data && Array.isArray(remote.data.slips)) {
        if (!loadedStore || Number(remote.data.updatedAt || 0) >= Number(loadedStore.updatedAt || 0)) {
          loadedStore = remote.data;
        }
      }
    } catch {
      // fallback to memory
    }
  }

  if (loadedStore) {
    // FILTRADO ESTRICTO ANTI-MOCK: Remover boletos semillas hardcodeados (conservar pendientes de versiones previas)
    const cleanSlips = loadedStore.slips.filter(
      (s) =>
        s &&
        s.id &&
        !s.id.includes('seed') &&
        !s.id.includes('_seed_') &&
        !s.legs?.some((l: any) => String(l.fixtureId || '').startsWith('seed_'))
    );
    if (cleanSlips.length !== loadedStore.slips.length) {
      loadedStore.slips = cleanSlips;
      loadedStore.updatedAt = Date.now();
      setCacheItem(SMART_PARLAYS_STORAGE_KEY, loadedStore);
      if (isSupabaseConfigured()) {
        setSupabaseKvCache(SMART_PARLAYS_STORAGE_KEY, loadedStore).catch(() => {});
      }
    } else {
      setCacheItem(SMART_PARLAYS_STORAGE_KEY, loadedStore);
    }
    return loadedStore;
  }

  // Base inicial LIMPIA con 0 datos falsos o pre-cargados
  const initialStore: SmartParlaysStore = {
    updatedAt: Date.now(),
    slips: []
  };

  setCacheItem(SMART_PARLAYS_STORAGE_KEY, initialStore);
  if (isSupabaseConfigured()) {
    setSupabaseKvCache(SMART_PARLAYS_STORAGE_KEY, initialStore).catch(() => {});
  }
  return initialStore;
}

async function saveSmartParlaysStore(store: SmartParlaysStore): Promise<void> {
  store.updatedAt = Date.now();
  setCacheItem(SMART_PARLAYS_STORAGE_KEY, store);
  if (isSupabaseConfigured()) {
    try {
      await setSupabaseKvCache(SMART_PARLAYS_STORAGE_KEY, store);
    } catch {
      // non-fatal
    }
  }
}

function normalizeSoccerItemToFinished(f: any): NormalizedFinishedMatch | null {
  if (!f) return null;
  const id = String(f?.espnEventId || f?.fixture?.id || '');
  if (!id) return null;
  const hName = String(f?.teams?.home?.name || '');
  const aName = String(f?.teams?.away?.name || '');
  if (!hName || !aName) return null;

  const hGoals = Number(f?.goals?.home ?? f?.currentScore?.home ?? 0);
  const aGoals = Number(f?.goals?.away ?? f?.currentScore?.away ?? 0);
  const hs = f?.liveStats?.home;
  const as = f?.liveStats?.away;
  const totalCorners = hs && as ? Number(hs.corners || 0) + Number(as.corners || 0) : null;
  const totalYellows = hs && as ? Number(hs.yellowCards || 0) + Number(as.yellowCards || 0) : null;
  const totalReds = hs && as ? Number(hs.redCards || 0) + Number(as.redCards || 0) : null;
  const totalShots = hs && as ? Number(hs.shots || 0) + Number(as.shots || 0) : 0;
  const hasStatsTelemetry = Boolean(
    hs && as && (totalCorners! > 0 || (totalYellows || 0) + (totalReds || 0) > 0 || totalShots > 0)
  );

  const events = Array.isArray(f?.liveEvents) ? f.liveEvents : Array.isArray(f?.events) ? f.events : [];
  const goalEvents = events.filter((e: any) => e?.type === 'GOAL');
  const totGoals = hGoals + aGoals;
  let firstHalfGoals: number | null = null;
  let secondHalfGoals: number | null = null;
  let hasEventsTelemetry = false;
  if (totGoals === 0) {
    firstHalfGoals = 0;
    secondHalfGoals = 0;
    hasEventsTelemetry = true;
  } else if (goalEvents.length > 0) {
    firstHalfGoals = goalEvents.filter((e: any) => Number(e.minute || 0) <= 45).length;
    secondHalfGoals = goalEvents.filter((e: any) => Number(e.minute || 0) > 45).length;
    hasEventsTelemetry = true;
  }

  const rawTs = f?.fixture?.timestamp ? Number(f.fixture.timestamp) * 1000 : Date.parse(String(f?.fixture?.date || ''));
  const finishedAtMs = isFinite(rawTs) && rawTs > 0 ? rawTs + 115 * 60_000 : undefined;
  const dateStr = f?.fixture?.date ? String(f.fixture.date).slice(0, 10) : undefined;

  return {
    id,
    espnEventId: String(f?.espnEventId || id),
    sport: 'SOCCER',
    homeName: hName,
    awayName: aName,
    homeScore: hGoals,
    awayScore: aGoals,
    corners: totalCorners,
    yellowCards: totalYellows,
    redCards: totalReds,
    hasStatsTelemetry,
    firstHalfGoals,
    secondHalfGoals,
    hasEventsTelemetry,
    finishedAtMs,
    dateStr
  };
}

function normalizeBasketballEventToFinished(bev: any): NormalizedFinishedMatch | null {
  if (!bev) return null;
  const state = String(bev?.status?.type?.state || '').toLowerCase();
  const desc = String(bev?.status?.type?.description || '').toLowerCase();
  if (state !== 'post' && bev?.status?.type?.completed !== true && !desc.includes('final')) {
    return null;
  }
  const comp = bev?.competitions?.[0];
  const competitors = Array.isArray(comp?.competitors) ? comp.competitors : [];
  const homeComp = competitors.find((c: any) => c.homeAway === 'home') || competitors[0];
  const awayComp = competitors.find((c: any) => c.homeAway === 'away') || competitors[1];
  const homeName = String(homeComp?.team?.displayName || homeComp?.team?.name || '');
  const awayName = String(awayComp?.team?.displayName || awayComp?.team?.name || '');
  if (!homeName || !awayName) return null;
  const hp = parseInt(String(homeComp?.score ?? ''), 10);
  const ap = parseInt(String(awayComp?.score ?? ''), 10);
  if (isNaN(hp) || isNaN(ap) || hp + ap < 70) return null;

  const rawTs = Date.parse(String(bev?.date || ''));
  const finishedAtMs = isFinite(rawTs) && rawTs > 0 ? rawTs + 135 * 60_000 : undefined;

  return {
    id: String(bev.id || ''),
    espnEventId: String(bev.id || ''),
    sport: 'NBA',
    homeName,
    awayName,
    homeScore: hp,
    awayScore: ap,
    corners: null,
    yellowCards: null,
    redCards: null,
    hasStatsTelemetry: false,
    firstHalfGoals: null,
    secondHalfGoals: null,
    hasEventsTelemetry: false,
    finishedAtMs,
    dateStr: bev?._auditDateStr || (bev?.date ? String(bev.date).slice(0, 10) : undefined)
  };
}

async function fetchFinishedMatchesForDates(
  dates: string[],
  includeExtraBasketball: boolean,
  pendingTelemetryTargets: Array<{ fixtureId?: string; espnEventId?: string; matchName: string }>
): Promise<NormalizedFinishedMatch[]> {
  const uniqueDates = Array.from(new Set(dates.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)))).slice(0, 6);
  if (uniqueDates.length === 0) return [];

  const pool: NormalizedFinishedMatch[] = [];
  const soccerNeedEnrich: Array<{ item: any; norm: NormalizedFinishedMatch }> = [];
  const SETTLE_TTL = 10 * 60 * 1000;

  for (const dStr of uniqueDates) {
    const espnDate = dStr.replace(/-/g, '');

    // 1. Fútbol (reutiliza caché por fecha, costo $0)
    const sCacheKey = `settlement_soccer_v1_${espnDate}`;
    let sEventsRaw = getCacheItem<any[]>(sCacheKey);
    if (!sEventsRaw || Date.now() - sEventsRaw.timestamp > SETTLE_TTL) {
      try {
        const fetched = await runSingleFlight(sCacheKey, async () => {
          const sbRes = await fetchWithStrictTimeout(
            `https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard?dates=${espnDate}&limit=300`,
            { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) FutbolStatsPro/3.0' }, timeoutMs: 5000 }
          );
          if (!sbRes.ok) return [];
          const sbData = await sbRes.json();
          const evs = Array.isArray(sbData?.events) ? sbData.events : [];
          const out: any[] = [];
          for (const ev of evs) {
            const st = String(ev?.status?.type?.state || '').toLowerCase();
            if (wasNotPlayed(ev) || (st !== 'post' && ev?.status?.type?.completed !== true)) continue;
            const comp = ev?.competitions?.[0];
            if (!comp) continue;
            const competitors = Array.isArray(comp.competitors) ? comp.competitors : [];
            const homeComp = competitors.find((c: any) => c.homeAway === 'home') || competitors[0];
            const awayComp = competitors.find((c: any) => c.homeAway === 'away') || competitors[1];
            if (!homeComp || !awayComp) continue;
            const hName = String(homeComp?.team?.displayName || homeComp?.team?.name || 'Local');
            const aName = String(awayComp?.team?.displayName || awayComp?.team?.name || 'Visitante');
            const tel = extractEspnScoreboardTelemetry(ev, comp, homeComp, awayComp, hName, aName, 90, true);
            out.push({
              espnEventId: String(ev.id || ''),
              liveStats: tel.liveStats,
              liveEvents: tel.liveEvents,
              fixture: { id: parseInt(String(ev.id || '0'), 10) || 0, date: ev.date, timestamp: Math.floor(new Date(ev.date).getTime() / 1000) },
              teams: { home: { name: hName }, away: { name: aName } },
              goals: { home: parseInt(String(homeComp?.score || '0'), 10) || 0, away: parseInt(String(awayComp?.score || '0'), 10) || 0 }
            });
          }
          return out;
        });
        if (fetched.length > 0) setCacheItem(sCacheKey, fetched);
        sEventsRaw = { timestamp: Date.now(), data: fetched };
      } catch {
        sEventsRaw = { timestamp: Date.now(), data: [] };
      }
    }

    for (const rawItem of sEventsRaw.data || []) {
      const norm = normalizeSoccerItemToFinished(rawItem);
      if (norm) {
        pool.push(norm);
        if ((!norm.hasStatsTelemetry || !norm.hasEventsTelemetry) && pendingTelemetryTargets.length > 0) {
          const hitTarget = findMatchingFinishedMatch(
            { fixtureId: norm.id, espnEventId: norm.espnEventId, matchName: `${norm.homeName} vs ${norm.awayName}`, sport: 'SOCCER' },
            [norm]
          );
          if (hitTarget && pendingTelemetryTargets.some((t) => findMatchingFinishedMatch({ ...t, sport: 'SOCCER' }, [norm]))) {
            soccerNeedEnrich.push({ item: rawItem, norm });
          }
        }
      }
    }

    // 2. Baloncesto (NBA siempre + NCAA/WNBA/FIBA solo si hay pendientes de esas ligas)
    const bCacheKey = `settlement_bball_v1_${espnDate}_${includeExtraBasketball ? 'all' : 'nba'}`;
    let bEventsRaw = getCacheItem<any[]>(bCacheKey);
    if (!bEventsRaw || Date.now() - bEventsRaw.timestamp > SETTLE_TTL) {
      const urls = [
        `https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=${espnDate}`,
        ...(includeExtraBasketball
          ? [
              `https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/scoreboard?dates=${espnDate}&limit=60`,
              `https://site.api.espn.com/apis/site/v2/sports/basketball/womens-college-basketball/scoreboard?dates=${espnDate}&limit=60`,
              `https://site.api.espn.com/apis/site/v2/sports/basketball/wnba/scoreboard?dates=${espnDate}`,
              `https://site.api.espn.com/apis/site/v2/sports/basketball/fiba/scoreboard?dates=${espnDate}`
            ]
          : [])
      ];
      try {
        const fetchedB = await runSingleFlight(bCacheKey, async () => {
          const collected: any[] = [];
          const resps = await Promise.allSettled(
            urls.map((u) =>
              fetchWithStrictTimeout(u, {
                headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) BasketStats/2.0' },
                timeoutMs: 4500
              }).then((r) => (r.ok ? r.json() : null))
            )
          );
          for (const r of resps) {
            if (r.status === 'fulfilled' && Array.isArray(r.value?.events)) {
              for (const ev of r.value.events) {
                ev._auditDateStr = dStr;
                collected.push(ev);
              }
            }
          }
          return collected;
        });
        if (fetchedB.length > 0) setCacheItem(bCacheKey, fetchedB);
        bEventsRaw = { timestamp: Date.now(), data: fetchedB };
      } catch {
        bEventsRaw = { timestamp: Date.now(), data: [] };
      }
    }

    for (const bev of bEventsRaw.data || []) {
      const norm = normalizeBasketballEventToFinished(bev);
      if (norm) pool.push(norm);
    }
  }

  // Enriquecer únicamente los partidos con pendientes de córners/tarjetas/mitades (máx 15 por ejecución)
  if (soccerNeedEnrich.length > 0) {
    await Promise.allSettled(
      soccerNeedEnrich.slice(0, 15).map(async ({ item }) => {
        try {
          const enriched = await fetchEspnMatchSummaryTelemetry(
            item.espnEventId,
            item.teams.home.name,
            item.teams.away.name,
            90,
            true,
            { liveStats: item.liveStats, liveEvents: item.liveEvents || [] }
          );
          if (enriched?.liveStats) {
            item.liveStats = enriched.liveStats;
            item.liveEvents = enriched.liveEvents;
            const refreshed = normalizeSoccerItemToFinished(item);
            if (refreshed) {
              const idx = pool.findIndex((p) => p.sport === 'SOCCER' && p.espnEventId === refreshed.espnEventId);
              if (idx >= 0) pool[idx] = refreshed;
            }
          }
        } catch {
          // ignore
        }
      })
    );
  }

  return pool;
}

let lastParlaySinglesSettleAt = 0;
let lastParlaySinglesPurgeAt = 0;

async function auditPendingParlaysAndSingles(
  extraFixtures: any[] = [],
  extraNBAEvents: any[] = [],
  forceCheck = false
): Promise<void> {
  if (!isSupabaseConfigured()) return;
  const now = Date.now();
  const isFullScan = extraFixtures.length === 0 && extraNBAEvents.length === 0;
  const cooldown = forceCheck ? 45_000 : 3 * 60_000;
  if (isFullScan && now - lastParlaySinglesSettleAt < cooldown) {
    return;
  }
  if (isFullScan) {
    lastParlaySinglesSettleAt = now;
  }

  try {
    const [{ slips }, { singles }] = await Promise.all([loadParlayHistory(35), loadSinglesHistory(35)]);
    const recentLegCutoff = getColombiaDateStr(-7);
    const pendingSlips = slips.filter(
      (s) =>
        s.status === 'PENDING' ||
        (s.date >= recentLegCutoff && (s.legs || []).some((l) => !l.legStatus || l.legStatus === 'PENDING'))
    );
    const pendingSingles = singles.filter((s) => !s.status || s.status === 'PENDING');

    if (pendingSlips.length === 0 && pendingSingles.length === 0) {
      if (now - lastParlaySinglesPurgeAt > 3600_000) {
        lastParlaySinglesPurgeAt = now;
        purgeOldParlaysAndSingles(35).catch(() => {});
      }
      return;
    }

    const pool: NormalizedFinishedMatch[] = [];
    for (const f of extraFixtures || []) {
      const n = normalizeSoccerItemToFinished(f);
      if (n) pool.push(n);
    }
    for (const bev of extraNBAEvents || []) {
      const n = normalizeBasketballEventToFinished(bev);
      if (n) pool.push(n);
    }

    const neededDates = new Set<string>();
    const pendingTelemetryTargets: Array<{ fixtureId?: string; espnEventId?: string; matchName: string }> = [];
    let includeExtraBasketball = false;

    const addDateWithNextDay = (dStr?: string) => {
      if (!dStr) return;
      neededDates.add(dStr);
      const ms = Date.parse(`${dStr}T12:00:00Z`);
      if (Number.isFinite(ms)) {
        neededDates.add(new Date(ms + 86_400_000).toISOString().slice(0, 10));
      }
    };

    for (const s of pendingSlips) {
      if (s.date) neededDates.add(s.date);
      for (const l of s.legs || []) {
        const cat = String(l.category || '');
        if (cat === 'TOTAL_CORNERS_MATCH' || cat === 'TOTAL_CARDS' || cat === 'HALF_WITH_MOST_GOALS') {
          pendingTelemetryTargets.push({ fixtureId: l.fixtureId, espnEventId: l.espnEventId, matchName: l.matchName });
        }
        const isBball = l.sport === 'NBA' || String(l.fixtureId || '').startsWith('nba-espn-') || cat.startsWith('NBA_');
        if (isBball) {
          addDateWithNextDay(s.date);
          if ((l.leagueName || '').trim().toLowerCase() !== 'nba') {
            includeExtraBasketball = true;
          }
        }
      }
    }
    for (const sg of pendingSingles) {
      if (sg.matchDate) neededDates.add(sg.matchDate);
      if (sg.marketKey?.startsWith('CORNERS_')) {
        pendingTelemetryTargets.push({ fixtureId: sg.fixtureId, espnEventId: sg.espnEventId, matchName: sg.matchTitle });
      }
      if (sg.sport === 'NBA') {
        addDateWithNextDay(sg.matchDate);
        if ((sg.leagueName || '').trim().toLowerCase() !== 'nba') {
          includeExtraBasketball = true;
        }
      }
    }

    if (extraFixtures.length === 0 && extraNBAEvents.length === 0) {
      const fetchedPool = await fetchFinishedMatchesForDates(
        Array.from(neededDates).sort((a, b) => b.localeCompare(a)),
        includeExtraBasketball,
        pendingTelemetryTargets
      );
      pool.push(...fetchedPool);
    }

    if (pool.length > 0) {
      const modifiedSlips: SmartParlaySlip[] = [];
      for (const slip of pendingSlips) {
        const { slip: updated, changed } = recomputeParlaySlipSettlement(slip, pool, now);
        if (changed) modifiedSlips.push(updated);
      }
      if (modifiedSlips.length > 0) {
        await upsertParlayHistory(modifiedSlips);
      }

      const singleUpdates: Array<{ id: string; status: 'WON' | 'LOST' | 'VOID'; actualResult: string; settledAt: number }> = [];
      for (const sg of pendingSingles) {
        const matched = findMatchingFinishedMatch(
          {
            fixtureId: sg.fixtureId,
            espnEventId: sg.espnEventId,
            matchName: sg.matchTitle,
            homeTeamName: sg.homeTeamName,
            awayTeamName: sg.awayTeamName,
            sport: sg.sport
          },
          pool
        );
        if (!matched) continue;
        const res = evaluatePickAgainstFinishedMatch(
          {
            marketKey: sg.marketKey,
            label: sg.selectionLabel,
            sport: sg.sport,
            matchDate: sg.matchDate,
            homeTeamName: sg.homeTeamName,
            awayTeamName: sg.awayTeamName
          },
          matched,
          now
        );
        if (res.status !== 'PENDING') {
          singleUpdates.push({ id: sg.id, status: res.status, actualResult: res.actualResult, settledAt: now });
        }
      }
      if (singleUpdates.length > 0) {
        await updateSinglesSettlement(singleUpdates);
      }
    }

    if (now - lastParlaySinglesPurgeAt > 3600_000) {
      lastParlaySinglesPurgeAt = now;
      purgeOldParlaysAndSingles(35).catch(() => {});
    }
  } catch (err) {
    console.warn('[Settlement] Error auditando parlays/sencillas:', err);
  }
}

// Auto-sellado diario de Parlays y Singles en servidor (idempotente, costo $0, sin depender de abrir el panel Admin)
let lastAutoSealDate = '';
let autoSealInFlight: Promise<{ parlaysSealed: number; singlesSealed: number; skipped: boolean }> | null = null;

async function autoSealDailyParlaysAndSingles(
  preloadedRawSoccer?: any[]
): Promise<{ parlaysSealed: number; singlesSealed: number; skipped: boolean }> {
  if (!isSupabaseConfigured()) return { parlaysSealed: 0, singlesSealed: 0, skipped: true };
  const todayStr = getColombiaDateStr(0);
  if (lastAutoSealDate === todayStr) {
    return { parlaysSealed: 0, singlesSealed: 0, skipped: true };
  }
  if (autoSealInFlight) return autoSealInFlight;

  autoSealInFlight = (async () => {
    try {
      const [{ slips }, { singles }] = await Promise.all([
        loadParlayHistory(3),
        loadSinglesHistory(3)
      ]);
      const hasTodayParlays = slips.some((s) => s.date === todayStr);
      const hasTodaySingles = singles.some((s) => s.matchDate === todayStr);
      if (hasTodayParlays && hasTodaySingles) {
        lastAutoSealDate = todayStr;
        return { parlaysSealed: 0, singlesSealed: 0, skipped: true };
      }

      const rawSoccer =
        Array.isArray(preloadedRawSoccer) && preloadedRawSoccer.length > 0
          ? preloadedRawSoccer
          : getCacheItem<any[]>(`upcoming_v13_${todayStr}`)?.data ||
            (await fetchHybridSoccerFixtures(todayStr, 'America/Bogota').catch(() => []));

      const scheduledSoccer = (Array.isArray(rawSoccer) ? rawSoccer : [])
        .map((r: any) => (r && r.homeTeam ? r : mapApiSportsFixture(r, todayStr)))
        .filter((f: any) => f && f.status === 'SCHEDULED' && f.homeTeam?.name && f.awayTeam?.name);

      // NBA oficial de hoy (solo liga NBA para evitar distorsión de ligas universitarias sin cuotas)
      const espnDateStr = todayStr.replace(/-/g, '');
      let rawNbaEvents: any[] = getCacheItem<any[]>(`nba_espn_v3_${espnDateStr}`)?.data || [];
      if (rawNbaEvents.length === 0) {
        try {
          const nbaRes = await fetchWithStrictTimeout(
            `https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=${espnDateStr}`,
            { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) FutbolStatsPro/3.0' }, timeoutMs: 4000 }
          );
          if (nbaRes.ok) {
            const nbaJson = await nbaRes.json();
            rawNbaEvents = (Array.isArray(nbaJson?.events) ? nbaJson.events : []).map((ev: any) => {
              ev._sportstatsLeague = { name: 'NBA', country: 'Estados Unidos' };
              return ev;
            });
          }
        } catch {
          // non-fatal
        }
      }

      const scheduledNBA = rawNbaEvents
        .filter((ev: any) => !ev?._sportstatsLeague?.name || ev._sportstatsLeague.name === 'NBA')
        .map((ev: any) => convertESPNEventToNBAMatch(ev, todayStr))
        .filter((f: any): f is NonNullable<typeof f> => Boolean(f && f.status === 'SCHEDULED'));

      if (scheduledSoccer.length + scheduledNBA.length < 2) {
        return { parlaysSealed: 0, singlesSealed: 0, skipped: true };
      }

      let parlaysSealed = 0;
      let singlesSealed = 0;
      const now = Date.now();
      const weekKey = getIsoWeekKey(todayStr);

      if (!hasTodayParlays) {
        let generated = generateSmartParlays(scheduledSoccer, todayStr, scheduledNBA, 0);
        const seenPicks = new Set<string>();
        generated = generated.filter((slip) => {
          const hasDup = slip.legs.some((l) => {
            const sig = getCanonicalPickSignature(l.matchName, l.label);
            if (seenPicks.has(sig)) return true;
            seenPicks.add(sig);
            return false;
          });
          return !hasDup;
        });
        if (generated.length > 0) {
          const prepared = generated.map((s) => ({
            ...s,
            date: todayStr,
            weekKey: s.weekKey || weekKey,
            effectiveOdds: s.effectiveOdds ?? s.totalOdds,
            createdAt: s.createdAt || now
          }));
          const ok = await upsertParlayHistory(prepared);
          if (ok) parlaysSealed = prepared.length;
        }
      }

      if (!hasTodaySingles) {
        const candidates = generateGMetricsSingleValueBets(scheduledSoccer, false, 10, scheduledNBA);
        const schedSoccerIds = new Set(scheduledSoccer.map((f: any) => String(f.id)));
        const schedNbaIds = new Set(scheduledNBA.map((f: any) => String(f.id)));
        const eligible = candidates
          .filter((s) => (s.sport === 'NBA' ? schedNbaIds.has(String(s.fixtureId)) : schedSoccerIds.has(String(s.fixtureId))))
          .map((s) => ({
            ...s,
            matchDate: todayStr,
            weekKey,
            status: 'PENDING' as const,
            createdAt: now
          }));
        if (eligible.length > 0) {
          singlesSealed = await sealSinglesHistory(eligible);
        }
      }

      if ((hasTodayParlays || parlaysSealed > 0) && (hasTodaySingles || singlesSealed > 0)) {
        lastAutoSealDate = todayStr;
      }
      return { parlaysSealed, singlesSealed, skipped: false };
    } catch (err) {
      console.warn('[AutoSeal] Error sellando parlays/sencillas del día:', err);
      return { parlaysSealed: 0, singlesSealed: 0, skipped: true };
    } finally {
      autoSealInFlight = null;
    }
  })();

  return autoSealInFlight;
}

// Endpoint GET /api/parlays/metrics (SOLO ADMINISTRADOR - FASE BETA)
app.get('/api/parlays/metrics', dataRateLimitMiddleware, async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  const pin = extractAdminCredential(req);
  const cfg = getAdminConfig();
  if (!isValidAdminPin(pin, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: 'No autorizado. Módulo Beta exclusivo para Administrador.' });
  }
  clearAuthFailures(req);
  try {
    const forceRefresh = req.query.refresh === 'true';
    await auditPendingParlaysAndSingles([], [], forceRefresh);
    const { slips, storageMode } = await loadParlayHistory(35);
    const stats = computeParlayEfficiencyStats(slips);

    return res.json({
      success: true,
      storageMode,
      metrics: {
        totalGenerated: stats.overall.total,
        totalWon: stats.overall.won,
        totalLost: stats.overall.lost,
        totalPending: stats.overall.pending,
        totalVoid: stats.overall.voidCount,
        winRate: stats.overall.winRate,
        avgOdds: stats.overall.avgOdds,
        netYieldUnits: stats.overall.netYieldUnits,
        yieldPercent: stats.overall.yieldPercent,
        legWinRate: stats.overall.legWinRate,
        legTotal: stats.overall.legTotal,
        legWon: stats.overall.legWon,
        legLost: stats.overall.legLost,
        legVoid: stats.overall.legVoid
      },
      weeklyStats: stats.byWeek,
      monthlyStats: stats.byMonth,
      profileStats: stats.byProfile,
      legMarketStats: stats.byLegMarket,
      slips
    });
  } catch (err: unknown) {
    return res.status(500).json({
      success: false,
      error: 'Error al consultar métricas de parlays inteligentes',
      details: err instanceof Error ? err.message : String(err)
    });
  }
});

// Endpoint POST /api/parlays/generate-day (SOLO ADMINISTRADOR - Generación Real Certificada)
app.post('/api/parlays/generate-day', async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  const pin = extractAdminCredential(req);
  const cfg = getAdminConfig();
  if (!isValidAdminPin(pin, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: 'No autorizado. Módulo Beta exclusivo para Administrador.' });
  }
  clearAuthFailures(req);

  try {
    const todayStr = getColombiaDateStr(0);
    const { fixtures: incomingFixtures, nbaFixtures: incomingNBAFixtures, force = true } = req.body || {};

    let candidateFixtures: any[] = [];
    if (Array.isArray(incomingFixtures) && incomingFixtures.length > 0) {
      candidateFixtures = incomingFixtures;
    } else {
      const sharedUpcoming =
        getCacheItem<any[]>(`upcoming_v13_${todayStr}`) ||
        getCacheItem<any[]>(`upcoming_v10_${todayStr}`) ||
        getCacheItem<any[]>(`upcoming_v9_${todayStr}`);
      candidateFixtures = (sharedUpcoming?.data || []).map((r: any) =>
        r && r.homeTeam ? r : mapApiSportsFixture(r, todayStr)
      );
    }

    let candidateNBAFixtures: any[] = [];
    if (Array.isArray(incomingNBAFixtures) && incomingNBAFixtures.length > 0) {
      candidateNBAFixtures = incomingNBAFixtures;
    }

    if (candidateFixtures.length + candidateNBAFixtures.length < 2) {
      return res.status(400).json({
        success: false,
        error: 'Se requieren al menos 2 partidos activos con datos analíticos para generar parlays reales.'
      });
    }

    let generated = generateSmartParlays(candidateFixtures, todayStr, candidateNBAFixtures, force ? 1 : 0);

    {
      const seenPicks = new Set<string>();
      generated = generated.filter((slip) => {
        const hasDup = slip.legs.some((l) => {
          const sig = getCanonicalPickSignature(l.matchName, l.label);
          if (seenPicks.has(sig)) return true;
          seenPicks.add(sig);
          return false;
        });
        return !hasDup;
      });
    }
    if (generated.length === 0) {
      return res.status(422).json({
        success: false,
        error: 'No se encontraron combinaciones que cumplan los filtros cuantitativos de cuota y +EV para los partidos de hoy.'
      });
    }

    const now = Date.now();
    const weekKey = getIsoWeekKey(todayStr);
    generated = generated.map((s) => ({
      ...s,
      weekKey: s.weekKey || weekKey,
      effectiveOdds: s.effectiveOdds ?? s.totalOdds,
      createdAt: s.createdAt || now
    }));

    // Al regenerar (force=true), reemplaza SOLO los PENDING de hoy; conserva cualquier boleto de hoy ya liquidado
    await upsertParlayHistory(generated, force ? todayStr : undefined);
    const { slips, storageMode } = await loadParlayHistory(35);
    const stats = computeParlayEfficiencyStats(slips);

    return res.json({
      success: true,
      storageMode,
      message: `Se generaron exitosamente ${generated.length} parlays reales para la jornada de hoy (${todayStr}) · motor ${PARLAY_ENGINE_VERSION}.`,
      generatedCount: generated.length,
      slips,
      weeklyStats: stats.byWeek,
      monthlyStats: stats.byMonth,
      profileStats: stats.byProfile,
      legMarketStats: stats.byLegMarket
    });
  } catch {
    return res.status(500).json({
      success: false,
      error: 'Error al generar parlays del día'
    });
  }
});

// Endpoint POST /api/parlays/purge-seeds (SOLO ADMINISTRADOR - Purgar Semillas / Datos Mock)
app.post('/api/parlays/purge-seeds', async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  const pin = extractAdminCredential(req);
  const cfg = getAdminConfig();
  if (!isValidAdminPin(pin, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: 'No autorizado.' });
  }
  clearAuthFailures(req);

  try {
    const store = await loadSmartParlaysStore();
    const beforeCount = store.slips.length;
    store.slips = store.slips.filter(
      (s) =>
        s &&
        s.id &&
        !s.id.includes('seed') &&
        !s.id.includes('_seed_') &&
        !s.legs?.some((l: any) => String(l.fixtureId || '').startsWith('seed_'))
    );
    const purgedCount = beforeCount - store.slips.length;
    await saveSmartParlaysStore(store);

    return res.json({
      success: true,
      purgedCount,
      remainingCount: store.slips.length,
      message: `Se purgaron ${purgedCount} boletos semilla residuales exitosamente.`
    });
  } catch {
    return res.status(500).json({
      success: false,
      error: 'Error al purgar boletos semilla'
    });
  }
});

// ============================================================================
// APUESTAS SENCILLAS (+EV / BANKERS): SELLADO INMUTABLE, MÉTRICAS & PURGA
// ============================================================================
app.post('/api/admin/singles/seal', dataRateLimitMiddleware, async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  const pin = extractAdminCredential(req);
  const cfg = getAdminConfig();
  if (!isValidAdminPin(pin, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: 'No autorizado.' });
  }
  clearAuthFailures(req);

  try {
    const rawList = Array.isArray(req.body?.singles) ? req.body.singles.slice(0, 30) : [];
    const todayStr = getColombiaDateStr(0);
    const now = Date.now();
    const valid: GMetricsSingleBetSuggestion[] = [];

    for (const item of rawList) {
      if (!item || typeof item !== 'object') continue;
      const fixtureId = sanitizeText(String(item.fixtureId || ''), 60);
      const marketKey = sanitizeText(String(item.marketKey || ''), 40);
      const selectionLabel = sanitizeText(String(item.selectionLabel || ''), 120);
      const matchTitle = sanitizeText(String(item.matchTitle || ''), 120);
      const prob = Number(item.probability);
      const odd = Number(item.estimatedBookieOdd);
      if (!fixtureId || !marketKey || !selectionLabel || !matchTitle) continue;
      if (!isFinite(prob) || prob < 20 || prob > 99) continue;
      if (!isFinite(odd) || odd < 1.05 || odd > 25) continue;

      const matchDate = /^\d{4}-\d{2}-\d{2}$/.test(String(item.matchDate || ''))
        ? String(item.matchDate)
        : todayStr;
      const espnEventId = item.espnEventId ? sanitizeText(String(item.espnEventId), 40) : normalizeMatchId(fixtureId);
      const betType: 'HIGH_VALUE' | 'BANKER' = item.betType === 'HIGH_VALUE' ? 'HIGH_VALUE' : 'BANKER';
      const sport: 'SOCCER' | 'NBA' = item.sport === 'NBA' ? 'NBA' : 'SOCCER';

      const singleObj: GMetricsSingleBetSuggestion = {
        id: '',
        fixtureId,
        espnEventId,
        sport,
        matchTitle,
        homeTeamName: sanitizeText(String(item.homeTeamName || ''), 70),
        awayTeamName: sanitizeText(String(item.awayTeamName || ''), 70),
        leagueName: sanitizeText(String(item.leagueName || ''), 70),
        matchDate,
        matchTime: sanitizeText(String(item.matchTime || ''), 15),
        weekKey: getIsoWeekKey(matchDate),
        marketKey,
        selectionLabel,
        categoryLabel: sanitizeText(String(item.categoryLabel || ''), 60),
        betType,
        probability: Number(prob.toFixed(1)),
        fairMinOdd: Number(Math.max(1.01, Number(item.fairMinOdd || 100 / prob)).toFixed(2)),
        estimatedBookieOdd: Number(odd.toFixed(2)),
        valueEdgePct: Number(Number(item.valueEdgePct || 0).toFixed(1)),
        recommendedKellyStakePct: Number(Number(item.recommendedKellyStakePct || 0).toFixed(1)),
        reasoning: '',
        tacticalFactor: '',
        status: 'PENDING',
        createdAt: now
      };
      singleObj.id = buildCanonicalSingleId(singleObj);
      valid.push(singleObj);
    }

    const sealed = await sealSinglesHistory(valid);
    return res.json({ success: true, sealed });
  } catch {
    return res.status(500).json({ success: false, error: 'Error al sellar apuestas sencillas' });
  }
});

app.get('/api/admin/singles/metrics', dataRateLimitMiddleware, async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  const pin = extractAdminCredential(req);
  const cfg = getAdminConfig();
  if (!isValidAdminPin(pin, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: 'No autorizado.' });
  }
  clearAuthFailures(req);

  try {
    const forceRefresh = req.query.refresh === 'true';
    await auditPendingParlaysAndSingles([], [], forceRefresh);
    const { singles, storageMode } = await loadSinglesHistory(35);
    const stats = computeSinglesEfficiencyStats(singles);

    return res.json({
      success: true,
      storageMode,
      singles,
      metrics: stats.overall,
      weeklyStats: stats.byWeek,
      monthlyStats: stats.byMonth,
      byType: stats.byType,
      bySport: stats.bySport,
      byMarket: stats.byMarket
    });
  } catch {
    return res.status(500).json({ success: false, error: 'Error al consultar métricas de apuestas sencillas' });
  }
});

app.post('/api/admin/parlays-singles/purge', async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  const pin = extractAdminCredential(req);
  const cfg = getAdminConfig();
  if (!isValidAdminPin(pin, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: 'No autorizado.' });
  }
  clearAuthFailures(req);

  try {
    const rawDays = req.body?.maxDays;
    const maxDays = rawDays === 0 ? 0 : Math.max(0, parseInt(String(rawDays ?? '30'), 10) || 30);
    const result = await purgeOldParlaysAndSingles(maxDays);
    return res.json({ success: true, ...result });
  } catch {
    return res.status(500).json({ success: false, error: 'Error al purgar historial de parlays y sencillas' });
  }
});


// ============================================================================
// BUZÓN PRIVADO DE FEEDBACK Y CALIFICACIONES DE USUARIOS (SOLO ADMIN · $0 COSTO)
// ============================================================================
const ADMIN_USER_FEEDBACK_CACHE_KEY = '__admin_user_feedback_v1__';

interface UserFeedbackItem {
  id: string;
  u: string; // username
  n: string; // displayName
  uid?: string; // user id en sportstats_users
  did?: string; // deviceId
  r: number; // rating 1..5
  c: string; // category
  m: string; // comment (max 250 chars)
  t: number; // timestamp ms
}

function extractTruncatedUserIdPrefix(raw: unknown): string | null {
  const s = String(raw || '');
  const match = s.match(/"id"\s*:\s*"([a-zA-Z0-9_-]{6,64})/);
  return match ? match[1] : null;
}

function isGenericFeedbackIdentity(u?: string, n?: string): boolean {
  const cleanU = String(u || '').trim().toLowerCase();
  const cleanN = String(n || '').trim().toLowerCase();
  return (
    !cleanU ||
    cleanU === 'usuario' ||
    cleanU.startsWith('{') ||
    cleanU.includes('"id":') ||
    !cleanN ||
    cleanN === 'usuario' ||
    cleanN === 'usuario registrado' ||
    cleanN.startsWith('{') ||
    cleanN.includes('"id":')
  );
}

function cleanFeedbackUserIdentity(rawUser: any, rawName: any): { cleanUser: string; cleanName: string } {
  let u = String(rawUser || 'usuario').trim();
  let n = String(rawName || u).trim();

  if (u.startsWith('{') || u.includes('"id":')) {
    try {
      const parsed = JSON.parse(u);
      u = parsed.username || parsed.email || 'usuario';
      if (!n || n.startsWith('{') || n.includes('"id":')) {
        n = parsed.displayName || parsed.name || u;
      }
    } catch {
      u = 'usuario';
    }
  }

  if (n.startsWith('{') || n.includes('"id":')) {
    try {
      const parsed = JSON.parse(n);
      n = parsed.displayName || parsed.name || parsed.username || 'Usuario';
    } catch {
      n = u !== 'usuario' ? u : 'Usuario';
    }
  }

  const cleanUser = sanitizeText(u.toLowerCase(), 32) || 'usuario';
  const cleanName = sanitizeText(n, 45) || cleanUser;
  return { cleanUser, cleanName };
}

function normalizeFeedbackList(items: any[]): UserFeedbackItem[] {
  if (!Array.isArray(items)) return [];
  return items.map((it) => {
    if (!it || typeof it !== 'object') return it;
    if (
      String(it.u || '').startsWith('{') ||
      String(it.u || '').includes('"id":') ||
      String(it.n || '').startsWith('{')
    ) {
      const { cleanUser, cleanName } = cleanFeedbackUserIdentity(it.u, it.n);
      return { ...it, u: cleanUser, n: cleanName };
    }
    return it;
  });
}

async function resolveFeedbackUsersFromDb(rawItems: any[]): Promise<{ items: UserFeedbackItem[]; recoveredAny: boolean }> {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    return { items: [], recoveredAny: false };
  }

  const needsLookup = rawItems.some((it) => {
    if (!it || typeof it !== 'object') return false;
    if (!isGenericFeedbackIdentity(it.u, it.n)) return false;
    return Boolean(
      it.uid ||
      it.did ||
      extractTruncatedUserIdPrefix(it.u) ||
      extractTruncatedUserIdPrefix(it.n)
    );
  });

  if (!needsLookup || !isSupabaseConfigured()) {
    return { items: normalizeFeedbackList(rawItems), recoveredAny: false };
  }

  let dbUsers: Array<{ id: string; username?: string | null; display_name?: string | null; email?: string | null; bound_device_id?: string | null }> = [];
  try {
    const client = getSupabaseClient();
    if (client) {
      const { data } = await client
        .from('sportstats_users')
        .select('id, username, display_name, email, bound_device_id');
      if (Array.isArray(data)) dbUsers = data;
    }
  } catch {
    return { items: normalizeFeedbackList(rawItems), recoveredAny: false };
  }

  if (dbUsers.length === 0) {
    return { items: normalizeFeedbackList(rawItems), recoveredAny: false };
  }

  let recoveredAny = false;
  const resolved = rawItems.map((it) => {
    if (!it || typeof it !== 'object') return it;
    if (!isGenericFeedbackIdentity(it.u, it.n)) return it;

    let matched: (typeof dbUsers)[number] | undefined;

    // 1. Match exacto por uid guardado
    if (it.uid) {
      matched = dbUsers.find((usr) => String(usr.id) === String(it.uid));
    }

    // 2. Match por prefijo de UUID extraído de JSON truncado antiguo (ej. '{"id":"1cd1da59...')
    if (!matched) {
      const prefix = extractTruncatedUserIdPrefix(it.u) || extractTruncatedUserIdPrefix(it.n);
      if (prefix) {
        const candidates = dbUsers.filter((usr) => String(usr.id).toLowerCase().startsWith(prefix.toLowerCase()));
        if (candidates.length === 1) {
          matched = candidates[0];
        }
      }
    }

    // 3. Match por deviceId guardado
    if (!matched && it.did) {
      const targetDev = String(it.did).toUpperCase().trim();
      const candidates = dbUsers.filter((usr) => String(usr.bound_device_id || '').toUpperCase().trim() === targetDev);
      if (candidates.length === 1) {
        matched = candidates[0];
      }
    }

    if (matched) {
      const realUser = matched.username || matched.email || 'usuario';
      const realName = matched.display_name || matched.username || matched.email || 'Usuario';
      const { cleanUser, cleanName } = cleanFeedbackUserIdentity(realUser, realName);
      recoveredAny = true;
      return {
        ...it,
        u: cleanUser,
        n: cleanName,
        uid: matched.id
      };
    }

    const { cleanUser, cleanName } = cleanFeedbackUserIdentity(it.u, it.n);
    return { ...it, u: cleanUser, n: cleanName };
  });

  return { items: resolved, recoveredAny };
}

async function loadUserFeedbackList(forceRemote = false): Promise<UserFeedbackItem[]> {
  if (!forceRemote) {
    const cached = getCacheItem(ADMIN_USER_FEEDBACK_CACHE_KEY);
    if (cached && Array.isArray(cached.data)) {
      return normalizeFeedbackList(cached.data);
    }
  }
  if (isSupabaseConfigured()) {
    const remote = await loadPermanentFeedbackList();
    if (remote && Array.isArray(remote)) {
      const { items: resolved, recoveredAny } = await resolveFeedbackUsersFromDb(remote);
      setCacheItem(ADMIN_USER_FEEDBACK_CACHE_KEY, resolved);
      if (recoveredAny) {
        // Persistir en BD los nombres recuperados para no repetir el cruce
        await savePermanentFeedbackList(resolved);
      }
      return resolved;
    }
  }
  return [];
}

app.post('/api/feedback', dataRateLimitMiddleware, async (req, res) => {
  try {
    const { username, displayName, rating, category, comment, deviceId } = req.body || {};
    const numRating = Math.min(5, Math.max(1, Math.round(Number(rating) || 5)));
    let resolvedUserId: string | undefined;
    let resolvedUsername: any = username;
    let resolvedDisplayName: any = displayName;
    const cleanDevice = deviceId ? sanitizeText(String(deviceId), 48).toUpperCase() : '';

    // 1. Prioridad máxima: sesión autenticada (cookie HttpOnly o Bearer JWT)
    const session = (req as any).userSession || extractSessionFromRequest(req);
    if (session && session.sub) {
      resolvedUserId = session.sub;
      if (session.username && String(session.username).toLowerCase() !== 'usuario') {
        resolvedUsername = session.username;
      }
      if (session.sub === 'admin-owner') {
        resolvedUsername = session.username || 'admin';
        resolvedDisplayName = 'Administrador';
      } else if (isSupabaseConfigured()) {
        try {
          const client = getSupabaseClient();
          if (client) {
            const { data: dbUser } = await client
              .from('sportstats_users')
              .select('id, username, display_name, email')
              .eq('id', session.sub)
              .maybeSingle();
            if (dbUser) {
              resolvedUserId = dbUser.id;
              resolvedUsername = dbUser.username || dbUser.email || resolvedUsername;
              resolvedDisplayName = dbUser.display_name || dbUser.username || dbUser.email || resolvedDisplayName;
            }
          }
        } catch {
          // fallback a sesión/body
        }
      }
    }

    // 2. Respaldo por deviceId si no vino sesión o quedó genérico 'usuario'
    const prelim = cleanFeedbackUserIdentity(resolvedUsername, resolvedDisplayName);
    if (
      isSupabaseConfigured() &&
      cleanDevice &&
      (prelim.cleanUser === 'usuario' || prelim.cleanName.toLowerCase() === 'usuario')
    ) {
      try {
        const client = getSupabaseClient();
        if (client) {
          const { data: devUser } = await client
            .from('sportstats_users')
            .select('id, username, display_name, email')
            .eq('bound_device_id', cleanDevice)
            .maybeSingle();
          if (devUser) {
            resolvedUserId = devUser.id;
            resolvedUsername = devUser.username || devUser.email || resolvedUsername;
            resolvedDisplayName = devUser.display_name || devUser.username || devUser.email || resolvedDisplayName;
          }
        }
      } catch {
        // ignore
      }
    }

    const { cleanUser, cleanName } = cleanFeedbackUserIdentity(resolvedUsername, resolvedDisplayName);
    const cleanCat = sanitizeText(String(category || 'General'), 40) || 'General';
    const cleanMsg = sanitizeText(String(comment || ''), 250);

    const newItem: UserFeedbackItem = {
      id: `fb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      u: cleanUser,
      n: cleanName,
      ...(resolvedUserId ? { uid: sanitizeText(String(resolvedUserId), 64) } : {}),
      ...(cleanDevice ? { did: cleanDevice } : {}),
      r: numRating,
      c: cleanCat,
      m: cleanMsg,
      t: Date.now()
    };

    const currentList = await loadUserFeedbackList();
    // Conservar máximo 100 reseñas (~10 KB total en BD)
    const updatedList = [newItem, ...currentList.filter((item) => item && item.id)].slice(0, 100);

    setCacheItem(ADMIN_USER_FEEDBACK_CACHE_KEY, updatedList);
    if (isSupabaseConfigured()) {
      await savePermanentFeedbackList(updatedList);
    }

    return res.json({ success: true, item: newItem });
  } catch {
    return res.status(500).json({ success: false, error: 'Error al registrar calificación' });
  }
});

app.get('/api/admin/feedback', async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  const pin = extractAdminCredential(req);
  const cfg = getAdminConfig();
  if (!isValidAdminPin(pin, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: 'No autorizado' });
  }
  clearAuthFailures(req);

  try {
    const list = await loadUserFeedbackList(true);
    return res.json({ success: true, items: list });
  } catch {
    return res.status(500).json({ success: false, error: 'Error al consultar calificaciones' });
  }
});

app.delete('/api/admin/feedback', async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  const { pin, id, clearAll } = req.body || {};
  const cfg = getAdminConfig();
  const cred = extractAdminCredential(req, pin);
  if (!isValidAdminPin(cred, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: 'No autorizado' });
  }
  clearAuthFailures(req);

  try {
    let updatedList: UserFeedbackItem[] = [];
    if (clearAll !== true) {
      const currentList = await loadUserFeedbackList();
      const targetId = sanitizeText(String(id || ''), 64);
      updatedList = currentList.filter((item) => item && item.id !== targetId);
    }

    setCacheItem(ADMIN_USER_FEEDBACK_CACHE_KEY, updatedList);
    if (isSupabaseConfigured()) {
      await savePermanentFeedbackList(updatedList);
    }

    return res.json({ success: true, items: updatedList });
  } catch {
    return res.status(500).json({ success: false, error: 'Error al eliminar calificación' });
  }
});

// =========================================================================
// ENDPOINTS WEB-PUSH ($0 USD/MES - NOTIFICACIONES BACKGROUND APNs & FCM)
// =========================================================================

interface ServerLiveMatchSnapshot {
  homeScore: number;
  awayScore: number;
  redHome: number;
  redAway: number;
  isHalfTime: boolean;
  status: string;
  updatedAt: number;
}

const serverLiveMatchSnapshots = new Map<string, ServerLiveMatchSnapshot>();
const sentPushEventTags = new Set<string>();

function getVibrationPatternForAlertKind(alertKind?: string): number[] {
  switch (alertKind) {
    case 'GOAL':
      return [300, 100, 300, 100, 600];
    case 'PERIOD_CHANGE':
      return [180, 90, 180, 90, 450];
    case 'RED_CARD':
      return [450, 80, 450];
    case 'VAR_DISALLOWED':
      return [120, 60, 120, 60, 350];
    default:
      return [200, 100, 200];
  }
}

async function dispatchLivePushNotifications(
  liveDeltas: Array<{
    id?: string;
    espnEventId?: string;
    homeKey: string;
    awayKey: string;
    homeName: string;
    awayName: string;
    homeScore: number;
    awayScore: number;
    minute: number;
    isHalfTime?: boolean;
    statusShort?: string;
    status: string;
    liveStats?: any;
    liveEvents?: any[];
  }>
): Promise<void> {
  if (!vapidPublicKey || !vapidPrivateKey || !Array.isArray(liveDeltas) || liveDeltas.length === 0) {
    return;
  }

  // Limpiar tags antiguos si el set crece demasiado
  if (sentPushEventTags.size > 2000) {
    sentPushEventTags.clear();
  }

  for (const delta of liveDeltas) {
    const matchKey = String(delta.id || delta.espnEventId || `${delta.homeKey}_${delta.awayKey}`);
    if (!matchKey) continue;

    const candidateIds = Array.from(
      new Set(
        [
          delta.id ? String(delta.id) : '',
          delta.espnEventId ? String(delta.espnEventId) : '',
          `${delta.homeKey}_${delta.awayKey}`,
        ].filter(Boolean)
      )
    );

    const newH = Number(delta.homeScore ?? 0);
    const newA = Number(delta.awayScore ?? 0);
    const statRedH = Number(delta.liveStats?.home?.redCards ?? 0);
    const statRedA = Number(delta.liveStats?.away?.redCards ?? 0);
    const evRedH = Array.isArray(delta.liveEvents)
      ? delta.liveEvents.filter((e: any) => e?.type === 'RED_CARD' && e?.team === 'HOME').length
      : 0;
    const evRedA = Array.isArray(delta.liveEvents)
      ? delta.liveEvents.filter((e: any) => e?.type === 'RED_CARD' && e?.team === 'AWAY').length
      : 0;
    const redHome = Math.max(statRedH, evRedH);
    const redAway = Math.max(statRedA, evRedA);
    const isHT = Boolean(delta.isHalfTime || delta.statusShort === 'HT');
    const minLabel = isHT ? "MT 45'" : delta.minute ? `${delta.minute}'` : 'EN VIVO';

    const prev = serverLiveMatchSnapshots.get(matchKey);
    serverLiveMatchSnapshots.set(matchKey, {
      homeScore: newH,
      awayScore: newA,
      redHome,
      redAway,
      isHalfTime: isHT,
      status: delta.status,
      updatedAt: Date.now(),
    });

    // En la primera lectura del partido en memoria solo guardamos la foto base para no enviar falsos positivos
    if (!prev) continue;

    let alertKind: 'GOAL' | 'VAR_DISALLOWED' | 'RED_CARD' | 'PERIOD_CHANGE' | null = null;
    let title = '';
    let body = '';
    let tag = '';
    let whistleCount = 1;

    // 1. GOL ANOTADO
    if (newH > prev.homeScore || newA > prev.awayScore) {
      const scorerName = newA > prev.awayScore && newH === prev.homeScore ? delta.awayName : delta.homeName;
      alertKind = 'GOAL';
      tag = `gmetrics_evt_goal_${matchKey}_${newH}_${newA}`;
      title = `⚽ ¡GOL EN VIVO! · ${newH} - ${newA}`;
      body = `${delta.homeName} ${newH} - ${newA} ${delta.awayName} (${minLabel})\n¡Gol de ${scorerName}!`;
    }
    // 2. GOL ANULADO (VAR)
    else if (newH < prev.homeScore || newA < prev.awayScore) {
      const affectedTeam = newA < prev.awayScore ? delta.awayName : delta.homeName;
      alertKind = 'VAR_DISALLOWED';
      tag = `gmetrics_evt_var_${matchKey}_${newH}_${newA}`;
      title = `⚠️ GOL ANULADO · VAR · ${newH} - ${newA}`;
      body = `Anulado a ${affectedTeam} (${minLabel})\nMarcador corregido: ${delta.homeName} ${newH} - ${newA} ${delta.awayName}`;
    }
    // 3. TARJETA ROJA / EXPULSIÓN
    else if (redHome > prev.redHome || redAway > prev.redAway) {
      const redTeam = redAway > prev.redAway ? delta.awayName : delta.homeName;
      alertKind = 'RED_CARD';
      tag = `gmetrics_evt_red_${matchKey}_${redHome}_${redAway}`;
      title = `🟥 EXPULSIÓN · ROJA · ${newH} - ${newA}`;
      body = `Tarjeta roja en ${redTeam} (${minLabel})\n${delta.homeName} vs ${delta.awayName}`;
    }
    // 4. CAMBIO DE PERIODO (Entretiempo, Inicio 2T, Final)
    else if (!prev.isHalfTime && isHT) {
      alertKind = 'PERIOD_CHANGE';
      whistleCount = 2;
      tag = `gmetrics_evt_ht_${matchKey}`;
      title = `⏸️ FIN 1T · DESCANSO · ${newH} - ${newA}`;
      body = `Entretiempo: ${delta.homeName} ${newH} - ${newA} ${delta.awayName}`;
    } else if (prev.isHalfTime && !isHT && delta.status === 'IN_PLAY') {
      alertKind = 'PERIOD_CHANGE';
      whistleCount = 1;
      tag = `gmetrics_evt_2t_${matchKey}`;
      title = `▶️ INICIO 2DO TIEMPO · ${newH} - ${newA}`;
      body = `Arranca la segunda mitad: ${delta.homeName} ${newH} - ${newA} ${delta.awayName}`;
    } else if (prev.status !== 'FINISHED' && delta.status === 'FINISHED') {
      alertKind = 'PERIOD_CHANGE';
      whistleCount = 3;
      tag = `gmetrics_evt_ft_${matchKey}`;
      title = `🏁 FINAL DEL PARTIDO · ${newH} - ${newA}`;
      body = `Marcador definitivo: ${delta.homeName} ${newH} - ${newA} ${delta.awayName}`;
    }

    if (!alertKind || !tag || sentPushEventTags.has(tag)) continue;
    sentPushEventTags.add(tag);

    const subscribers = await getActivePushSubscriptions(candidateIds);
    if (!subscribers || subscribers.length === 0) continue;

    const payload = JSON.stringify({
      title,
      body,
      icon: '/icon-512.png',
      badge: '/icon.png',
      tag,
      alertKind,
      whistleCount,
      vibrate: getVibrationPatternForAlertKind(alertKind),
      data: {
        url: '/',
        matchId: delta.id || delta.espnEventId || matchKey,
        alertKind,
        whistleCount,
        timestamp: Date.now(),
      },
    });

    await Promise.allSettled(
      subscribers.map(async (sub) => {
        try {
          await webpush.sendNotification(
            {
              endpoint: sub.endpoint,
              keys: {
                p256dh: sub.keys.p256dh,
                auth: sub.keys.auth,
              },
            },
            payload,
            {
              TTL: 180,
              urgency: 'high',
            }
          );
        } catch (err: any) {
          if (err?.statusCode === 410 || err?.statusCode === 404) {
            await removePushSubscription(sub.endpoint);
          }
        }
      })
    );
  }
}

app.get('/api/push/vapid-public-key', (_req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
  res.json({
    publicKey: vapidPublicKey,
    status: 'ok',
  });
});

app.post('/api/push/subscribe', async (req, res) => {
  try {
    const { subscription, matchIds, deviceId } = req.body || {};
    if (!subscription || !subscription.endpoint || !subscription.keys || !subscription.keys.p256dh || !subscription.keys.auth) {
      return res.status(400).json({ error: 'Suscripción Web Push inválida o incompleta' });
    }

    const session = (req as any).userSession;
    await upsertPushSubscription({
      endpoint: String(subscription.endpoint),
      keys: {
        p256dh: String(subscription.keys.p256dh),
        auth: String(subscription.keys.auth),
      },
      matchIds: Array.isArray(matchIds) ? matchIds.map(String) : [],
      userId: session?.userId || undefined,
      deviceId: typeof deviceId === 'string' ? deviceId : undefined,
      updatedAt: Date.now(),
    });

    res.json({ success: true, message: 'Dispositivo suscrito a notificaciones Push exitosamente.' });
  } catch (err) {
    console.error('[Push Subscribe Error]:', err);
    res.status(500).json({ error: 'Error registrando suscripción push' });
  }
});

app.post('/api/push/send-alert', dataRateLimitMiddleware, async (req, res) => {
  if (checkAuthLockout(req, res)) return;
  const pin = extractAdminCredential(req);
  const cfg = getAdminConfig();
  if (!isValidAdminPin(pin, cfg)) {
    await recordAuthFailure(req);
    return res.status(403).json({ success: false, error: 'No autorizado para enviar notificaciones masivas.' });
  }
  clearAuthFailures(req);

  try {
    const { matchId, title, body, icon, badge, url, tag, alertKind, whistleCount } = req.body || {};
    if (!title) {
      return res.status(400).json({ error: 'Título de alerta requerido' });
    }
    const safeUrl = typeof url === 'string' && /^\/(?!\/)/.test(url.trim()) ? url.trim() : '/';

    const subscribers = await getActivePushSubscriptions(matchId ? String(matchId) : undefined);
    if (!subscribers || subscribers.length === 0) {
      return res.json({ success: true, delivered: 0, total: 0, message: 'No hay suscriptores registrados para este partido' });
    }

    const resolvedAlertKind = String(alertKind || 'GOAL');
    const payload = JSON.stringify({
      title: sanitizeText(String(title), 80),
      body: sanitizeText(String(body || '¡Evento de partido en vivo!'), 160),
      icon: icon || '/icon-512.png',
      badge: badge || '/icon.png',
      alertKind: resolvedAlertKind,
      whistleCount: Number(whistleCount || 1),
      vibrate: getVibrationPatternForAlertKind(resolvedAlertKind),
      data: {
        url: safeUrl,
        matchId: matchId ? String(matchId) : null,
        alertKind: resolvedAlertKind,
        whistleCount: Number(whistleCount || 1),
        timestamp: Date.now(),
      },
      tag: tag || `gmetrics-${matchId || 'match-alert'}`,
    });

    let delivered = 0;
    let failed = 0;
    let cleaned = 0;

    await Promise.allSettled(
      subscribers.map(async (sub) => {
        try {
          await webpush.sendNotification(
            {
              endpoint: sub.endpoint,
              keys: {
                p256dh: sub.keys.p256dh,
                auth: sub.keys.auth,
              },
            },
            payload,
            {
              TTL: 120,
              urgency: 'high',
            }
          );
          delivered++;
        } catch (err: any) {
          failed++;
          if (err?.statusCode === 410 || err?.statusCode === 404) {
            cleaned++;
            await removePushSubscription(sub.endpoint);
          }
        }
      })
    );

    res.json({
      success: true,
      delivered,
      failed,
      cleaned,
      total: subscribers.length,
    });
  } catch (err) {
    console.error('[Push Send Alert Error]:', err);
    res.status(500).json({ error: 'Error enviando notificaciones push' });
  }
});

app.use(express.static(path.resolve(__dirname, 'public'), {
  etag: false,
  maxAge: 0,
  setHeaders: (res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
  }
}));

app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('[Express Error Handler]:', err);
  if (!res.headersSent) {
    res.status(500).json({
      success: false,
      error: 'Internal Server Error',
      message: 'Error interno procesando la solicitud.'
    });
  }
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production' && !IS_VERCEL) {
    const vitePkg = 'vite';
    const { createServer: createViteServer } = await import(vitePkg);
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.resolve(__dirname, 'dist')));
    app.get('*', (req, res) => {
      res.sendFile(path.resolve(__dirname, 'dist/index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`FutbolStats Pro server listening on port ${PORT}`);
  });

  server.on('error', (err: any) => {
    console.error('[Server Listen Error]:', err);
  });
}

if (!IS_VERCEL) {
  startServer().catch((err) => {
    console.error('[Fatal Error Starting Server]:', err);
  });
}

export default app;