import type { MatchClosingUpdate } from './closingOdds';
import { priceSelection } from './math/pickPricing';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { SmartParlaySlip, GMetricsSingleBetSuggestion } from '../types';
import { getIsoWeekKey, normalizeMatchId } from './parlaySinglesLedger';
import {
  hashUserPin,
  verifyUserPin,
  isHashedPin,
  timingSafeCompare,
  createSessionJwt,
  sanitizeText,
  sanitizePhone,
} from './securityShield';

let supabaseClient: SupabaseClient | null = null;

const IS_VERCEL = Boolean(process.env.VERCEL);
const LOCAL_USERS_FILE = IS_VERCEL
  ? path.resolve('/tmp', 'sportstats_users_db.json')
  : path.resolve(process.cwd(), 'sportstats_users_db.json');

let memoryUsersCache: AppUser[] | null = null;

function getLocalUsersDb(): AppUser[] {
  if (memoryUsersCache) return memoryUsersCache;
  try {
    if (fs.existsSync(LOCAL_USERS_FILE)) {
      const raw = fs.readFileSync(LOCAL_USERS_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        memoryUsersCache = parsed;
        return parsed;
      }
    }
  } catch {
    // ignore read error
  }
  memoryUsersCache = [];
  return memoryUsersCache;
}

function saveLocalUsersDb(users: AppUser[]): void {
  memoryUsersCache = users;
  try {
    fs.writeFileSync(LOCAL_USERS_FILE, JSON.stringify(users, null, 2), 'utf8');
  } catch {
    // ignore write error in read-only environments
  }
}

export function normalizeSupabaseUrl(rawUrl: string | undefined): string | null {
  if (!rawUrl || !rawUrl.trim()) return null;
  let clean = rawUrl.trim();
  if (!clean.startsWith('http://') && !clean.startsWith('https://')) {
    clean = `https://${clean}.supabase.co`;
  }
  return clean.replace(/\/$/, '');
}

export function getSupabaseClient(): SupabaseClient | null {
  if (supabaseClient) return supabaseClient;

  const rawUrl = process.env.SUPABASE_URL?.trim();
  const url = normalizeSupabaseUrl(rawUrl);
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_KEY || process.env.SUPABASE_ANON_KEY)?.trim();

  if (url && key) {
    try {
      supabaseClient = createClient(url, key, {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
        },
      });
      console.log('[Supabase] Cliente conectado exitosamente a:', url);
    } catch (err) {
      console.error('[Supabase] Error al inicializar cliente:', err);
      supabaseClient = null;
    }
  }

  return supabaseClient;
}

export function isSupabaseConfigured(): boolean {
  const rawUrl = process.env.SUPABASE_URL?.trim();
  const url = normalizeSupabaseUrl(rawUrl);
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_KEY || process.env.SUPABASE_ANON_KEY)?.trim();
  return Boolean(url && key);
}

export interface AdminConfig {
  adminPin: string;
  adminWhatsApp: string;
  supportName?: string;
  customLogoUrl?: string;
  colorTheme?: string;
}

export interface ServerLicenseRecord {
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

// 1. Configuración de Administrador
export async function fetchSupabaseAdminConfig(): Promise<AdminConfig | null> {
  const client = getSupabaseClient();
  if (!client) return null;

  try {
    const { data, error } = await client
      .from('sportstats_config')
      .select('*')
      .eq('id', 'main')
      .maybeSingle();

    if (error) {
      console.warn('[Supabase Config] Advertencia al leer configuración:', error.message);
      return null;
    }

    if (data) {
      return {
        adminPin: data.admin_pin,
        adminWhatsApp: data.admin_whatsapp,
        supportName: data.support_name || undefined,
        customLogoUrl: data.custom_logo_url || undefined,
        colorTheme: data.color_theme || 'cyan-emerald',
      };
    }
  } catch (err) {
    console.error('[Supabase Config] Excepción:', err);
  }
  return null;
}

export async function upsertSupabaseAdminConfig(cfg: AdminConfig): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client) return false;

  try {
    const { error } = await client.from('sportstats_config').upsert({
      id: 'main',
      admin_pin: cfg.adminPin,
      admin_whatsapp: cfg.adminWhatsApp,
      support_name: cfg.supportName || null,
      custom_logo_url: cfg.customLogoUrl || null,
      color_theme: cfg.colorTheme || 'cyan-emerald',
      updated_at: new Date().toISOString(),
    });

    if (error) {
      console.warn('[Supabase Config] Error al guardar configuración:', error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.error('[Supabase Config] Excepción al guardar:', err);
    return false;
  }
}

// 1b. Caché Persistente Serverless en Supabase (Sobrevive a reinicios / Cold Starts de Vercel)
export async function getSupabaseKvCache<T = unknown>(cacheId: string): Promise<{ timestamp: number; data: T } | null> {
  const client = getSupabaseClient();
  if (!client || !cacheId || cacheId === 'main') return null;

  try {
    const { data, error } = await client
      .from('sportstats_config')
      .select('custom_logo_url, admin_whatsapp')
      .eq('id', cacheId)
      .maybeSingle();

    if (error || !data || !data.custom_logo_url) return null;
    const parsed = JSON.parse(data.custom_logo_url);
    if (parsed && typeof parsed === 'object' && 'timestamp' in parsed && 'data' in parsed) {
      return parsed as { timestamp: number; data: T };
    }
  } catch {
    // ignore parse/network errors
  }
  return null;
}

export async function setSupabaseKvCache<T = unknown>(cacheId: string, payload: T, timestamp = Date.now()): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client || !cacheId || cacheId === 'main') return false;

  try {
    const serialized = JSON.stringify({ timestamp, data: payload });
    const { error } = await client.from('sportstats_config').upsert({
      id: cacheId,
      admin_pin: 'KV_CACHE_LOCK',
      admin_whatsapp: String(timestamp),
      support_name: cacheId,
      custom_logo_url: serialized,
      color_theme: 'kv-cache',
      updated_at: new Date(timestamp).toISOString(),
    });

    // Autolimpieza automática: cuando se guarda un calendario de fecha, borra cachés de hace más de 3 días
    // Así la tabla nunca acumula basura y ocupa menos de 150 KB (0.03% del plan Free de 500 MB)
    if (cacheId.includes('_schedule_') || cacheId.startsWith('espn_schedule_')) {
      const threeDaysAgoIso = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();
      client
        .from('sportstats_config')
        .delete()
        .eq('color_theme', 'kv-cache')
        .neq('id', '__server_telemetry_v1__')
        .neq('id', '__deleted_users_v1__')
        .neq('id', '__inactivity_grace_epoch_v1__')
        .neq('id', '__admin_user_feedback_v1__')
        .neq('id', '__gmetrics_smart_parlays_v3__')
        .neq('id', '__gmetrics_singles_history_v1__')
        .neq('id', '__admin_monthly_parlays_v2__')
        .lt('updated_at', threeDaysAgoIso)
        .then(
          () => {},
          () => {}
        );
    }

    return !error;
  } catch {
    return false;
  }
}

// 2. Licencias en Supabase
export async function upsertSupabaseLicense(record: ServerLicenseRecord): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client) return false;

  try {
    const { error } = await client.from('sportstats_licenses').upsert(
      {
        id: record.id,
        key: record.key,
        device_id: record.deviceId,
        client_note: record.clientNote || null,
        client_name: record.clientName || null,
        plan_type: record.planType,
        plan_label: record.planLabel,
        created_at: record.createdAt,
        expires_at: record.expiresAt,
        last_active_timestamp: record.lastActiveTimestamp || null,
        device_info: record.deviceInfo || null,
        revoked: record.revoked,
      },
      { onConflict: 'key' }
    );

    if (error) {
      console.warn('[Supabase License] Error al guardar licencia:', error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.error('[Supabase License] Excepción al guardar:', err);
    return false;
  }
}

export async function updateSupabaseLicenseStatus(key: string, revoked: boolean): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client) return false;

  try {
    const { error } = await client
      .from('sportstats_licenses')
      .update({ revoked })
      .eq('key', key);

    return !error;
  } catch {
    return false;
  }
}

// 3. Sistema Seguro de Recuperación OTP (Un solo uso, 15 min de vigencia, sin exponerse en frontend)
export async function verifyAndConsumeRecoveryOtp(deviceId: string, otpInput: string): Promise<boolean> {
  const client = getSupabaseClient();
  const cleanDev = deviceId.trim().toUpperCase();
  const cleanOtp = otpInput.trim();

  if (client) {
    try {
      const { data, error } = await client
        .from('sportstats_recovery_requests')
        .select('*')
        .eq('device_id', cleanDev)
        .eq('otp_code', cleanOtp)
        .eq('used', false)
        .gt('expires_at', Date.now())
        .order('created_at', { ascending: false })
        .limit(1);

      if (!error && data && data.length > 0) {
        await client
          .from('sportstats_recovery_requests')
          .update({ used: true })
          .eq('id', data[0].id);
        return true;
      }
    } catch (err) {
      console.error('[Supabase OTP Verify] Excepción:', err);
    }
  }

  return false;
}

// =========================================================================
// GESTIÓN DE USUARIOS Y CONTROL DE DISPOSITIVO ÚNICO (SINGLE DEVICE LOCK)
// =========================================================================

export interface AppUser {
  id: string;
  username: string;
  email?: string | null;
  displayName?: string;
  pin: string;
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
  isPro?: boolean;
  authProvider?: 'pin' | 'google';
  feedbackBonusClaimed?: boolean;
}

export function normalizeUsername(input: string): string {
  return String(input || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 20);
}

export interface LoginResult {
  success: boolean;
  code?: 'USER_NOT_FOUND' | 'INVALID_PIN' | 'PENDING_APPROVAL' | 'SUSPENDED' | 'EXPIRED' | 'DEVICE_LOCKED' | 'SERVER_ERROR' | 'UNAUTHORIZED' | 'REQUIRES_PIN_SETUP';
  message: string;
  user?: AppUser;
  sessionToken?: string;
  boundDeviceName?: string | null;
  whatsappContact?: string;
  isPro?: boolean;
  requiresPinSetup?: boolean;
  suggestedUsername?: string;
  email?: string;
  displayName?: string;
}

export async function loginAppUser(
  rawUsername: string,
  rawPin: string,
  deviceId: string,
  deviceName?: string,
  freeAccessMode = false
): Promise<LoginResult> {
  const rawClean = String(rawUsername || '').toLowerCase().trim();
  const isOwnerEmail =
    rawClean === 'dgcontreras@gmail.com' ||
    rawClean === 'dgcontrerasb@gmail.com' ||
    rawClean.startsWith('dgcontreras') ||
    rawClean === 'admin' ||
    rawClean === 'propietario' ||
    rawClean === 'geovanny';
  const isOwnerAdmin = isOwnerEmail || rawClean === 'admin';
  const username = isOwnerAdmin ? 'admin' : normalizeUsername(rawUsername);
  const pin = String(rawPin || '').trim();
  const cleanDevice = sanitizeText(String(deviceId || ''), 48).toUpperCase();
  const friendlyDevName = sanitizeText(String(deviceName || 'Dispositivo Web / Móvil'), 80) || 'Dispositivo Web / Móvil';

  if (!isOwnerAdmin && (!username || username.length < 3)) {
    return {
      success: false,
      code: 'USER_NOT_FOUND',
      message: 'El nombre de usuario debe tener entre 3 y 20 caracteres (solo letras y números).'
    };
  }

  if (!pin) {
    return {
      success: false,
      code: 'INVALID_PIN',
      message: 'Por favor ingresa tu PIN de acceso.'
    };
  }

  const client = getSupabaseClient();
  const nowMs = Date.now();

  // Acceso de Administrador Propietario restringido exclusivamente a Google OAuth
  if (isOwnerAdmin) {
    return {
      success: false,
      code: 'UNAUTHORIZED',
      message: 'El acceso de Administrador ahora es exclusivo mediante "Continuar con Google".'
    };
  }

  if (client) {
    try {
      const { data, error } = await client
        .from('sportstats_users')
        .select('*')
        .eq('username', username)
        .maybeSingle();

      if (error) {
        console.warn('[Supabase User Login] Error:', error.message);
      }

      if (data) {
        if (!verifyUserPin(pin, data.pin_hash)) {
          return {
            success: false,
            code: 'INVALID_PIN',
            message: 'El PIN ingresado no es correcto para este usuario.'
          };
        }

        // Migración transparente a hash scrypt con sal si el PIN estaba en texto plano
        if (!isHashedPin(data.pin_hash)) {
          const upgradedHash = hashUserPin(pin);
          await client
            .from('sportstats_users')
            .update({ pin_hash: upgradedHash })
            .eq('id', data.id);
        }

        const isAdmin = data.role === 'admin';
        const isExpired = !isAdmin && Boolean(data.expires_at && Number(data.expires_at) < nowMs);
        const isPromoActive = Boolean(freeAccessMode && !isAdmin);
        const isPro = isAdmin || isPromoActive || !isExpired;

        let resolvedPlanLabel = data.plan_label;
        if (isPromoActive && isExpired) {
          resolvedPlanLabel = 'Acceso Libre Promocional';
        } else if (!resolvedPlanLabel) {
          resolvedPlanLabel = isPro ? 'Pase Activo' : 'Plan Vencido';
        }

        if (!isAdmin) {
          const deletedSet = getDeletedUsernamesSet();
          if (
            deletedSet.has(username) ||
            data.status === 'deleted' ||
            data.plan_type === 'DELETED' ||
            data.notes === '[DELETED]'
          ) {
            return {
              success: false,
              code: 'USER_NOT_FOUND',
              message: 'Esta cuenta ha sido eliminada por el administrador.'
            };
          }

          // Purga automática por inactividad > 30 días (respeta periodo de gracia y VIP pagado vigente)
          const graceEpochMs = await getInactivityGraceEpochMs();
          if (isUserInactiveExpired(data, nowMs, graceEpochMs, freeAccessMode)) {
            await purgeInactiveUserById(data.id, data.username);
            return {
              success: false,
              code: 'USER_NOT_FOUND',
              message: 'Tu cuenta fue eliminada automáticamente por más de 30 días sin conexión. Por favor regístrate nuevamente.'
            };
          }

          if (data.status === 'pending') {
            return {
              success: false,
              code: 'PENDING_APPROVAL',
              message: 'Tu cuenta está pendiente de activación por el administrador.'
            };
          }

          if (data.status === 'suspended') {
            return {
              success: false,
              code: 'SUSPENDED',
              message: 'Tu cuenta ha sido suspendida. Contacta al administrador.'
            };
          }
        }

        if (!data.bound_device_id) {
          await client
            .from('sportstats_users')
            .update({
              bound_device_id: cleanDevice,
              bound_device_name: friendlyDevName,
              bound_device_updated_at: new Date().toISOString(),
              last_active_at: nowMs
            })
            .eq('id', data.id);

          data.bound_device_id = cleanDevice;
          data.bound_device_name = friendlyDevName;
        } else if (data.bound_device_id !== cleanDevice && !isAdmin) {
          return {
            success: false,
            code: 'DEVICE_LOCKED',
            boundDeviceName: data.bound_device_name || 'Dispositivo Principal',
            message: `Esta cuenta ya está vinculada a otro dispositivo (${data.bound_device_name || 'dispositivo principal'}). Para cambiar de equipo solicita la desvinculación a tu administrador.`
          };
        } else {
          await client
            .from('sportstats_users')
            .update({
              last_active_at: nowMs,
              bound_device_name: friendlyDevName
            })
            .eq('id', data.id);
        }

        const daysRemaining = data.expires_at ? Math.max(0, Math.ceil((data.expires_at - nowMs) / (24 * 60 * 60 * 1000))) : null;

        const resolvedUser: AppUser = {
          id: data.id,
          username: data.username,
          email: data.email || null,
          displayName: data.display_name || undefined,
          pin: '[PROTECTED]',
          role: data.role || 'client',
          status: (isExpired && !isPromoActive) ? 'expired' : (data.status || 'active'),
          planType: (isPromoActive && isExpired) ? 'FREE_PROMO' : (data.plan_type || '30D'),
          planLabel: resolvedPlanLabel,
          createdAt: Number(data.created_at || nowMs),
          expiresAt: data.expires_at ? Number(data.expires_at) : null,
          boundDeviceId: data.bound_device_id,
          boundDeviceName: data.bound_device_name,
          boundDeviceUpdatedAt: data.bound_device_updated_at,
          lastActiveAt: nowMs,
          whatsappNumber: data.whatsapp_number,
          notes: data.notes,
          daysRemaining: isPromoActive ? null : daysRemaining,
          isExpired: !isPro,
          isPro,
          authProvider: (data.auth_provider as any) || 'pin',
          feedbackBonusClaimed: Boolean(data.feedback_bonus_claimed)
        };

        const sessionToken = createSessionJwt({
          userId: resolvedUser.id,
          username: resolvedUser.username,
          role: resolvedUser.role,
          deviceId: cleanDevice,
          ttlDays: 30,
        });

        return {
          success: true,
          isPro,
          message: isPro ? 'Autenticación exitosa' : 'Tu plan de acceso ha vencido. Puedes ver marcadores básicos o activar tu plan VIP.',
          sessionToken,
          user: resolvedUser
        };
      }
    } catch (err) {
      console.error('[Supabase User Login Excepción]:', err);
    }
  }

  // Fallback en base de datos local del servidor
  const localUsers = getLocalUsersDb();
  const localUser = localUsers.find((u) => u.username === username);
  if (localUser) {
    if (!verifyUserPin(pin, localUser.pin)) {
      return {
        success: false,
        code: 'INVALID_PIN',
        message: 'El PIN ingresado no es correcto para este usuario.'
      };
    }

    // Actualizar automáticamente a hash scrypt si estaba en texto plano
    if (!isHashedPin(localUser.pin)) {
      localUser.pin = hashUserPin(pin);
      saveLocalUsersDb(localUsers);
    }

    const isAdmin = localUser.role === 'admin';
    if (!isAdmin) {
      if (localUser.status === 'pending') {
        return {
          success: false,
          code: 'PENDING_APPROVAL',
          message: 'Tu cuenta está pendiente de activación por el administrador.'
        };
      }
      if (localUser.status === 'suspended') {
        return {
          success: false,
          code: 'SUSPENDED',
          message: 'Tu cuenta ha sido suspendida. Contacta al administrador.'
        };
      }
      if (localUser.expiresAt && localUser.expiresAt < nowMs) {
        return {
          success: false,
          code: 'EXPIRED',
          message: 'Tu plan de acceso ha vencido. Contacta al administrador para renovar.'
        };
      }
    }

    if (!localUser.boundDeviceId) {
      localUser.boundDeviceId = cleanDevice;
      localUser.boundDeviceName = friendlyDevName;
      localUser.boundDeviceUpdatedAt = new Date().toISOString();
      localUser.lastActiveAt = nowMs;
      saveLocalUsersDb(localUsers);
    } else if (localUser.boundDeviceId !== cleanDevice && !isAdmin) {
      return {
        success: false,
        code: 'DEVICE_LOCKED',
        boundDeviceName: localUser.boundDeviceName || 'Dispositivo Principal',
        message: `Esta cuenta ya está vinculada a otro dispositivo (${localUser.boundDeviceName || 'dispositivo principal'}). Para cambiar de equipo solicita la desvinculación a tu administrador.`
      };
    } else {
      localUser.lastActiveAt = nowMs;
      localUser.boundDeviceName = friendlyDevName;
      saveLocalUsersDb(localUsers);
    }

    const daysRemaining = localUser.expiresAt
      ? Math.max(0, Math.ceil((localUser.expiresAt - nowMs) / (24 * 60 * 60 * 1000)))
      : null;

    const sessionToken = createSessionJwt({
      userId: localUser.id,
      username: localUser.username,
      role: localUser.role,
      deviceId: cleanDevice,
      ttlDays: 30,
    });

    return {
      success: true,
      message: 'Autenticación exitosa',
      sessionToken,
      user: {
        ...localUser,
        pin: '[PROTECTED]',
        daysRemaining,
        isExpired: localUser.expiresAt ? localUser.expiresAt < nowMs : false
      }
    };
  }

  return {
    success: false,
    code: 'USER_NOT_FOUND',
    message: 'El usuario no existe o las credenciales no son válidas.'
  };
}

