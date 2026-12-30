import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import type {
  AuditLogEntry,
  ChatMessage,
  DeviceRecord,
  SecuritySettings,
  ServerInfrastructureConfig,
  SessionRecord,
  TransferRecord,
  UnattendedPermissions,
  UserProfile,
} from '../src/types.ts';
import { hashSecret } from './security.ts';

export interface StoredUser extends UserProfile {
  passwordHash: string;
}

export interface StoredDevice {
  id: string;
  deviceCode: string;
  name: string;
  ownerUser: string;
  os: string;
  group: string;
  favorite: boolean;
  lastConnectionAt: string | null;
  notes: string;
  tempPasswordHash: string | null;
  tempPasswordUpdatedAt: string | null;
  unattended: {
    enabled: boolean;
    passwordHash: string | null;
    mfaEnabled: boolean;
    mfaSecretHash: string | null;
    requireConsentNotice: boolean;
    updatedAt: string | null;
    permissions: UnattendedPermissions;
  };
  createdAt: string;
}

export interface StoreSchema {
  users: StoredUser[];
  devices: StoredDevice[];
  sessions: SessionRecord[];
  transfers: TransferRecord[];
  messages: ChatMessage[];
  auditLogs: AuditLogEntry[];
  settings: SecuritySettings;
  infrastructure: ServerInfrastructureConfig;
  groups: string[];
}

export const DATA_DIR = path.resolve(process.cwd(), 'data');
export const STORE_FILE = path.join(DATA_DIR, 'store.json');
export const STORAGE_ROOT = path.resolve(DATA_DIR, 'storage');

export const DEFAULT_PERMISSIONS: UnattendedPermissions = {
  viewScreen: true,
  controlInput: true,
  transferFiles: true,
  reboot: false,
  recordSession: false,
};

const DEFAULT_SETTINGS: SecuritySettings = {
  maxFailedAttempts: 5,
  lockoutMinutes: 5,
  sessionTimeoutMinutes: 120,
  requireConsentForSupervised: true,
  blockDangerousExtensions: true,
  blockedExtensions: ['.exe', '.bat', '.cmd', '.vbs', '.ps1', '.scr', '.msi', '.dll', '.com'],
  maxUploadSizeMb: 25,
  clipboardSyncEnabled: true,
  defaultQuality: 'auto',
  defaultFps: 30,
  autoReconnect: true,
  autoStartWindows: true,
  runInBackground: true,
  autoUpdate: true,
};

