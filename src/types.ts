export type ThemeMode = 'light' | 'dark';

export type NavSection =
  | 'home'
  | 'devices'
  | 'remote'
  | 'files'
  | 'chat'
  | 'reports'
  | 'admin'
  | 'settings'
  | 'about';

export type UserRole = 'admin' | 'operator' | 'user';

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  status: 'active' | 'blocked';
  mfaEnabled: boolean;
  createdAt: string;
  lastLoginAt: string | null;
}

export interface UnattendedPermissions {
  viewScreen: boolean;
  controlInput: boolean;
  transferFiles: boolean;
  reboot: boolean;
  recordSession: boolean;
}

export interface UnattendedConfig {
  enabled: boolean;
  hasPassword: boolean;
  mfaEnabled: boolean;
  requireConsentNotice: boolean;
  updatedAt: string | null;
  permissions: UnattendedPermissions;
}

export interface DeviceRecord {
  id: string;
  deviceCode: string;
  name: string;
  ownerUser: string;
  os: string;
  group: string;
  favorite: boolean;
  online: boolean;
  isCurrentHost?: boolean;
  lastConnectionAt: string | null;
  notes: string;
  hasTempPassword: boolean;
  tempPasswordUpdatedAt: string | null;
  unattended: UnattendedConfig;
  createdAt: string;
}

export interface SessionRecord {
  id: string;
  sourceDeviceCode: string;
  sourceOperatorName: string;
  targetDeviceCode: string;
  targetDeviceName: string;
  mode: 'supervised' | 'unattended';
  status: 'pending' | 'active' | 'ended' | 'denied' | 'revoked';
  quality: 'auto' | 'high' | 'balanced' | 'performance';
  fps: 15 | 30 | 60;
  monitorIndex: number;
  inputLocked: boolean;
  recording: boolean;
  startedAt: string;
  endedAt: string | null;
  durationSeconds: number;
  endReason?: string;
}

export interface FileEntry {
  name: string;
  type: 'file' | 'folder';
  size: number;
  extension: string;
  modifiedAt: string;
  path: string;
  sha256?: string;
}

export interface TransferRecord {
  id: string;
  deviceCode: string;
  direction: 'upload' | 'download';
  fileName: string;
  subPath: string;
  sizeBytes: number;
  status: 'completed' | 'cancelled' | 'blocked' | 'failed';
  speedBytesPerSec: number;
  sha256?: string;
  operatorName: string;
  createdAt: string;
  errorMessage?: string;
}

export interface ChatMessage {
  id: string;
  threadId: string;
  senderCode: string;
  senderName: string;
  senderRole: UserRole | 'host';
  text: string;
  createdAt: string;
}

export interface AuditLogEntry {
  id: string;
  category: 'auth' | 'session' | 'file' | 'device' | 'security' | 'admin' | 'system';
  severity: 'info' | 'warning' | 'critical';
  actor: string;
  target: string;
  action: string;
  detail: string;
  createdAt: string;
}

export interface SecuritySettings {
  maxFailedAttempts: number;
  lockoutMinutes: number;
  sessionTimeoutMinutes: number;
  requireConsentForSupervised: boolean;
  blockDangerousExtensions: boolean;
  blockedExtensions: string[];
  maxUploadSizeMb: number;
  clipboardSyncEnabled: boolean;
  defaultQuality: 'auto' | 'high' | 'balanced' | 'performance';
  defaultFps: 15 | 30 | 60;
  autoReconnect: boolean;
  autoStartWindows: boolean;
  runInBackground: boolean;
  autoUpdate: boolean;
}

export interface ServerInfrastructureConfig {
  signalingEndpoint: string;
  stunServers: string[];
  turnServerUrl: string;
  hasTurnCredentials: boolean;
  encryptionProtocol: string;
  databaseEngine: string;
  cacheEngine: string;
}

export interface AuthStatusResponse {
  adminConfigured: boolean;
  envPasscodeActive: boolean;
  authenticated: boolean;
  user: UserProfile | null;
}

export interface AdminOverview {
  totalUsers: number;
  blockedUsers: number;
  totalDevices: number;
  onlineDevices: number;
  activeSessions: number;
  totalSessions: number;
  totalTransfers: number;
  failedAuthAttempts: number;
}

export interface ActiveSessionToken {
  sessionId: string;
  sessionToken: string;
  targetDeviceCode: string;
  targetDeviceName: string;
  mode: 'supervised' | 'unattended';
  status: 'pending' | 'active' | 'ended' | 'denied' | 'revoked';
  permissions: UnattendedPermissions;
  startedAt: string;
}