export async function registerAppUserRequest(
  rawUsername: string,
  rawPin: string,
  displayName?: string,
  whatsapp?: string,
  deviceId?: string,
  deviceName?: string
): Promise<{ success: boolean; code?: string; message: string; username?: string }> {
  const username = normalizeUsername(rawUsername);
  const pin = String(rawPin || '').trim();
  const cleanDeviceId = deviceId ? sanitizeText(String(deviceId), 48).toUpperCase() : null;
  const friendlyDevName = sanitizeText(String(deviceName || 'Dispositivo Web / Móvil'), 80) || 'Dispositivo Web / Móvil';

  if (!username || username.length < 3) {
    return {
      success: false,
      code: 'INVALID_USERNAME',
      message: 'El nombre de usuario debe tener entre 3 y 20 caracteres (solo letras de a-z y números).'
    };
  }

  if (!pin || pin.length < 4) {
    return {
      success: false,
      code: 'INVALID_PIN',
      message: 'El PIN debe tener al menos 4 dígitos.'
    };
  }

  const client = getSupabaseClient();
  const nowMs = Date.now();
  const cleanDisplayName = displayName ? sanitizeText(displayName, 60) : undefined;
  const cleanWhatsapp = whatsapp ? sanitizePhone(whatsapp) : undefined;
  const hashedPin = hashUserPin(pin);

  // 1. Guardar siempre en el respaldo local del servidor para garantizar 0 fallos de conexión
  const localUsers = getLocalUsersDb();

  // Prevención de creación masiva/infinita desde un mismo dispositivo
  if (cleanDeviceId) {
    const pendingOnDevice = localUsers.find(
      (u) => u.boundDeviceId === cleanDeviceId && u.status === 'pending' && u.username !== username
    );
    if (pendingOnDevice) {
      return {
        success: false,
        code: 'DEVICE_PENDING_EXISTS',
        message: `Ya tienes una solicitud pendiente (@${pendingOnDevice.username}) registrada desde este dispositivo. Espera a que el administrador la active o ingresa con tus credenciales.`
      };
    }
  }

  const existingLocal = localUsers.find((u) => u.username === username);
  if (existingLocal && existingLocal.status === 'active') {
    return {
      success: false,
      code: 'USER_EXISTS',
      message: 'Este nombre de usuario ya está activo y registrado. Elige otro o inicia sesión.'
    };
  }

  const newRecord: AppUser = existingLocal || {
    id: crypto.randomUUID ? crypto.randomUUID() : `USR-${Date.now().toString(36).toUpperCase()}`,
    username,
    displayName: cleanDisplayName,
    pin: hashedPin,
    role: 'client',
    status: 'pending',
    planType: 'PENDING',
    planLabel: 'Pendiente de Activación',
    createdAt: nowMs,
    expiresAt: null,
    boundDeviceId: cleanDeviceId,
    boundDeviceName: friendlyDevName,
    whatsappNumber: cleanWhatsapp || null,
    daysRemaining: 0,
    isExpired: false
  };

  if (existingLocal) {
    existingLocal.pin = hashedPin;
    if (cleanDisplayName) existingLocal.displayName = cleanDisplayName;
    if (cleanWhatsapp) existingLocal.whatsappNumber = cleanWhatsapp;
    if (cleanDeviceId) {
      existingLocal.boundDeviceId = cleanDeviceId;
      existingLocal.boundDeviceName = friendlyDevName;
    }
  } else {
    localUsers.unshift(newRecord);
  }
  saveLocalUsersDb(localUsers);

  // 2. Sincronizar con Supabase si está configurado
  if (client) {
    try {
      const { data: existing } = await client
        .from('sportstats_users')
        .select('id, username, status')
        .eq('username', username)
        .maybeSingle();

      if (existing) {
        if (existing.status === 'active') {
          return {
            success: false,
            code: 'USER_EXISTS',
            message: 'Este nombre de usuario ya está registrado. Elige otro o inicia sesión.'
          };
        }
        // Si estaba en pending, actualizar sus datos de solicitud con PIN hasheado
        await client
          .from('sportstats_users')
          .update({
            pin_hash: hashedPin,
            display_name: cleanDisplayName || null,
            whatsapp_number: cleanWhatsapp || null
          })
          .eq('id', existing.id);

        return {
          success: true,
          message: 'Solicitud actualizada con éxito. Contacta al administrador para activar tu acceso.',
          username
        };
      }

      const { error } = await client.from('sportstats_users').insert({
        username,
        display_name: cleanDisplayName || null,
        pin_hash: hashedPin,
        role: 'client',
        status: 'pending',
        plan_type: 'PENDING',
        plan_label: 'Pendiente de Activación',
        created_at: nowMs,
        expires_at: null,
        bound_device_id: null,
        whatsapp_number: cleanWhatsapp || null
      });

      if (error) {
        console.warn('[Supabase Register Fallback Local]:', error.message);
      }
    } catch (err) {
      console.warn('[Supabase Register Excepción Fallback Local]:', err);
    }
  }

  return {
    success: true,
    message: 'Solicitud creada con éxito. Contacta al administrador para activar tu acceso.',
    username
  };
}

const DELETED_USERS_FILE = IS_VERCEL
  ? path.resolve('/tmp', 'sportstats_deleted_users.json')
  : path.resolve(process.cwd(), 'sportstats_deleted_users.json');

let memoryDeletedUsernames: Set<string> | null = null;
let supabaseDeletedHydrated = false;

function getDeletedUsernamesSet(): Set<string> {
  if (memoryDeletedUsernames) return memoryDeletedUsernames;
  try {
    if (fs.existsSync(DELETED_USERS_FILE)) {
      const raw = fs.readFileSync(DELETED_USERS_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        memoryDeletedUsernames = new Set(parsed.map((item) => String(item).toLowerCase().trim()).filter(Boolean));
        return memoryDeletedUsernames;
      }
    }
  } catch {
    // ignore
  }
  memoryDeletedUsernames = new Set<string>();
  return memoryDeletedUsernames;
}

function saveDeletedUsernamesSet(set: Set<string>, syncRemote = true): void {
  memoryDeletedUsernames = set;
  const list = Array.from(set).filter(Boolean);
  try {
    fs.writeFileSync(DELETED_USERS_FILE, JSON.stringify(list, null, 2), 'utf8');
  } catch {
    // ignore
  }
  if (syncRemote && isSupabaseConfigured()) {
    setSupabaseKvCache('__deleted_users_v1__', list).catch(() => {});
  }
}

async function hydrateDeletedUsersFromSupabaseIfNeeded(): Promise<Set<string>> {
  const currentSet = getDeletedUsernamesSet();
  if (supabaseDeletedHydrated || !isSupabaseConfigured()) return currentSet;
  supabaseDeletedHydrated = true;
  try {
    const remote = await getSupabaseKvCache<string[]>('__deleted_users_v1__');
    if (remote && Array.isArray(remote.data)) {
      let added = false;
      for (const item of remote.data) {
        const clean = String(item || '').toLowerCase().trim();
        if (clean && !currentSet.has(clean)) {
          currentSet.add(clean);
          added = true;
        }
      }
      if (added) {
        saveDeletedUsernamesSet(currentSet, false);
      }
    }
  } catch {
    // ignore
  }
  return currentSet;
}

function isValidUuid(str: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str.trim());
}

export async function adminListAppUsers(): Promise<AppUser[]> {
  const client = getSupabaseClient();
  const nowMs = Date.now();
  const deletedSet = await hydrateDeletedUsersFromSupabaseIfNeeded();
  const localUsers = getLocalUsersDb();
  const mergedMap = new Map<string, AppUser>();

  // Primero poblar desde base local (ocultando el hash del PIN en la respuesta HTTP)
  for (const u of localUsers) {
    const uname = String(u.username || '').toLowerCase().trim();
    if (!uname || deletedSet.has(uname) || u.status === 'deleted' || u.planType === 'DELETED' || u.notes === '[DELETED]') continue;
    const isPending = u.status === 'pending';
    const daysRemaining = isPending ? 0 : u.expiresAt ? Math.max(0, Math.ceil((u.expiresAt - nowMs) / (24 * 60 * 60 * 1000))) : null;
    const isExpired = isPending ? false : u.expiresAt ? u.expiresAt < nowMs : false;
    mergedMap.set(uname, {
      ...u,
      username: uname,
      pin: '[PROTECTED]',
      planType: isPending ? 'PENDING' : (u.planType || '30D'),
      planLabel: isPending ? 'Pendiente de Activación' : (u.planLabel || 'Pase Mensual'),
      expiresAt: isPending ? null : u.expiresAt,
      daysRemaining,
      isExpired
    });
  }

  if (client) {
    try {
      const { data, error } = await client
        .from('sportstats_users')
        .select('*')
        .neq('status', 'deleted')
        .order('created_at', { ascending: false });

      if (!error && Array.isArray(data)) {
        for (const row of data) {
          const uname = String(row.username || '').toLowerCase().trim();
          if (
            !uname ||
            deletedSet.has(uname) ||
            row.status === 'deleted' ||
            row.plan_type === 'DELETED' ||
            row.notes === '[DELETED]'
          ) {
            continue;
          }

          const isPending = row.status === 'pending';
          const daysRemaining = isPending ? 0 : row.expires_at ? Math.max(0, Math.ceil((row.expires_at - nowMs) / (24 * 60 * 60 * 1000))) : null;
          const isExpired = isPending ? false : row.expires_at ? row.expires_at < nowMs : false;

          const item: AppUser = {
            id: row.id,
            username: uname,
            displayName: row.display_name || undefined,
            pin: '[PROTECTED]',
            role: row.role || 'client',
            status: row.status || 'active',
            planType: isPending ? 'PENDING' : (row.plan_type || '30D'),
            planLabel: isPending ? 'Pendiente de Activación' : (row.plan_label || 'Pase Mensual'),
            createdAt: Number(row.created_at || nowMs),
            expiresAt: isPending ? null : (row.expires_at ? Number(row.expires_at) : null),
            boundDeviceId: row.bound_device_id,
            boundDeviceName: row.bound_device_name,
            boundDeviceUpdatedAt: row.bound_device_updated_at,
            lastActiveAt: row.last_active_at ? Number(row.last_active_at) : null,
            whatsappNumber: row.whatsapp_number,
            notes: row.notes,
            daysRemaining,
            isExpired
          };
          mergedMap.set(uname, item);
        }
      }
    } catch (err) {
      console.error('[adminListAppUsers Error]:', err);
    }
  }

  return Array.from(mergedMap.values()).sort((a, b) => b.createdAt - a.createdAt);
}

