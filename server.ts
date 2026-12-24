import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express, { type Request, type Response, type NextFunction } from 'express';
import { WebSocket, WebSocketServer } from 'ws';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const IS_PROD = process.env.NODE_ENV === 'production';
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
const STORE_FILE = path.join(DATA_DIR, 'store.json');
const MAX_MESSAGES_PER_ROOM = 200;
const MAX_CALL_LOGS = 100;
const TOKEN_CACHE_TTL_MS = 4 * 60 * 1000;
const WS_HEARTBEAT_MS = 25_000;
const WS_AUTH_TIMEOUT_MS = 12_000;
const WS_MAX_PAYLOAD = 64 * 1024;
const WS_RATE_WINDOW_MS = 5_000;
const WS_RATE_MAX_MSGS = 80;

interface AuthUser {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string | null;
  isLocal?: boolean;
}

interface RoomRecord {
  id: string;
  name: string;
  description: string;
  type: 'channel' | 'dm';
  participants: string[];
  createdBy: string;
  createdAt: string;
  lastMessageAt?: string;
}

interface ChatMessageRecord {
  id: string;
  roomId: string;
  senderEmail: string;
  senderName: string;
  senderPhoto: string | null;
  text: string;
  kind: 'text' | 'call-event';
  createdAt: string;
}

interface CallLogRecord {
  id: string;
  roomId: string;
  roomName: string;
  mode: 'audio' | 'video';
  initiatorEmail: string;
  initiatorName: string;
  targetEmail: string | null;
  participants: string[];
  status: 'ringing' | 'active' | 'ended' | 'missed' | 'rejected';
  startedAt: string;
  answeredAt: string | null;
  endedAt: string | null;
  durationSec: number;
}

interface PersistedStore {
  rooms: RoomRecord[];
  messages: Record<string, ChatMessageRecord[]>;
  callLogs: CallLogRecord[];
}

interface ClientSession {
  connId: string;
  ws: WebSocket;
  user: AuthUser | null;
  activeRoomId: string | null;
  callRoomId: string | null;
  micEnabled: boolean;
  cameraEnabled: boolean;
  screenSharing: boolean;
  joinedAt: string;
  isAlive: boolean;
  rateWindowStart: number;
  rateCount: number;
  authTimer: ReturnType<typeof setTimeout> | null;
}

interface AuthedRequest extends Request {
  authUser?: AuthUser;
  accessToken?: string;
}

// ---------------------------------------------------------------------------
// Persistent server-authoritative store
// ---------------------------------------------------------------------------

function createDefaultStore(): PersistedStore {
  const now = new Date().toISOString();
  return {
    rooms: [
      {
        id: 'sala-general',
        name: 'General',
        description: 'Sala principal del equipo para mensajes, llamadas y videollamadas.',
        type: 'channel',
        participants: [],
        createdBy: 'sistema',
        createdAt: now,
      },
      {
        id: 'sala-reuniones',
        name: 'Reuniones',
        description: 'Espacio dedicado a videollamadas rápidas y pantalla compartida.',
        type: 'channel',
        participants: [],
        createdBy: 'sistema',
        createdAt: now,
      },
    ],
    messages: {
      'sala-general': [],
      'sala-reuniones': [],
    },
    callLogs: [],
  };
}

function loadStore(): PersistedStore {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (!fs.existsSync(STORE_FILE)) {
      const initial = createDefaultStore();
      fs.writeFileSync(STORE_FILE, JSON.stringify(initial, null, 2), 'utf8');
      return initial;
    }
    const raw = fs.readFileSync(STORE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<PersistedStore>;
    const defaults = createDefaultStore();
    return {
      rooms: Array.isArray(parsed.rooms) && parsed.rooms.length > 0 ? parsed.rooms : defaults.rooms,
      messages: parsed.messages && typeof parsed.messages === 'object' ? parsed.messages : defaults.messages,
      callLogs: Array.isArray(parsed.callLogs) ? parsed.callLogs.slice(0, MAX_CALL_LOGS) : [],
    };
  } catch (err) {
    console.error('Error loading store, using fresh state:', err);
    return createDefaultStore();
  }
}

