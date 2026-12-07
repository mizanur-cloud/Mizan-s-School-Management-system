import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  disableNetwork,
  doc,
  enableNetwork,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

export const SUPER_ADMIN_EMAIL = 'ratan.mizan@gmail.com';
export const FIREBASE_PROJECT_ID = firebaseConfig.projectId;

// Downgrade Firestore's non-fatal transient offline notice to a warning so offline/flaky mobile
// fallback does not surface as a fatal runtime error while preserving all real Firestore errors.
function installFirestoreOfflineLogFilter(): void {
  if (typeof globalThis === 'undefined') return;
  const g = globalThis as typeof globalThis & { __idscFirestoreLogFilterInstalled?: boolean };
  if (g.__idscFirestoreLogFilterInstalled) return;
  g.__idscFirestoreLogFilterInstalled = true;

  const originalError = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    const joined = args
      .map(a => (typeof a === 'string' ? a : a instanceof Error ? a.message : ''))
      .join(' ');
    if (
      joined.includes('@firebase/firestore') &&
      joined.includes('Could not reach Cloud Firestore backend') &&
      joined.includes('operate in offline mode')
    ) {
      console.warn(...args);
      return;
    }
    originalError(...args);
  };
}
installFirestoreOfflineLogFilter();

const app = initializeApp(firebaseConfig);

function createFirestoreInstance() {
  try {
    return initializeFirestore(
      app,
      {
        experimentalAutoDetectLongPolling: true,
        ignoreUndefinedProperties: true,
      },
      firebaseConfig.firestoreDatabaseId
    );
  } catch {
    return getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
}

export const db = createFirestoreInstance();
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export function isFirestoreUnavailableError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = 'code' in error ? String((error as { code?: unknown }).code || '') : '';
  const msg = 'message' in error ? String((error as { message?: unknown }).message || '') : '';
  return (
    code === 'unavailable' ||
    code.endsWith('/unavailable') ||
    msg.includes('client is offline') ||
    msg.includes('Could not reach Cloud Firestore backend')
  );
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map(provider => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function emailToDocId(email: string): string {
  return email
    .trim()
    .toLowerCase()
    .replace(/@/g, '-at-')
    .replace(/\./g, '-dot-')
    .replace(/[^a-z0-9_-]/g, '-');
}

export function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map(item => stripUndefined(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object' && !(value instanceof Date)) {
    const proto = Object.getPrototypeOf(value);
    if (proto === Object.prototype || proto === null) {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        if (v !== undefined) {
          out[k] = stripUndefined(v);
        }
      }
      return out as T;
    }
  }
  return value;
}

// Validate Firestore connectivity on startup and sync browser online/offline transitions
async function testConnection() {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return;
  }
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (isFirestoreUnavailableError(error)) {
      console.warn('Firestore backend temporarily unreachable; operating with local cache until reconnected.');
    }
  }
}

if (typeof window !== 'undefined') {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    void disableNetwork(db).catch(() => {});
  }
  window.addEventListener('offline', () => {
    void disableNetwork(db).catch(() => {});
  });
  window.addEventListener('online', () => {
    void enableNetwork(db)
      .then(() => testConnection())
      .catch(() => {});
  });
}

void testConnection();
