import { Teacher } from '../types';

/**
 * Builds a shareable direct URL opening the Teachers tab with the target teacher pre-selected.
 */
export function buildTeacherRoutineUrl(teacherId: string): string {
  if (typeof window === 'undefined') {
    return `/?tab=teachers&teacherId=${encodeURIComponent(teacherId)}`;
  }
  try {
    const url = new URL(window.location.href);
    const lowerPath = url.pathname.replace(/\/+$/, '').toLowerCase();
    if (lowerPath === '/control-panel' || lowerPath === '/admin') {
      url.pathname = '/';
    }
    url.search = '';
    url.hash = '';
    url.searchParams.set('tab', 'teachers');
    url.searchParams.set('teacherId', teacherId);
    return url.toString();
  } catch {
    return `/?tab=teachers&teacherId=${encodeURIComponent(teacherId)}`;
  }
}

/**
 * Resolves a decoded QR string (full routine URL, custom URI, teacher ID, or initials)
 * to a matching Teacher record.
 */
export function resolveTeacherFromQrPayload(
  rawPayload: string,
  teachers: Teacher[]
): Teacher | null {
  const trimmed = rawPayload.trim();
  if (!trimmed || teachers.length === 0) return null;

  const candidates: string[] = [];

  const pushCandidate = (value?: string | null) => {
    const clean = (value || '').trim();
    if (clean && !candidates.includes(clean)) {
      candidates.push(clean);
    }
  };

  // 1. Try parsing as URL or relative query string
  try {
    const normalized =
      trimmed.startsWith('http://') || trimmed.startsWith('https://')
        ? trimmed
        : trimmed.startsWith('/') || trimmed.startsWith('?')
        ? `https://local.app${trimmed.startsWith('?') ? '/' : ''}${trimmed}`
        : null;

    if (normalized) {
      const parsed = new URL(normalized);
      pushCandidate(parsed.searchParams.get('teacherId'));
      pushCandidate(parsed.searchParams.get('teacher'));

      if (parsed.hash && parsed.hash.includes('?')) {
        const hashParams = new URLSearchParams(parsed.hash.split('?')[1]);
        pushCandidate(hashParams.get('teacherId'));
        pushCandidate(hashParams.get('teacher'));
      }

      const pathSegments = parsed.pathname.split('/').filter(Boolean);
      const tIdx = pathSegments.findIndex(
        seg => seg.toLowerCase() === 'teacher' || seg.toLowerCase() === 'teachers'
      );
      if (tIdx !== -1 && pathSegments[tIdx + 1]) {
        pushCandidate(decodeURIComponent(pathSegments[tIdx + 1]));
      }
    }
  } catch {
    // Not a URL — continue with prefix/raw checks
  }

  // 2. Support lightweight custom schemes like teacher:<id> or idsc-teacher:<id>
  const prefixMatch = trimmed.match(/^(?:idsc-teacher|teacher|idsc:\/\/teacher\/)[:/]?(.+)$/i);
  if (prefixMatch?.[1]) {
    pushCandidate(decodeURIComponent(prefixMatch[1]));
  }

  // 3. Raw payload fallback (e.g. teacher.id or initials)
  pushCandidate(trimmed);

  for (const candidate of candidates) {
    const lower = candidate.toLowerCase();
    const byExactId = teachers.find(t => t.id === candidate);
    if (byExactId) return byExactId;

    const byCaseId = teachers.find(t => t.id.toLowerCase() === lower);
    if (byCaseId) return byCaseId;

    const byInitials = teachers.find(t => t.initials.trim().toLowerCase() === lower);
    if (byInitials) return byInitials;

    const byName = teachers.find(t => t.name.trim().toLowerCase() === lower);
    if (byName) return byName;
  }

  return null;
}