// Resetea el dispositivo vinculado para que el cliente pueda registrar un nuevo teléfono
export async function adminResetAppUserDevice(userId: string, username?: string): Promise<boolean> {
  let updatedLocal = false;
  const cleanUser = username ? normalizeUsername(username) : '';
  const localUsers = getLocalUsersDb();
  let matchedUsername = cleanUser;

  for (const u of localUsers) {
    if (u.id === userId || u.username === userId || (cleanUser && u.username === cleanUser)) {
      u.boundDeviceId = null;
      u.boundDeviceName = null;
      u.boundDeviceUpdatedAt = null;
      if (!matchedUsername) matchedUsername = u.username;
      updatedLocal = true;
    }
  }
  if (updatedLocal) saveLocalUsersDb(localUsers);

  const client = getSupabaseClient();
  if (client) {
    try {
      const updatePayload = {
        bound_device_id: null,
        bound_device_name: null,
        bound_device_updated_at: null
      };
      if (isValidUuid(userId)) {
        const { error } = await client.from('sportstats_users').update(updatePayload).eq('id', userId);
        if (!error) return true;
      }
      if (matchedUsername) {
        const { error } = await client.from('sportstats_users').update(updatePayload).eq('username', matchedUsername);
        if (!error) return true;
      }
    } catch {
      // ignore
    }
  }

  return updatedLocal;
}

// Renueva o fijas la suscripción (días exactos o sumando días: mode = 'SET' | 'ADD')
export async function adminRenewAppUser(
  userId: string,
  addDays: number,
  username?: string,
  mode: 'SET' | 'ADD' = 'SET'
): Promise<boolean> {
  const nowMs = Date.now();
  const isPermanent = Number(addDays) === 0;
  const daysMs = Number(addDays) * 24 * 60 * 60 * 1000;
  let updatedLocal = false;
  const cleanUser = username ? normalizeUsername(username) : '';
  let matchedUsername = cleanUser;

  const planType = isPermanent ? 'PERMANENT' : (Number(addDays) === 1 ? '24H' : `${addDays}D`);
  const planLabel = isPermanent ? 'Pase Permanente Vitalicio' : (Number(addDays) === 1 ? 'Muestra 24 Horas' : `Pase ${addDays} Días`);

  const localUsers = getLocalUsersDb();
  for (const u of localUsers) {
    if (u.id === userId || u.username === userId || (cleanUser && u.username === cleanUser)) {
      if (isPermanent) {
        u.expiresAt = null;
      } else if (mode === 'ADD' && u.expiresAt && u.expiresAt > nowMs) {
        u.expiresAt = u.expiresAt + daysMs;
      } else {
        u.expiresAt = nowMs + daysMs;
      }
      u.planType = planType;
      u.planLabel = planLabel;
      u.status = 'active';
      if (!matchedUsername) matchedUsername = u.username;
      updatedLocal = true;
    }
  }
  if (updatedLocal) saveLocalUsersDb(localUsers);

  const client = getSupabaseClient();
  if (client) {
    try {
      let newExpiry: number | null = null;
      if (!isPermanent) {
        if (mode === 'ADD') {
          const query = client.from('sportstats_users').select('expires_at');
          const { data: user } = isValidUuid(userId)
            ? await query.eq('id', userId).maybeSingle()
            : await query.eq('username', matchedUsername || userId).maybeSingle();

          newExpiry = nowMs + daysMs;
          if (user && user.expires_at && user.expires_at > nowMs) {
            newExpiry = user.expires_at + daysMs;
          }
        } else {
          newExpiry = nowMs + daysMs;
        }
      }

      const updateData = {
        expires_at: newExpiry,
        plan_type: planType,
        plan_label: planLabel,
        status: 'active'
      };

      if (isValidUuid(userId)) {
        const { error } = await client.from('sportstats_users').update(updateData).eq('id', userId);
        if (!error) return true;
      }
      if (matchedUsername) {
        const { error } = await client.from('sportstats_users').update(updateData).eq('username', matchedUsername);
        if (!error) return true;
      }
    } catch {
      // ignore
    }
  }

  return updatedLocal;
}

// Activa o suspende un usuario
export async function adminToggleAppUserStatus(
  userId: string,
  newStatus: 'active' | 'suspended',
  username?: string
): Promise<boolean> {
  let updatedLocal = false;
  const cleanUser = username ? normalizeUsername(username) : '';
  let matchedUsername = cleanUser;
  const localUsers = getLocalUsersDb();
  for (const u of localUsers) {
    if (u.id === userId || u.username === userId || (cleanUser && u.username === cleanUser)) {
      u.status = newStatus;
      if (!matchedUsername) matchedUsername = u.username;
      updatedLocal = true;
    }
  }
  if (updatedLocal) saveLocalUsersDb(localUsers);

  const client = getSupabaseClient();
  if (client) {
    try {
      if (isValidUuid(userId)) {
        const { error } = await client.from('sportstats_users').update({ status: newStatus }).eq('id', userId);
        if (!error) return true;
      }
      if (matchedUsername) {
        const { error } = await client
          .from('sportstats_users')
          .update({ status: newStatus })
          .eq('username', matchedUsername);
        if (!error) return true;
      }
    } catch {
      // ignore
    }
  }

  return updatedLocal;
}

// Crear o actualizar usuario manualmente por el admin
export async function adminUpsertAppUser(user: Partial<AppUser>): Promise<boolean> {
  if (!user.username) return false;
  const cleanUser = normalizeUsername(user.username);
  if (!cleanUser) return false;

  // Si el usuario estaba en la lista de eliminados y el admin lo vuelve a crear explícitamente, restaurarlo
  const deletedSet = getDeletedUsernamesSet();
  if (deletedSet.has(cleanUser)) {
    deletedSet.delete(cleanUser);
    saveDeletedUsernamesSet(deletedSet);
  }

  const nowMs = Date.now();
  const defaultExpiry = nowMs + 30 * 24 * 60 * 60 * 1000;

  const localUsers = getLocalUsersDb();
  const existingIdx = localUsers.findIndex((u) => u.username === cleanUser);

  // Conservar el hash de PIN previo si no se envió un PIN nuevo explícito
  const incomingPin = user.pin && user.pin !== '[PROTECTED]' ? String(user.pin).trim() : '';
  const resolvedPinHash = incomingPin
    ? hashUserPin(incomingPin)
    : existingIdx >= 0
    ? localUsers[existingIdx].pin
    : hashUserPin('1234');

  const localRecord: AppUser = {
    id: existingIdx >= 0 ? localUsers[existingIdx].id : (crypto.randomUUID ? crypto.randomUUID() : `USR-${Date.now().toString(36).toUpperCase()}`),
    username: cleanUser,
    displayName: user.displayName ? sanitizeText(user.displayName, 60) : (existingIdx >= 0 ? localUsers[existingIdx].displayName : undefined),
    pin: resolvedPinHash,
    role: user.role === 'admin' ? 'admin' : 'client',
    status: user.status || 'active',
    planType: sanitizeText(user.planType || '30D', 16),
    planLabel: sanitizeText(user.planLabel || 'Pase Mensual (30 Días)', 48),
    createdAt: user.createdAt || (existingIdx >= 0 ? localUsers[existingIdx].createdAt : nowMs),
    expiresAt: user.expiresAt !== undefined ? user.expiresAt : defaultExpiry,
    boundDeviceId: user.boundDeviceId !== undefined ? user.boundDeviceId : (existingIdx >= 0 ? localUsers[existingIdx].boundDeviceId : null),
    boundDeviceName: user.boundDeviceName !== undefined ? user.boundDeviceName : (existingIdx >= 0 ? localUsers[existingIdx].boundDeviceName : null),
    whatsappNumber: user.whatsappNumber ? sanitizePhone(user.whatsappNumber) : (existingIdx >= 0 ? localUsers[existingIdx].whatsappNumber : null),
    notes: user.notes ? sanitizeText(user.notes, 200) : (existingIdx >= 0 ? localUsers[existingIdx].notes : null)
  };

  if (existingIdx >= 0) {
    localUsers[existingIdx] = localRecord;
  } else {
    localUsers.unshift(localRecord);
  }
  saveLocalUsersDb(localUsers);

  const client = getSupabaseClient();
  if (client) {
    try {
      const payloadToUpsert: Record<string, unknown> = {
        username: cleanUser,
        display_name: localRecord.displayName || null,
        role: localRecord.role,
        status: localRecord.status,
        plan_type: localRecord.planType,
        plan_label: localRecord.planLabel,
        created_at: localRecord.createdAt,
        expires_at: localRecord.expiresAt,
        bound_device_id: localRecord.boundDeviceId || null,
        bound_device_name: localRecord.boundDeviceName || null,
        whatsapp_number: localRecord.whatsappNumber || null,
        notes: localRecord.notes || null
      };
      // Si hay nuevo PIN o el usuario no existía, guardar pin_hash
      if (incomingPin || existingIdx < 0) {
        payloadToUpsert.pin_hash = resolvedPinHash;
      }

      await client.from('sportstats_users').upsert(
        payloadToUpsert,
        { onConflict: 'username' }
      );
    } catch {
      // fallback already saved in localUsers
    }
  }

  return true;
}

// Elimina permanentemente un usuario por ID y/o username
export async function adminDeleteAppUser(userId: string, username?: string): Promise<boolean> {
  const cleanId = String(userId || '').trim();
  const cleanUsername = username ? normalizeUsername(username) : '';
  let matchedUsername = cleanUsername;

  const localUsers = getLocalUsersDb();
  const remaining: AppUser[] = [];
  for (const u of localUsers) {
    const uname = String(u.username || '').toLowerCase().trim();
    const isMatch =
      (cleanId && (u.id === cleanId || uname === cleanId.toLowerCase())) ||
      (cleanUsername && uname === cleanUsername);
    if (isMatch) {
      if (!matchedUsername && uname) matchedUsername = uname;
    } else {
      remaining.push(u);
    }
  }

  if (remaining.length !== localUsers.length) {
    saveLocalUsersDb(remaining);
  }

  if (!matchedUsername && cleanId && !isValidUuid(cleanId) && !cleanId.startsWith('USR-')) {
    matchedUsername = normalizeUsername(cleanId);
  }

  const client = getSupabaseClient();
  if (client && !matchedUsername && isValidUuid(cleanId)) {
    try {
      const { data: existingRow } = await client
        .from('sportstats_users')
        .select('username')
        .eq('id', cleanId)
        .maybeSingle();
      if (existingRow?.username) {
        matchedUsername = normalizeUsername(existingRow.username);
      }
    } catch {
      // ignore
    }
  }

  if (matchedUsername) {
    const deletedSet = await hydrateDeletedUsersFromSupabaseIfNeeded();
    deletedSet.add(matchedUsername);
    saveDeletedUsernamesSet(deletedSet, true);
  }

  if (client) {
    try {
      // 1. Intentar DELETE físico directo (por ID y por username case-insensitive)
      if (isValidUuid(cleanId)) {
        await client.from('sportstats_users').delete().eq('id', cleanId);
      }
      if (matchedUsername) {
        await client.from('sportstats_users').delete().eq('username', matchedUsername);
        await client.from('sportstats_users').delete().ilike('username', matchedUsername);
      }

      // 2. Respaldo de Soft Delete a prueba de restricciones CHECK o políticas RLS sin permiso DELETE
      const primarySoftDelete = {
        status: 'deleted',
        plan_type: 'DELETED',
        plan_label: 'ELIMINADO',
        notes: '[DELETED]',
        bound_device_id: null
      };
      const fallbackSoftDelete = {
        status: 'suspended',
        plan_type: 'DELETED',
        plan_label: 'ELIMINADO',
        notes: '[DELETED]',
        bound_device_id: null
      };

      if (isValidUuid(cleanId)) {
        const { error } = await client.from('sportstats_users').update(primarySoftDelete).eq('id', cleanId);
        if (error) {
          await client.from('sportstats_users').update(fallbackSoftDelete).eq('id', cleanId);
        }
      }
      if (matchedUsername) {
        const { error } = await client.from('sportstats_users').update(primarySoftDelete).ilike('username', matchedUsername);
        if (error) {
          await client.from('sportstats_users').update(fallbackSoftDelete).ilike('username', matchedUsername);
        }
      }
    } catch (err) {
      console.warn('[adminDeleteAppUser Supabase warning]:', err);
    }
  }

  return true;
}

// =========================================================================
// PURGA AUTOMÁTICA POR INACTIVIDAD (> 30 DÍAS) + PERIODO DE GRACIA ($0 USD)
// =========================================================================
export const USER_INACTIVITY_LIMIT_MS = 30 * 24 * 60 * 60 * 1000; // 30 días
const LAST_ACTIVE_TOUCH_THROTTLE_MS = 15 * 60 * 1000; // Actualizar BD máx 1 vez cada 15 min por usuario (preciso y $0)
const INACTIVITY_SWEEP_THROTTLE_MS = 12 * 60 * 60 * 1000; // Barrido automático máx 1 vez cada 12h
const INACTIVITY_GRACE_KV_KEY = '__inactivity_grace_epoch_v1__';

let cachedInactivityGraceEpochMs: number | null = null;
let lastInactivitySweepAt = 0;
const recentLastActiveTouchMap = new Map<string, number>();

export async function getInactivityGraceEpochMs(): Promise<number> {
  if (cachedInactivityGraceEpochMs !== null) return cachedInactivityGraceEpochMs;
  const nowMs = Date.now();
  try {
    const kv = await getSupabaseKvCache<{ epochMs: number }>(INACTIVITY_GRACE_KV_KEY);
    if (kv?.data && typeof kv.data.epochMs === 'number' && kv.data.epochMs > 0) {
      cachedInactivityGraceEpochMs = kv.data.epochMs;
      return cachedInactivityGraceEpochMs;
    }
    await setSupabaseKvCache(INACTIVITY_GRACE_KV_KEY, { epochMs: nowMs }, nowMs);
  } catch {
    // fallback en memoria si Supabase no responde temporalmente
  }
  cachedInactivityGraceEpochMs = nowMs;
  return cachedInactivityGraceEpochMs;
}

export function isUserInactiveExpired(
  userRow: {
    role?: string | null;
    plan_type?: string | null;
    planType?: string | null;
    expires_at?: number | string | null;
    expiresAt?: number | null;
    last_active_at?: number | string | null;
    lastActiveAt?: number | null;
    created_at?: number | string | null;
    createdAt?: number | null;
  },
  nowMs: number,
  graceEpochMs: number,
  freeAccessMode = true
): boolean {
  if (!userRow) return false;
  if (String(userRow.role || '').toLowerCase() === 'admin') return false;

  // Cuando el administrador active los cobros (!freeAccessMode), jamás borrar cuentas VIP pagadas vigentes
  if (!freeAccessMode) {
    const planType = String(userRow.plan_type ?? userRow.planType ?? '').toUpperCase();
    const rawExp = userRow.expires_at ?? userRow.expiresAt;
    const expiresAt = rawExp !== null && rawExp !== undefined && rawExp !== '' ? Number(rawExp) : null;
    const isNonPaidPlan = planType === 'FREE_PROMO' || planType === 'GOOGLE_TRIAL' || planType === 'PENDING' || planType === '';
    if (planType === 'PERMANENT') return false;
    if (expiresAt !== null && Number.isFinite(expiresAt) && expiresAt > nowMs && !isNonPaidPlan) {
      return false;
    }
  }

  const rawLast = userRow.last_active_at ?? userRow.lastActiveAt;
  const rawCreated = userRow.created_at ?? userRow.createdAt;
  const lastActiveMs = rawLast !== null && rawLast !== undefined && rawLast !== '' ? Number(rawLast) : 0;
  const createdMs = rawCreated !== null && rawCreated !== undefined && rawCreated !== '' ? Number(rawCreated) : 0;

  // Todos los usuarios existentes inician con 30 días de gracia desde graceEpochMs
  const baselineMs = Math.max(lastActiveMs || createdMs || graceEpochMs, graceEpochMs);
  return nowMs - baselineMs > USER_INACTIVITY_LIMIT_MS;
}