const store: PersistedStore = loadStore();
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleSave(): void {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      const tmp = `${STORE_FILE}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
      fs.renameSync(tmp, STORE_FILE);
    } catch (err) {
      console.error('Error persisting store:', err);
    }
  }, 300);
}

// ---------------------------------------------------------------------------
// Google OAuth token verification (in-memory hashed cache)
// ---------------------------------------------------------------------------

const tokenCache = new Map<string, { user: AuthUser; expiresAt: number }>();

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

async function verifyGoogleToken(token: string): Promise<AuthUser | null> {
  if (!token || typeof token !== 'string' || token.length < 20 || token.length > 4096) {
    return null;
  }
  const key = hashToken(token);
  const now = Date.now();
  const cached = tokenCache.get(key);
  if (cached && cached.expiresAt > now) {
    return cached.user;
  }

  try {
    const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      tokenCache.delete(key);
      return null;
    }
    const profile = (await res.json()) as {
      sub?: string;
      email?: string;
      email_verified?: boolean;
      name?: string;
      picture?: string;
    };
    if (!profile.email || !profile.sub) {
      return null;
    }
    const user: AuthUser = {
      uid: profile.sub,
      email: profile.email.toLowerCase(),
      displayName: profile.name?.trim() || profile.email.split('@')[0],
      photoURL:
        profile.picture && (profile.picture.startsWith('https://') || profile.picture.startsWith('http://'))
          ? profile.picture
          : null,
    };
    tokenCache.set(key, { user, expiresAt: now + TOKEN_CACHE_TTL_MS });
    if (tokenCache.size > 500) {
      for (const [k, v] of tokenCache.entries()) {
        if (v.expiresAt <= now) tokenCache.delete(k);
      }
    }
    return user;
  } catch (err) {
    console.error('Google token verification failed:', err);
    return null;
  }
}

// Local LAN / offline session signing secret (env var or ephemeral in-memory random bytes)
const LOCAL_SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const LOCAL_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

function createLocalToken(user: AuthUser): string {
  const payload = {
    uid: user.uid,
    email: user.email,
    displayName: user.displayName,
    exp: Date.now() + LOCAL_TOKEN_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', LOCAL_SESSION_SECRET).update(encoded).digest('base64url');
  return `local.${encoded}.${sig}`;
}

function verifyLocalToken(token: string): AuthUser | null {
  if (!token.startsWith('local.')) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [, encoded, providedSig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', LOCAL_SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  const a = Buffer.from(providedSig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as {
      uid?: string;
      email?: string;
      displayName?: string;
      exp?: number;
    };
    if (!parsed.uid || !parsed.email || !parsed.displayName || !parsed.exp) return null;
    if (Date.now() > parsed.exp) return null;
    return {
      uid: parsed.uid,
      email: parsed.email,
      displayName: parsed.displayName,
      photoURL: null,
      isLocal: true,
    };
  } catch {
    return null;
  }
}

async function verifyAnyToken(token: string): Promise<AuthUser | null> {
  if (token.startsWith('local.')) {
    return verifyLocalToken(token);
  }
  return verifyGoogleToken(token);
}

async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Sesión no autorizada. Inicia sesión para continuar.' });
    return;
  }
  const token = header.slice(7).trim();
  const user = await verifyAnyToken(token);
  if (!user) {
    res.status(401).json({ error: 'La sesión expiró o no es válida. Vuelve a iniciar sesión.' });
    return;
  }
  req.authUser = user;
  req.accessToken = token;
  next();
}

async function requireGoogleAuth(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Sesión no autorizada. Inicia sesión con Google.' });
    return;
  }
  const token = header.slice(7).trim();
  if (token.startsWith('local.')) {
    res.status(403).json({
      error: 'Gmail requiere iniciar sesión con Google y conexión a internet.',
    });
    return;
  }
  const user = await verifyGoogleToken(token);
  if (!user) {
    res.status(401).json({ error: 'El acceso de Google expiró o no es válido. Vuelve a iniciar sesión.' });
    return;
  }
  req.authUser = user;
  req.accessToken = token;
  next();
}

// ---------------------------------------------------------------------------
// ICE / STUN / TURN network configuration
// ---------------------------------------------------------------------------

function buildIceConfig() {
  const defaultStun = ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'];
  const stunUrls = (process.env.STUN_URLS || '')
    .split(',')
    .map((u) => u.trim())
    .filter((u) => /^stuns?:/i.test(u));
  const finalStun = stunUrls.length > 0 ? stunUrls : defaultStun;

  const iceServers: Array<{ urls: string | string[]; username?: string; credential?: string }> = [
    { urls: finalStun },
  ];

  const turnUrls = (process.env.TURN_URLS || '')
    .split(',')
    .map((u) => u.trim())
    .filter((u) => /^turns?:/i.test(u));

  const turnUsername = (process.env.TURN_USERNAME || '').trim();
  const turnCredential = (process.env.TURN_CREDENTIAL || '').trim();

  if (turnUrls.length > 0 && turnUsername && turnCredential) {
    iceServers.push({
      urls: turnUrls,
      username: turnUsername,
      credential: turnCredential,
    });
  }

  return {
    iceServers,
    turnConfigured: turnUrls.length > 0 && Boolean(turnUsername) && Boolean(turnCredential),
    stunCount: finalStun.length,
    turnCount: turnUrls.length > 0 && Boolean(turnUsername) && Boolean(turnCredential) ? turnUrls.length : 0,
    signalingPath: '/ws',
    transportPolicy: 'all' as const,
  };
}

// ---------------------------------------------------------------------------
// Sanitization & Gmail MIME helpers
// ---------------------------------------------------------------------------

function sanitizeHeaderValue(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

function isValidEmail(email: string): boolean {
  return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email);
}

function encodeBase64Url(input: string): string {
  return Buffer.from(input, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function decodeBase64Url(input: string): string {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLength = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLength), 'base64').toString('utf8');
}

function encodeMimeWordUtf8(value: string): string {
  const clean = sanitizeHeaderValue(value);
  return `=?UTF-8?B?${Buffer.from(clean, 'utf8').toString('base64')}?=`;
}

function parseFromHeader(raw: string): { name: string; email: string } {
  const cleaned = raw.trim();
  const angleMatch = cleaned.match(/^(.*?)<([^>]+)>$/);
  if (angleMatch) {
    const name = angleMatch[1].replace(/^["']|["']$/g, '').trim();
    const email = angleMatch[2].trim().toLowerCase();
    return { name: name || email.split('@')[0], email };
  }
  const email = cleaned.toLowerCase();
  return { name: email.split('@')[0] || cleaned, email };
}

function stripHtmlToText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<\/div>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

interface GmailPayloadPart {
  mimeType?: string;
  body?: { data?: string };
  parts?: GmailPayloadPart[];
}

function extractEmailBody(payload: GmailPayloadPart | undefined): string {
  if (!payload) return '';
  if (payload.mimeType === 'text/plain' && payload.body?.data) {
    return decodeBase64Url(payload.body.data).trim();
  }
  if (payload.parts && Array.isArray(payload.parts)) {
    for (const part of payload.parts) {
      if (part.mimeType === 'text/plain' && part.body?.data) {
        return decodeBase64Url(part.body.data).trim();
      }
    }
    for (const part of payload.parts) {
      const nested = extractEmailBody(part);
      if (nested) return nested;
    }
  }
  if (payload.mimeType === 'text/html' && payload.body?.data) {
    return stripHtmlToText(decodeBase64Url(payload.body.data));
  }
  if (payload.body?.data) {
    return decodeBase64Url(payload.body.data).trim();
  }
  return '';
}

function getHeader(headers: Array<{ name: string; value: string }> | undefined, name: string): string {
  if (!headers) return '';
  const match = headers.find((h) => h.name.toLowerCase() === name.toLowerCase());
  return match?.value || '';
}

function canonicalDmId(emailA: string, emailB: string): string {
  const pair = [emailA.toLowerCase().trim(), emailB.toLowerCase().trim()].sort();
  const digest = crypto.createHash('sha1').update(`${pair[0]}::${pair[1]}`).digest('hex').slice(0, 12);
  return `dm-${digest}`;
}

function sanitizeRoomId(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9-_]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
}

function canUserAccessRoom(room: RoomRecord, email: string): boolean {
  if (room.type === 'channel') return true;
  return room.participants.includes(email.toLowerCase());
}

function getUserRooms(email: string): RoomRecord[] {
  const normalized = email.toLowerCase();
  return store.rooms
    .filter((r) => canUserAccessRoom(r, normalized))
    .sort((a, b) => {
      const tA = a.lastMessageAt || a.createdAt;
      const tB = b.lastMessageAt || b.createdAt;
      return tB.localeCompare(tA);
    });
}

function getUserCallLogs(email: string): CallLogRecord[] {
  const normalized = email.toLowerCase();
  return store.callLogs
    .filter(
      (log) =>
        log.initiatorEmail === normalized ||
        log.targetEmail === normalized ||
        log.participants.includes(normalized)
    )
    .slice(0, 50);
}

// ---------------------------------------------------------------------------
// Express HTTP server setup
// ---------------------------------------------------------------------------

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '256kb' }));

app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

const sessions = new Map<string, ClientSession>();
const activeCalls = new Map<string, { logId: string; roomId: string; startedMs: number }>();

app.get('/api/health', (_req, res) => {
  const ice = buildIceConfig();
  const authedSessions = Array.from(sessions.values()).filter((s) => s.user !== null);
  const uniqueEmails = new Set(authedSessions.map((s) => s.user!.email));
  const regionHint =
    process.env.CLOUD_RUN_REGION ||
    process.env.FLY_REGION ||
    process.env.RAILWAY_ENVIRONMENT ||
    (process.env.K_SERVICE ? 'Google Cloud Run' : 'Servidor propio (local/nube)');

  res.json({
    status: 'ok',
    uptimeSeconds: Math.floor(process.uptime()),
    activeConnections: authedSessions.length,
    onlineUsersCount: uniqueEmails.size,
    activeRooms: store.rooms.filter((r) => r.type === 'channel').length,
    activeCalls: activeCalls.size,
    turnConfigured: ice.turnConfigured,
    stunServersCount: ice.stunCount,
    nodeVersion: process.version,
    timestamp: new Date().toISOString(),
    regionHint,
  });
});

app.post('/api/local-session', (req, res) => {
  const rawName = typeof req.body?.displayName === 'string' ? req.body.displayName.trim() : '';
  const cleanName = rawName.replace(/[<>]/g, '').slice(0, 40);
  if (cleanName.length < 2) {
    res.status(400).json({ error: 'Escribe un nombre de al menos 2 caracteres para entrar.' });
    return;
  }
  const slug = cleanName
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 16) || 'usuario';
  const shortId = crypto.randomBytes(3).toString('hex');
  const user: AuthUser = {
    uid: `local-${shortId}`,
    email: `${slug}.${shortId}@red.local`,
    displayName: cleanName,
    photoURL: null,
    isLocal: true,
  };
  const token = createLocalToken(user);
  res.json({ token, user });
});

app.get('/api/rtc-config', requireAuth, (req: AuthedRequest, res) => {
  const config = buildIceConfig();
  if (req.authUser?.isLocal && !config.turnConfigured) {
    res.json({
      iceServers: [],
      turnConfigured: false,
      stunCount: 0,
      turnCount: 0,
      signalingPath: '/ws',
      transportPolicy: 'all' as const,
    });
    return;
  }
  res.json(config);
});

app.get('/api/call-logs', requireAuth, (req: AuthedRequest, res) => {
  res.json({ logs: getUserCallLogs(req.authUser!.email) });
});

app.get('/api/gmail/messages', requireGoogleAuth, async (req: AuthedRequest, res) => {
  try {
    const rawQ = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 200) : '';
    const rawLabel = typeof req.query.label === 'string' ? req.query.label.toUpperCase() : 'INBOX';
    const allowedLabels = new Set(['INBOX', 'SENT', 'ALL']);
    const label = allowedLabels.has(rawLabel) ? rawLabel : 'INBOX';

    const params = new URLSearchParams({ maxResults: '20' });
    if (rawQ) params.set('q', rawQ);
    if (label !== 'ALL') params.set('labelIds', label);

    const listRes = await fetch(
      `https://gmail.googleapis.com/gmail/v1/users/me/messages?${params.toString()}`,
      { headers: { Authorization: `Bearer ${req.accessToken!}` } }
    );

    if (listRes.status === 401 || listRes.status === 403) {
      res.status(listRes.status).json({
        error: 'No hay permiso para leer Gmail o la sesión expiró. Vuelve a iniciar sesión con Google.',
      });
      return;
    }
    if (!listRes.ok) {
      res.status(502).json({ error: 'No se pudieron consultar los mensajes de Gmail.' });
      return;
    }

    const listData = (await listRes.json()) as { messages?: Array<{ id: string; threadId: string }> };
    const refs = listData.messages || [];

    if (refs.length === 0) {
      res.json({ messages: [] });
      return;
    }

    const metaPromises = refs.slice(0, 20).map(async (ref) => {
      const msgRes = await fetch(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(ref.id)}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Subject&metadataHeaders=Date`,
        { headers: { Authorization: `Bearer ${req.accessToken!}` } }
      );
      if (!msgRes.ok) return null;
      const msg = (await msgRes.json()) as {
        id: string;
        threadId: string;
        snippet?: string;
        labelIds?: string[];
        internalDate?: string;
        payload?: { headers?: Array<{ name: string; value: string }> };
      };
      const fromRaw = getHeader(msg.payload?.headers, 'From');
      const parsedFrom = parseFromHeader(fromRaw);
      const dateHeader = getHeader(msg.payload?.headers, 'Date');
      const parsedDate = dateHeader
        ? new Date(dateHeader)
        : msg.internalDate
          ? new Date(Number(msg.internalDate))
          : new Date();

      return {
        id: msg.id,
        threadId: msg.threadId,
        from: fromRaw,
        fromName: parsedFrom.name,
        fromEmail: parsedFrom.email,
        to: getHeader(msg.payload?.headers, 'To'),
        subject: getHeader(msg.payload?.headers, 'Subject') || '(Sin asunto)',
        snippet: msg.snippet || '',
        date: Number.isNaN(parsedDate.getTime()) ? new Date().toISOString() : parsedDate.toISOString(),
        unread: Array.isArray(msg.labelIds) ? msg.labelIds.includes('UNREAD') : false,
        labelIds: msg.labelIds || [],
      };
    });

    const messages = (await Promise.all(metaPromises)).filter((m): m is NonNullable<typeof m> => m !== null);
    res.json({ messages });
  } catch (err) {
    console.error('Error listing Gmail messages:', err);
    res.status(500).json({ error: 'Error interno al consultar Gmail.' });
  }
});

app.get('/api/gmail/messages/:id', requireGoogleAuth, async (req: AuthedRequest, res) => {
  const id = String(req.params.id || '');
  if (!/^[a-zA-Z0-9_-]{4,128}$/.test(id)) {
    res.status(400).json({ error: 'Identificador de correo no válido.' });
    return;
  }

  try {
    const msgRes = await fetch(
      `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(id)}?format=full`,
      { headers: { Authorization: `Bearer ${req.accessToken!}` } }
    );
    if (msgRes.status === 401 || msgRes.status === 403) {
      res.status(msgRes.status).json({ error: 'Sesión de Gmail expirada o sin permisos.' });
      return;
    }
    if (!msgRes.ok) {
      res.status(msgRes.status === 404 ? 404 : 502).json({ error: 'No se pudo cargar el correo.' });
      return;
    }

    const msg = (await msgRes.json()) as {
      id: string;
      threadId: string;
      snippet?: string;
      labelIds?: string[];
      internalDate?: string;
      payload?: GmailPayloadPart & { headers?: Array<{ name: string; value: string }> };
    };

    const fromRaw = getHeader(msg.payload?.headers, 'From');
    const parsedFrom = parseFromHeader(fromRaw);
    const dateHeader = getHeader(msg.payload?.headers, 'Date');
    const parsedDate = dateHeader
      ? new Date(dateHeader)
      : msg.internalDate
        ? new Date(Number(msg.internalDate))
        : new Date();

    const bodyText = extractEmailBody(msg.payload) || msg.snippet || '';

    res.json({
      id: msg.id,
      threadId: msg.threadId,
      from: fromRaw,
      fromName: parsedFrom.name,
      fromEmail: parsedFrom.email,
      to: getHeader(msg.payload?.headers, 'To'),
      subject: getHeader(msg.payload?.headers, 'Subject') || '(Sin asunto)',
      snippet: msg.snippet || '',
      date: Number.isNaN(parsedDate.getTime()) ? new Date().toISOString() : parsedDate.toISOString(),
      unread: Array.isArray(msg.labelIds) ? msg.labelIds.includes('UNREAD') : false,
      labelIds: msg.labelIds || [],
      bodyText: bodyText.slice(0, 20_000),
    });
  } catch (err) {
    console.error('Error fetching Gmail message detail:', err);
    res.status(500).json({ error: 'Error interno al leer el correo.' });
  }
});

app.post('/api/gmail/send', requireGoogleAuth, async (req: AuthedRequest, res) => {
  const { to, subject, body, replyToThreadId } = (req.body || {}) as {
    to?: string;
    subject?: string;
    body?: string;
    replyToThreadId?: string;
  };

  const cleanTo = sanitizeHeaderValue(typeof to === 'string' ? to : '');
  const cleanSubject = sanitizeHeaderValue(typeof subject === 'string' ? subject : '').slice(0, 240);
  const cleanBody = typeof body === 'string' ? body.trim().slice(0, 15_000) : '';

  if (!isValidEmail(cleanTo)) {
    res.status(400).json({ error: 'Ingresa una dirección de correo electrónico válida.' });
    return;
  }
  if (!cleanSubject) {
    res.status(400).json({ error: 'El asunto no puede estar vacío.' });
    return;
  }
  if (!cleanBody) {
    res.status(400).json({ error: 'El mensaje no puede estar vacío.' });
    return;
  }

  const lines = [
    `From: ${encodeMimeWordUtf8(req.authUser!.displayName)} <${req.authUser!.email}>`,
    `To: ${cleanTo}`,
    `Subject: ${encodeMimeWordUtf8(cleanSubject)}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    '',
    cleanBody.replace(/\r?\n/g, '\r\n'),
  ];

  const payload: { raw: string; threadId?: string } = {
    raw: encodeBase64Url(lines.join('\r\n')),
  };
  if (typeof replyToThreadId === 'string' && /^[a-zA-Z0-9_-]{4,128}$/.test(replyToThreadId)) {
    payload.threadId = replyToThreadId;
  }

  try {
    const sendRes = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${req.accessToken!}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    if (sendRes.status === 401 || sendRes.status === 403) {
      res.status(sendRes.status).json({
        error: 'Sin permiso para enviar correos con Gmail. Vuelve a iniciar sesión.',
      });
      return;
    }
    if (!sendRes.ok) {
      res.status(502).json({ error: 'Gmail rechazó el envío del correo. Inténtalo de nuevo.' });
      return;
    }

    const sent = (await sendRes.json()) as { id: string; threadId: string };
    res.json({ ok: true, id: sent.id, threadId: sent.threadId });
  } catch (err) {
    console.error('Error sending Gmail message:', err);
    res.status(500).json({ error: 'Error interno al enviar el correo.' });
  }
});