function createInitialStore(): StoreSchema {
  const now = new Date().toISOString();
  return {
    users: [],
    groups: ['Escritório', 'Servidores', 'Suporte', 'Clientes', 'Uso Pessoal'],
    devices: [
      {
        id: 'dev-escritorio-01',
        deviceCode: '482 731 205',
        name: 'PC-Escritório',
        ownerUser: 'Andreia',
        os: 'Windows 11 Pro',
        group: 'Escritório',
        favorite: true,
        lastConnectionAt: null,
        notes: 'Estação principal do escritório',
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
      },
      {
        id: 'dev-notebook-02',
        deviceCode: '759 842 117',
        name: 'Notebook-Família',
        ownerUser: 'Carlos',
        os: 'Windows 11 Home',
        group: 'Uso Pessoal',
        favorite: false,
        lastConnectionAt: null,
        notes: 'Notebook portátil para atendimento externo',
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
      },
      {
        id: 'dev-servidor-03',
        deviceCode: '613 774 902',
        name: 'Servidor-Principal',
        ownerUser: 'Admin',
        os: 'Windows Server 2022',
        group: 'Servidores',
        favorite: true,
        lastConnectionAt: null,
        notes: 'Servidor de aplicações e banco de dados',
        tempPasswordHash: null,
        tempPasswordUpdatedAt: null,
        unattended: {
          enabled: false,
          passwordHash: null,
          mfaEnabled: true,
          mfaSecretHash: null,
          requireConsentNotice: true,
          updatedAt: null,
          permissions: {
            viewScreen: true,
            controlInput: true,
            transferFiles: true,
            reboot: true,
            recordSession: true,
          },
        },
        createdAt: now,
      },
      {
        id: 'dev-cliente-04',
        deviceCode: '327 661 890',
        name: 'PC-Cliente',
        ownerUser: 'Maria',
        os: 'Windows 10 Pro',
        group: 'Clientes',
        favorite: false,
        lastConnectionAt: null,
        notes: 'Terminal comercial em suporte técnico',
        tempPasswordHash: null,
        tempPasswordUpdatedAt: null,
        unattended: {
          enabled: false,
          passwordHash: null,
          mfaEnabled: false,
          mfaSecretHash: null,
          requireConsentNotice: true,
          updatedAt: null,
          permissions: { ...DEFAULT_PERMISSIONS, transferFiles: false },
        },
        createdAt: now,
      },
      {
        id: 'dev-trabalho-05',
        deviceCode: '981 227 663',
        name: 'Notebook-Trabalho',
        ownerUser: 'Paulo',
        os: 'Windows 11 Pro',
        group: 'Escritório',
        favorite: false,
        lastConnectionAt: null,
        notes: 'Estação de trabalho remota',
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
      },
      {
        id: 'dev-backup-06',
        deviceCode: '654 998 771',
        name: 'PC-Backup',
        ownerUser: 'Suporte',
        os: 'Windows 10 Pro',
        group: 'Suporte',
        favorite: false,
        lastConnectionAt: null,
        notes: 'Estação dedicada para rotinas de cópia de segurança',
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
      },
    ],
    sessions: [],
    transfers: [],
    messages: [],
    auditLogs: [
      {
        id: `log-${crypto.randomUUID()}`,
        category: 'system',
        severity: 'info',
        actor: 'Sistema',
        target: 'ConectaPro Server',
        action: 'Inicialização do servidor de sinalização',
        detail: 'Servidor WebSocket e API REST iniciados com proteção contra força bruta e armazenamento isolado.',
        createdAt: now,
      },
    ],
    settings: { ...DEFAULT_SETTINGS },
    infrastructure: {
      signalingEndpoint: '/ws',
      stunServers: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'],
      turnServerUrl: process.env.TURN_SERVER_URL || '',
      hasTurnCredentials: Boolean(process.env.TURN_USERNAME && process.env.TURN_CREDENTIAL),
      encryptionProtocol: 'TLS 1.3 + DTLS-SRTP (WebRTC P2P)',
      databaseEngine: 'Persistência JSON local (Pronto para PostgreSQL 16)',
      cacheEngine: 'Memória segura de sessões (Pronto para Redis 7)',
    },
  };
}

class AppStore {
  private data: StoreSchema;

  constructor() {
    this.ensureDirs();
    this.data = this.load();
    this.seedStorageFolders();
  }

  private ensureDirs() {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (!fs.existsSync(STORAGE_ROOT)) {
      fs.mkdirSync(STORAGE_ROOT, { recursive: true });
    }
  }

  private seedStorageFolders() {
    const localBase = path.join(STORAGE_ROOT, 'local');
    const docsDir = path.join(localBase, 'Documentos');
    const projDir = path.join(localBase, 'Projetos');
    for (const dir of [localBase, docsDir, projDir]) {
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
    }
    const readmePath = path.join(docsDir, 'Bem-vindo-ConectaPro.txt');
    if (!fs.existsSync(readmePath)) {
      fs.writeFileSync(
        readmePath,
        [
          'ConectaPro — Acesso Remoto Profissional',
          '=======================================',
          '',
          'Esta pasta é isolada e segura para transferências de arquivos entre computadores.',
          'Você pode enviar arquivos reais do seu computador, criar pastas, baixar ou excluir itens.',
          '',
          'Proteções ativas:',
          '- Verificação de integridade SHA-256 em cada transferência.',
          '- Bloqueio automático de extensões executáveis perigosas.',
          '- Prevenção contra travessia de diretórios.',
        ].join('\n'),
        'utf-8',
      );
    }
    const checklistPath = path.join(projDir, 'Checklist-Validacao.txt');
    if (!fs.existsSync(checklistPath)) {
      fs.writeFileSync(
        checklistPath,
        [
          'Matriz de Validação ConectaPro',
          '1. Conexão entre dois computadores via ID e senha',
          '2. Transmissão de tela em tempo real via WebRTC',
          '3. Controle de mouse e teclado sincronizado',
          '4. Transferência de arquivos com SHA-256',
          '5. Reconexão automática WebSocket',
          '6. Acesso não supervisionado autorizado',
        ].join('\n'),
        'utf-8',
      );
    }
  }