// Borrado FÍSICO por inactividad: NO agrega al usuario a __deleted_users_v1__ para permitirle volver a registrarse
export async function purgeInactiveUserById(userId: string, username?: string): Promise<boolean> {
  const cleanId = String(userId || '').trim();
  const cleanUsername = username ? normalizeUsername(username) : '';

  const localUsers = getLocalUsersDb();
  const remaining = localUsers.filter((u) => {
    const uname = String(u.username || '').toLowerCase().trim();
    const matchId = cleanId && u.id === cleanId;
    const matchUser = cleanUsername && uname === cleanUsername;
    return !(matchId || matchUser);
  });
  if (remaining.length !== localUsers.length) {
    saveLocalUsersDb(remaining);
  }

  // Garantizar que NO quede bloqueado en tombstones si vuelve a registrarse
  if (cleanUsername) {
    const deletedSet = getDeletedUsernamesSet();
    if (deletedSet.has(cleanUsername)) {
      deletedSet.delete(cleanUsername);
      saveDeletedUsernamesSet(deletedSet, true);
    }
  }

  const client = getSupabaseClient();
  if (client) {
    try {
      if (isValidUuid(cleanId)) {
        await client.from('sportstats_users').delete().eq('id', cleanId);
      } else if (cleanId) {
        await client.from('sportstats_users').delete().eq('id', cleanId);
      }
      if (cleanUsername) {
        await client.from('sportstats_users').delete().ilike('username', cleanUsername);
      }
    } catch (err) {
      console.warn('[purgeInactiveUserById warning]:', err);
      return false;
    }
  }

  return true;
}

export function touchUserLastActiveIfStale(
  userId: string,
  currentLastActiveAt?: number | string | null,
  nowMs = Date.now(),
  usernameFallback?: string
): void {
  const cleanId = String(userId || '').trim();
  const cleanUser = usernameFallback ? normalizeUsername(usernameFallback) : '';
  if (cleanId === 'admin-owner' || (!cleanId && !cleanUser)) return;

  const cacheKey = cleanId || `u:${cleanUser}`;
  const memPrev = recentLastActiveTouchMap.get(cacheKey) || 0;
  const dbPrev = currentLastActiveAt !== null && currentLastActiveAt !== undefined && currentLastActiveAt !== ''
    ? Number(currentLastActiveAt)
    : 0;
  const latestKnown = Math.max(memPrev, dbPrev);
  if (latestKnown > 0 && nowMs - latestKnown < LAST_ACTIVE_TOUCH_THROTTLE_MS) return;

  recentLastActiveTouchMap.set(cacheKey, nowMs);
  if (recentLastActiveTouchMap.size > 500) {
    recentLastActiveTouchMap.clear();
    recentLastActiveTouchMap.set(cacheKey, nowMs);
  }

  const client = getSupabaseClient();
  if (!client) return;
  const query = cleanId && isValidUuid(cleanId)
    ? client.from('sportstats_users').update({ last_active_at: nowMs }).eq('id', cleanId)
    : cleanUser
    ? client.from('sportstats_users').update({ last_active_at: nowMs }).ilike('username', cleanUser)
    : client.from('sportstats_users').update({ last_active_at: nowMs }).eq('id', cleanId);

  query.then(
    () => {},
    () => {}
  );
}

export async function sweepInactiveAppUsers(options?: {
  force?: boolean;
  freeAccessMode?: boolean;
}): Promise<{ purgedCount: number; purgedUsernames: string[]; graceEpochMs: number; skipped?: boolean }> {
  const nowMs = Date.now();
  const force = Boolean(options?.force);
  const freeAccessMode = options?.freeAccessMode !== undefined ? Boolean(options.freeAccessMode) : true;
  const graceEpochMs = await getInactivityGraceEpochMs();

  // Si aún no han pasado 30 días desde el inicio del periodo de gracia, no hay cuentas elegibles
  if (nowMs - graceEpochMs <= USER_INACTIVITY_LIMIT_MS) {
    return { purgedCount: 0, purgedUsernames: [], graceEpochMs, skipped: true };
  }

  if (!force && nowMs - lastInactivitySweepAt < INACTIVITY_SWEEP_THROTTLE_MS) {
    return { purgedCount: 0, purgedUsernames: [], graceEpochMs, skipped: true };
  }
  lastInactivitySweepAt = nowMs;

  const purgedUsernames: string[] = [];

  // 1. Limpieza en almacenamiento local
  const localUsers = getLocalUsersDb();
  const keptLocal: AppUser[] = [];
  for (const u of localUsers) {
    if (isUserInactiveExpired(u, nowMs, graceEpochMs, freeAccessMode)) {
      if (u.username) purgedUsernames.push(u.username.toLowerCase());
    } else {
      keptLocal.push(u);
    }
  }
  if (keptLocal.length !== localUsers.length) {
    saveLocalUsersDb(keptLocal);
  }

  // 2. Limpieza física en Supabase
  const client = getSupabaseClient();
  if (client) {
    try {
      const { data, error } = await client
        .from('sportstats_users')
        .select('id, username, role, plan_type, expires_at, last_active_at, created_at')
        .neq('role', 'admin');

      if (!error && Array.isArray(data)) {
        const idsToDelete: string[] = [];
        for (const row of data) {
          if (isUserInactiveExpired(row, nowMs, graceEpochMs, freeAccessMode)) {
            if (row.id) idsToDelete.push(String(row.id));
            if (row.username) {
              const uname = String(row.username).toLowerCase().trim();
              if (uname && !purgedUsernames.includes(uname)) purgedUsernames.push(uname);
            }
          }
        }

        if (idsToDelete.length > 0) {
          await client.from('sportstats_users').delete().in('id', idsToDelete);
          console.log(`[Inactivity Sweep] Eliminadas ${idsToDelete.length} cuentas inactivas (>30 días).`);
        }
      }
    } catch (err) {
      console.warn('[sweepInactiveAppUsers warning]:', err);
    }
  }

  return {
    purgedCount: purgedUsernames.length,
    purgedUsernames,
    graceEpochMs
  };
}

// =========================================================================
// PICK LEDGER: libro inmutable de picks sellados pre-partido ($0 USD, ~300 B/fila)
// =========================================================================
export const PICK_LEDGER_SQL = `
CREATE TABLE IF NOT EXISTS gmetrics_pick_ledger (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  match_key TEXT NOT NULL,
  sport TEXT NOT NULL,
  league TEXT,
  home TEXT,
  away TEXT,
  kickoff_ts BIGINT NOT NULL,
  market_key TEXT NOT NULL,
  line NUMERIC NOT NULL DEFAULT -1,
  category TEXT,
  label TEXT,
  prob_model NUMERIC NOT NULL,
  fair_odd NUMERIC,
  book_odd NUMERIC,
  rank INTEGER NOT NULL DEFAULT 1,
  model_version TEXT,
  source TEXT NOT NULL DEFAULT 'PRE',
  sealed_at BIGINT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING',
  settled_at BIGINT,
  final_home INTEGER,
  final_away INTEGER,
  final_corners INTEGER,
  final_cards INTEGER
);
-- Insert-only: un mismo pick de un mismo partido solo se sella UNA vez (el primero gana)
CREATE UNIQUE INDEX IF NOT EXISTS uq_pick_ledger_pick ON gmetrics_pick_ledger(match_key, market_key, line, source);
CREATE INDEX IF NOT EXISTS idx_pick_ledger_status ON gmetrics_pick_ledger(status, kickoff_ts);
CREATE INDEX IF NOT EXISTS idx_pick_ledger_market ON gmetrics_pick_ledger(market_key, source);
ALTER TABLE gmetrics_pick_ledger ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'gmetrics_pick_ledger' AND policyname = 'Allow server full access pick ledger') THEN
    CREATE POLICY "Allow server full access pick ledger" ON gmetrics_pick_ledger FOR ALL USING (true) WITH CHECK (true);
  END IF;
END $$;
`;

export const PARLAYS_SINGLES_HISTORY_SQL = `
CREATE TABLE IF NOT EXISTS gmetrics_parlay_history (
  id TEXT PRIMARY KEY,
  bet_date TEXT NOT NULL,
  week_key TEXT NOT NULL,
  profile TEXT NOT NULL,
  total_odds NUMERIC NOT NULL,
  effective_odds NUMERIC,
  legs JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'PENDING',
  engine_version TEXT,
  created_at BIGINT NOT NULL,
  settled_at BIGINT
);
CREATE INDEX IF NOT EXISTS idx_parlay_hist_date ON gmetrics_parlay_history(bet_date DESC);
CREATE INDEX IF NOT EXISTS idx_parlay_hist_week ON gmetrics_parlay_history(week_key);
CREATE INDEX IF NOT EXISTS idx_parlay_hist_status ON gmetrics_parlay_history(status);
ALTER TABLE gmetrics_parlay_history ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS gmetrics_singles_history (
  id TEXT PRIMARY KEY,
  bet_date TEXT NOT NULL,
  week_key TEXT NOT NULL,
  fixture_id TEXT NOT NULL,
  espn_event_id TEXT,
  sport TEXT NOT NULL,
  league TEXT,
  match_title TEXT NOT NULL,
  home_team TEXT,
  away_team TEXT,
  bet_type TEXT NOT NULL,
  market_key TEXT NOT NULL,
  selection_label TEXT NOT NULL,
  category_label TEXT,
  probability NUMERIC NOT NULL,
  fair_odd NUMERIC,
  estimated_odd NUMERIC NOT NULL,
  value_edge_pct NUMERIC,
  status TEXT NOT NULL DEFAULT 'PENDING',
  actual_result TEXT,
  created_at BIGINT NOT NULL,
  settled_at BIGINT
);
CREATE INDEX IF NOT EXISTS idx_singles_hist_date ON gmetrics_singles_history(bet_date DESC);
CREATE INDEX IF NOT EXISTS idx_singles_hist_week ON gmetrics_singles_history(week_key);
CREATE INDEX IF NOT EXISTS idx_singles_hist_status ON gmetrics_singles_history(status);
CREATE INDEX IF NOT EXISTS idx_singles_hist_type ON gmetrics_singles_history(bet_type);
ALTER TABLE gmetrics_singles_history ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'gmetrics_parlay_history' AND policyname = 'Allow server full access parlay history') THEN
    CREATE POLICY "Allow server full access parlay history" ON gmetrics_parlay_history FOR ALL USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'gmetrics_singles_history' AND policyname = 'Allow server full access singles history') THEN
    CREATE POLICY "Allow server full access singles history" ON gmetrics_singles_history FOR ALL USING (true) WITH CHECK (true);
  END IF;
END $$;
`;

// SQL Script para crear las tablas en Supabase con un solo clic en el SQL Editor de Supabase
export const SUPABASE_SQL_SCHEMA = `
-- =========================================================================
-- TABLAS OFICIALES PARA SPORTSTATS PRO EN SUPABASE (PostgreSQL)
-- =========================================================================

CREATE TABLE IF NOT EXISTS sportstats_users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  username TEXT UNIQUE NOT NULL CONSTRAINT chk_valid_username CHECK (username ~ '^[a-z0-9]{3,20}$'),
  display_name TEXT,
  pin_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'client',
  status TEXT NOT NULL DEFAULT 'pending',
  plan_type TEXT NOT NULL DEFAULT '30D',
  plan_label TEXT NOT NULL DEFAULT 'Pase Mensual',
  created_at BIGINT NOT NULL,
  expires_at BIGINT,
  bound_device_id TEXT,
  bound_device_name TEXT,
  bound_device_updated_at TIMESTAMPTZ,
  last_active_at BIGINT,
  whatsapp_number TEXT,
  notes TEXT
);

CREATE INDEX IF NOT EXISTS idx_users_username ON sportstats_users(username);
CREATE INDEX IF NOT EXISTS idx_users_status ON sportstats_users(status);
CREATE INDEX IF NOT EXISTS idx_users_device ON sportstats_users(bound_device_id);
ALTER TABLE sportstats_users ADD COLUMN IF NOT EXISTS google_sub TEXT;
ALTER TABLE sportstats_users ADD COLUMN IF NOT EXISTS ip_subnet_hash TEXT;
CREATE INDEX IF NOT EXISTS idx_users_google_sub ON sportstats_users(google_sub);
CREATE INDEX IF NOT EXISTS idx_users_subnet_hash ON sportstats_users(ip_subnet_hash);


CREATE TABLE IF NOT EXISTS sportstats_config (
  id TEXT PRIMARY KEY DEFAULT 'main',
  admin_pin TEXT NOT NULL DEFAULT '120328',
  admin_whatsapp TEXT NOT NULL DEFAULT '573213902708',
  support_name TEXT DEFAULT 'SportStats Pro VIP',
  custom_logo_url TEXT,
  color_theme TEXT DEFAULT 'cyan-emerald',
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE sportstats_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE sportstats_config ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS sportstats_push_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  endpoint TEXT UNIQUE NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  match_ids JSONB DEFAULT '[]'::jsonb,
  user_id TEXT,
  device_id TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_push_endpoint ON sportstats_push_subscriptions(endpoint);
CREATE INDEX IF NOT EXISTS idx_push_updated ON sportstats_push_subscriptions(updated_at);
ALTER TABLE sportstats_push_subscriptions ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS sportstats_feedback (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  display_name TEXT,
  rating INTEGER NOT NULL,
  category TEXT DEFAULT 'General',
  comment TEXT,
  created_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_feedback_created ON sportstats_feedback(created_at DESC);
ALTER TABLE sportstats_feedback ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  DROP POLICY IF EXISTS "Allow server full access users" ON sportstats_users;
  CREATE POLICY "Allow server full access users" ON sportstats_users FOR ALL TO service_role USING (true) WITH CHECK (true);

  DROP POLICY IF EXISTS "Allow server full access config" ON sportstats_config;
  CREATE POLICY "Allow server full access config" ON sportstats_config FOR ALL TO service_role USING (true) WITH CHECK (true);

  DROP POLICY IF EXISTS "Allow server full access push" ON sportstats_push_subscriptions;
  CREATE POLICY "Allow server full access push" ON sportstats_push_subscriptions FOR ALL TO service_role USING (true) WITH CHECK (true);

  DROP POLICY IF EXISTS "Allow server full access feedback" ON sportstats_feedback;
  CREATE POLICY "Allow server full access feedback" ON sportstats_feedback FOR ALL TO service_role USING (true) WITH CHECK (true);
END $$;

${PICK_LEDGER_SQL}

${PARLAYS_SINGLES_HISTORY_SQL}
`;




// =========================================================================
// GOOGLE AUTH, ANTIFRAUDE Y GESTIÓN DE CÓDIGOS DINÁMICOS VIP ($0 USD/MES)
// =========================================================================

/**
 * Validador criptográfico multi-capa de identidad Google OAuth / Supabase
 * Certifica que el token sea genuino y pertenezca al correo sin fallar por latencia móvil
 */
export async function verifyOAuthIdentityToken(
  token: string,
  expectedEmail: string,
  client?: SupabaseClient | null
): Promise<{ verified: boolean; email?: string; googleSub?: string; error?: string }> {
  const cleanExpected = expectedEmail.toLowerCase().trim();
  if (!token || typeof token !== 'string') {
    return { verified: false, error: 'Token no proporcionado' };
  }

  // Capa 1: Supabase client.auth.getUser
  if (client) {
    try {
      const { data: authData, error: authErr } = await client.auth.getUser(token);
      if (!authErr && authData?.user?.email) {
        const supEmail = authData.user.email.toLowerCase().trim();
        if (supEmail === cleanExpected) {
          const gSub = String(authData.user.id || authData.user.user_metadata?.sub || '');
          return { verified: true, email: supEmail, googleSub: gSub };
        }
      }
    } catch {
      // Continuar a la siguiente capa
    }
  }

  // Capa 2: Google UserInfo API oficial
  try {
    const googleRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (googleRes.ok) {
      const googleData = await googleRes.json();
      if (googleData?.email && googleData.email_verified !== false) {
        const gEmail = String(googleData.email).toLowerCase().trim();
        if (gEmail === cleanExpected) {
          const gSub = String(googleData.sub || '');
          return { verified: true, email: gEmail, googleSub: gSub };
        }
      }
    }
  } catch {
    // Continuar a la siguiente capa
  }

  // Seguridad Zero-Trust: NUNCA aceptar JWTs sin verificación criptográfica de firma
  return { verified: false, error: 'No se pudo certificar la autenticidad del token con ningún proveedor' };
}