// ---------------------------------------------------------------------------
// HTTP Server + WebSocket Signaling Engine
// ---------------------------------------------------------------------------

const httpServer = http.createServer(app);

function isOriginAllowed(req: http.IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return true; // Non-browser clients / health probes
  try {
    const parsed = new URL(origin);
    const reqHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    if (reqHost && parsed.host === reqHost) return true;
    if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') return true;
    const extras = (process.env.ALLOWED_ORIGINS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (extras.includes(origin)) return true;
    if (process.env.APP_URL) {
      try {
        if (new URL(process.env.APP_URL).origin === origin) return true;
      } catch {
        // Ignore malformed APP_URL
      }
    }
    return false;
  } catch {
    return false;
  }
}

const wss = new WebSocketServer({
  noServer: true,
  maxPayload: WS_MAX_PAYLOAD,
});

httpServer.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  if (url.pathname !== '/ws') {
    return;
  }
  if (!isOriginAllowed(req)) {
    socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    wss.emit('connection', ws, req);
  });
});

function sendJson(ws: WebSocket, event: string, payload: unknown): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ event, payload }));
  }
}

function getOnlineUsersSnapshot() {
  return Array.from(sessions.values())
    .filter((s) => s.user !== null)
    .map((s) => ({
      connId: s.connId,
      email: s.user!.email,
      displayName: s.user!.displayName,
      photoURL: s.user!.photoURL,
      activeRoomId: s.activeRoomId,
      inCall: s.callRoomId !== null,
      joinedAt: s.joinedAt,
    }));
}

