import dotenv from 'dotenv';
dotenv.config();

import http from 'http';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import express, { type Request, type Response, type NextFunction } from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import { createServer as createViteServer } from 'vite';
import type { ChatMessage, SessionRecord, TransferRecord, UserProfile } from './src/types.ts';
import { DEFAULT_PERMISSIONS, STORAGE_ROOT, store, type StoredDevice } from './server/store.ts';
import {
  generateDeviceCode,
  generateMfaSecret,
  generateSessionToken,
  generateTempPassword,
  hashSecret,
  isValidSafeUrl,
  normalizeDeviceCode,
  safeResolvePath,
  sanitizeCsvCell,
  sanitizeSegment,
  sha256Hex,
  verifySecret,
} from './server/security.ts';

interface AuthSession {
  token: string;
  userId: string;
  expiresAt: number;
}

interface BruteForceEntry {
  count: number;
  lockedUntil: number;
}

interface ActiveRemoteSession {
  sessionId: string;
  sessionToken: string;
  sourceDeviceCode: string;
  targetDeviceCode: string;
  startedAtMs: number;
}

interface UploadBuffer {
  uploadId: string;
  deviceCode: string;
  subPath: string;
  fileName: string;
  totalChunks: number;
  totalSize: number;
  direction: 'upload' | 'download';
  operatorName: string;
  chunks: Map<number, Buffer>;
  createdAt: number;
}

interface ConnectedSocket {
  ws: WebSocket;
  deviceCode: string; // digits only
  formattedCode: string;
  deviceName: string;
  operatorName: string;
  connectedAt: string;
}

const PORT = Number(process.env.PORT || 3000);
const authSessions = new Map<string, AuthSession>();
const bruteForceMap = new Map<string, BruteForceEntry>();
const activeRemoteSessions = new Map<string, ActiveRemoteSession>();
const uploadBuffers = new Map<string, UploadBuffer>();

// deviceCode (digits only) -> Set<ConnectedSocket>
const onlineSocketsByCode = new Map<string, Set<ConnectedSocket>>();
const socketMetaMap = new WeakMap<WebSocket, ConnectedSocket>();

function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) {
    return fwd.split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'unknown';
}

function getOnlineDigitsSet(): Set<string> {
  const set = new Set<string>();
  for (const [code, sockets] of onlineSocketsByCode.entries()) {
    if (sockets.size > 0) set.add(code);
  }
  return set;
}

function broadcastAll(payload: Record<string, unknown>) {
  const message = JSON.stringify(payload);
  for (const sockets of onlineSocketsByCode.values()) {
    for (const sock of sockets) {
      if (sock.ws.readyState === WebSocket.OPEN) {
        sock.ws.send(message);
      }
    }
  }
}

function sendToDevice(digitsCode: string, payload: Record<string, unknown>): number {
  const normalized = digitsCode.replace(/\D/g, '');
  const sockets = onlineSocketsByCode.get(normalized);
  if (!sockets || sockets.size === 0) return 0;
  const message = JSON.stringify(payload);
  let sent = 0;
  for (const sock of sockets) {
    if (sock.ws.readyState === WebSocket.OPEN) {
      sock.ws.send(message);
      sent++;
    }
  }
  return sent;
}

function broadcastPresence() {
  const onlineList = Array.from(getOnlineDigitsSet()).map((digits) =>
    `${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6, 9)}`,
  );
  broadcastAll({ type: 'device:presence', onlineDeviceCodes: onlineList });
}

function isBruteForceLocked(key: string): { locked: boolean; remainingSec: number } {
  const entry = bruteForceMap.get(key);
  if (!entry) return { locked: false, remainingSec: 0 };
  const now = Date.now();
  if (entry.lockedUntil > now) {
    return { locked: true, remainingSec: Math.ceil((entry.lockedUntil - now) / 1000) };
  }
  if (entry.lockedUntil > 0 && entry.lockedUntil <= now) {
    bruteForceMap.delete(key);
  }
  return { locked: false, remainingSec: 0 };
}

function recordFailedAttempt(key: string, actor: string, target: string) {
  const maxAttempts = Math.max(3, store.state.settings.maxFailedAttempts || 5);
  const lockoutMs = Math.max(1, store.state.settings.lockoutMinutes || 5) * 60 * 1000;
  const existing = bruteForceMap.get(key) || { count: 0, lockedUntil: 0 };
  existing.count += 1;
  if (existing.count >= maxAttempts) {
    existing.lockedUntil = Date.now() + lockoutMs;
    store.addAuditLog({
      category: 'security',
      severity: 'critical',
      actor,
      target,
      action: 'Bloqueio por força bruta',
      detail: `Bloqueio temporário de ${store.state.settings.lockoutMinutes} min após ${existing.count} tentativas inválidas.`,
    });
  } else {
    store.addAuditLog({
      category: 'security',
      severity: 'warning',
      actor,
      target,
      action: 'Tentativa de autenticação recusada',
      detail: `Tentativa ${existing.count} de ${maxAttempts} antes do bloqueio temporário.`,
    });
  }
  bruteForceMap.set(key, existing);
}

function clearFailedAttempts(key: string) {
  bruteForceMap.delete(key);
}

function extractBearerToken(req: Request): string {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return '';
  return header.slice(7).trim();
}

function getAuthenticatedUser(req: Request): { user: UserProfile; token: string } | null {
  const token = extractBearerToken(req);
  if (!token) return null;
  const sess = authSessions.get(token);
  if (!sess) return null;
  if (sess.expiresAt <= Date.now()) {
    authSessions.delete(token);
    return null;
  }
  const user = store.state.users.find((u) => u.id === sess.userId);
  if (!user || user.status === 'blocked') {
    authSessions.delete(token);
    return null;
  }
  return { user: store.toPublicUser(user), token };
}

function requireAuth(req: Request, res: Response, next: NextFunction) {
  const auth = getAuthenticatedUser(req);
  if (!auth) {
    res.status(401).json({ error: 'Autenticação necessária para acessar este recurso.' });
    return;
  }
  (req as Request & { authUser?: UserProfile; authToken?: string }).authUser = auth.user;
  (req as Request & { authUser?: UserProfile; authToken?: string }).authToken = auth.token;
  next();
}

function requireAdmin(req: Request, res: Response, next: NextFunction) {
  requireAuth(req, res, () => {
    const authUser = (req as Request & { authUser?: UserProfile }).authUser;
    if (!authUser || authUser.role !== 'admin') {
      res.status(403).json({ error: 'Permissão de administrador necessária.' });
      return;
    }
    next();
  });
}

function issueAuthSession(userId: string): string {
  const token = generateSessionToken();
  const timeoutMs = Math.max(15, store.state.settings.sessionTimeoutMinutes || 120) * 60 * 1000;
  authSessions.set(token, {
    token,
    userId,
    expiresAt: Date.now() + timeoutMs,
  });
  return token;
}

function ensureDeviceStorageDir(deviceCode: string): string | null {
  const safeKey = deviceCode === 'local' ? 'local' : deviceCode.replace(/\D/g, '');
  if (!safeKey) return null;
  const dir = safeResolvePath(STORAGE_ROOT, safeKey);
  if (!dir) return null;
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
    // Seed a starter folder for new remote devices so dual-pane browsing is immediately clear
    fs.mkdirSync(path.join(dir, 'Documentos'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'Imagens'), { recursive: true });
  }
  return dir;
}

function buildIceServers() {
  const servers: Array<{ urls: string | string[]; username?: string; credential?: string }> = [
    { urls: store.state.infrastructure.stunServers },
  ];
  const turnUrl = process.env.TURN_SERVER_URL || store.state.infrastructure.turnServerUrl;
  if (turnUrl && isValidSafeUrl(turnUrl)) {
    const entry: { urls: string; username?: string; credential?: string } = { urls: turnUrl };
    if (process.env.TURN_USERNAME && process.env.TURN_CREDENTIAL) {
      entry.username = process.env.TURN_USERNAME;
      entry.credential = process.env.TURN_CREDENTIAL;
    }
    servers.push(entry);
  }
  return servers;
}

