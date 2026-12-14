import { erpDb } from '../db/erpDatabase';
import { ErpAuditLog, ErpModuleId, ErpUserAccount, ErpUserRole } from './types';

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

export function generateSaltHex(): string {
  const arr = new Uint8Array(16);
  crypto.getRandomValues(arr);
  return bytesToHex(arr);
}

export async function hashPasswordPbkdf2(password: string, saltHex: string): Promise<string> {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: enc.encode(saltHex),
      iterations: 100000,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  return bytesToHex(new Uint8Array(bits));
}

export async function verifyPasswordPbkdf2(
  password: string,
  saltHex: string,
  expectedHashHex: string
): Promise<boolean> {
  const computed = await hashPasswordPbkdf2(password, saltHex);
  if (computed.length !== expectedHashHex.length) return false;
  let diff = 0;
  for (let i = 0; i < computed.length; i++) {
    diff |= computed.charCodeAt(i) ^ expectedHashHex.charCodeAt(i);
  }
  return diff === 0;
}

export async function recordErpAudit(params: {
  actorUsername: string;
  actorRole: ErpUserRole | 'system';
  action: ErpAuditLog['action'];
  module: string;
  targetId?: string;
  summary: string;
}): Promise<void> {
  const entry: ErpAuditLog = {
    id: `aud-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString(),
    actorUsername: params.actorUsername,
    actorRole: params.actorRole,
    action: params.action,
    module: params.module,
    targetId: params.targetId,
    summary: params.summary.slice(0, 400),
  };
  await erpDb.erpAuditLogs.put(entry);
}

export const ROLE_PERMISSIONS: Record<ErpUserRole, ErpModuleId[]> = {
  admin: [
    'dashboard', 'smart-management', 'students', 'staff', 'attendance', 'qr-scanner', 'ocr-scanner', 'face-scanner',
    'exams', 'mark-entry', 'results', 'result-designer', 'class-routine', 'live-routine',
    'exam-routine', 'seat-plan', 'admit-card', 'id-card', 'fees',
    'certificates', 'homework', 'learning-tracker', 'admission-register',
    'scholarship-register', 'notices', 'reports', 'document-center',
    'control-panel', 'security-audit', 'settings', 'backup',
  ],
  teacher: [
    'dashboard', 'smart-management', 'students', 'attendance', 'qr-scanner', 'ocr-scanner', 'face-scanner', 'exams',
    'mark-entry', 'results', 'class-routine', 'live-routine', 'exam-routine', 'homework',
    'learning-tracker', 'notices', 'reports',
  ],
  accountant: [
    'dashboard', 'students', 'staff', 'fees', 'admission-register',
    'scholarship-register', 'notices', 'reports',
  ],
  exam_controller: [
    'dashboard', 'students', 'exams', 'mark-entry', 'results', 'result-designer',
    'exam-routine', 'seat-plan', 'admit-card', 'certificates',
    'scholarship-register', 'notices', 'reports', 'document-center',
  ],
};

export function hasModuleAccess(role: ErpUserRole, moduleId: ErpModuleId): boolean {
  return ROLE_PERMISSIONS[role]?.includes(moduleId) ?? false;
}

export function sanitizeUserForDisplay(user: ErpUserAccount) {
  const { passwordHash: _ph, salt: _s, ...safe } = user;
  return safe;
}