function broadcastPresence(): void {
  const onlineUsers = getOnlineUsersSnapshot();
  for (const s of sessions.values()) {
    if (s.user) {
      sendJson(s.ws, 'presence:update', { onlineUsers });
    }
  }
}

function broadcastToRoom(room: RoomRecord, event: string, payload: unknown, excludeConnId?: string): void {
  for (const s of sessions.values()) {
    if (!s.user) continue;
    if (excludeConnId && s.connId === excludeConnId) continue;
    if (canUserAccessRoom(room, s.user.email)) {
      sendJson(s.ws, event, payload);
    }
  }
}

function broadcastToCallRoom(roomId: string, event: string, payload: unknown, excludeConnId?: string): void {
  for (const s of sessions.values()) {
    if (!s.user) continue;
    if (s.callRoomId !== roomId) continue;
    if (excludeConnId && s.connId === excludeConnId) continue;
    sendJson(s.ws, event, payload);
  }
}

function appendMessage(room: RoomRecord, msg: ChatMessageRecord): ChatMessageRecord {
  if (!store.messages[room.id]) {
    store.messages[room.id] = [];
  }
  const list = store.messages[room.id];
  if (list.some((existing) => existing.id === msg.id)) {
    return msg;
  }
  list.push(msg);
  if (list.length > MAX_MESSAGES_PER_ROOM) {
    store.messages[room.id] = list.slice(list.length - MAX_MESSAGES_PER_ROOM);
  }
  room.lastMessageAt = msg.createdAt;
  scheduleSave();
  return msg;
}