function endSessionInternal(sessionId: string, reason: string, actor: string, nextStatus: 'ended' | 'denied' | 'revoked' = 'ended'): SessionRecord | null {
  const sess = store.state.sessions.find((s) => s.id === sessionId);
  if (!sess) return null;
  if (sess.status === 'ended' || sess.status === 'revoked' || sess.status === 'denied') {
    return sess;
  }
  const now = new Date();
  sess.status = nextStatus;
  sess.endedAt = now.toISOString();
  sess.endReason = reason;
  sess.durationSeconds = Math.max(0, Math.round((now.getTime() - new Date(sess.startedAt).getTime()) / 1000));
  activeRemoteSessions.delete(sessionId);
  store.save();

  store.addAuditLog({
    category: 'session',
    severity: nextStatus === 'revoked' ? 'warning' : 'info',
    actor,
    target: `${sess.targetDeviceName} (${sess.targetDeviceCode})`,
    action: nextStatus === 'revoked' ? 'Sessão revogada' : nextStatus === 'denied' ? 'Sessão recusada' : 'Sessão encerrada',
    detail: `Duração: ${sess.durationSeconds}s · Motivo: ${reason}`,
  });

  const payload = {
    type: nextStatus === 'revoked' ? 'admin:revoked' : 'session:ended',
    sessionId,
    reason,
    status: nextStatus,
  };
  sendToDevice(sess.sourceDeviceCode, payload);
  sendToDevice(sess.targetDeviceCode, payload);
  return sess;
}

// Cleanup stale upload buffers periodically (every 10 min)
setInterval(() => {
  const cutoff = Date.now() - 30 * 60 * 1000;
  for (const [id, buf] of uploadBuffers.entries()) {
    if (buf.createdAt < cutoff) uploadBuffers.delete(id);
  }
}, 10 * 60 * 1000);