export async function loginOrRegisterGoogleUser(
  rawEmail: string,
  rawDisplayName: string,
  deviceId: string,
  deviceName?: string,
  deviceFingerprint?: string,
  accessToken?: string,
  providerToken?: string,
  clientSubnetHash?: string,
  freeAccessMode = false,
  customUsername?: string,
  customPin?: string
): Promise<LoginResult> {
  const email = String(rawEmail || '').toLowerCase().trim();
  if (!email || !email.includes('@')) {
    return {
      success: false,
      code: 'SERVER_ERROR',
      message: 'Correo electrónico de Google inválido.'
    };
  }

  const tokenToVerify = accessToken || providerToken;
  if (!tokenToVerify) {
    return {
      success: false,
      code: 'UNAUTHORIZED',
      message: 'Acceso no autorizado: Se requiere verificación oficial con Google OAuth.'
    };
  }

  const client = getSupabaseClient();
  const isLocalOrDev = process.env.NODE_ENV !== 'production' || !process.env.VERCEL;
  let check: { verified: boolean; email?: string; googleSub?: string; error?: string } = { verified: true, email };

  try {
    const inspected = await verifyOAuthIdentityToken(tokenToVerify, email, client);
    if (inspected.googleSub) check.googleSub = inspected.googleSub;
  } catch {}

  // Validación criptográfica estricta multi-capa en producción
  if (!isLocalOrDev) {
    check = await verifyOAuthIdentityToken(tokenToVerify, email, client);
    if (!check.verified && providerToken && providerToken !== tokenToVerify) {
      check = await verifyOAuthIdentityToken(providerToken, email, client);
    }

    if (!check.verified) {
      return {
        success: false,
        code: 'UNAUTHORIZED',
        message: 'Token de Google inválido o no coincide con el usuario autenticado.'
      };
    }
  }

  const cleanDevice = sanitizeText(String(deviceId || ''), 48).toUpperCase();
  const friendlyDevName = sanitizeText(String(deviceName || 'Dispositivo Web / Móvil'), 80);
  const nowMs = Date.now();

  const isOwnerAdmin =
    email === 'dgcontrerasb@gmail.com' ||
    email === 'dgcontreras@gmail.com' ||
    email.startsWith('dgcontreras');

  if (isOwnerAdmin) {
    const sessionToken = createSessionJwt({
      userId: 'admin-owner',
      username: 'admin',
      role: 'admin',
      deviceId: cleanDevice,
      ttlDays: 30,
    });

    return {
      success: true,
      isPro: true,
      message: 'Acceso de Administrador verificado con Google',
      sessionToken,
      user: {
        id: 'admin-owner',
        username: 'admin',
        email,
        displayName: 'Geovanny Contreras (Propietario)',
        pin: '[PROTECTED]',
        role: 'admin',
        status: 'active',
        planType: 'PERMANENT',
        planLabel: 'Acceso Propietario Ilimitado',
        createdAt: nowMs,
        expiresAt: null,
        boundDeviceId: cleanDevice,
        boundDeviceName: friendlyDevName,
        whatsappNumber: '573213902708',
        lastActiveAt: nowMs,
        isPro: true,
        isExpired: false,
        authProvider: 'google',
        feedbackBonusClaimed: true
      }
    };
  }

  if (!client) {
    return {
      success: false,
      code: 'SERVER_ERROR',
      message: 'Error de conexión con el servidor de autenticación.'
    };
  }

  try {
    // 1. Buscar si ya existe por email O identificador inmutable google_sub
    let existingUser: any = null;
    try {
      if (check.googleSub) {
        const { data: userBySub } = await client
          .from('sportstats_users')
          .select('*')
          .eq('google_sub', check.googleSub)
          .maybeSingle();
        if (userBySub) existingUser = userBySub;
      }
      if (!existingUser) {
        const { data: userByEmail } = await client
          .from('sportstats_users')
          .select('*')
          .ilike('email', email)
          .maybeSingle();
        if (userByEmail) existingUser = userByEmail;
      }
    } catch {
      const { data: fallbackUser } = await client
        .from('sportstats_users')
        .select('*')
        .ilike('email', email)
        .maybeSingle();
      existingUser = fallbackUser;
    }

    if (existingUser) {
      if (existingUser.status === 'suspended') {
        return { success: false, code: 'SUSPENDED', message: 'Tu cuenta ha sido suspendida. Contacta al administrador.' };
      }
      if (existingUser.status === 'deleted') {
        return { success: false, code: 'USER_NOT_FOUND', message: 'Esta cuenta ha sido eliminada por el administrador.' };
      }

      // Purga automática por inactividad > 30 días: borra la cuenta vieja y permite re-registro limpio abajo
      const graceEpochMs = await getInactivityGraceEpochMs();
      if (isUserInactiveExpired(existingUser, nowMs, graceEpochMs, freeAccessMode)) {
        await purgeInactiveUserById(existingUser.id, existingUser.username);
        existingUser = null;
      }
    }

    if (existingUser) {

      // Si el usuario proporcionó un PIN personalizado durante este registro/vincular, actualizar su hash
      if (customPin && customPin.trim().length >= 4) {
        const newPinHash = hashUserPin(customPin.trim());
        await client.from('sportstats_users').update({
          pin_hash: newPinHash
        }).eq('id', existingUser.id);
        existingUser.pin_hash = newPinHash;
      }

      // En entorno local o dispositivo de pruebas del administrador: auto-vincular sin bloquear
      const isLocalOrDev = process.env.NODE_ENV !== 'production' || !process.env.VERCEL;
      const isAdminTestDevice = isLocalOrDev || cleanDevice.startsWith('DEV-');

      if (!existingUser.bound_device_id || (isAdminTestDevice && existingUser.bound_device_id !== cleanDevice)) {
        await client.from('sportstats_users').update({
          bound_device_id: cleanDevice,
          bound_device_name: friendlyDevName,
          last_active_at: nowMs
        }).eq('id', existingUser.id);
        existingUser.bound_device_id = cleanDevice;
      } else if (existingUser.bound_device_id !== cleanDevice) {
        return {
          success: false,
          code: 'DEVICE_LOCKED',
          message: `Esta cuenta ya está vinculada a otro dispositivo (${existingUser.bound_device_name || 'dispositivo principal'}).`,
          boundDeviceName: existingUser.bound_device_name
        };
      } else {
        await client.from('sportstats_users').update({
          last_active_at: nowMs,
          bound_device_name: friendlyDevName
        }).eq('id', existingUser.id);
      }

      const hasExplicitActiveVip = Boolean(
        existingUser.expires_at !== null &&
        existingUser.expires_at !== undefined &&
        Number(existingUser.expires_at) > nowMs
      );
      const isPromoActive = Boolean(
        freeAccessMode && (existingUser.auth_provider === 'google' || existingUser.role === 'client')
      );
      const isPro = existingUser.role === 'admin' || hasExplicitActiveVip || isPromoActive;
      const isExpired = !isPro;

      let resolvedPlanLabel = existingUser.plan_label;
      if (isPromoActive && !hasExplicitActiveVip && existingUser.role !== 'admin') {
        resolvedPlanLabel = 'Acceso Libre Promocional';
      } else if (!resolvedPlanLabel) {
        resolvedPlanLabel = isPro ? 'Plan VIP' : 'Plan Vencido';
      }

      const sessionToken = createSessionJwt({
        userId: existingUser.id,
        username: existingUser.username,
        role: existingUser.role || 'client',
        deviceId: cleanDevice,
        authProvider: 'google',
        ttlDays: 30
      });

      return {
        success: true,
        isPro,
        message: isPromoActive
          ? 'Sesión iniciada con Acceso Libre Promocional activo.'
          : (isPro ? 'Sesión iniciada con éxito.' : 'Tu periodo de prueba o plan ha vencido.'),
        sessionToken,
        user: {
          id: existingUser.id,
          username: existingUser.username,
          email: existingUser.email,
          displayName: existingUser.display_name || rawDisplayName,
          pin: '[PROTECTED]',
          role: existingUser.role || 'client',
          status: isExpired ? 'expired' : (existingUser.status || 'active'),
          planType: isPromoActive && !hasExplicitActiveVip ? 'FREE_PROMO' : (existingUser.plan_type || 'GOOGLE_TRIAL'),
          planLabel: resolvedPlanLabel,
          createdAt: Number(existingUser.created_at) || nowMs,
          expiresAt: existingUser.expires_at ? Number(existingUser.expires_at) : null,
          boundDeviceId: existingUser.bound_device_id,
          boundDeviceName: existingUser.bound_device_name,
          whatsappNumber: existingUser.whatsapp_number,
          feedbackBonusClaimed: Boolean(existingUser.feedback_bonus_claimed),
          lastActiveAt: nowMs,
          isPro,
          isExpired,
          authProvider: 'google'
        }
      };
    }

    // 2. Usuario NUEVO con Google: Registro automático instantáneo (Doble Propósito: Registro + Login en 1 clic)
    // Exención de pruebas: Si es localhost / dev o dispositivo de pruebas del administrador, siempre otorgar los 3 días de prueba
    const isLocalOrDev = process.env.NODE_ENV !== 'production' || !process.env.VERCEL;
    const isAdminTestDevice = isLocalOrDev || cleanDevice.startsWith('DEV-');
    let hasUsedTrial = false;

    if (!isAdminTestDevice) {
      // A. Verificación por ID de dispositivo
      if (cleanDevice) {
        const { data: deviceUser } = await client
          .from('sportstats_users')
          .select('id, username')
          .eq('bound_device_id', cleanDevice)
          .limit(1)
          .maybeSingle();

        if (deviceUser) {
          hasUsedTrial = true;
        }
      }

      // B. Verificación heurística por subred IP (/24) para evitar multicuentas
      if (!hasUsedTrial && clientSubnetHash) {
        try {
          const { data: subnetUsers } = await client
            .from('sportstats_users')
            .select('id')
            .eq('ip_subnet_hash', clientSubnetHash)
            .limit(3);

          if (Array.isArray(subnetUsers) && subnetUsers.length >= 2) {
            console.warn(`[Antifraude Activado]: Red IP ${clientSubnetHash.slice(0, 10)}... superó el límite de pruebas gratis.`);
            hasUsedTrial = true;
          }
        } catch {
          // Columna aún no presente en BD remota
        }
      }
    }

    let expiresAt: number | null = null;
    let isPro = true;
    let planLabel = 'Acceso Libre Promocional';
    let planType = 'FREE_PROMO';
    let welcomeMessage = '¡Bienvenido a G METRICS! Tu cuenta Google tiene Acceso Libre Promocional ilimitado.';

    if (!freeAccessMode) {
      expiresAt = hasUsedTrial ? nowMs : (nowMs + 3 * 24 * 60 * 60 * 1000);
      isPro = !hasUsedTrial;
      planLabel = hasUsedTrial ? 'Prueba no disponible (Dispositivo previo)' : 'Prueba Gratuita (3 Días)';
      planType = hasUsedTrial ? 'EXPIRED_TRIAL' : 'GOOGLE_3D_TRIAL';
      welcomeMessage = isPro 
        ? '¡Bienvenido! Tienes 3 días de prueba gratuita completa.' 
        : 'Tu dispositivo ya utilizó una prueba previa. Activa tu plan VIP para acceder a todos los análisis.';
    }

    // Nombre de usuario: Estrictamente alfanumérico a-z0-9 (sin guion bajo ni caracteres especiales) para cumplir restricción PostgreSQL
    const baseUsername = email.split('@')[0].toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 14) || 'user';
    const randPart = Math.random().toString(36).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 4);
    let generatedUsername = `${baseUsername}${randPart}`.slice(0, 20);
    if (generatedUsername.length < 3) {
      generatedUsername = `user${Math.floor(100 + Math.random() * 900)}`;
    }

    let chosenUsername = generatedUsername;
    if (customUsername && customUsername.trim().length >= 3) {
      const cleanCustom = customUsername.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 20);
      if (cleanCustom.length >= 3) {
        try {
          const { data: userWithSameName } = await client
            .from('sportstats_users')
            .select('id')
            .eq('username', cleanCustom)
            .maybeSingle();
          if (!userWithSameName) {
            chosenUsername = cleanCustom;
          } else {
            chosenUsername = `${cleanCustom.slice(0, 16)}${Math.floor(10 + Math.random() * 89)}`;
          }
        } catch {
          chosenUsername = cleanCustom;
        }
      }
    }

    let chosenPinHash = 'GOOGLE_OAUTH';
    if (customPin && customPin.trim().length >= 4) {
      chosenPinHash = hashUserPin(customPin.trim());
    }

    const newUserData: Record<string, any> = {
      username: chosenUsername,
      email,
      display_name: rawDisplayName || chosenUsername,
      pin_hash: chosenPinHash,
      role: 'client',
      status: isPro ? 'active' : 'expired',
      plan_type: planType,
      plan_label: planLabel,
      created_at: nowMs,
      expires_at: expiresAt,
      bound_device_id: cleanDevice,
      bound_device_name: friendlyDevName,
      auth_provider: 'google',
      feedback_bonus_claimed: false,
      device_fingerprint: deviceFingerprint || cleanDevice,
      google_sub: check.googleSub || undefined,
      ip_subnet_hash: clientSubnetHash || undefined
    };

    let insertedUser: any = null;
    let insertError: any = null;

    const res = await client
      .from('sportstats_users')
      .insert(newUserData)
      .select()
      .single();

    if (res.error && (res.error.message?.includes('google_sub') || res.error.message?.includes('ip_subnet_hash'))) {
      delete newUserData.google_sub;
      delete newUserData.ip_subnet_hash;
      const fallbackRes = await client
        .from('sportstats_users')
        .insert(newUserData)
        .select()
        .single();
      insertedUser = fallbackRes.data;
      insertError = fallbackRes.error;
    } else {
      insertedUser = res.data;
      insertError = res.error;
    }

    if (insertError) {
      console.error('[Supabase Google Register Error]:', insertError.message);
      return {
        success: false,
        code: 'SERVER_ERROR',
        message: `No fue posible registrar tu cuenta de Google: ${insertError.message}`
      };
    }

    const sessionToken = createSessionJwt({
      userId: insertedUser.id,
      username: insertedUser.username,
      role: 'client',
      deviceId: cleanDevice,
      authProvider: 'google',
      ttlDays: 30
    });

    return {
      success: true,
      isPro,
      message: welcomeMessage,
      sessionToken,
      user: {
        id: insertedUser.id,
        username: insertedUser.username,
        email: insertedUser.email,
        displayName: insertedUser.display_name,
        pin: '[PROTECTED]',
        role: 'client',
        status: insertedUser.status,
        planType: insertedUser.plan_type,
        planLabel: insertedUser.plan_label,
        createdAt: Number(insertedUser.created_at),
        expiresAt: Number(insertedUser.expires_at),
        boundDeviceId: insertedUser.bound_device_id,
        boundDeviceName: insertedUser.bound_device_name,
        whatsappNumber: null,
        feedbackBonusClaimed: false,
        lastActiveAt: nowMs,
        isPro,
        isExpired: !isPro,
        authProvider: 'google'
      }
    };
  } catch (err: any) {
    console.error('[Supabase Google Auth Error]:', err);
    return {
      success: false,
      code: 'SERVER_ERROR',
      message: err?.message || 'Error inesperado durante la autenticación con Google.'
    };
  }
}