function finishCallRoomIfEmpty(roomId: string): void {
  const remaining = Array.from(sessions.values()).filter((s) => s.user && s.callRoomId === roomId);
  if (remaining.length > 0) return;

  for (const [callId, meta] of activeCalls.entries()) {
    if (meta.roomId === roomId) {
      const log = store.callLogs.find((c) => c.id === meta.logId);
      if (log && (log.status === 'active' || log.status === 'ringing')) {
        log.status = log.answeredAt ? 'ended' : 'missed';
        log.endedAt = new Date().toISOString();
        log.durationSec = log.answeredAt
          ? Math.max(0, Math.round((Date.now() - new Date(log.answeredAt).getTime()) / 1000))
          : 0;
        scheduleSave();
        const room = store.rooms.find((r) => r.id === roomId);
        if (room) {
          broadcastToRoom(room, 'call:log-updated', { log });
        }
      }
      activeCalls.delete(callId);
    }
  }
}

function leaveCurrentCallRoom(session: ClientSession): void {
  const prevRoomId = session.callRoomId;
  if (!prevRoomId) return;
  session.callRoomId = null;
  session.screenSharing = false;
  broadcastToCallRoom(prevRoomId, 'rtc:peer-left', { connId: session.connId }, session.connId);
  finishCallRoomIfEmpty(prevRoomId);
  broadcastPresence();
}

function getPeerMediaState(s: ClientSession) {
  return {
    connId: s.connId,
    email: s.user!.email,
    displayName: s.user!.displayName,
    photoURL: s.user!.photoURL,
    micEnabled: s.micEnabled,
    cameraEnabled: s.cameraEnabled,
    screenSharing: s.screenSharing,
  };
}

