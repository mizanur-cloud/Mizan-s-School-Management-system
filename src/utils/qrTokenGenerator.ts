/**
 * Pure Web-Crypto high-entropy opaque QR token generator & validator.
 * Zero dependency on Dexie or UI modules to prevent circular imports.
 */

export const QR_TOKEN_PREFIX = 'idsc2:';

export function generateSecureQrToken(): string {
  const bytes = new Uint8Array(24); // 192 bits of cryptographic entropy
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    throw new Error('Cryptographically secure random generator is unavailable.');
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function extractOpaqueQrToken(rawPayload: string): string | null {
  const trimmed = rawPayload.trim();
  if (!trimmed.startsWith(QR_TOKEN_PREFIX)) {
    return null;
  }
  const token = trimmed.slice(QR_TOKEN_PREFIX.length).trim();
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(token)) {
    return null;
  }
  return token;
}

export function buildOpaqueQrPayload(token: string): string {
  return `${QR_TOKEN_PREFIX}${token}`;
}

/**
 * Generates current date and time strings in Asia/Dhaka (Bangladesh Standard Time, UTC+6).
 */
export function getBangladeshDateTime(dateInput: Date = new Date()): {
  dateIso: string; // YYYY-MM-DD
  time24: string; // HH:mm
  timeWithSeconds: string; // HH:mm:ss
  displayTime: string; // hh:mm:ss AM/PM
  displayDate: string; // DD MMM YYYY
} {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dhaka',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(dateInput);

  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find(p => p.type === type)?.value || '00';
  const y = get('year');
  const m = get('month');
  const d = get('day');
  const rawHour = get('hour');
  const hh = rawHour === '24' ? '00' : rawHour;
  const min = get('minute');
  const sec = get('second');

  const displayTime = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Dhaka',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  }).format(dateInput);

  const displayDate = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Dhaka',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(dateInput);

  return {
    dateIso: `${y}-${m}-${d}`,
    time24: `${hh}:${min}`,
    timeWithSeconds: `${hh}:${min}:${sec}`,
    displayTime,
    displayDate,
  };
}

export function buildSessionKey(params: {
  date: string;
  academicYear: string;
  className: string;
  sectionName: string;
  sessionType: string;
  periodIndex?: number;
}): string {
  const base = `${params.date}__${params.academicYear}__${params.className}__${params.sectionName}__${params.sessionType}`;
  return params.periodIndex && params.periodIndex > 0 ? `${base}__P${params.periodIndex}` : base;
}