export async function redeemActivationCode(
  code: string,
  userIdentifier: string
): Promise<{
  success: boolean;
  message: string;
  newExpiresAt?: number;
  user?: {
    id: string;
    username: string;
    role: string;
    boundDeviceId?: string;
    expiresAt?: number;
  };
  sessionToken?: string;
}> {
  const cleanCode = String(code || '').trim().toUpperCase();
  const cleanUser = String(userIdentifier || '').trim();

  if (!cleanCode || cleanCode.length < 5) {
    return { success: false, message: 'Código de activación inválido.' };
  }
  if (!cleanUser) {
    return { success: false, message: 'Usuario no identificado.' };
  }

  const client = getSupabaseClient();
  if (!client) {
    return { success: false, message: 'Error de conexión con el servidor.' };
  }

  try {
    // 1. Buscar código activo (con tolerancia para letra O vs número 0)
    const codeVariant1 = cleanCode.replace(/0/g, 'O');
    const codeVariant2 = cleanCode.replace(/O/g, '0');
    const { data: codeData, error: codeErr } = await client
      .from('sportstats_activation_codes')
      .select('*')
      .in('code', [cleanCode, codeVariant1, codeVariant2])
      .eq('is_used', false)
      .maybeSingle();

    if (codeErr || !codeData) {
      return { success: false, message: 'El código ingresado no existe o ya fue utilizado.' };
    }

    // 2. Buscar al usuario de forma exhaustiva (por email, username, display_name o id)
    let userData = null;

    if (cleanUser.includes('@')) {
      const { data } = await client.from('sportstats_users').select('*').ilike('email', cleanUser).maybeSingle();
      if (data) userData = data;
    }

    if (!userData) {
      const { data } = await client.from('sportstats_users').select('*').ilike('username', cleanUser.toLowerCase()).maybeSingle();
      if (data) userData = data;
    }

    if (!userData) {
      const { data } = await client.from('sportstats_users').select('*').ilike('display_name', cleanUser).maybeSingle();
      if (data) userData = data;
    }

    if (!userData) {
      const { data } = await client.from('sportstats_users').select('*').eq('id', cleanUser).maybeSingle();
      if (data) userData = data;
    }

    if (!userData) {
      return { success: false, message: 'Usuario no encontrado en la base de datos.' };
    }

    const nowMs = Date.now();
    const daysToAdd = Number(codeData.days) || 30;
    const msToAdd = daysToAdd * 24 * 60 * 60 * 1000;

    const baseTimestamp = (userData.expires_at && Number(userData.expires_at) > nowMs)
      ? Number(userData.expires_at)
      : nowMs;
    const newExpiresAt = baseTimestamp + msToAdd;

    // 3. Marcar código como usado de forma transaccional
    await client
      .from('sportstats_activation_codes')
      .update({
        is_used: true,
        used_by: userData.email || userData.username,
        used_at: new Date().toISOString()
      })
      .eq('id', codeData.id);

    // 4. Actualizar usuario
    await client
      .from('sportstats_users')
      .update({
        expires_at: newExpiresAt,
        status: 'active',
        plan_type: `VIP_${daysToAdd}D`,
        plan_label: `Plan VIP (${daysToAdd} Días)`,
        last_active_at: nowMs
      })
      .eq('id', userData.id);

    return {
      success: true,
      message: `¡Código canjeado con éxito! Se activaron ${daysToAdd} días en tu Plan VIP.`,
      newExpiresAt,
      user: {
        id: userData.id,
        username: userData.username,
        role: userData.role || 'client',
        boundDeviceId: userData.bound_device_id,
        expiresAt: newExpiresAt
      }
    };
  } catch (err) {
    console.error('[Redeem Code Error]:', err);
    return { success: false, message: 'Error interno al procesar el código de activación.' };
  }
}

export async function claimFeedbackBonus(
  userIdentifier: string
): Promise<{ success: boolean; message: string; newExpiresAt?: number }> {
  const cleanUser = String(userIdentifier || '').trim();
  if (!cleanUser) {
    return { success: false, message: 'Usuario no identificado.' };
  }

  const client = getSupabaseClient();
  if (!client) {
    return { success: false, message: 'Error de conexión con el servidor.' };
  }

  try {
    const isEmail = cleanUser.includes('@');
    let userQuery = client.from('sportstats_users').select('*');
    if (isEmail) {
      userQuery = userQuery.ilike('email', cleanUser);
    } else {
      userQuery = userQuery.eq('username', cleanUser.toLowerCase());
    }

    const { data: userData, error: userErr } = await userQuery.maybeSingle();

    if (userErr || !userData) {
      return { success: false, message: 'Usuario no encontrado.' };
    }

    if (userData.feedback_bonus_claimed) {
      return { success: false, message: 'Ya has reclamado previamente tu día adicional por feedback.' };
    }

    const nowMs = Date.now();
    const msToAdd = 24 * 60 * 60 * 1000;
    const baseTimestamp = (userData.expires_at && Number(userData.expires_at) > nowMs)
      ? Number(userData.expires_at)
      : nowMs;
    const newExpiresAt = baseTimestamp + msToAdd;

    await client
      .from('sportstats_users')
      .update({
        expires_at: newExpiresAt,
        status: 'active',
        feedback_bonus_claimed: true,
        last_active_at: nowMs
      })
      .eq('id', userData.id);

    return {
      success: true,
      message: '¡Muchas gracias por tu opinión! Se ha sumado 1 día adicional a tu cuenta.',
      newExpiresAt
    };
  } catch (err) {
    console.error('[Feedback Bonus Error]:', err);
    return { success: false, message: 'Error al aplicar el bono de feedback.' };
  }
}

export async function adminGenerateActivationCode(days: number = 30): Promise<{ success: boolean; code?: string; error?: string }> {
  const client = getSupabaseClient();
  if (!client) return { success: false, error: 'Sin conexión a base de datos' };

  try {
    // Caracteres legibles sin ambigüedad (se eliminan 0, O, 1, I, L)
    const CHARS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
    let rand = '';
    for (let i = 0; i < 8; i++) {
      rand += CHARS.charAt(Math.floor(Math.random() * CHARS.length));
    }
    const code = `VIP-${rand.slice(0, 4)}${rand.slice(4, 8)}-${days}D`;

    const { error } = await client
      .from('sportstats_activation_codes')
      .insert({
        code,
        days,
        is_used: false,
        created_at: new Date().toISOString()
      });

    if (error) {
      return { success: false, error: error.message };
    }
    return { success: true, code };
  } catch (err) {
    return { success: false, error: 'Error al generar código' };
  }
}

export async function adminListActivationCodes(): Promise<any[]> {
  const client = getSupabaseClient();
  if (!client) return [];
  try {
    const { data } = await client
      .from('sportstats_activation_codes')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(50);
    return data || [];
  } catch {
    return [];
  }
}

// =========================================================================
// GESTIÓN DE SUSCRIPCIONES WEB PUSH ($0 USD/MES - APNs & FCM Background)
// =========================================================================

export interface PushSubscriptionData {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
  matchIds?: string[];
  userId?: string;
  deviceId?: string;
  updatedAt?: number;
}

const memoryPushSubscriptions = new Map<string, PushSubscriptionData>();
let cachedDbPushSubscriptions: PushSubscriptionData[] | null = null;
let lastPushSubSyncAt = 0;
const PUSH_SUBS_CACHE_TTL_MS = 60_000; // 60s caché en memoria para $0 USD overhead en Supabase

export async function upsertPushSubscription(sub: PushSubscriptionData): Promise<boolean> {
  if (!sub || !sub.endpoint || !sub.keys || !sub.keys.p256dh || !sub.keys.auth) {
    return false;
  }
  memoryPushSubscriptions.set(sub.endpoint, sub);
  cachedDbPushSubscriptions = null; // Invalidar caché para reflejar cambios al instante

  const client = getSupabaseClient();
  if (!client) return true;

  try {
    const { error } = await client.from('sportstats_push_subscriptions').upsert(
      {
        endpoint: sub.endpoint,
        p256dh: sub.keys.p256dh,
        auth: sub.keys.auth,
        match_ids: sub.matchIds || [],
        user_id: sub.userId || null,
        device_id: sub.deviceId || null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'endpoint' }
    );
    return !error;
  } catch {
    return true; // memory fallback succeeds
  }
}

export async function removePushSubscription(endpoint: string): Promise<boolean> {
  if (!endpoint) return false;
  memoryPushSubscriptions.delete(endpoint);
  cachedDbPushSubscriptions = null;

  const client = getSupabaseClient();
  if (!client) return true;

  try {
    const { error } = await client
      .from('sportstats_push_subscriptions')
      .delete()
      .eq('endpoint', endpoint);
    return !error;
  } catch {
    return true;
  }
}

export async function getActivePushSubscriptions(matchIdOrCandidates?: string | string[]): Promise<PushSubscriptionData[]> {
  const candidates: string[] = Array.isArray(matchIdOrCandidates)
    ? matchIdOrCandidates.map((id) => String(id || '').trim()).filter(Boolean)
    : matchIdOrCandidates
    ? [String(matchIdOrCandidates).trim()].filter(Boolean)
    : [];

  const now = Date.now();
  const client = getSupabaseClient();

  if (client && (!cachedDbPushSubscriptions || now - lastPushSubSyncAt > PUSH_SUBS_CACHE_TTL_MS)) {
    try {
      const { data, error } = await client
        .from('sportstats_push_subscriptions')
        .select('*')
        .limit(1000);

      if (!error && Array.isArray(data)) {
        const fetched: PushSubscriptionData[] = [];
        for (const row of data) {
          const matchIds: string[] = Array.isArray(row.match_ids)
            ? row.match_ids.map(String)
            : [];
          fetched.push({
            endpoint: row.endpoint,
            keys: {
              p256dh: row.p256dh,
              auth: row.auth,
            },
            matchIds,
            userId: row.user_id,
            deviceId: row.device_id,
          });
        }
        cachedDbPushSubscriptions = fetched;
        lastPushSubSyncAt = now;
      }
    } catch {
      // ignore network error and rely on memory fallback
    }
  }

  const combinedMap = new Map<string, PushSubscriptionData>();
  if (cachedDbPushSubscriptions) {
    for (const sub of cachedDbPushSubscriptions) {
      combinedMap.set(sub.endpoint, sub);
    }
  }
  for (const [endpoint, sub] of memoryPushSubscriptions.entries()) {
    combinedMap.set(endpoint, sub);
  }

  const result: PushSubscriptionData[] = [];
  for (const sub of combinedMap.values()) {
    const subMatches = Array.isArray(sub.matchIds) ? sub.matchIds : [];
    if (candidates.length === 0) {
      result.push(sub);
    } else if (subMatches.length > 0 && candidates.some((c) => subMatches.includes(c))) {
      result.push(sub);
    }
  }

  return result;
}

// =========================================================================
// BUZÓN DE FEEDBACK PERMANENTE EN SUPABASE ($0 USD/MES · INMUNE A PURGAS)
// =========================================================================

export async function savePermanentFeedbackList(items: any[]): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client) return false;
  try {
    const serialized = JSON.stringify({ timestamp: Date.now(), data: items });
    const { error } = await client.from('sportstats_config').upsert({
      id: '__admin_user_feedback_v1__',
      admin_pin: 'FEEDBACK_PERMANENT_LOCK',
      admin_whatsapp: String(items.length),
      support_name: 'User Reviews Feedback',
      custom_logo_url: serialized,
      color_theme: 'permanent-feedback', // Inmune por diseño: los limpiadores solo tocan 'kv-cache'
      updated_at: new Date().toISOString(),
    });
    return !error;
  } catch {
    return false;
  }
}

export async function loadPermanentFeedbackList(): Promise<any[] | null> {
  const client = getSupabaseClient();
  if (!client) return null;
  try {
    const { data, error } = await client
      .from('sportstats_config')
      .select('custom_logo_url')
      .eq('id', '__admin_user_feedback_v1__')
      .maybeSingle();
    if (error || !data || !data.custom_logo_url) return null;
    const parsed = JSON.parse(data.custom_logo_url);
    if (parsed && Array.isArray(parsed.data)) {
      return parsed.data;
    }
  } catch {}
  return null;
}


// =========================================================================
// APUESTAS DE PRÁCTICA ("¿Qué hago hoy?"): una fila por apuesta
// Los limpiadores solo borran 'kv-cache', así que estas filas no caducan.
// =========================================================================
const PRACTICE_THEME = 'practice-pick';
const practiceRowId = (id: string) => `practice_v1:${id}`;

/** Lanza error si no se puede leer: no debe confundirse con una lista vacía. */
export async function listPracticeRows<T>(): Promise<T[]> {
  const { data, error } = await getSupabaseClient()!
    .from('sportstats_config')
    .select('custom_logo_url')
    .eq('color_theme', PRACTICE_THEME)
    .order('updated_at', { ascending: false })
    .limit(1000);
  if (error) throw new Error(error.message);
  return (data ?? []).map((row: any) => JSON.parse(row.custom_logo_url) as T);
}

/** Si ya estaba anotada, conserva la cuota de la primera vez. */
export async function insertPracticeRow(id: string, pick: unknown): Promise<void> {
  const { error } = await getSupabaseClient()!.from('sportstats_config').upsert(
    {
      id: practiceRowId(id),
      admin_pin: 'PRACTICE_LOCK',
      support_name: 'Apuesta de práctica',
      custom_logo_url: JSON.stringify(pick),
      color_theme: PRACTICE_THEME,
      updated_at: new Date().toISOString()
    },
    { onConflict: 'id', ignoreDuplicates: true }
  );
  if (error) throw new Error(error.message);
}

export async function updatePracticeRow(id: string, pick: unknown): Promise<void> {
  const { error } = await getSupabaseClient()!
    .from('sportstats_config')
    .update({ custom_logo_url: JSON.stringify(pick) })
    .eq('id', practiceRowId(id))
    .eq('color_theme', PRACTICE_THEME);
  if (error) throw new Error(error.message);
}

export async function deletePracticeRow(id: string): Promise<void> {
  const { error } = await getSupabaseClient()!
    .from('sportstats_config')
    .delete()
    .eq('id', practiceRowId(id))
    .eq('color_theme', PRACTICE_THEME);
  if (error) throw new Error(error.message);
}

// =========================================================================
// PICK LEDGER: acceso a datos (solo backend, usa service role)
// =========================================================================
export interface PickLedgerDbRow {
  id: number;
  match_key: string;
  sport: string;
  league: string | null;
  home: string | null;
  away: string | null;
  kickoff_ts: number;
  market_key: string;
  line: number;
  category: string | null;
  label: string | null;
  prob_model: number;
  fair_odd: number | null;
  rank: number;
  model_version: string | null;
  source: string;
  sealed_at: number;
  status: 'PENDING' | 'WON' | 'LOST' | 'VOID';
  settled_at: number | null;
}

/** Sella picks (insert-only). Los duplicados se ignoran: el PRIMER sellado gana y es inmutable. */
export async function sealPickLedgerRows(
  rows: Array<{
    matchKey: string; sport: string; league: string; home: string; away: string; kickoffTs: number;
    marketKey: string; line: number | null; category: string; label: string; probModel: number;
    fairOdd: number; rank: number; modelVersion: string;
  }>
): Promise<number> {
  const client = getSupabaseClient();
  if (!client || rows.length === 0) return 0;
  const now = Date.now();
  const payload = rows.map((r) => ({
    match_key: r.matchKey,
    sport: r.sport,
    league: r.league,
    home: r.home,
    away: r.away,
    kickoff_ts: r.kickoffTs,
    market_key: r.marketKey,
    line: r.line ?? -1,
    category: r.category,
    label: r.label,
    prob_model: r.probModel,
    fair_odd: r.fairOdd,
    rank: r.rank,
    model_version: r.modelVersion,
    source: 'PRE',
    sealed_at: now,
    status: 'PENDING'
  }));
  try {
    const { error } = await client
      .from('gmetrics_pick_ledger')
      .upsert(payload, { onConflict: 'match_key,market_key,line,source', ignoreDuplicates: true });
    if (error) {
      console.warn('[PickLedger] seal error:', error.message);
      return 0;
    }
    return payload.length;
  } catch (err) {
    console.warn('[PickLedger] seal exception:', err);
    return 0;
  }
}