wss.on('connection', (ws) => {
  const connId = crypto.randomUUID();
  const session: ClientSession = {
    connId,
    ws,
    user: null,
    activeRoomId: null,
    callRoomId: null,
    micEnabled: true,
    cameraEnabled: true,
    screenSharing: false,
    joinedAt: new Date().toISOString(),
    isAlive: true,
    rateWindowStart: Date.now(),
    rateCount: 0,
    authTimer: setTimeout(() => {
      if (!session.user) {
        sendJson(ws, 'auth:error', { message: 'Tiempo de autenticación agotado.' });
        ws.close(4001, 'Auth timeout');
      }
    }, WS_AUTH_TIMEOUT_MS),
  };

  sessions.set(connId, session);

  ws.on('pong', () => {
    session.isAlive = true;
  });

  ws.on('message', async (rawData) => {
    const now = Date.now();
    if (now - session.rateWindowStart > WS_RATE_WINDOW_MS) {
      session.rateWindowStart = now;
      session.rateCount = 0;
    }
    session.rateCount += 1;
    if (session.rateCount > WS_RATE_MAX_MSGS) {
      sendJson(ws, 'error', { message: 'Demasiados mensajes por segundo. Espera un momento.' });
      return;
    }

    let packet: { event?: string; payload?: Record<string, unknown> };
    try {
      packet = JSON.parse(rawData.toString());
    } catch {
      sendJson(ws, 'error', { message: 'Formato de mensaje inválido.' });
      return;
    }

    const event = typeof packet.event === 'string' ? packet.event : '';
    const payload = packet.payload && typeof packet.payload === 'object' ? packet.payload : {};

    // First message must authenticate
    if (event === 'auth') {
      const token = typeof payload.token === 'string' ? payload.token : '';
      const user = await verifyAnyToken(token);
      if (!user) {
        sendJson(ws, 'auth:error', { message: 'Sesión inválida o expirada.' });
        ws.close(4003, 'Unauthorized');
        return;
      }
      if (session.authTimer) {
        clearTimeout(session.authTimer);
        session.authTimer = null;
      }
      session.user = user;

      const rooms = getUserRooms(user.email);
      const defaultRoom = rooms[0];
      session.activeRoomId = defaultRoom ? defaultRoom.id : null;
      const baseIce = buildIceConfig();
      const iceConfig =
        user.isLocal && !baseIce.turnConfigured
          ? {
              iceServers: [],
              turnConfigured: false,
              stunCount: 0,
              turnCount: 0,
              signalingPath: '/ws',
              transportPolicy: 'all' as const,
            }
          : baseIce;

      sendJson(ws, 'auth:ok', {
        connId,
        user,
        rooms,
        onlineUsers: getOnlineUsersSnapshot(),
        callLogs: getUserCallLogs(user.email),
        messages: defaultRoom ? store.messages[defaultRoom.id] || [] : [],
        activeRoomId: session.activeRoomId,
        iceConfig,
      });

      broadcastPresence();
      return;
    }

    if (!session.user) {
      sendJson(ws, 'auth:error', { message: 'Debes iniciar sesión antes de enviar eventos.' });
      return;
    }

    switch (event) {
      case 'ping': {
        sendJson(ws, 'pong', { ts: Date.now() });
        break;
      }

      case 'room:join': {
        const roomId = typeof payload.roomId === 'string' ? payload.roomId.trim() : '';
        let room = store.rooms.find((r) => r.id === roomId);
        // Allow direct joining via shareable URL room code (?room=xyz)
        if (!room && /^[a-z0-9-_]{3,48}$/i.test(roomId)) {
          const cleanId = sanitizeRoomId(roomId);
          room = {
            id: cleanId,
            name: cleanId.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
            description: 'Sala compartida creada mediante enlace.',
            type: 'channel',
            participants: [session.user.email],
            createdBy: session.user.email,
            createdAt: new Date().toISOString(),
          };
          store.rooms.push(room);
          store.messages[cleanId] = [];
          scheduleSave();
          for (const s of sessions.values()) {
            if (s.user) sendJson(s.ws, 'room:created', { room });
          }
        }
        if (!room || !canUserAccessRoom(room, session.user.email)) {
          sendJson(ws, 'error', { message: 'No tienes acceso a esta sala.' });
          return;
        }
        session.activeRoomId = room.id;
        sendJson(ws, 'room:history', {
          roomId: room.id,
          messages: store.messages[room.id] || [],
        });
        broadcastPresence();
        break;
      }

      case 'room:create': {
        const rawName = typeof payload.name === 'string' ? payload.name.trim().slice(0, 48) : '';
        const rawDesc = typeof payload.description === 'string' ? payload.description.trim().slice(0, 140) : '';
        if (!rawName) {
          sendJson(ws, 'error', { message: 'Ingresa un nombre para la sala.' });
          return;
        }
        const baseId = sanitizeRoomId(rawName) || 'sala';
        let id = baseId;
        if (store.rooms.some((r) => r.id === id)) {
          id = `${baseId}-${crypto.randomBytes(2).toString('hex')}`;
        }
        const room: RoomRecord = {
          id,
          name: rawName,
          description: rawDesc || 'Sala creada por el equipo.',
          type: 'channel',
          participants: [session.user.email],
          createdBy: session.user.email,
          createdAt: new Date().toISOString(),
        };
        store.rooms.push(room);
        store.messages[id] = [];
        session.activeRoomId = id;
        scheduleSave();

        for (const s of sessions.values()) {
          if (s.user) sendJson(s.ws, 'room:created', { room });
        }
        sendJson(ws, 'room:history', { roomId: id, messages: [] });
        broadcastPresence();
        break;
      }

      case 'room:open-dm': {
        const targetEmail =
          typeof payload.targetEmail === 'string' ? payload.targetEmail.trim().toLowerCase() : '';
        const targetName =
          typeof payload.targetName === 'string' && payload.targetName.trim()
            ? payload.targetName.trim().slice(0, 64)
            : targetEmail.split('@')[0];

        if (!isValidEmail(targetEmail)) {
          sendJson(ws, 'error', { message: 'Correo de destinatario no válido.' });
          return;
        }

        const dmId = canonicalDmId(session.user.email, targetEmail);
        let room = store.rooms.find((r) => r.id === dmId);
        if (!room) {
          room = {
            id: dmId,
            name: targetName,
            description: `Conversación directa · ${targetEmail}`,
            type: 'dm',
            participants: [session.user.email, targetEmail].sort(),
            createdBy: session.user.email,
            createdAt: new Date().toISOString(),
          };
          store.rooms.push(room);
          store.messages[dmId] = [];
          scheduleSave();
          broadcastToRoom(room, 'room:created', { room });
        }
        session.activeRoomId = dmId;
        sendJson(ws, 'room:dm-opened', {
          room,
          messages: store.messages[dmId] || [],
        });
        broadcastPresence();
        break;
      }

      case 'chat:send': {
        const roomId = typeof payload.roomId === 'string' ? payload.roomId : '';
        const text = typeof payload.text === 'string' ? payload.text.trim().slice(0, 4000) : '';
        const clientId =
          typeof payload.clientId === 'string' && /^[a-zA-Z0-9_-]{4,80}$/.test(payload.clientId)
            ? payload.clientId
            : crypto.randomUUID();
        const room = store.rooms.find((r) => r.id === roomId);
        if (!room || !canUserAccessRoom(room, session.user.email) || !text) {
          return;
        }
        const msg: ChatMessageRecord = {
          id: clientId,
          roomId,
          senderEmail: session.user.email,
          senderName: session.user.displayName,
          senderPhoto: session.user.photoURL,
          text,
          kind: 'text',
          createdAt: new Date().toISOString(),
        };
        appendMessage(room, msg);
        broadcastToRoom(room, 'chat:message', { message: msg });
        break;
      }

      case 'chat:typing': {
        const roomId = typeof payload.roomId === 'string' ? payload.roomId : '';
        const isTyping = Boolean(payload.isTyping);
        const room = store.rooms.find((r) => r.id === roomId);
        if (!room || !canUserAccessRoom(room, session.user.email)) return;
        broadcastToRoom(
          room,
          'chat:typing',
          {
            roomId,
            email: session.user.email,
            displayName: session.user.displayName,
            isTyping,
          },
          session.connId
        );
        break;
      }

      // -------------------------------------------------------------------
      // Call Invitation & History Lifecycle
      // -------------------------------------------------------------------
      case 'call:invite': {
        const roomId = typeof payload.roomId === 'string' ? payload.roomId : '';
        const mode: 'audio' | 'video' = payload.mode === 'audio' ? 'audio' : 'video';
        const targetEmail =
          typeof payload.targetEmail === 'string' && isValidEmail(payload.targetEmail.trim())
            ? payload.targetEmail.trim().toLowerCase()
            : null;

        const room = store.rooms.find((r) => r.id === roomId);
        if (!room || !canUserAccessRoom(room, session.user.email)) {
          sendJson(ws, 'error', { message: 'Sala de llamada no encontrada.' });
          return;
        }

        const callId = crypto.randomUUID();
        const log: CallLogRecord = {
          id: callId,
          roomId: room.id,
          roomName: room.name,
          mode,
          initiatorEmail: session.user.email,
          initiatorName: session.user.displayName,
          targetEmail,
          participants: [session.user.email],
          status: 'ringing',
          startedAt: new Date().toISOString(),
          answeredAt: null,
          endedAt: null,
          durationSec: 0,
        };
        store.callLogs.unshift(log);
        if (store.callLogs.length > MAX_CALL_LOGS) {
          store.callLogs = store.callLogs.slice(0, MAX_CALL_LOGS);
        }
        activeCalls.set(callId, { logId: callId, roomId: room.id, startedMs: Date.now() });
        scheduleSave();

        const label = mode === 'video' ? 'videollamada' : 'llamada de voz';
        const eventMsg: ChatMessageRecord = {
          id: `call-${callId}`,
          roomId: room.id,
          senderEmail: session.user.email,
          senderName: session.user.displayName,
          senderPhoto: session.user.photoURL,
          text: `${session.user.displayName} inició una ${label}.`,
          kind: 'call-event',
          createdAt: new Date().toISOString(),
        };
        appendMessage(room, eventMsg);
        broadcastToRoom(room, 'chat:message', { message: eventMsg });
        broadcastToRoom(room, 'call:log-updated', { log });

        const invitePayload = {
          callId,
          roomId: room.id,
          roomName: room.name,
          mode,
          fromConnId: session.connId,
          fromEmail: session.user.email,
          fromName: session.user.displayName,
          fromPhoto: session.user.photoURL,
        };

        if (targetEmail) {
          for (const s of sessions.values()) {
            if (s.user && s.user.email === targetEmail && s.connId !== session.connId) {
              sendJson(s.ws, 'call:incoming', invitePayload);
            }
          }
        } else {
          broadcastToRoom(room, 'call:incoming', invitePayload, session.connId);
        }
        sendJson(ws, 'call:created', { callId, roomId: room.id, mode, log });
        break;
      }

      case 'call:accept': {
        const callId = typeof payload.callId === 'string' ? payload.callId : '';
        const log = store.callLogs.find((c) => c.id === callId);
        if (log) {
          if (!log.participants.includes(session.user.email)) {
            log.participants.push(session.user.email);
          }
          if (log.status === 'ringing') {
            log.status = 'active';
            log.answeredAt = new Date().toISOString();
          }
          scheduleSave();
          const room = store.rooms.find((r) => r.id === log.roomId);
          if (room) {
            broadcastToRoom(room, 'call:log-updated', { log });
            broadcastToRoom(room, 'call:accepted', {
              callId,
              roomId: log.roomId,
              byEmail: session.user.email,
              byName: session.user.displayName,
              byConnId: session.connId,
            });
          }
        }
        break;
      }

      case 'call:reject': {
        const callId = typeof payload.callId === 'string' ? payload.callId : '';
        const log = store.callLogs.find((c) => c.id === callId);
        if (log && log.status === 'ringing') {
          log.status = 'rejected';
          log.endedAt = new Date().toISOString();
          scheduleSave();
          activeCalls.delete(callId);
          const room = store.rooms.find((r) => r.id === log.roomId);
          if (room) {
            broadcastToRoom(room, 'call:rejected', {
              callId,
              roomId: log.roomId,
              byEmail: session.user.email,
              byName: session.user.displayName,
            });
            broadcastToRoom(room, 'call:log-updated', { log });
          }
        }
        break;
      }

      // -------------------------------------------------------------------
      // WebRTC Mesh Signaling (SDP Offer/Answer, Trickle ICE, Media State)
      // -------------------------------------------------------------------
      case 'rtc:join': {
        const roomId = typeof payload.roomId === 'string' ? payload.roomId : '';
        const room = store.rooms.find((r) => r.id === roomId);
        if (!room || !canUserAccessRoom(room, session.user.email)) {
          sendJson(ws, 'error', { message: 'No puedes unirte a esta llamada.' });
          return;
        }

        if (session.callRoomId && session.callRoomId !== roomId) {
          leaveCurrentCallRoom(session);
        }

        session.callRoomId = roomId;
        session.micEnabled = payload.micEnabled !== false;
        session.cameraEnabled = payload.cameraEnabled !== false;
        session.screenSharing = false;

        const existingPeers = Array.from(sessions.values())
          .filter((s) => s.user && s.callRoomId === roomId && s.connId !== session.connId)
          .map(getPeerMediaState);

        sendJson(ws, 'rtc:peers', {
          roomId,
          selfConnId: session.connId,
          peers: existingPeers,
        });

        broadcastToCallRoom(roomId, 'rtc:peer-joined', {
          roomId,
          peer: getPeerMediaState(session),
        }, session.connId);

        broadcastPresence();
        break;
      }

      case 'rtc:leave': {
        leaveCurrentCallRoom(session);
        break;
      }

      case 'rtc:offer': {
        const targetConnId = typeof payload.targetConnId === 'string' ? payload.targetConnId : '';
        const target = sessions.get(targetConnId);
        if (!target || !target.user || !session.callRoomId || target.callRoomId !== session.callRoomId) {
          return;
        }
        sendJson(target.ws, 'rtc:offer', {
          fromConnId: session.connId,
          fromPeer: getPeerMediaState(session),
          sdp: payload.sdp,
          roomId: session.callRoomId,
        });
        break;
      }

      case 'rtc:answer': {
        const targetConnId = typeof payload.targetConnId === 'string' ? payload.targetConnId : '';
        const target = sessions.get(targetConnId);
        if (!target || !target.user || !session.callRoomId || target.callRoomId !== session.callRoomId) {
          return;
        }
        sendJson(target.ws, 'rtc:answer', {
          fromConnId: session.connId,
          sdp: payload.sdp,
          roomId: session.callRoomId,
        });
        break;
      }

      case 'rtc:ice-candidate': {
        const targetConnId = typeof payload.targetConnId === 'string' ? payload.targetConnId : '';
        const target = sessions.get(targetConnId);
        if (!target || !target.user || !session.callRoomId || target.callRoomId !== session.callRoomId) {
          return;
        }
        sendJson(target.ws, 'rtc:ice-candidate', {
          fromConnId: session.connId,
          candidate: payload.candidate,
          roomId: session.callRoomId,
        });
        break;
      }

      case 'rtc:media-state': {
        if (!session.callRoomId) return;
        session.micEnabled = Boolean(payload.micEnabled);
        session.cameraEnabled = Boolean(payload.cameraEnabled);
        session.screenSharing = Boolean(payload.screenSharing);
        broadcastToCallRoom(
          session.callRoomId,
          'rtc:media-state',
          {
            connId: session.connId,
            micEnabled: session.micEnabled,
            cameraEnabled: session.cameraEnabled,
            screenSharing: session.screenSharing,
          },
          session.connId
        );
        break;
      }

      default:
        break;
    }
  });

  ws.on('close', () => {
    if (session.authTimer) {
      clearTimeout(session.authTimer);
      session.authTimer = null;
    }
    leaveCurrentCallRoom(session);
    sessions.delete(connId);
    if (session.user) {
      broadcastPresence();
    }
  });

  ws.on('error', () => {
    ws.terminate();
  });
});

const heartbeatInterval = setInterval(() => {
  for (const [id, session] of sessions.entries()) {
    if (!session.isAlive) {
      leaveCurrentCallRoom(session);
      sessions.delete(id);
      session.ws.terminate();
      continue;
    }
    session.isAlive = false;
    try {
      session.ws.ping();
    } catch {
      session.ws.terminate();
    }
  }
}, WS_HEARTBEAT_MS);

wss.on('close', () => clearInterval(heartbeatInterval));

// ---------------------------------------------------------------------------
// Frontend serving (Vite dev middleware in dev, static dist in production)
// ---------------------------------------------------------------------------

async function startServer(): Promise<void> {
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'Ruta de API no encontrada.' });
        return;
      }
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, HOST, () => {
    const ice = buildIceConfig();
    console.log(`Enlace server listening on http://${HOST}:${PORT} (WS: /ws, TURN: ${ice.turnConfigured ? 'enabled' : 'stun-only'})`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Enlace server:', err);
  process.exit(1);
});