async function bootstrap() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use(express.json({ limit: '5mb' }));

  // =========================================================
  // HEALTH & DIAGNOSTICS
  // =========================================================
  app.get('/api/diagnostics/health', (_req, res) => {
    const onlineCount = getOnlineDigitsSet().size;
    res.json({
      ok: true,
      uptimeSeconds: Math.round(process.uptime()),
      onlinePeers: onlineCount,
      activeSessions: activeRemoteSessions.size,
      signalingPath: '/ws',
      turnConfigured: Boolean(process.env.TURN_SERVER_URL || store.state.infrastructure.turnServerUrl),
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/ice-config', (_req, res) => {
    res.json({
      iceServers: buildIceServers(),
      encryption: store.state.infrastructure.encryptionProtocol,
    });
  });

  // =========================================================
  // AUTHENTICATION & FIRST-RUN ADMIN SETUP
  // =========================================================
  app.get('/api/auth/status', (req, res) => {
    const auth = getAuthenticatedUser(req);
    res.json({
      adminConfigured: store.ensureAdminConfigured(),
      envPasscodeActive: Boolean(process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0),
      authenticated: Boolean(auth),
      user: auth ? auth.user : null,
    });
  });

  app.post('/api/auth/claim-admin', (req, res) => {
    if (store.ensureAdminConfigured()) {
      res.status(409).json({ error: 'A conta de administrador já foi configurada.' });
      return;
    }
    const name = String(req.body?.name || '').trim().slice(0, 80);
    const email = String(req.body?.email || '').trim().toLowerCase().slice(0, 120);
    const password = String(req.body?.password || '');

    if (!name || !email.includes('@') || password.length < 8) {
      res.status(400).json({ error: 'Informe nome, e-mail válido e senha com no mínimo 8 caracteres.' });
      return;
    }

    const now = new Date().toISOString();
    const adminUser = {
      id: `usr-${crypto.randomUUID()}`,
      name,
      email,
      role: 'admin' as const,
      status: 'active' as const,
      mfaEnabled: false,
      passwordHash: hashSecret(password),
      createdAt: now,
      lastLoginAt: now,
    };
    store.state.users.push(adminUser);
    store.addAuditLog({
      category: 'auth',
      severity: 'info',
      actor: email,
      target: 'Painel Administrativo',
      action: 'Configuração inicial de administrador concluída',
      detail: 'Primeira conta administrativa criada com hash scrypt.',
    });

    const token = issueAuthSession(adminUser.id);
    res.status(201).json({
      token,
      user: store.toPublicUser(adminUser),
    });
  });

  app.post('/api/auth/register', (req, res) => {
    const name = String(req.body?.name || '').trim().slice(0, 80);
    const email = String(req.body?.email || '').trim().toLowerCase().slice(0, 120);
    const password = String(req.body?.password || '');

    if (!name || !email.includes('@') || password.length < 8) {
      res.status(400).json({ error: 'Informe nome, e-mail válido e senha com no mínimo 8 caracteres.' });
      return;
    }
    if (store.state.users.some((u) => u.email === email)) {
      res.status(409).json({ error: 'Este e-mail já está cadastrado.' });
      return;
    }

    const now = new Date().toISOString();
    const user = {
      id: `usr-${crypto.randomUUID()}`,
      name,
      email,
      role: 'user' as const,
      status: 'active' as const,
      mfaEnabled: false,
      passwordHash: hashSecret(password),
      createdAt: now,
      lastLoginAt: now,
    };
    store.state.users.push(user);
    store.addAuditLog({
      category: 'auth',
      severity: 'info',
      actor: email,
      target: 'Conta de usuário',
      action: 'Novo usuário registrado',
      detail: `Perfil criado com nível de acesso padrão (usuário).`,
    });

    const token = issueAuthSession(user.id);
    res.status(201).json({ token, user: store.toPublicUser(user) });
  });

  app.post('/api/auth/login', (req, res) => {
    const ip = getClientIp(req);
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const lockKey = `login:${ip}:${email || 'env'}`;
    const lock = isBruteForceLocked(lockKey);
    if (lock.locked) {
      res.status(429).json({ error: `Muitas tentativas inválidas. Aguarde ${lock.remainingSec}s.` });
      return;
    }

    // Optional server-side env passcode override for admin
    const envPasscode = process.env.ADMIN_PASSCODE?.trim();
    if (envPasscode && password) {
      const a = Buffer.from(password);
      const b = Buffer.from(envPasscode);
      if (a.length === b.length && crypto.timingSafeEqual(a, b) && (!email || email === 'admin@conectapro.local')) {
        let admin = store.state.users.find((u) => u.role === 'admin');
        if (!admin) {
          const now = new Date().toISOString();
          admin = {
            id: `usr-env-admin`,
            name: 'Administrador',
            email: 'admin@conectapro.local',
            role: 'admin',
            status: 'active',
            mfaEnabled: false,
            passwordHash: '',
            createdAt: now,
            lastLoginAt: now,
          };
          store.state.users.push(admin);
        }
        admin.lastLoginAt = new Date().toISOString();
        store.save();
        clearFailedAttempts(lockKey);
        const token = issueAuthSession(admin.id);
        store.addAuditLog({
          category: 'auth',
          severity: 'info',
          actor: admin.email,
          target: 'Painel Administrativo',
          action: 'Login administrativo realizado',
          detail: 'Autenticação via credencial do servidor.',
        });
        res.json({ token, user: store.toPublicUser(admin) });
        return;
      }
    }

    const user = store.state.users.find((u) => u.email === email);
    if (!user || !verifySecret(password, user.passwordHash)) {
      recordFailedAttempt(lockKey, email || ip, 'Autenticação');
      res.status(401).json({ error: 'E-mail ou senha inválidos.' });
      return;
    }
    if (user.status === 'blocked') {
      store.addAuditLog({
        category: 'security',
        severity: 'warning',
        actor: user.email,
        target: 'Autenticação',
        action: 'Tentativa de login em conta bloqueada',
        detail: 'Acesso negado conforme política administrativa.',
      });
      res.status(403).json({ error: 'Esta conta está bloqueada pelo administrador.' });
      return;
    }

    clearFailedAttempts(lockKey);
    user.lastLoginAt = new Date().toISOString();
    store.save();
    const token = issueAuthSession(user.id);
    store.addAuditLog({
      category: 'auth',
      severity: 'info',
      actor: user.email,
      target: 'Sistema',
      action: 'Login realizado com sucesso',
      detail: `Nível de acesso: ${user.role}.`,
    });
    res.json({ token, user: store.toPublicUser(user) });
  });

  app.post('/api/auth/logout', (req, res) => {
    const token = extractBearerToken(req);
    if (token) authSessions.delete(token);
    res.json({ ok: true });
  });

  // =========================================================
  // LOCAL HOST REGISTRATION (THIS COMPUTER)
  // =========================================================
  app.post('/api/local/register', (req, res) => {
    const preferredCode = normalizeDeviceCode(String(req.body?.preferredCode || ''));
    const requestedName = String(req.body?.name || '').trim().slice(0, 60) || 'Este Computador';
    const requestedOs = String(req.body?.os || '').trim().slice(0, 50) || 'Navegador / Windows';

    let device: StoredDevice | undefined;
    if (preferredCode) {
      device = store.state.devices.find(
        (d) => d.deviceCode.replace(/\D/g, '') === preferredCode.replace(/\D/g, ''),
      );
    }

    const tempPassword = generateTempPassword(6);
    const now = new Date().toISOString();

    if (!device) {
      let code = preferredCode || generateDeviceCode();
      while (store.state.devices.some((d) => d.deviceCode === code)) {
        code = generateDeviceCode();
      }
      device = {
        id: `dev-${crypto.randomUUID()}`,
        deviceCode: code,
        name: requestedName,
        ownerUser: String(req.body?.ownerUser || 'Operador').trim().slice(0, 50),
        os: requestedOs,
        group: 'Uso Pessoal',
        favorite: false,
        lastConnectionAt: null,
        notes: 'Registrado automaticamente pelo cliente ConectaPro.',
        tempPasswordHash: hashSecret(tempPassword),
        tempPasswordUpdatedAt: now,
        unattended: {
          enabled: false,
          passwordHash: null,
          mfaEnabled: false,
          mfaSecretHash: null,
          requireConsentNotice: true,
          updatedAt: null,
          permissions: { ...DEFAULT_PERMISSIONS },
        },
        createdAt: now,
      };
      store.state.devices.unshift(device);
    } else {
      device.tempPasswordHash = hashSecret(tempPassword);
      device.tempPasswordUpdatedAt = now;
    }

    store.save();
    ensureDeviceStorageDir(device.deviceCode);

    res.json({
      device: store.toPublicDevice(device, getOnlineDigitsSet(), device.deviceCode),
      tempPassword,
    });
  });

  app.post('/api/local/rotate-password', (req, res) => {
    const code = normalizeDeviceCode(String(req.body?.deviceCode || ''));
    if (!code) {
      res.status(400).json({ error: 'ID de dispositivo inválido.' });
      return;
    }
    const newPassword = generateTempPassword(6);
    const updated = store.setDeviceTempPassword(code, newPassword);
    if (!updated) {
      res.status(404).json({ error: 'Dispositivo não encontrado.' });
      return;
    }
    store.addAuditLog({
      category: 'security',
      severity: 'info',
      actor: updated.name,
      target: updated.deviceCode,
      action: 'Senha temporária renovada',
      detail: 'Nova credencial temporária gerada com armazenamento seguro em hash.',
    });
    res.json({
      tempPassword: newPassword,
      updatedAt: updated.tempPasswordUpdatedAt,
    });
  });

  // =========================================================
  // DEVICES & GROUPS CRUD
  // =========================================================
  app.get('/api/groups', (_req, res) => {
    res.json({ groups: store.state.groups });
  });

  app.post('/api/groups', (req, res) => {
    const name = String(req.body?.name || '').trim().slice(0, 40);
    if (!name) {
      res.status(400).json({ error: 'Informe um nome de grupo válido.' });
      return;
    }
    if (!store.state.groups.includes(name)) {
      store.state.groups.push(name);
      store.save();
    }
    res.status(201).json({ groups: store.state.groups });
  });

  app.get('/api/devices', (req, res) => {
    const currentCode = normalizeDeviceCode(String(req.query.currentCode || ''));
    const onlineSet = getOnlineDigitsSet();
    const devices = store.state.devices.map((d) => store.toPublicDevice(d, onlineSet, currentCode));
    res.json({ devices, groups: store.state.groups });
  });

  app.post('/api/devices', (req, res) => {
    const name = String(req.body?.name || '').trim().slice(0, 80);
    const ownerUser = String(req.body?.ownerUser || '').trim().slice(0, 60) || 'Operador';
    const os = String(req.body?.os || '').trim().slice(0, 60) || 'Windows 11 Pro';
    const group = String(req.body?.group || '').trim().slice(0, 40) || 'Escritório';
    const notes = String(req.body?.notes || '').trim().slice(0, 240);
    const favorite = Boolean(req.body?.favorite);
    let deviceCode = normalizeDeviceCode(String(req.body?.deviceCode || ''));

    if (!name) {
      res.status(400).json({ error: 'O nome do computador é obrigatório.' });
      return;
    }
    if (!deviceCode) {
      deviceCode = generateDeviceCode();
      while (store.state.devices.some((d) => d.deviceCode === deviceCode)) {
        deviceCode = generateDeviceCode();
      }
    } else if (store.state.devices.some((d) => d.deviceCode === deviceCode)) {
      res.status(409).json({ error: 'Já existe um computador cadastrado com este ID.' });
      return;
    }

    if (!store.state.groups.includes(group)) {
      store.state.groups.push(group);
    }

    const now = new Date().toISOString();
    const device: StoredDevice = {
      id: `dev-${crypto.randomUUID()}`,
      deviceCode,
      name,
      ownerUser,
      os,
      group,
      favorite,
      lastConnectionAt: null,
      notes,
      tempPasswordHash: null,
      tempPasswordUpdatedAt: null,
      unattended: {
        enabled: false,
        passwordHash: null,
        mfaEnabled: false,
        mfaSecretHash: null,
        requireConsentNotice: true,
        updatedAt: null,
        permissions: { ...DEFAULT_PERMISSIONS },
      },
      createdAt: now,
    };
    store.state.devices.unshift(device);
    ensureDeviceStorageDir(device.deviceCode);
    store.addAuditLog({
      category: 'device',
      severity: 'info',
      actor: ownerUser,
      target: `${name} (${deviceCode})`,
      action: 'Dispositivo cadastrado',
      detail: `Grupo: ${group} · Sistema: ${os}`,
    });

    res.status(201).json({
      device: store.toPublicDevice(device, getOnlineDigitsSet()),
    });
  });

  app.put('/api/devices/:id', (req, res) => {
    const dev = store.state.devices.find((d) => d.id === req.params.id);
    if (!dev) {
      res.status(404).json({ error: 'Dispositivo não encontrado.' });
      return;
    }
    if (typeof req.body?.name === 'string' && req.body.name.trim()) {
      dev.name = req.body.name.trim().slice(0, 80);
    }
    if (typeof req.body?.ownerUser === 'string' && req.body.ownerUser.trim()) {
      dev.ownerUser = req.body.ownerUser.trim().slice(0, 60);
    }
    if (typeof req.body?.os === 'string' && req.body.os.trim()) {
      dev.os = req.body.os.trim().slice(0, 60);
    }
    if (typeof req.body?.group === 'string' && req.body.group.trim()) {
      dev.group = req.body.group.trim().slice(0, 40);
      if (!store.state.groups.includes(dev.group)) {
        store.state.groups.push(dev.group);
      }
    }
    if (typeof req.body?.notes === 'string') {
      dev.notes = req.body.notes.trim().slice(0, 240);
    }
    if (typeof req.body?.favorite === 'boolean') {
      dev.favorite = req.body.favorite;
    }

    store.save();
    store.addAuditLog({
      category: 'device',
      severity: 'info',
      actor: 'Operador',
      target: `${dev.name} (${dev.deviceCode})`,
      action: 'Dispositivo atualizado',
      detail: `Grupo: ${dev.group} · Favorito: ${dev.favorite ? 'Sim' : 'Não'}`,
    });

    res.json({ device: store.toPublicDevice(dev, getOnlineDigitsSet()) });
  });

  app.put('/api/devices/:id/unattended', (req, res) => {
    const dev = store.state.devices.find((d) => d.id === req.params.id);
    if (!dev) {
      res.status(404).json({ error: 'Dispositivo não encontrado.' });
      return;
    }

    const enabled = Boolean(req.body?.enabled);
    const permanentPassword = typeof req.body?.permanentPassword === 'string' ? req.body.permanentPassword : '';
    const mfaEnabled = Boolean(req.body?.mfaEnabled);
    const requireConsentNotice = req.body?.requireConsentNotice !== false;
    const perms = req.body?.permissions || {};

    if (enabled && !dev.unattended.passwordHash && permanentPassword.length < 8) {
      res.status(400).json({ error: 'Defina uma senha permanente com no mínimo 8 caracteres.' });
      return;
    }

    dev.unattended.enabled = enabled;
    if (permanentPassword.length >= 8) {
      dev.unattended.passwordHash = hashSecret(permanentPassword);
    }
    if (req.body?.revokeAccess === true) {
      dev.unattended.enabled = false;
      dev.unattended.passwordHash = null;
      dev.unattended.mfaSecretHash = null;
      dev.unattended.mfaEnabled = false;
    } else {
      dev.unattended.mfaEnabled = mfaEnabled;
    }

    let issuedMfaSecret: string | null = null;
    if (mfaEnabled && !dev.unattended.mfaSecretHash) {
      issuedMfaSecret = generateMfaSecret();
      dev.unattended.mfaSecretHash = hashSecret(issuedMfaSecret);
    }

    dev.unattended.requireConsentNotice = requireConsentNotice;
    dev.unattended.permissions = {
      viewScreen: perms.viewScreen !== false,
      controlInput: Boolean(perms.controlInput ?? dev.unattended.permissions.controlInput),
      transferFiles: Boolean(perms.transferFiles ?? dev.unattended.permissions.transferFiles),
      reboot: Boolean(perms.reboot ?? dev.unattended.permissions.reboot),
      recordSession: Boolean(perms.recordSession ?? dev.unattended.permissions.recordSession),
    };
    dev.unattended.updatedAt = new Date().toISOString();
    store.save();

    store.addAuditLog({
      category: 'security',
      severity: req.body?.revokeAccess ? 'warning' : 'info',
      actor: 'Proprietário / Admin',
      target: `${dev.name} (${dev.deviceCode})`,
      action: req.body?.revokeAccess
        ? 'Acesso não supervisionado revogado'
        : enabled
          ? 'Acesso não supervisionado autorizado'
          : 'Acesso não supervisionado desativado',
      detail: `MFA: ${dev.unattended.mfaEnabled ? 'Ativo' : 'Inativo'} · Aviso visual obrigatório: ${requireConsentNotice ? 'Sim' : 'Não'}`,
    });

    res.json({
      device: store.toPublicDevice(dev, getOnlineDigitsSet()),
      mfaSetupKey: issuedMfaSecret,
    });
  });

  app.delete('/api/devices/:id', (req, res) => {
    const idx = store.state.devices.findIndex((d) => d.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Dispositivo não encontrado.' });
      return;
    }
    const [removed] = store.state.devices.splice(idx, 1);
    store.save();
    store.addAuditLog({
      category: 'device',
      severity: 'warning',
      actor: 'Operador',
      target: `${removed.name} (${removed.deviceCode})`,
      action: 'Dispositivo excluído',
      detail: 'Removido do cadastro centralizado.',
    });
    res.json({ ok: true });
  });

  app.get('/api/devices/export/csv', (_req, res) => {
    const onlineSet = getOnlineDigitsSet();
    const header = ['Nome', 'ID', 'Usuário', 'Sistema', 'Grupo', 'Status', 'Acesso Não Supervisionado', 'Última Conexão'];
    const rows = store.state.devices.map((d) => [
      d.name,
      d.deviceCode,
      d.ownerUser,
      d.os,
      d.group,
      onlineSet.has(d.deviceCode.replace(/\D/g, '')) ? 'Online' : 'Offline',
      d.unattended.enabled ? 'Autorizado' : 'Desativado',
      d.lastConnectionAt || 'Nunca',
    ]);
    const csv = [header, ...rows].map((row) => row.map(sanitizeCsvCell).join(',')).join('\r\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="conectapro-dispositivos.csv"');
    res.send('\uFEFF' + csv);
  });

  // =========================================================
  // REMOTE SESSIONS
  // =========================================================
  app.get('/api/sessions', (_req, res) => {
    res.json({ sessions: store.state.sessions.slice(0, 100) });
  });

  app.post('/api/sessions/connect', (req, res) => {
    const ip = getClientIp(req);
    const targetCode = normalizeDeviceCode(String(req.body?.partnerId || ''));
    const password = String(req.body?.password || '');
    const sourceDeviceCode = normalizeDeviceCode(String(req.body?.sourceDeviceCode || '')) || '000 000 000';
    const sourceOperatorName = String(req.body?.operatorName || 'Operador').trim().slice(0, 60);

    if (!targetCode) {
      res.status(400).json({ error: 'Informe um ID de computador válido com 9 dígitos.' });
      return;
    }

    const lockKey = `connect:${ip}:${targetCode.replace(/\D/g, '')}`;
    const lock = isBruteForceLocked(lockKey);
    if (lock.locked) {
      res.status(429).json({
        error: `Conexão bloqueada temporariamente por tentativas inválidas. Tente novamente em ${lock.remainingSec}s.`,
      });
      return;
    }

    const target = store.state.devices.find(
      (d) => d.deviceCode.replace(/\D/g, '') === targetCode.replace(/\D/g, ''),
    );
    if (!target) {
      recordFailedAttempt(lockKey, sourceOperatorName, targetCode);
      res.status(404).json({ error: 'Computador parceiro não encontrado. Verifique o ID.' });
      return;
    }

    // Validate password against temporary password OR authorized unattended permanent password
    let mode: 'supervised' | 'unattended' | null = null;
    if (target.tempPasswordHash && verifySecret(password, target.tempPasswordHash)) {
      mode = 'supervised';
    } else if (target.unattended.enabled && target.unattended.passwordHash && verifySecret(password, target.unattended.passwordHash)) {
      mode = 'unattended';
    }

    if (!mode) {
      recordFailedAttempt(lockKey, sourceOperatorName, `${target.name} (${target.deviceCode})`);
      const hint = !target.tempPasswordHash && !target.unattended.enabled
        ? ' Este computador ainda não gerou senha temporária nem possui acesso não supervisionado autorizado.'
        : '';
      res.status(401).json({ error: `Senha incorreta para o dispositivo informado.${hint}` });
      return;
    }

    clearFailedAttempts(lockKey);

    const isPeerOnline = getOnlineDigitsSet().has(target.deviceCode.replace(/\D/g, ''));
    const requiresConsent = mode === 'supervised' && store.state.settings.requireConsentForSupervised && isPeerOnline;

    const sessionId = `ses-${crypto.randomUUID()}`;
    const sessionToken = generateSessionToken();
    const now = new Date().toISOString();

    const sessionRecord: SessionRecord = {
      id: sessionId,
      sourceDeviceCode,
      sourceOperatorName,
      targetDeviceCode: target.deviceCode,
      targetDeviceName: target.name,
      mode,
      status: requiresConsent ? 'pending' : 'active',
      quality: store.state.settings.defaultQuality,
      fps: store.state.settings.defaultFps,
      monitorIndex: 0,
      inputLocked: false,
      recording: false,
      startedAt: now,
      endedAt: null,
      durationSeconds: 0,
    };

    target.lastConnectionAt = now;
    store.state.sessions.unshift(sessionRecord);
    if (store.state.sessions.length > 300) {
      store.state.sessions = store.state.sessions.slice(0, 300);
    }
    store.save();

    activeRemoteSessions.set(sessionId, {
      sessionId,
      sessionToken,
      sourceDeviceCode: sourceDeviceCode.replace(/\D/g, ''),
      targetDeviceCode: target.deviceCode.replace(/\D/g, ''),
      startedAtMs: Date.now(),
    });

    store.addAuditLog({
      category: 'session',
      severity: 'info',
      actor: sourceOperatorName,
      target: `${target.name} (${target.deviceCode})`,
      action: mode === 'unattended' ? 'Sessão não supervisionada iniciada' : 'Solicitação de conexão supervisionada',
      detail: isPeerOnline ? 'Parceiro online via sinalização WebSocket.' : 'Parceiro aguardando abertura do cliente.',
    });

    const permissions = mode === 'unattended' ? { ...target.unattended.permissions } : { ...DEFAULT_PERMISSIONS, recordSession: true, reboot: true };

    if (isPeerOnline) {
      sendToDevice(target.deviceCode, {
        type: 'session:incoming',
        sessionId,
        sourceDeviceCode,
        sourceOperatorName,
        mode,
        requiresConsent,
        permissions,
      });
    }

    res.status(201).json({
      session: sessionRecord,
      sessionToken,
      partnerOnline: isPeerOnline,
      permissions,
      requiresConsent,
    });
  });

  app.put('/api/sessions/:id/update', (req, res) => {
    const sess = store.state.sessions.find((s) => s.id === req.params.id);
    if (!sess) {
      res.status(404).json({ error: 'Sessão não encontrada.' });
      return;
    }
    if (['auto', 'high', 'balanced', 'performance'].includes(req.body?.quality)) {
      sess.quality = req.body.quality;
    }
    if ([15, 30, 60].includes(Number(req.body?.fps))) {
      sess.fps = Number(req.body.fps) as 15 | 30 | 60;
    }
    if (typeof req.body?.monitorIndex === 'number') {
      sess.monitorIndex = Math.max(0, Math.min(3, req.body.monitorIndex));
    }
    if (typeof req.body?.inputLocked === 'boolean') {
      sess.inputLocked = req.body.inputLocked;
    }
    if (typeof req.body?.recording === 'boolean') {
      sess.recording = req.body.recording;
    }
    store.save();
    res.json({ session: sess });
  });

  app.post('/api/sessions/:id/end', (req, res) => {
    const reason = String(req.body?.reason || 'Encerrada pelo usuário').slice(0, 120);
    const actor = String(req.body?.actor || 'Operador').slice(0, 60);
    const updated = endSessionInternal(req.params.id, reason, actor, 'ended');
    if (!updated) {
      res.status(404).json({ error: 'Sessão não encontrada.' });
      return;
    }
    res.json({ session: updated });
  });

  // =========================================================
  // FILE TRANSFER (SANDBOXED CHUNKED REAL FILES)
  // =========================================================
  app.get('/api/files', (req, res) => {
    const deviceKey = String(req.query.deviceCode || 'local').trim();
    const subPath = String(req.query.subPath || '').trim();
    const baseDir = ensureDeviceStorageDir(deviceKey);
    if (!baseDir) {
      res.status(400).json({ error: 'Diretório de dispositivo inválido.' });
      return;
    }
    const targetDir = safeResolvePath(baseDir, subPath);
    if (!targetDir || !fs.existsSync(targetDir) || !fs.statSync(targetDir).isDirectory()) {
      res.json({ currentPath: subPath, entries: [] });
      return;
    }
    const rawItems = fs.readdirSync(targetDir, { withFileTypes: true });
    const entries = rawItems
      .map((item) => {
        const itemPath = path.join(targetDir, item.name);
        try {
          const stat = fs.statSync(itemPath);
          const rel = path.relative(baseDir, itemPath).replace(/\\/g, '/');
          return {
            name: item.name,
            type: item.isDirectory() ? 'folder' : 'file',
            size: item.isDirectory() ? 0 : stat.size,
            extension: item.isDirectory() ? '' : path.extname(item.name).toLowerCase(),
            modifiedAt: stat.mtime.toISOString(),
            path: rel,
          };
        } catch {
          return null;
        }
      })
      .filter(Boolean)
      .sort((a, b) => {
        if (a!.type !== b!.type) return a!.type === 'folder' ? -1 : 1;
        return a!.name.localeCompare(b!.name, 'pt-BR');
      });

    res.json({ currentPath: subPath, entries });
  });

  app.post('/api/files/mkdir', (req, res) => {
    const deviceKey = String(req.body?.deviceCode || 'local').trim();
    const subPath = String(req.body?.subPath || '').trim();
    const folderName = sanitizeSegment(String(req.body?.folderName || ''));
    if (!folderName) {
      res.status(400).json({ error: 'Nome de pasta inválido.' });
      return;
    }
    const baseDir = ensureDeviceStorageDir(deviceKey);
    if (!baseDir) {
      res.status(400).json({ error: 'Dispositivo inválido.' });
      return;
    }
    const targetDir = safeResolvePath(baseDir, subPath, folderName);
    if (!targetDir) {
      res.status(400).json({ error: 'Caminho de pasta inválido.' });
      return;
    }
    if (!fs.existsSync(targetDir)) {
      fs.mkdirSync(targetDir, { recursive: true });
    }
    res.status(201).json({ ok: true, folderName });
  });

  app.post('/api/files/upload-chunk', (req, res) => {
    const uploadId = String(req.body?.uploadId || '').replace(/[^a-zA-Z0-9_-]/g, '');
    const deviceKey = String(req.body?.deviceCode || 'local').trim();
    const subPath = String(req.body?.subPath || '').trim();
    const rawFileName = String(req.body?.fileName || '').trim();
    const fileName = sanitizeSegment(rawFileName);
    const chunkIndex = Number(req.body?.chunkIndex);
    const totalChunks = Number(req.body?.totalChunks);
    const totalSize = Number(req.body?.totalSize || 0);
    const direction = req.body?.direction === 'download' ? 'download' : 'upload';
    const operatorName = String(req.body?.operatorName || 'Operador').slice(0, 60);
    const dataBase64 = String(req.body?.dataBase64 || '');

    if (!uploadId || !fileName || !Number.isInteger(chunkIndex) || !Number.isInteger(totalChunks) || totalChunks < 1 || chunkIndex < 0 || chunkIndex >= totalChunks) {
      res.status(400).json({ error: 'Parâmetros de envio inválidos.' });
      return;
    }

    const ext = path.extname(fileName).toLowerCase();
    if (store.state.settings.blockDangerousExtensions && store.state.settings.blockedExtensions.includes(ext)) {
      const blockedRec: TransferRecord = {
        id: `trf-${crypto.randomUUID()}`,
        deviceCode: deviceKey,
        direction,
        fileName,
        subPath,
        sizeBytes: totalSize,
        status: 'blocked',
        speedBytesPerSec: 0,
        operatorName,
        createdAt: new Date().toISOString(),
        errorMessage: `Extensão ${ext} bloqueada pela política de segurança.`,
      };
      store.state.transfers.unshift(blockedRec);
      store.addAuditLog({
        category: 'security',
        severity: 'warning',
        actor: operatorName,
        target: `${deviceKey} / ${fileName}`,
        action: 'Transferência bloqueada por segurança',
        detail: `Extensão executável potencialmente perigosa (${ext}).`,
      });
      res.status(403).json({ error: `Arquivo bloqueado: extensão ${ext} não é permitida pela política de segurança.` });
      return;
    }

    const maxBytes = Math.max(1, store.state.settings.maxUploadSizeMb || 25) * 1024 * 1024;
    if (totalSize > maxBytes) {
      res.status(413).json({ error: `Arquivo excede o limite de ${store.state.settings.maxUploadSizeMb} MB.` });
      return;
    }

    const baseDir = ensureDeviceStorageDir(deviceKey);
    if (!baseDir) {
      res.status(400).json({ error: 'Dispositivo inválido.' });
      return;
    }

    const chunkBuf = Buffer.from(dataBase64, 'base64');
    if (chunkBuf.length > 2 * 1024 * 1024) {
      res.status(413).json({ error: 'Bloco de transferência excede o limite.' });
      return;
    }

    let state = uploadBuffers.get(uploadId);
    if (!state) {
      state = {
        uploadId,
        deviceCode: deviceKey,
        subPath,
        fileName,
        totalChunks,
        totalSize,
        direction,
        operatorName,
        chunks: new Map(),
        createdAt: Date.now(),
      };
      uploadBuffers.set(uploadId, state);
    }
    state.chunks.set(chunkIndex, chunkBuf);

    if (state.chunks.size < state.totalChunks) {
      res.json({ ok: true, receivedChunks: state.chunks.size, totalChunks: state.totalChunks, complete: false });
      return;
    }

    // Reassemble complete file securely
    const orderedBuffers: Buffer[] = [];
    let realSize = 0;
    for (let i = 0; i < state.totalChunks; i++) {
      const part = state.chunks.get(i);
      if (!part) {
        res.status(400).json({ error: 'Bloco ausente na remontagem do arquivo.' });
        return;
      }
      orderedBuffers.push(part);
      realSize += part.length;
    }
    uploadBuffers.delete(uploadId);

    if (realSize > maxBytes) {
      res.status(413).json({ error: `Arquivo excede o limite de ${store.state.settings.maxUploadSizeMb} MB.` });
      return;
    }

    const destPath = safeResolvePath(baseDir, subPath, fileName);
    if (!destPath) {
      res.status(400).json({ error: 'Destino de arquivo inválido.' });
      return;
    }
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    const fullBuffer = Buffer.concat(orderedBuffers);
    const hash = sha256Hex(fullBuffer);
    const tmpPath = `${destPath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmpPath, fullBuffer);
    fs.renameSync(tmpPath, destPath);

    const elapsedSec = Math.max(0.05, (Date.now() - state.createdAt) / 1000);
    const speed = Math.round(realSize / elapsedSec);

    const transfer: TransferRecord = {
      id: `trf-${crypto.randomUUID()}`,
      deviceCode: deviceKey,
      direction,
      fileName,
      subPath,
      sizeBytes: realSize,
      status: 'completed',
      speedBytesPerSec: speed,
      sha256: hash,
      operatorName,
      createdAt: new Date().toISOString(),
    };
    store.state.transfers.unshift(transfer);
    if (store.state.transfers.length > 300) {
      store.state.transfers = store.state.transfers.slice(0, 300);
    }
    store.addAuditLog({
      category: 'file',
      severity: 'info',
      actor: operatorName,
      target: `${deviceKey} / ${fileName}`,
      action: 'Transferência de arquivo concluída',
      detail: `${realSize} bytes · SHA-256: ${hash.slice(0, 12)}…`,
    });

    if (deviceKey !== 'local') {
      sendToDevice(deviceKey, {
        type: 'transfer:completed',
        transfer,
      });
    }

    res.status(201).json({ ok: true, complete: true, transfer });
  });

  app.get('/api/files/download', (req, res) => {
    const deviceKey = String(req.query.deviceCode || 'local').trim();
    const subPath = String(req.query.subPath || '').trim();
    const fileName = sanitizeSegment(String(req.query.fileName || ''));
    if (!fileName) {
      res.status(400).json({ error: 'Nome de arquivo inválido.' });
      return;
    }
    const baseDir = ensureDeviceStorageDir(deviceKey);
    if (!baseDir) {
      res.status(400).json({ error: 'Dispositivo inválido.' });
      return;
    }
    const fullPath = safeResolvePath(baseDir, subPath, fileName);
    if (!fullPath || !fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
      res.status(404).json({ error: 'Arquivo não encontrado.' });
      return;
    }
    const stat = fs.statSync(fullPath);
    const buffer = fs.readFileSync(fullPath);
    store.state.transfers.unshift({
      id: `trf-${crypto.randomUUID()}`,
      deviceCode: deviceKey,
      direction: 'download',
      fileName,
      subPath,
      sizeBytes: stat.size,
      status: 'completed',
      speedBytesPerSec: stat.size,
      sha256: sha256Hex(buffer),
      operatorName: 'Operador',
      createdAt: new Date().toISOString(),
    });
    store.save();

    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(fileName)}"`);
    res.send(buffer);
  });

  app.delete('/api/files', (req, res) => {
    const deviceKey = String(req.body?.deviceCode || 'local').trim();
    const relPath = String(req.body?.path || '').trim();
    const baseDir = ensureDeviceStorageDir(deviceKey);
    if (!baseDir || !relPath) {
      res.status(400).json({ error: 'Parâmetros inválidos.' });
      return;
    }
    const fullPath = safeResolvePath(baseDir, relPath);
    if (!fullPath || fullPath === path.resolve(baseDir) || !fs.existsSync(fullPath)) {
      res.status(404).json({ error: 'Item não encontrado.' });
      return;
    }
    fs.rmSync(fullPath, { recursive: true, force: true });
    store.addAuditLog({
      category: 'file',
      severity: 'info',
      actor: 'Operador',
      target: `${deviceKey} / ${relPath}`,
      action: 'Item removido do diretório de transferências',
      detail: 'Exclusão executada dentro do diretório isolado.',
    });
    res.json({ ok: true });
  });

  app.get('/api/transfers', (_req, res) => {
    res.json({ transfers: store.state.transfers.slice(0, 150) });
  });

  app.post('/api/transfers/log', (req, res) => {
    const rec: TransferRecord = {
      id: `trf-${crypto.randomUUID()}`,
      deviceCode: String(req.body?.deviceCode || 'local'),
      direction: req.body?.direction === 'download' ? 'download' : 'upload',
      fileName: sanitizeSegment(String(req.body?.fileName || 'arquivo')) || 'arquivo',
      subPath: String(req.body?.subPath || ''),
      sizeBytes: Number(req.body?.sizeBytes || 0),
      status: req.body?.status === 'cancelled' ? 'cancelled' : 'failed',
      speedBytesPerSec: 0,
      operatorName: String(req.body?.operatorName || 'Operador').slice(0, 60),
      createdAt: new Date().toISOString(),
      errorMessage: String(req.body?.errorMessage || '').slice(0, 180),
    };
    store.state.transfers.unshift(rec);
    store.save();
    res.status(201).json({ transfer: rec });
  });

  // =========================================================
  // CHAT
  // =========================================================
  app.get('/api/chat', (req, res) => {
    const threadId = String(req.query.threadId || 'geral').replace(/[^\w\s-]/g, '').trim() || 'geral';
    const messages = store.state.messages.filter((m) => m.threadId === threadId).slice(-200);
    res.json({ threadId, messages });
  });

  app.get('/api/chat/threads', (_req, res) => {
    const threadMap = new Map<string, { threadId: string; lastMessage: ChatMessage; count: number }>();
    for (const msg of store.state.messages) {
      const existing = threadMap.get(msg.threadId);
      if (!existing) {
        threadMap.set(msg.threadId, { threadId: msg.threadId, lastMessage: msg, count: 1 });
      } else {
        existing.lastMessage = msg;
        existing.count += 1;
      }
    }
    res.json({ threads: Array.from(threadMap.values()) });
  });

  // =========================================================
  // REPORTS, AUDIT LOGS & SETTINGS
  // =========================================================
  app.get('/api/audit-logs', (req, res) => {
    const category = String(req.query.category || 'all');
    const logs = category === 'all'
      ? store.state.auditLogs
      : store.state.auditLogs.filter((l) => l.category === category);
    res.json({ logs: logs.slice(0, 250) });
  });

  app.get('/api/reports/export', (_req, res) => {
    const header = ['Data/Hora', 'Categoria', 'Severidade', 'Ator', 'Alvo', 'Ação', 'Detalhe'];
    const rows = store.state.auditLogs.map((l) => [
      l.createdAt,
      l.category,
      l.severity,
      l.actor,
      l.target,
      l.action,
      l.detail,
    ]);
    const csv = [header, ...rows].map((row) => row.map(sanitizeCsvCell).join(',')).join('\r\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="conectapro-relatorio-auditoria.csv"');
    res.send('\uFEFF' + csv);
  });

  app.get('/api/settings', (_req, res) => {
    res.json({
      settings: store.state.settings,
      infrastructure: store.state.infrastructure,
    });
  });

  app.put('/api/settings', (req, res) => {
    const body = req.body || {};
    const s = store.state.settings;
    if (typeof body.maxFailedAttempts === 'number') s.maxFailedAttempts = Math.max(3, Math.min(20, Math.round(body.maxFailedAttempts)));
    if (typeof body.lockoutMinutes === 'number') s.lockoutMinutes = Math.max(1, Math.min(60, Math.round(body.lockoutMinutes)));
    if (typeof body.sessionTimeoutMinutes === 'number') s.sessionTimeoutMinutes = Math.max(15, Math.min(720, Math.round(body.sessionTimeoutMinutes)));
    if (typeof body.requireConsentForSupervised === 'boolean') s.requireConsentForSupervised = body.requireConsentForSupervised;
    if (typeof body.blockDangerousExtensions === 'boolean') s.blockDangerousExtensions = body.blockDangerousExtensions;
    if (Array.isArray(body.blockedExtensions)) {
      s.blockedExtensions = body.blockedExtensions
        .map((x: unknown) => String(x || '').trim().toLowerCase())
        .filter((x: string) => /^\.[a-z0-9]{1,10}$/.test(x));
    }
    if (typeof body.maxUploadSizeMb === 'number') s.maxUploadSizeMb = Math.max(1, Math.min(100, Math.round(body.maxUploadSizeMb)));
    if (typeof body.clipboardSyncEnabled === 'boolean') s.clipboardSyncEnabled = body.clipboardSyncEnabled;
    if (['auto', 'high', 'balanced', 'performance'].includes(body.defaultQuality)) s.defaultQuality = body.defaultQuality;
    if ([15, 30, 60].includes(Number(body.defaultFps))) s.defaultFps = Number(body.defaultFps) as 15 | 30 | 60;
    if (typeof body.autoReconnect === 'boolean') s.autoReconnect = body.autoReconnect;
    if (typeof body.autoStartWindows === 'boolean') s.autoStartWindows = body.autoStartWindows;
    if (typeof body.runInBackground === 'boolean') s.runInBackground = body.runInBackground;
    if (typeof body.autoUpdate === 'boolean') s.autoUpdate = body.autoUpdate;

    store.save();
    store.addAuditLog({
      category: 'system',
      severity: 'info',
      actor: 'Operador',
      target: 'Configurações',
      action: 'Políticas e preferências atualizadas',
      detail: `Qualidade padrão: ${s.defaultQuality} · FPS: ${s.defaultFps} · Bloqueio de extensões: ${s.blockDangerousExtensions ? 'Ativo' : 'Inativo'}`,
    });
    res.json({ settings: s });
  });

  // =========================================================
  // ADMIN PANEL (PROTECTED BY BEARER AUTH + ADMIN ROLE)
  // =========================================================
  app.get('/api/admin/overview', requireAdmin, (_req, res) => {
    const onlineSet = getOnlineDigitsSet();
    const failedAuthAttempts = store.state.auditLogs.filter(
      (l) => l.category === 'security' && l.severity !== 'info',
    ).length;
    res.json({
      overview: {
        totalUsers: store.state.users.length,
        blockedUsers: store.state.users.filter((u) => u.status === 'blocked').length,
        totalDevices: store.state.devices.length,
        onlineDevices: store.state.devices.filter((d) => onlineSet.has(d.deviceCode.replace(/\D/g, ''))).length,
        activeSessions: store.state.sessions.filter((s) => s.status === 'active' || s.status === 'pending').length,
        totalSessions: store.state.sessions.length,
        totalTransfers: store.state.transfers.length,
        failedAuthAttempts,
      },
      users: store.state.users.map((u) => store.toPublicUser(u)),
      sessions: store.state.sessions.slice(0, 50),
      infrastructure: store.state.infrastructure,
    });
  });

  app.post('/api/admin/users', requireAdmin, (req, res) => {
    const name = String(req.body?.name || '').trim().slice(0, 80);
    const email = String(req.body?.email || '').trim().toLowerCase().slice(0, 120);
    const password = String(req.body?.password || '');
    const role = ['admin', 'operator', 'user'].includes(req.body?.role) ? req.body.role : 'operator';

    if (!name || !email.includes('@') || password.length < 8) {
      res.status(400).json({ error: 'Informe nome, e-mail válido e senha com no mínimo 8 caracteres.' });
      return;
    }
    if (store.state.users.some((u) => u.email === email)) {
      res.status(409).json({ error: 'Já existe um usuário com este e-mail.' });
      return;
    }
    const user = {
      id: `usr-${crypto.randomUUID()}`,
      name,
      email,
      role,
      status: 'active' as const,
      mfaEnabled: false,
      passwordHash: hashSecret(password),
      createdAt: new Date().toISOString(),
      lastLoginAt: null,
    };
    store.state.users.push(user);
    const actor = (req as Request & { authUser?: UserProfile }).authUser?.email || 'Admin';
    store.addAuditLog({
      category: 'admin',
      severity: 'info',
      actor,
      target: email,
      action: 'Usuário criado pelo administrador',
      detail: `Nível de acesso atribuído: ${role}.`,
    });
    res.status(201).json({ user: store.toPublicUser(user) });
  });

  app.put('/api/admin/users/:id', requireAdmin, (req, res) => {
    const target = store.state.users.find((u) => u.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: 'Usuário não encontrado.' });
      return;
    }
    if (['admin', 'operator', 'user'].includes(req.body?.role)) {
      target.role = req.body.role;
    }
    if (['active', 'blocked'].includes(req.body?.status)) {
      target.status = req.body.status;
      if (target.status === 'blocked') {
        for (const [tok, sess] of authSessions.entries()) {
          if (sess.userId === target.id) authSessions.delete(tok);
        }
      }
    }
    if (typeof req.body?.mfaEnabled === 'boolean') {
      target.mfaEnabled = req.body.mfaEnabled;
    }
    store.save();
    const actor = (req as Request & { authUser?: UserProfile }).authUser?.email || 'Admin';
    store.addAuditLog({
      category: 'admin',
      severity: target.status === 'blocked' ? 'warning' : 'info',
      actor,
      target: target.email,
      action: 'Permissões de usuário atualizadas',
      detail: `Perfil: ${target.role} · Status: ${target.status}`,
    });
    res.json({ user: store.toPublicUser(target) });
  });

  app.post('/api/admin/sessions/:id/revoke', requireAdmin, (req, res) => {
    const actor = (req as Request & { authUser?: UserProfile }).authUser?.email || 'Admin';
    const updated = endSessionInternal(req.params.id, 'Revogada imediatamente pelo administrador', actor, 'revoked');
    if (!updated) {
      res.status(404).json({ error: 'Sessão não encontrada.' });
      return;
    }
    res.json({ session: updated });
  });

  app.put('/api/admin/infrastructure', requireAdmin, (req, res) => {
    const infra = store.state.infrastructure;
    if (Array.isArray(req.body?.stunServers)) {
      const cleaned = req.body.stunServers
        .map((s: unknown) => String(s || '').trim())
        .filter((s: string) => s.startsWith('stun:') || s.startsWith('stuns:'));
      if (cleaned.length > 0) infra.stunServers = cleaned.slice(0, 6);
    }
    if (typeof req.body?.turnServerUrl === 'string') {
      const url = req.body.turnServerUrl.trim();
      if (!url || url.startsWith('turn:') || url.startsWith('turns:')) {
        infra.turnServerUrl = url;
      }
    }
    store.save();
    const actor = (req as Request & { authUser?: UserProfile }).authUser?.email || 'Admin';
    store.addAuditLog({
      category: 'admin',
      severity: 'info',
      actor,
      target: 'Infraestrutura ICE / TURN',
      action: 'Servidores de sinalização atualizados',
      detail: `STUN: ${infra.stunServers.length} · TURN: ${infra.turnServerUrl ? 'Configurado' : 'Padrão P2P'}`,
    });
    res.json({ infrastructure: infra });
  });

  // =========================================================
  // HTTP SERVER + WEBSOCKET SIGNALING
  // =========================================================
  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    const urlPath = (request.url || '').split('?')[0];
    if (urlPath !== '/ws') {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  });

  function unregisterSocket(ws: WebSocket) {
    const meta = socketMetaMap.get(ws);
    if (!meta) return;
    const set = onlineSocketsByCode.get(meta.deviceCode);
    if (set) {
      set.delete(meta);
      if (set.size === 0) onlineSocketsByCode.delete(meta.deviceCode);
    }
    socketMetaMap.delete(ws);
    broadcastPresence();
  }

  wss.on('connection', (ws) => {
    ws.on('message', (raw) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        return;
      }

      const type = String(msg.type || '');

      if (type === 'device:register') {
        const formatted = normalizeDeviceCode(String(msg.deviceCode || ''));
        if (!formatted) return;
        const digits = formatted.replace(/\D/g, '');
        unregisterSocket(ws);
        const meta: ConnectedSocket = {
          ws,
          deviceCode: digits,
          formattedCode: formatted,
          deviceName: String(msg.deviceName || 'Este Computador').slice(0, 60),
          operatorName: String(msg.operatorName || 'Operador').slice(0, 60),
          connectedAt: new Date().toISOString(),
        };
        socketMetaMap.set(ws, meta);
        let set = onlineSocketsByCode.get(digits);
        if (!set) {
          set = new Set();
          onlineSocketsByCode.set(digits, set);
        }
        set.add(meta);
        ws.send(JSON.stringify({ type: 'device:registered', deviceCode: formatted }));
        broadcastPresence();
        return;
      }

      if (type === 'ping') {
        ws.send(JSON.stringify({ type: 'pong', ts: msg.ts, serverTs: Date.now() }));
        return;
      }

      if (type === 'chat:send') {
        const threadId = String(msg.threadId || 'geral').replace(/[^\w\s-]/g, '').trim() || 'geral';
        const text = String(msg.text || '').trim().slice(0, 2000);
        if (!text) return;
        const meta = socketMetaMap.get(ws);
        const chatMsg: ChatMessage = {
          id: `msg-${crypto.randomUUID()}`,
          threadId,
          senderCode: meta?.formattedCode || String(msg.senderCode || 'Sistema'),
          senderName: String(msg.senderName || meta?.operatorName || 'Operador').slice(0, 60),
          senderRole: (['admin', 'operator', 'user', 'host'].includes(String(msg.senderRole))
            ? msg.senderRole
            : 'operator') as ChatMessage['senderRole'],
          text,
          createdAt: new Date().toISOString(),
        };
        store.state.messages.push(chatMsg);
        if (store.state.messages.length > 500) {
          store.state.messages = store.state.messages.slice(-500);
        }
        store.save();
        broadcastAll({ type: 'chat:message', message: chatMsg });
        return;
      }

      if (type === 'session:consent') {
        const sessionId = String(msg.sessionId || '');
        const accepted = Boolean(msg.accepted);
        const sess = store.state.sessions.find((s) => s.id === sessionId);
        if (!sess) return;
        if (accepted) {
          sess.status = 'active';
          store.save();
          sendToDevice(sess.sourceDeviceCode, { type: 'session:accepted', sessionId });
          sendToDevice(sess.targetDeviceCode, { type: 'session:accepted', sessionId });
          store.addAuditLog({
            category: 'session',
            severity: 'info',
            actor: sess.targetDeviceName,
            target: sess.sourceOperatorName,
            action: 'Consentimento de acesso concedido',
            detail: `Sessão ${sessionId.slice(0, 12)} autorizada explicitamente pelo usuário remoto.`,
          });
        } else {
          endSessionInternal(sessionId, 'Recusada pelo usuário remoto', sess.targetDeviceName, 'denied');
        }
        return;
      }

      // Signaling & real-time control relay to target peer
      const relayTypes = new Set([
        'webrtc:offer',
        'webrtc:answer',
        'webrtc:ice-candidate',
        'webrtc:request-share',
        'webrtc:share-started',
        'webrtc:share-stopped',
        'control:pointer',
        'control:click',
        'control:keyboard',
        'control:shortcut',
        'control:clipboard',
        'control:lock-input',
        'control:reboot-request',
        'control:monitor-switch',
        'control:quality',
      ]);

      if (relayTypes.has(type)) {
        const targetCode = normalizeDeviceCode(String(msg.targetDeviceCode || ''));
        if (!targetCode) return;
        const meta = socketMetaMap.get(ws);
        sendToDevice(targetCode, {
          ...msg,
          fromDeviceCode: meta?.formattedCode || msg.fromDeviceCode,
        });
        if (type === 'control:reboot-request' && msg.sessionId) {
          store.addAuditLog({
            category: 'session',
            severity: 'warning',
            actor: meta?.operatorName || 'Operador',
            target: targetCode,
            action: 'Solicitação de reinicialização remota enviada',
            detail: 'Aguardando confirmação e política de reconexão automática.',
          });
        }
      }
    });

    ws.on('close', () => unregisterSocket(ws));
    ws.on('error', () => unregisterSocket(ws));
  });

  // =========================================================
  // VITE MIDDLEWARE (DEV) OR STATIC BUILD (PROD)
  // =========================================================
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`ConectaPro server running on http://localhost:${PORT}`);
  });
}

bootstrap().catch((err) => {
  console.error('Failed to start ConectaPro server:', err);
  process.exit(1);
});