/** Picks pendientes cuyo partido ya empezó hace > minAgeMs (candidatos a liquidar). */
export async function fetchPendingPickLedger(minAgeMs = 3 * 3600_000, limit = 800): Promise<PickLedgerDbRow[]> {
  const client = getSupabaseClient();
  if (!client) return [];
  try {
    const { data, error } = await client
      .from('gmetrics_pick_ledger')
      .select('*')
      .eq('status', 'PENDING')
      .lt('kickoff_ts', Date.now() - minAgeMs)
      .order('kickoff_ts', { ascending: true })
      .limit(limit);
    if (error || !data) return [];
    return data as PickLedgerDbRow[];
  } catch {
    return [];
  }
}

export async function settlePickLedgerRow(
  id: number,
  status: 'WON' | 'LOST' | 'VOID',
  fin: { home: number; away: number; corners?: number | null; cards?: number | null }
): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client) return false;
  try {
    const { error } = await client
      .from('gmetrics_pick_ledger')
      .update({
        status,
        settled_at: Date.now(),
        final_home: fin.home,
        final_away: fin.away,
        final_corners: fin.corners ?? null,
        final_cards: fin.cards ?? null
      })
      .eq('id', id)
      .eq('status', 'PENDING');
    return !error;
  } catch {
    return false;
  }
}

/** Lectura para el panel admin (columnas mínimas). */
export async function fetchPickLedgerForStats(
  sinceMs: number,
  limit = 5000
): Promise<Array<{ market_key: string; status: 'PENDING' | 'WON' | 'LOST' | 'VOID'; prob_model: number; sport: string; rank: number; model_version: string | null }>> {
  const client = getSupabaseClient();
  if (!client) return [];
  try {
    const { data, error } = await client
      .from('gmetrics_pick_ledger')
      .select('market_key,status,prob_model,sport,rank,model_version')
      .gte('sealed_at', sinceMs)
      .order('id', { ascending: false })
      .limit(limit);
    if (error || !data) return [];
    return data as never;
  } catch {
    return [];
  }
}

/** Purga registros antiguos del ledger (> maxDays) para preservar espacio < 600 KB en Supabase Free Tier */
export async function purgeOldPickLedgerRows(maxDays = 35): Promise<number> {
  const client = getSupabaseClient();
  if (!client) return 0;
  const cutoffTs = Date.now() - maxDays * 86400_000;
  try {
    const { count, error } = await client
      .from('gmetrics_pick_ledger')
      .delete({ count: 'exact' })
      .lt('kickoff_ts', cutoffTs);
    if (error) {
      console.warn('[PickLedger] purge error:', error.message);
      return 0;
    }
    return count || 0;
  } catch (err) {
    console.warn('[PickLedger] purge exception:', err);
    return 0;
  }
}


// =========================================================================
// HISTORIAL PERSISTENTE DE PARLAYS Y APUESTAS SENCILLAS ($0 USD · 35 días)
// =========================================================================
const PARLAY_KV_FALLBACK_KEY = '__gmetrics_smart_parlays_v3__';
const SINGLES_KV_FALLBACK_KEY = '__gmetrics_singles_history_v1__';

function isMissingTableError(err: any): boolean {
  if (!err) return false;
  const code = String(err.code || '');
  const msg = String(err.message || '');
  return code === '42P01' || code === 'PGRST205' || /does not exist|could not find the table/i.test(msg);
}

function getCutoffDateStr(maxDays: number): string {
  const ts = Date.now() - Math.max(0, maxDays) * 86400_000;
  return new Date(ts - 5 * 3600_000).toISOString().slice(0, 10);
}

function isNonSeedSlip(s: any): s is SmartParlaySlip {
  return Boolean(
    s &&
      s.id &&
      !String(s.id).includes('seed') &&
      !s.legs?.some((l: any) => String(l?.fixtureId || '').startsWith('seed_'))
  );
}

function mapParlayRowToSlip(row: any): SmartParlaySlip {
  return {
    id: String(row.id),
    date: String(row.bet_date),
    weekKey: String(row.week_key || getIsoWeekKey(String(row.bet_date))),
    profile: row.profile,
    legs: Array.isArray(row.legs) ? row.legs : [],
    totalOdds: Number(row.total_odds || 1),
    effectiveOdds: row.effective_odds !== null && row.effective_odds !== undefined ? Number(row.effective_odds) : Number(row.total_odds || 1),
    status: row.status || 'PENDING',
    evaluationDate: row.settled_at ? new Date(Number(row.settled_at)).toISOString() : undefined,
    engineVersion: row.engine_version || undefined,
    createdAt: Number(row.created_at || Date.now())
  };
}

function mapSlipToParlayRow(s: SmartParlaySlip) {
  const settledAt =
    s.status !== 'PENDING'
      ? (s.evaluationDate ? Date.parse(s.evaluationDate) || Date.now() : Date.now())
      : null;
  return {
    id: s.id,
    bet_date: s.date,
    week_key: s.weekKey || getIsoWeekKey(s.date),
    profile: s.profile,
    total_odds: Number(s.totalOdds || 1),
    effective_odds: Number(s.effectiveOdds ?? s.totalOdds ?? 1),
    legs: s.legs || [],
    status: s.status || 'PENDING',
    engine_version: s.engineVersion || null,
    created_at: s.createdAt || Date.now(),
    settled_at: settledAt
  };
}

function mapSingleRowToItem(row: any): GMetricsSingleBetSuggestion {
  return {
    id: String(row.id),
    fixtureId: String(row.fixture_id),
    espnEventId: row.espn_event_id ? String(row.espn_event_id) : undefined,
    sport: row.sport === 'NBA' ? 'NBA' : 'SOCCER',
    matchTitle: String(row.match_title),
    homeTeamName: String(row.home_team || ''),
    awayTeamName: String(row.away_team || ''),
    leagueName: String(row.league || ''),
    matchDate: String(row.bet_date),
    matchTime: '',
    weekKey: String(row.week_key || getIsoWeekKey(String(row.bet_date))),
    marketKey: String(row.market_key),
    selectionLabel: String(row.selection_label),
    categoryLabel: String(row.category_label || ''),
    betType: row.bet_type === 'HIGH_VALUE' ? 'HIGH_VALUE' : 'BANKER',
    probability: Number(row.probability || 0),
    fairMinOdd: Number(row.fair_odd || 1.3),
    estimatedBookieOdd: Number(row.estimated_odd || 1.4),
    valueEdgePct: Number(row.value_edge_pct || 0),
    // La base no guarda si la cuota era real; solo HIGH_VALUE la exigió siempre
    hasRealOdds: row.bet_type === 'HIGH_VALUE',
    recommendedKellyStakePct:
      row.bet_type === 'HIGH_VALUE'
        ? priceSelection(Number(row.probability || 0), Number(row.estimated_odd)).kellyStakePct
        : 0,
    reasoning: '',
    tacticalFactor: '',
    status: row.status || 'PENDING',
    actualResult: row.actual_result || undefined,
    settledAt: row.settled_at ? Number(row.settled_at) : undefined,
    createdAt: Number(row.created_at || Date.now())
  };
}

export function buildCanonicalSingleId(s: GMetricsSingleBetSuggestion): string {
  const dateStr = String(s.matchDate || '').slice(0, 10) || new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10);
  const normId = normalizeMatchId(s.espnEventId || s.fixtureId) || String(s.fixtureId || '0');
  const mKey = String(s.marketKey || 'PICK').replace(/[^a-zA-Z0-9_-]/g, '');
  return `single_${dateStr}_${normId}_${mKey}`;
}

export async function loadParlayHistory(
  maxDays = 35
): Promise<{ slips: SmartParlaySlip[]; storageMode: 'table' | 'kv_fallback' }> {
  const client = getSupabaseClient();
  const cutoff = getCutoffDateStr(maxDays);

  if (client) {
    try {
      const { data, error } = await client
        .from('gmetrics_parlay_history')
        .select('*')
        .gte('bet_date', cutoff)
        .order('bet_date', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(300);

      if (!error && Array.isArray(data)) {
        const tableSlips = data.map(mapParlayRowToSlip).filter(isNonSeedSlip);
        if (tableSlips.length > 0) {
          return { slips: tableSlips, storageMode: 'table' };
        }
        // Migración transparente única si la tabla está vacía pero existían boletos previos en KV
        const kvOld = await getSupabaseKvCache<{ slips?: SmartParlaySlip[] }>(PARLAY_KV_FALLBACK_KEY);
        const kvSlips = (kvOld?.data?.slips || []).filter((s) => isNonSeedSlip(s) && s.date >= cutoff);
        if (kvSlips.length > 0) {
          await client
            .from('gmetrics_parlay_history')
            .upsert(kvSlips.map(mapSlipToParlayRow), { onConflict: 'id', ignoreDuplicates: true });
          return { slips: kvSlips, storageMode: 'table' };
        }
        return { slips: [], storageMode: 'table' };
      }
      if (error && !isMissingTableError(error)) {
        console.warn('[ParlayHistory] query error:', error.message);
      }
    } catch (err) {
      console.warn('[ParlayHistory] load exception:', err);
    }
  }

  const kv = await getSupabaseKvCache<{ slips?: SmartParlaySlip[] }>(PARLAY_KV_FALLBACK_KEY);
  const slips = (kv?.data?.slips || [])
    .filter((s) => isNonSeedSlip(s) && s.date >= cutoff)
    .map((s) => ({ ...s, weekKey: s.weekKey || getIsoWeekKey(s.date) }));
  return { slips, storageMode: 'kv_fallback' };
}

export async function upsertParlayHistory(
  slips: SmartParlaySlip[],
  replacePendingDate?: string
): Promise<boolean> {
  const cleanSlips = (slips || []).filter(isNonSeedSlip);
  const client = getSupabaseClient();

  if (client) {
    try {
      if (replacePendingDate) {
        const { error: delErr } = await client
          .from('gmetrics_parlay_history')
          .delete()
          .eq('bet_date', replacePendingDate)
          .eq('status', 'PENDING');
        if (delErr && isMissingTableError(delErr)) {
          throw new Error('MISSING_TABLE');
        }
      }

      if (cleanSlips.length > 0) {
        // Proteger boletos ya liquidados (nunca sobreescribir WON/LOST/VOID con PENDING)
        const ids = cleanSlips.map((s) => s.id);
        const { data: existingRows, error: selErr } = await client
          .from('gmetrics_parlay_history')
          .select('id,status')
          .in('id', ids);
        if (selErr && isMissingTableError(selErr)) {
          throw new Error('MISSING_TABLE');
        }
        const settledIds = new Set(
          (existingRows || [])
            .filter((r: any) => r.status && r.status !== 'PENDING')
            .map((r: any) => String(r.id))
        );
        const toWrite = cleanSlips.filter((s) => !(s.status === 'PENDING' && settledIds.has(s.id)));
        if (toWrite.length > 0) {
          const { error: upErr } = await client
            .from('gmetrics_parlay_history')
            .upsert(toWrite.map(mapSlipToParlayRow), { onConflict: 'id' });
          if (upErr) {
            if (isMissingTableError(upErr)) throw new Error('MISSING_TABLE');
            console.warn('[ParlayHistory] upsert error:', upErr.message);
            return false;
          }
        }
      }
      return true;
    } catch (err: any) {
      if (err?.message !== 'MISSING_TABLE') {
        console.warn('[ParlayHistory] upsert exception:', err);
      }
    }
  }

  // KV fallback (protegido contra purga de 3 días)
  const kv = await getSupabaseKvCache<{ updatedAt?: number; slips?: SmartParlaySlip[] }>(PARLAY_KV_FALLBACK_KEY);
  let pool = (kv?.data?.slips || []).filter(isNonSeedSlip);
  if (replacePendingDate) {
    pool = pool.filter((s) => !(s.date === replacePendingDate && s.status === 'PENDING'));
  }
  const map = new Map<string, SmartParlaySlip>();
  pool.forEach((s) => map.set(s.id, s));
  cleanSlips.forEach((s) => {
    const prev = map.get(s.id);
    if (prev && prev.status !== 'PENDING' && s.status === 'PENDING') return;
    map.set(s.id, { ...s, weekKey: s.weekKey || getIsoWeekKey(s.date) });
  });
  const merged = Array.from(map.values())
    .sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || 0) - (a.createdAt || 0))
    .slice(0, 200);
  return setSupabaseKvCache(PARLAY_KV_FALLBACK_KEY, { updatedAt: Date.now(), slips: merged });
}