  private load(): StoreSchema {
    try {
      if (fs.existsSync(STORE_FILE)) {
        const raw = fs.readFileSync(STORE_FILE, 'utf-8');
        const parsed = JSON.parse(raw) as Partial<StoreSchema>;
        const initial = createInitialStore();
        return {
          users: Array.isArray(parsed.users) ? parsed.users : [],
          groups: Array.isArray(parsed.groups) && parsed.groups.length > 0 ? parsed.groups : initial.groups,
          devices: Array.isArray(parsed.devices) ? parsed.devices : initial.devices,
          sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
          transfers: Array.isArray(parsed.transfers) ? parsed.transfers : [],
          messages: Array.isArray(parsed.messages) ? parsed.messages : [],
          auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : initial.auditLogs,
          settings: { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) },
          infrastructure: {
            ...initial.infrastructure,
            ...(parsed.infrastructure || {}),
            turnServerUrl: process.env.TURN_SERVER_URL || parsed.infrastructure?.turnServerUrl || '',
            hasTurnCredentials: Boolean(process.env.TURN_USERNAME && process.env.TURN_CREDENTIAL),
          },
        };
      }
    } catch {
      // Fallback to clean initial store if file is unreadable
    }
    const initial = createInitialStore();
    this.saveData(initial);
    return initial;
  }

  private saveData(data: StoreSchema) {
    this.ensureDirs();
    const tmp = `${STORE_FILE}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf-8');
    fs.renameSync(tmp, STORE_FILE);
  }

  public save() {
    this.saveData(this.data);
  }

  public get state(): StoreSchema {
    return this.data;
  }

  public addAuditLog(entry: Omit<AuditLogEntry, 'id' | 'createdAt'>): AuditLogEntry {
    const log: AuditLogEntry = {
      ...entry,
      id: `log-${crypto.randomUUID()}`,
      createdAt: new Date().toISOString(),
    };
    this.data.auditLogs.unshift(log);
    if (this.data.auditLogs.length > 500) {
      this.data.auditLogs = this.data.auditLogs.slice(0, 500);
    }
    this.save();
    return log;
  }

  public toPublicUser(user: StoredUser): UserProfile {
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      status: user.status,
      mfaEnabled: user.mfaEnabled,
      createdAt: user.createdAt,
      lastLoginAt: user.lastLoginAt,
    };
  }

  public toPublicDevice(dev: StoredDevice, onlineSet: Set<string>, currentCode?: string): DeviceRecord {
    const normalized = dev.deviceCode.replace(/\s+/g, '');
    return {
      id: dev.id,
      deviceCode: dev.deviceCode,
      name: dev.name,
      ownerUser: dev.ownerUser,
      os: dev.os,
      group: dev.group,
      favorite: dev.favorite,
      online: onlineSet.has(normalized),
      isCurrentHost: currentCode ? normalized === currentCode.replace(/\s+/g, '') : false,
      lastConnectionAt: dev.lastConnectionAt,
      notes: dev.notes,
      hasTempPassword: Boolean(dev.tempPasswordHash),
      tempPasswordUpdatedAt: dev.tempPasswordUpdatedAt,
      unattended: {
        enabled: dev.unattended.enabled,
        hasPassword: Boolean(dev.unattended.passwordHash),
        mfaEnabled: dev.unattended.mfaEnabled,
        requireConsentNotice: dev.unattended.requireConsentNotice,
        updatedAt: dev.unattended.updatedAt,
        permissions: { ...dev.unattended.permissions },
      },
      createdAt: dev.createdAt,
    };
  }

  public ensureAdminConfigured(): boolean {
    if (process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0) {
      return true;
    }
    return this.data.users.some((u) => u.role === 'admin' && Boolean(u.passwordHash));
  }

  public setDeviceTempPassword(deviceCode: string, plainPassword: string): StoredDevice | null {
    const normalized = deviceCode.replace(/\s+/g, '');
    const dev = this.data.devices.find((d) => d.deviceCode.replace(/\s+/g, '') === normalized);
    if (!dev) return null;
    dev.tempPasswordHash = hashSecret(plainPassword);
    dev.tempPasswordUpdatedAt = new Date().toISOString();
    this.save();
    return dev;
  }
}

export const store = new AppStore();