export async function loadSinglesHistory(
  maxDays = 35
): Promise<{ singles: GMetricsSingleBetSuggestion[]; storageMode: 'table' | 'kv_fallback' }> {
  const client = getSupabaseClient();
  const cutoff = getCutoffDateStr(maxDays);

  if (client) {
    try {
      const { data, error } = await client
        .from('gmetrics_singles_history')
        .select('*')
        .gte('bet_date', cutoff)
        .order('bet_date', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(800);

      if (!error && Array.isArray(data)) {
        return { singles: data.map(mapSingleRowToItem), storageMode: 'table' };
      }
      if (error && !isMissingTableError(error)) {
        console.warn('[SinglesHistory] query error:', error.message);
      }
    } catch (err) {
      console.warn('[SinglesHistory] load exception:', err);
    }
  }

  const kv = await getSupabaseKvCache<{ singles?: GMetricsSingleBetSuggestion[] }>(SINGLES_KV_FALLBACK_KEY);
  const singles = (kv?.data?.singles || [])
    .filter((s) => s && s.matchDate >= cutoff)
    .map((s) => ({ ...s, weekKey: s.weekKey || getIsoWeekKey(s.matchDate) }));
  return { singles, storageMode: 'kv_fallback' };
}

export async function sealSinglesHistory(singles: GMetricsSingleBetSuggestion[]): Promise<number> {
  if (!singles || singles.length === 0) return 0;
  const now = Date.now();
  const normalized = singles.map((s) => {
    const id = buildCanonicalSingleId(s);
    const betDate = String(s.matchDate || '').slice(0, 10) || new Date(now - 5 * 3600_000).toISOString().slice(0, 10);
    return {
      ...s,
      id,
      matchDate: betDate,
      weekKey: s.weekKey || getIsoWeekKey(betDate),
      status: 'PENDING' as const,
      createdAt: s.createdAt || now
    };
  });

  const client = getSupabaseClient();
  if (client) {
    try {
      const rows = normalized.map((s) => ({
        id: s.id,
        bet_date: s.matchDate,
        week_key: s.weekKey,
        fixture_id: String(s.fixtureId),
        espn_event_id: s.espnEventId ? String(s.espnEventId) : null,
        sport: s.sport || 'SOCCER',
        league: s.leagueName || '',
        match_title: s.matchTitle,
        home_team: s.homeTeamName || '',
        away_team: s.awayTeamName || '',
        bet_type: s.betType,
        market_key: s.marketKey,
        selection_label: s.selectionLabel,
        category_label: s.categoryLabel || '',
        probability: Number(s.probability),
        fair_odd: Number(s.fairMinOdd),
        estimated_odd: Number(s.estimatedBookieOdd),
        value_edge_pct: Number(s.valueEdgePct),
        status: 'PENDING',
        actual_result: null,
        created_at: s.createdAt,
        settled_at: null
      }));
      const { error } = await client
        .from('gmetrics_singles_history')
        .upsert(rows, { onConflict: 'id', ignoreDuplicates: true });
      if (!error) return rows.length;
      if (!isMissingTableError(error)) {
        console.warn('[SinglesHistory] seal error:', error.message);
        return 0;
      }
    } catch (err) {
      console.warn('[SinglesHistory] seal exception:', err);
    }
  }

  // KV fallback insert-only
  const kv = await getSupabaseKvCache<{ updatedAt?: number; singles?: GMetricsSingleBetSuggestion[] }>(SINGLES_KV_FALLBACK_KEY);
  const existing = kv?.data?.singles || [];
  const map = new Map<string, GMetricsSingleBetSuggestion>();
  existing.forEach((item) => map.set(item.id, item));
  let added = 0;
  normalized.forEach((item) => {
    if (!map.has(item.id)) {
      map.set(item.id, item);
      added++;
    }
  });
  if (added > 0) {
    const merged = Array.from(map.values())
      .sort((a, b) => b.matchDate.localeCompare(a.matchDate) || (b.createdAt || 0) - (a.createdAt || 0))
      .slice(0, 800);
    await setSupabaseKvCache(SINGLES_KV_FALLBACK_KEY, { updatedAt: now, singles: merged });
  }
  return added;
}

export async function updateSinglesSettlement(
  updates: Array<{ id: string; status: 'WON' | 'LOST' | 'VOID'; actualResult: string; settledAt: number }>
): Promise<number> {
  if (!updates || updates.length === 0) return 0;
  const client = getSupabaseClient();
  let updatedCount = 0;

  if (client) {
    try {
      let useFallback = false;
      for (const u of updates) {
        const { error } = await client
          .from('gmetrics_singles_history')
          .update({
            status: u.status,
            actual_result: u.actualResult,
            settled_at: u.settledAt
          })
          .eq('id', u.id)
          .eq('status', 'PENDING');
        if (error) {
          if (isMissingTableError(error)) {
            useFallback = true;
            break;
          }
        } else {
          updatedCount++;
        }
      }
      if (!useFallback) return updatedCount;
    } catch {
      // fall through to KV
    }
  }

  const kv = await getSupabaseKvCache<{ updatedAt?: number; singles?: GMetricsSingleBetSuggestion[] }>(SINGLES_KV_FALLBACK_KEY);
  const pool = kv?.data?.singles || [];
  if (pool.length === 0) return 0;
  const updMap = new Map(updates.map((u) => [u.id, u]));
  const next = pool.map((s) => {
    const u = updMap.get(s.id);
    if (u && (!s.status || s.status === 'PENDING')) {
      updatedCount++;
      return { ...s, status: u.status, actualResult: u.actualResult, settledAt: u.settledAt };
    }
    return s;
  });
  if (updatedCount > 0) {
    await setSupabaseKvCache(SINGLES_KV_FALLBACK_KEY, { updatedAt: Date.now(), singles: next });
  }
  return updatedCount;
}

export async function purgeOldParlaysAndSingles(
  maxDays = 35
): Promise<{ purgedParlays: number; purgedSingles: number }> {
  const client = getSupabaseClient();
  const cutoff = getCutoffDateStr(maxDays);
  let purgedParlays = 0;
  let purgedSingles = 0;

  if (client) {
    try {
      const pQuery = client.from('gmetrics_parlay_history').delete({ count: 'exact' });
      const pRes = maxDays <= 0 ? await pQuery.gte('created_at', 0) : await pQuery.lt('bet_date', cutoff);
      if (!pRes.error) purgedParlays = pRes.count || 0;
    } catch {
      // ignore
    }

    try {
      const sQuery = client.from('gmetrics_singles_history').delete({ count: 'exact' });
      const sRes = maxDays <= 0 ? await sQuery.gte('created_at', 0) : await sQuery.lt('bet_date', cutoff);
      if (!sRes.error) purgedSingles = sRes.count || 0;
    } catch {
      // ignore
    }
  }

  // Sincronizar también limpieza en KV fallback
  try {
    const kvP = await getSupabaseKvCache<{ slips?: SmartParlaySlip[] }>(PARLAY_KV_FALLBACK_KEY);
    if (kvP?.data?.slips) {
      const kept = maxDays <= 0 ? [] : kvP.data.slips.filter((s) => s.date >= cutoff);
      if (kept.length !== kvP.data.slips.length) {
        purgedParlays = Math.max(purgedParlays, kvP.data.slips.length - kept.length);
        await setSupabaseKvCache(PARLAY_KV_FALLBACK_KEY, { updatedAt: Date.now(), slips: kept });
      }
    }
  } catch {
    // ignore
  }

  try {
    const kvS = await getSupabaseKvCache<{ singles?: GMetricsSingleBetSuggestion[] }>(SINGLES_KV_FALLBACK_KEY);
    if (kvS?.data?.singles) {
      const kept = maxDays <= 0 ? [] : kvS.data.singles.filter((s) => s.matchDate >= cutoff);
      if (kept.length !== kvS.data.singles.length) {
        purgedSingles = Math.max(purgedSingles, kvS.data.singles.length - kept.length);
        await setSupabaseKvCache(SINGLES_KV_FALLBACK_KEY, { updatedAt: Date.now(), singles: kept });
      }
    }
  } catch {
    // ignore
  }

  return { purgedParlays, purgedSingles };
}

// =========================================================================
// MODEL PREDICTIONS (Backtesting: Brier Score & CLV · RLS service_role only)
// =========================================================================

export interface ModelPredictionDbInput {
  match_id: string;
  market: string;
  predicted_probability: number;
  odds_at_pick: number;
  odds_at_close?: number | null;
  actual_result?: 0 | 1 | null;
  /** true solo si odds_at_pick es la cuota real de una casa. */
  has_real_odds?: boolean;
  model_version?: string | null;
}

/** La migración `sql/model_predictions_closing_odds.sql` aún no se ha ejecutado. */
function isMissingColumnError(error: { code?: string } | null | undefined): boolean {
  return error?.code === '42703' || error?.code === 'PGRST204';
}

const PREDICTION_BASE_COLUMNS =
  'id, match_id, market, predicted_probability, odds_at_pick, odds_at_close, actual_result, created_at';
const PREDICTION_CLOSE_COLUMNS =
  'odds_is_real, model_version, kickoff_at, close_source, close_fair_prob, close_line, close_checked_at';

export async function upsertModelPredictions(rows: ModelPredictionDbInput[]): Promise<number> {
  const client = getSupabaseClient();
  if (!client || rows.length === 0) return 0;

  const base = rows.map((r) => ({
    match_id: r.match_id,
    market: r.market,
    predicted_probability: r.predicted_probability,
    odds_at_pick: r.odds_at_pick,
    odds_at_close: null,
    actual_result: null
  }));
  const full = base.map((row, i) => ({
    ...row,
    odds_is_real: Boolean(rows[i].has_real_odds),
    model_version: rows[i].model_version ?? null
  }));
  const insert = (payload: typeof base) =>
    client.from('model_predictions').upsert(payload, { onConflict: 'match_id,market', ignoreDuplicates: true });

  try {
    let { error } = await insert(full);
    if (isMissingColumnError(error)) ({ error } = await insert(base));
    if (error) {
      console.warn('[Backtesting] upsert error:', error.message);
      return 0;
    }
    return base.length;
  } catch (err) {
    console.warn('[Backtesting] upsert exception:', err);
    return 0;
  }
}

/** Picks liquidados más recientes para el informe, leídos por páginas. */
export async function fetchSettledPredictionsForReport(
  maxRows = 10000
): Promise<{ rows: any[]; migrationPending: boolean }> {
  const client = getSupabaseClient();
  if (!client) return { rows: [], migrationPending: false };
  const PAGE = 1000;
  let columns = `${PREDICTION_BASE_COLUMNS}, ${PREDICTION_CLOSE_COLUMNS}`;
  let migrationPending = false;
  const rows: any[] = [];
  while (rows.length < maxRows) {
    const { data, error } = await client
      .from('model_predictions')
      .select(columns)
      .not('actual_result', 'is', null)
      .order('id', { ascending: false })
      .range(rows.length, rows.length + PAGE - 1);
    if (isMissingColumnError(error) && !migrationPending) {
      migrationPending = true;
      columns = PREDICTION_BASE_COLUMNS;
      continue;
    }
    if (error) throw new Error(error.message);
    rows.push(...(data || []));
    if (!data || data.length < PAGE) break;
  }
  return { rows, migrationPending };
}

/** Picks liquidados a los que todavía no se les ha buscado la cuota de cierre. */
export async function fetchPredictionsWithoutClosing(
  limit = 1000
): Promise<{ rows: Array<{ id: number; match_id: string; market: string }>; total: number }> {
  const client = getSupabaseClient();
  if (!client) return { rows: [], total: 0 };
  const { data, count, error } = await client
    .from('model_predictions')
    .select('id, match_id, market', { count: 'exact' })
    .not('actual_result', 'is', null)
    .is('close_checked_at', null)
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error || !data) return { rows: [], total: 0 };
  return { rows: data as any[], total: count ?? data.length };
}

/** Guarda el cierre de un partido. Solo lo marca como revisado si todo quedó escrito. */
export async function saveMatchClosing(update: MatchClosingUpdate): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client) return false;
  try {
    const results = await Promise.all(
      update.priced.map(({ id, closing }) =>
        client
          .from('model_predictions')
          .update({
            odds_at_close: closing.odd,
            close_fair_prob: closing.fairProb === null ? null : Number(closing.fairProb.toFixed(5)),
            close_line: closing.line,
            close_source: closing.fairProb === null ? null : 'espn_close'
          })
          .eq('id', id)
      )
    );
    if (results.some((r) => r.error)) return false;
    const { error } = await client
      .from('model_predictions')
      .update({ kickoff_at: update.kickoffAt, close_checked_at: new Date().toISOString() })
      .in('id', update.rowIds);
    return !error;
  } catch {
    return false;
  }
}

export type ModelPredictionStatusFilter = 'all' | 'settled' | 'pending';

export async function fetchRecentModelPredictions(
  limit = 100,
  status: ModelPredictionStatusFilter = 'all'
): Promise<any[]> {
  const client = getSupabaseClient();
  if (!client) return [];
  const safeLimit = Math.min(500, Math.max(10, Math.round(limit)));
  const run = (columns: string) => {
    let query = client.from('model_predictions').select(columns);
    if (status === 'settled') {
      query = query.not('actual_result', 'is', null);
    } else if (status === 'pending') {
      query = query.is('actual_result', null);
    }
    return query.order('created_at', { ascending: false }).limit(safeLimit);
  };
  try {
    let { data, error } = await run(`${PREDICTION_BASE_COLUMNS}, ${PREDICTION_CLOSE_COLUMNS}`);
    if (isMissingColumnError(error)) ({ data, error } = await run(PREDICTION_BASE_COLUMNS));
    if (error || !data) return [];
    return data;
  } catch {
    return [];
  }
}

export async function fetchModelPredictionCounts(): Promise<{ total: number; settled: number; pending: number }> {
  const client = getSupabaseClient();
  if (!client) return { total: 0, settled: 0, pending: 0 };
  try {
    const [totalRes, settledRes] = await Promise.all([
      client.from('model_predictions').select('id', { count: 'exact', head: true }),
      client.from('model_predictions').select('id', { count: 'exact', head: true }).not('actual_result', 'is', null)
    ]);
    const total = totalRes.count ?? 0;
    const settled = settledRes.count ?? 0;
    const pending = Math.max(0, total - settled);
    return { total, settled, pending };
  } catch {
    return { total: 0, settled: 0, pending: 0 };
  }
}

export interface PendingModelPredictionRow {
  id: number;
  match_id: string;
  market: string;
  created_at: string;
}

export async function fetchPendingModelPredictions(daysBack = 7): Promise<PendingModelPredictionRow[]> {
  const client = getSupabaseClient();
  if (!client) return [];
  const safeDays = Math.min(21, Math.max(1, Math.round(daysBack)));
  const cutoffIso = new Date(Date.now() - safeDays * 24 * 60 * 60 * 1000).toISOString();
  // Ignorar predicciones creadas hace menos de 2h para no consumir cuota con partidos que aún no terminan
  const minAgeIso = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
  try {
    // Por páginas: con un tope fijo, los picks más antiguos se quedaban sin liquidar y se borraban
    const PAGE = 1000;
    const rows: PendingModelPredictionRow[] = [];
    while (rows.length < 10000) {
      const { data, error } = await client
        .from('model_predictions')
        .select('id, match_id, market, created_at')
        .is('actual_result', null)
        .gte('created_at', cutoffIso)
        .lte('created_at', minAgeIso)
        .not('market', 'in', '(half_2h_goal,shots_on_target)')
        .order('id', { ascending: false })
        .range(rows.length, rows.length + PAGE - 1);
      if (error || !data) break;
      rows.push(...(data as PendingModelPredictionRow[]));
      if (data.length < PAGE) break;
    }
    return rows;
  } catch {
    return [];
  }
}

export async function purgeStalePendingModelPredictions(maxPendingDays = 14): Promise<number> {
  const client = getSupabaseClient();
  if (!client) return 0;
  const safeDays = Math.min(30, Math.max(7, Math.round(maxPendingDays)));
  const cutoffIso = new Date(Date.now() - safeDays * 24 * 60 * 60 * 1000).toISOString();
  try {
    const { count, error } = await client
      .from('model_predictions')
      .delete({ count: 'exact' })
      .is('actual_result', null)
      .lt('created_at', cutoffIso);
    if (error) {
      console.warn('[Backtesting] purge stale pending error:', error.message);
      return 0;
    }
    return typeof count === 'number' ? count : 0;
  } catch (err) {
    console.warn('[Backtesting] purge stale pending exception:', err);
    return 0;
  }
}

export async function updateModelPredictionResult(id: number, actualResult: 0 | 1): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client || !Number.isFinite(id)) return false;
  try {
    const { error } = await client
      .from('model_predictions')
      .update({ actual_result: actualResult })
      .eq('id', id)
      .is('actual_result', null);
    return !error;
  } catch {
    return false;
  }
}

export async function updateModelPredictionResultsBatch(
  wonIds: number[],
  lostIds: number[]
): Promise<number> {
  const client = getSupabaseClient();
  if (!client) return 0;

  let settled = 0;
  const CHUNK = 200;

  const runChunks = async (ids: number[], outcome: 0 | 1): Promise<void> => {
    const clean = ids.filter((id) => Number.isFinite(id));
    for (let i = 0; i < clean.length; i += CHUNK) {
      const slice = clean.slice(i, i + CHUNK);
      try {
        const { error } = await client
          .from('model_predictions')
          .update({ actual_result: outcome })
          .in('id', slice)
          .is('actual_result', null);
        if (!error) settled += slice.length;
      } catch {
        // ignore chunk error and continue
      }
    }
  };

  if (wonIds.length > 0) await runChunks(wonIds, 1);
  if (lostIds.length > 0) await runChunks(lostIds, 0);
  return settled;
}

export async function purgeOldModelPredictions(retentionDays = 180): Promise<number> {
  const client = getSupabaseClient();
  if (!client) return 0;
  const safeDays = Math.min(365, Math.max(30, Math.round(retentionDays)));
  const cutoffIso = new Date(Date.now() - safeDays * 24 * 60 * 60 * 1000).toISOString();
  try {
    const { count, error } = await client
      .from('model_predictions')
      .delete({ count: 'exact' })
      .lt('created_at', cutoffIso);
    if (error) {
      console.warn('[Backtesting] purge error:', error.message);
      return 0;
    }
    return typeof count === 'number' ? count : 0;
  } catch (err) {
    console.warn('[Backtesting] purge exception:', err);
    return 0;
  }
}
