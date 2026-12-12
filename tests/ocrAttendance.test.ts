import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { createAttendanceContextAndQrRouter } from '../server/qrAttendanceService';
import { createOcrAttendanceRouter } from '../server/ocrAttendanceService';
import {
  extractIdCandidatesFromText,
  normalizeBanglaDigits,
  normalizeStudentIdString,
} from '../src/utils/ocrImageProcessor';
import { generateSecureQrToken, getBangladeshDateTime } from '../src/utils/qrTokenGenerator';

function hashPasswordNode(password: string, saltHex: string): string {
  return crypto.pbkdf2Sync(password, saltHex, 100000, 32, 'sha256').toString('hex');
}

async function runOcrTests() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'idsc-ocr-test-'));
  const prevGeminiKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;

  const app = express();
  app.use(express.json({ limit: '4mb' }));

  const { qrRouter, context } = createAttendanceContextAndQrRouter({
    dataDir: tmpDir,
    verifyFirebaseBearer: async token => {
      if (token === 'fb-teacher-token') {
        return { username: 'fb-teacher@idsc.edu.bd', role: 'teacher', authSource: 'firebase' };
      }
      return null;
    },
  });

  app.use('/api/qr-attendance', qrRouter);
  app.use('/api/ocr-attendance', createOcrAttendanceRouter(context));

  const server = await new Promise<http.Server>(resolve => {
    const srv = app.listen(0, '127.0.0.1', () => resolve(srv));
  });

  const addr = server.address();
  assert(addr && typeof addr === 'object', 'Failed to bind ephemeral server port');
  const qrBase = `http://127.0.0.1:${addr.port}/api/qr-attendance`;
  const ocrBase = `http://127.0.0.1:${addr.port}/api/ocr-attendance`;

  try {
    const dhakaNow = getBangladeshDateTime();
    const today = dhakaNow.dateIso;

    // ------------------------------------------------------------------
    // Test 1: Pure OCR normalization, Bangla digit support & multiple-ID detection
    // ------------------------------------------------------------------
    assert.equal(normalizeBanglaDigits('২০২৬০০১'), '2026001');
    assert.equal(normalizeStudentIdString('ID: ২০২৬-০০১ '), '2026-001');
    assert.equal(normalizeStudentIdString('Roll No. 2026001'), '2026001');

    const singleParsed = extractIdCandidatesFromText('ID: 2026001');
    assert.equal(singleParsed.multipleIdsDetected, false);
    assert.equal(singleParsed.primaryId, '2026001');

    const spacedDigitsParsed = extractIdCandidatesFromText('2 0 2 6 0 0 1');
    assert.equal(spacedDigitsParsed.multipleIdsDetected, false);
    assert.equal(spacedDigitsParsed.primaryId, '2026001');

    const multiParsed = extractIdCandidatesFromText('2026001\n2026002');
    assert.equal(multiParsed.multipleIdsDetected, true);
    assert.equal(multiParsed.detectedIds.length, 2);
    console.log('✓ Test 1 passed: Bangla digit normalization, prefix stripping & multiple-ID rejection helper');

    // ------------------------------------------------------------------
    // Test 2: Security — Unauthenticated requests must return 401
    // ------------------------------------------------------------------
    for (const [endpoint, method, payload] of [
      ['/verify-and-record', 'POST', { recognizedId: '2026001', confidence: 95, date: today, className: 'Class 6', sectionName: 'A' }],
      ['/manual-record', 'POST', { studentId: '2026001', date: today, className: 'Class 6', sectionName: 'A' }],
      ['/search-student?q=2026', 'GET', undefined],
      [`/session-summary?date=${encodeURIComponent(today)}&className=Class%206&sectionName=A`, 'GET', undefined],
      ['/recognize', 'POST', { imageBase64: 'AA==', mimeType: 'image/jpeg' }],
    ] as const) {
      const resp = await fetch(`${ocrBase}${endpoint}`, {
        method,
        headers: payload ? { 'Content-Type': 'application/json' } : undefined,
        body: payload ? JSON.stringify(payload) : undefined,
      });
      assert.equal(resp.status, 401, `Unauthenticated ${method} ${endpoint} must return 401`);
    }
    console.log('✓ Test 2 passed: All OCR endpoints enforce 401 authentication');

    // ------------------------------------------------------------------
    // Setup operators (Admin, Teacher, Accountant) & Students
    // ------------------------------------------------------------------
    const bootResp = await fetch(`${qrBase}/operators/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'admin1',
        fullName: 'Headmaster Admin',
        password: 'AdminPass123!',
      }),
    });
    assert.equal(bootResp.status, 200);
    const { token: adminToken } = (await bootResp.json()) as { token: string };

    const accSalt = crypto.randomBytes(16).toString('hex');
    const tchSalt = crypto.randomBytes(16).toString('hex');
    const syncOpsResp = await fetch(`${qrBase}/operators/sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        operators: [
          {
            id: 'op-acc',
            username: 'accountant1',
            fullName: 'School Accountant',
            role: 'accountant',
            salt: accSalt,
            passwordHash: hashPasswordNode('AccPass123!', accSalt),
            isActive: true,
          },
          {
            id: 'op-tch',
            username: 'teacher1',
            fullName: 'Class Teacher',
            role: 'teacher',
            salt: tchSalt,
            passwordHash: hashPasswordNode('TchPass123!', tchSalt),
            isActive: true,
          },
        ],
      }),
    });
    assert.equal(syncOpsResp.status, 200);

    const accLogin = (await (
      await fetch(`${qrBase}/operator-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'accountant1', password: 'AccPass123!' }),
      })
    ).json()) as { token: string };
    const teacherLogin = (await (
      await fetch(`${qrBase}/operator-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'teacher1', password: 'TchPass123!' }),
      })
    ).json()) as { token: string };

    // ------------------------------------------------------------------
    // Test 3: RBAC — Disallowed role (accountant) blocked with 403
    // ------------------------------------------------------------------
    const accVerify = await fetch(`${ocrBase}/verify-and-record`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accLogin.token}`,
      },
      body: JSON.stringify({
        recognizedId: '2026001',
        confidence: 95,
        ocrEngine: 'tesseract_local',
        date: today,
        academicYear: '2026-2027',
        className: 'Class 6',
        sectionName: 'A',
        sessionType: 'Morning Assembly',
      }),
    });
    assert.equal(accVerify.status, 403, 'Accountant role must receive 403');
    console.log('✓ Test 3 passed: Disallowed role blocked with 403');

    // Seed Students
    const syncStuResp = await fetch(`${qrBase}/students/sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        students: [
          {
            id: 'stu-1',
            studentId: '2026001',
            admissionNo: 'ADM-2026001',
            rollNumber: '1',
            nameEn: 'Rafiqul Islam',
            nameBn: 'রফিকুল ইসলাম',
            className: 'Class 6',
            sectionName: 'A',
            academicYear: '2026-2027',
            status: 'Active',
            qrToken: generateSecureQrToken(),
            qrTokenVersion: 1,
            qrTokenStatus: 'active',
          },
          {
            id: 'stu-2',
            studentId: '2026002',
            admissionNo: 'ADM-2026002',
            rollNumber: '2',
            nameEn: 'Mim Akter',
            nameBn: 'মিম আক্তার',
            className: 'Class 6',
            sectionName: 'B',
            academicYear: '2026-2027',
            status: 'Active',
            qrToken: generateSecureQrToken(),
            qrTokenVersion: 1,
            qrTokenStatus: 'active',
          },
          {
            id: 'stu-3',
            studentId: '2026003',
            admissionNo: 'ADM-2026003',
            rollNumber: '3',
            nameEn: 'Sakib Al Hasan',
            nameBn: 'সাকিব আল হাসান',
            className: 'Class 7',
            sectionName: 'A',
            academicYear: '2026-2027',
            status: 'Active',
            qrToken: generateSecureQrToken(),
            qrTokenVersion: 1,
            qrTokenStatus: 'active',
          },
          {
            id: 'stu-4',
            studentId: '2026004',
            admissionNo: 'ADM-2026004',
            rollNumber: '4',
            nameEn: 'Nabila Tasnim',
            nameBn: 'নাবিলা তাসনিম',
            className: 'Class 6',
            sectionName: 'A',
            academicYear: '2026-2027',
            status: 'Active',
            qrToken: generateSecureQrToken(),
            qrTokenVersion: 1,
            qrTokenStatus: 'active',
          },
          {
            id: 'stu-5',
            studentId: '2026005',
            admissionNo: 'ADM-2026005',
            rollNumber: '5',
            nameEn: 'Tanvir Ahmed',
            nameBn: 'তানভীর আহমেদ',
            className: 'Class 6',
            sectionName: 'A',
            academicYear: '2026-2027',
            status: 'Active',
            qrToken: generateSecureQrToken(),
            qrTokenVersion: 1,
            qrTokenStatus: 'active',
          },
          {
            id: 'stu-6',
            studentId: '2026006',
            admissionNo: 'ADM-2026006',
            rollNumber: '6',
            nameEn: 'Farhana Yasmin',
            nameBn: 'ফারহানা ইয়াসমিন',
            className: 'Class 6',
            sectionName: 'A',
            academicYear: '2026-2027',
            status: 'Active',
            qrToken: generateSecureQrToken(),
            qrTokenVersion: 1,
            qrTokenStatus: 'active',
          },
        ],
      }),
    });
    assert.equal(syncStuResp.status, 200);

    // Configure OCR threshold 75% and lateCutoffTime in future for Present check
    const settingsResp = await fetch(`${qrBase}/settings`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        openingTime: '00:00',
        lateCutoffTime: '23:59',
        closingTime: '23:59',
        enforceTimeWindow: false,
        ocrConfidenceThreshold: 75,
        ocrCooldownMs: 3000,
        ocrRequireConfirmation: false,
        ocrEnginePreference: 'hybrid',
      }),
    });
    assert.equal(settingsResp.status, 200);

    // ------------------------------------------------------------------
    // Test 4: Valid handwritten ID (including Bangla digits) -> Present
    // ------------------------------------------------------------------
    const validOcrResp = await fetch(`${ocrBase}/verify-and-record`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${teacherLogin.token}`,
      },
      body: JSON.stringify({
        recognizedId: '২০২৬০০১', // Bangla digits normalized server-side to 2026001
        confidence: 92,
        ocrEngine: 'gemini_vision',
        date: today,
        academicYear: '2026-2027',
        className: 'Class 6',
        sectionName: 'A',
        sessionType: 'Morning Assembly',
      }),
    });
    assert.equal(validOcrResp.status, 200);
    const validJson = (await validOcrResp.json()) as {
      ok: boolean;
      code: string;
      message: string;
      record: { status: string; captureMethod: string; ocrConfidence: number; studentId: string };
    };
    assert.equal(validJson.ok, true);
    assert.equal(validJson.code, 'RECORDED');
    assert.equal(validJson.message, 'ATTENDANCE SUCCESSFULLY RECORDED!');
    assert.equal(validJson.record.status, 'Present');
    assert.equal(validJson.record.captureMethod, 'ocr');
    assert.equal(validJson.record.ocrConfidence, 92);
    assert.equal(validJson.record.studentId, '2026001');
    console.log('✓ Test 4 passed: Valid Bangla-digit ID normalized and recorded Present');

    // ------------------------------------------------------------------
    // Test 5: Low confidence / blurry handwriting (< 75%) rejected without saving
    // ------------------------------------------------------------------
    const lowConfResp = await fetch(`${ocrBase}/verify-and-record`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${teacherLogin.token}`,
      },
      body: JSON.stringify({
        recognizedId: '2026004',
        confidence: 62,
        ocrEngine: 'tesseract_local',
        date: today,
        academicYear: '2026-2027',
        className: 'Class 6',
        sectionName: 'A',
        sessionType: 'Morning Assembly',
      }),
    });
    assert.equal(lowConfResp.status, 422);
    const lowConfJson = (await lowConfResp.json()) as { ok: boolean; code: string; message: string };
    assert.equal(lowConfJson.ok, false);
    assert.equal(lowConfJson.code, 'LOW_CONFIDENCE');
    assert.equal(lowConfJson.message, 'ID NOT CLEAR — PLEASE HOLD THE PAPER STEADY.');
    console.log('✓ Test 5 passed: Low confidence (<75%) blocked cleanly without recording');

    // ------------------------------------------------------------------
    // Test 6: Invalid / Non-existent Student ID -> 404 STUDENT_NOT_FOUND
    // ------------------------------------------------------------------
    const notFoundResp = await fetch(`${ocrBase}/verify-and-record`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${teacherLogin.token}`,
      },
      body: JSON.stringify({
        recognizedId: '9999999',
        confidence: 96,
        ocrEngine: 'gemini_vision',
        date: today,
        academicYear: '2026-2027',
        className: 'Class 6',
        sectionName: 'A',
        sessionType: 'Morning Assembly',
      }),
    });
    assert.equal(notFoundResp.status, 404);
    const notFoundJson = (await notFoundResp.json()) as { code: string; message: string };
    assert.equal(notFoundJson.code, 'STUDENT_NOT_FOUND');
    assert.equal(notFoundJson.message, 'STUDENT NOT FOUND — INVALID ID.');
    console.log('✓ Test 6 passed: Invalid Student ID returns exact STUDENT NOT FOUND banner');

    // ------------------------------------------------------------------
    // Test 7: Wrong Section (2026002 is Section B scanned in Section A -> 409)
    // ------------------------------------------------------------------
    const wrongSecResp = await fetch(`${ocrBase}/verify-and-record`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${teacherLogin.token}`,
      },
      body: JSON.stringify({
        recognizedId: '2026002',
        confidence: 95,
        ocrEngine: 'gemini_vision',
        date: today,
        academicYear: '2026-2027',
        className: 'Class 6',
        sectionName: 'A',
        sessionType: 'Morning Assembly',
      }),
    });
    assert.equal(wrongSecResp.status, 409);
    const wrongSecJson = (await wrongSecResp.json()) as { code: string; message: string };
    assert.equal(wrongSecJson.code, 'CLASS_SECTION_MISMATCH');
    assert.equal(wrongSecJson.message, 'CLASS/SECTION MISMATCH — ATTENDANCE NOT RECORDED.');

    // Wrong Class (2026003 is Class 7 scanned in Class 6 -> 409)
    const wrongClsResp = await fetch(`${ocrBase}/verify-and-record`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${teacherLogin.token}`,
      },
      body: JSON.stringify({
        recognizedId: '2026003',
        confidence: 95,
        ocrEngine: 'gemini_vision',
        date: today,
        academicYear: '2026-2027',
        className: 'Class 6',
        sectionName: 'A',
        sessionType: 'Morning Assembly',
      }),
    });
    assert.equal(wrongClsResp.status, 409);
    const wrongClsJson = (await wrongClsResp.json()) as { code: string; message: string };
    assert.equal(wrongClsJson.code, 'CLASS_SECTION_MISMATCH');
    assert.equal(wrongClsJson.message, 'CLASS/SECTION MISMATCH — ATTENDANCE NOT RECORDED.');
    console.log('✓ Test 7 passed: Wrong Class & Wrong Section blocked with CLASS/SECTION MISMATCH');

    // ------------------------------------------------------------------
    // Test 8: Duplicate Student ID prevention -> ALREADY_PRESENT
    // ------------------------------------------------------------------
    const dupResp = await fetch(`${ocrBase}/verify-and-record`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${teacherLogin.token}`,
      },
      body: JSON.stringify({
        recognizedId: '2026001',
        confidence: 98,
        ocrEngine: 'tesseract_local',
        date: today,
        academicYear: '2026-2027',
        className: 'Class 6',
        sectionName: 'A',
        sessionType: 'Morning Assembly',
      }),
    });
    assert.equal(dupResp.status, 200);
    const dupJson = (await dupResp.json()) as {
      ok: boolean;
      duplicate: boolean;
      code: string;
      message: string;
    };
    assert.equal(dupJson.ok, false);
    assert.equal(dupJson.duplicate, true);
    assert.equal(dupJson.code, 'ALREADY_PRESENT');
    assert.equal(dupJson.message, 'ALREADY PRESENT — ATTENDANCE HAS BEEN RECORDED.');
    console.log('✓ Test 8 passed: Duplicate Student ID scan blocked cleanly');

    // ------------------------------------------------------------------
    // Test 9: Teacher Confirmation Mode (previewOnly: true -> commit)
    // ------------------------------------------------------------------
    const previewResp = await fetch(`${ocrBase}/verify-and-record`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${teacherLogin.token}`,
      },
      body: JSON.stringify({
        recognizedId: '2026004',
        confidence: 88,
        ocrEngine: 'hybrid',
        date: today,
        academicYear: '2026-2027',
        className: 'Class 6',
        sectionName: 'A',
        sessionType: 'Morning Assembly',
        previewOnly: true,
      }),
    });
    assert.equal(previewResp.status, 200);
    const previewJson = (await previewResp.json()) as {
      ok: boolean;
      previewOnly: boolean;
      code: string;
      student: { studentId: string };
    };
    assert.equal(previewJson.ok, true);
    assert.equal(previewJson.previewOnly, true);
    assert.equal(previewJson.code, 'READY_TO_CONFIRM');
    assert.equal(previewJson.student.studentId, '2026004');

    // Verify 2026004 is NOT saved yet during preview
    const summaryBeforeConfirm = (await (
      await fetch(
        `${ocrBase}/session-summary?date=${encodeURIComponent(today)}&academicYear=2026-2027&className=Class%206&sectionName=A&sessionType=Morning%20Assembly`,
        { headers: { Authorization: `Bearer ${teacherLogin.token}` } }
      )
    ).json()) as { logs: Array<{ studentId: string }> };
    assert(!summaryBeforeConfirm.logs.some(l => l.studentId === '2026004'), 'Preview must not persist attendance');

    // Confirm save
    const confirmSaveResp = await fetch(`${ocrBase}/verify-and-record`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${teacherLogin.token}`,
      },
      body: JSON.stringify({
        recognizedId: '2026004',
        confidence: 88,
        ocrEngine: 'hybrid',
        date: today,
        academicYear: '2026-2027',
        className: 'Class 6',
        sectionName: 'A',
        sessionType: 'Morning Assembly',
        previewOnly: false,
      }),
    });
    const confirmSaveJson = (await confirmSaveResp.json()) as { ok: boolean; code: string };
    assert.equal(confirmSaveJson.ok, true);
    assert.equal(confirmSaveJson.code, 'RECORDED');
    console.log('✓ Test 9 passed: Teacher Confirmation Mode previews without saving, then commits');

    // ------------------------------------------------------------------
    // Test 10: Late Cutoff -> Late status
    // ------------------------------------------------------------------
    await fetch(`${qrBase}/settings`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ lateCutoffTime: '00:00' }),
    });

    const lateResp = await fetch(`${ocrBase}/verify-and-record`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${teacherLogin.token}`,
      },
      body: JSON.stringify({
        recognizedId: '2026005',
        confidence: 90,
        ocrEngine: 'gemini_vision',
        date: today,
        academicYear: '2026-2027',
        className: 'Class 6',
        sectionName: 'A',
        sessionType: 'Morning Assembly',
      }),
    });
    const lateJson = (await lateResp.json()) as { ok: boolean; record: { status: string } };
    assert.equal(lateJson.ok, true);
    assert.equal(lateJson.record.status, 'Late');
    console.log('✓ Test 10 passed: Late cutoff assigns Late status automatically');

    // ------------------------------------------------------------------
    // Test 11: Scoped Manual Search & Manual Backup Recording
    // ------------------------------------------------------------------
    const shortSearchResp = await fetch(`${ocrBase}/search-student?q=a`, {
      headers: { Authorization: `Bearer ${teacherLogin.token}` },
    });
    assert.equal(shortSearchResp.status, 400, 'Search query <2 chars rejected to avoid full-DB dump');

    const searchResp = await fetch(
      `${ocrBase}/search-student?q=Farhana&className=Class%206&sectionName=A&academicYear=2026-2027`,
      { headers: { Authorization: `Bearer ${teacherLogin.token}` } }
    );
    assert.equal(searchResp.status, 200);
    const searchJson = (await searchResp.json()) as { results: Array<{ studentId: string }> };
    assert.equal(searchJson.results.length, 1);
    assert.equal(searchJson.results[0].studentId, '2026006');

    const manualResp = await fetch(`${ocrBase}/manual-record`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${teacherLogin.token}`,
      },
      body: JSON.stringify({
        studentId: '2026006',
        date: today,
        academicYear: '2026-2027',
        className: 'Class 6',
        sectionName: 'A',
        sessionType: 'Morning Assembly',
        reason: 'Ink smudged paper fallback',
      }),
    });
    assert.equal(manualResp.status, 200);
    const manualJson = (await manualResp.json()) as {
      ok: boolean;
      record: { captureMethod: string; ocrEngine: string };
    };
    assert.equal(manualJson.ok, true);
    assert.equal(manualJson.record.captureMethod, 'manual');
    assert.equal(manualJson.record.ocrEngine, 'manual');
    console.log('✓ Test 11 passed: Scoped manual search & manual backup recording audited');

    // ------------------------------------------------------------------
    // Test 12: Offline Queue Sync & Deduplication
    // ------------------------------------------------------------------
    const syncQueueResp = await fetch(`${ocrBase}/sync-queue`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${teacherLogin.token}`,
      },
      body: JSON.stringify({
        items: [
          {
            id: 'ocrq-new',
            recognizedStudentId: '2026001',
            confidence: 86,
            ocrEngine: 'tesseract_local',
            date: today,
            academicYear: '2026-2027',
            className: 'Class 6',
            sectionName: 'A',
            sessionType: 'Period-wise Class',
            periodIndex: 2,
            scannedAtIso: new Date().toISOString(),
            deviceId: 'offline-ocr-tab',
          },
          {
            id: 'ocrq-dup',
            recognizedStudentId: '2026001',
            confidence: 89,
            ocrEngine: 'tesseract_local',
            date: today,
            academicYear: '2026-2027',
            className: 'Class 6',
            sectionName: 'A',
            sessionType: 'Morning Assembly', // Already recorded in Test 4
            scannedAtIso: new Date().toISOString(),
            deviceId: 'offline-ocr-tab',
          },
          {
            id: 'ocrq-mismatch',
            recognizedStudentId: '2026002', // Section B
            confidence: 92,
            ocrEngine: 'tesseract_local',
            date: today,
            academicYear: '2026-2027',
            className: 'Class 6',
            sectionName: 'A',
            sessionType: 'Period-wise Class',
            periodIndex: 2,
            scannedAtIso: new Date().toISOString(),
            deviceId: 'offline-ocr-tab',
          },
        ],
      }),
    });
    assert.equal(syncQueueResp.status, 200);
    const syncQueueJson = (await syncQueueResp.json()) as {
      results: Array<{ queueId: string; status: string; code: string }>;
    };
    assert.equal(syncQueueJson.results.find(r => r.queueId === 'ocrq-new')?.status, 'synced');
    assert.equal(syncQueueJson.results.find(r => r.queueId === 'ocrq-dup')?.status, 'duplicate');
    assert.equal(syncQueueJson.results.find(r => r.queueId === 'ocrq-mismatch')?.status, 'rejected');
    console.log('✓ Test 12 passed: Offline OCR queue batch sync reconciles, deduplicates & rejects mismatches');

    // ------------------------------------------------------------------
    // Test 13: 8 Concurrent Simultaneous Verification Locks -> 1 RECORDED, 7 ALREADY_PRESENT
    // ------------------------------------------------------------------
    const parallelPromises = Array.from({ length: 8 }, () =>
      fetch(`${ocrBase}/verify-and-record`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${teacherLogin.token}`,
        },
        body: JSON.stringify({
          recognizedId: '2026001',
          confidence: 94,
          ocrEngine: 'gemini_vision',
          date: today,
          academicYear: '2026-2027',
          className: 'Class 6',
          sectionName: 'A',
          sessionType: 'Period-wise Class',
          periodIndex: 3,
        }),
      }).then(r => r.json() as Promise<{ ok: boolean; code: string }>)
    );
    const parallelResults = await Promise.all(parallelPromises);
    assert.equal(parallelResults.filter(r => r.ok && r.code === 'RECORDED').length, 1);
    assert.equal(parallelResults.filter(r => !r.ok && r.code === 'ALREADY_PRESENT').length, 7);
    console.log('✓ Test 13 passed: 8 parallel concurrent OCR scans serialized atomically to 1 record');

    // ------------------------------------------------------------------
    // Test 14: Cloud OCR /recognize handles missing GEMINI_API_KEY honestly with 503 AI_UNAVAILABLE
    // ------------------------------------------------------------------
    const recResp = await fetch(`${ocrBase}/recognize`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer fb-teacher-token',
      },
      body: JSON.stringify({
        imageBase64: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
        mimeType: 'image/jpeg',
      }),
    });
    assert.equal(recResp.status, 503);
    const recJson = (await recResp.json()) as { code: string };
    assert.equal(recJson.code, 'AI_UNAVAILABLE');
    console.log('✓ Test 14 passed: Unconfigured cloud OCR returns 503 AI_UNAVAILABLE without mock responses');

    // ------------------------------------------------------------------
    // Test 15: Approved Leave Student Verification -> Leave status & Health check
    // ------------------------------------------------------------------
    const healthResp = await fetch(`${ocrBase}/health`);
    assert.equal(healthResp.status, 200);
    const healthJson = (await healthResp.json()) as { ok: boolean; geminiConfigured: boolean };
    assert.equal(healthJson.ok, true);
    assert.equal(healthJson.geminiConfigured, false);

    await fetch(`${qrBase}/students/sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        students: [
          {
            id: 'stu-7',
            studentId: '2026007',
            admissionNo: 'ADM-2026007',
            rollNumber: '7',
            nameEn: 'Mahmudul Hasan',
            nameBn: 'মাহমুদুল হাসান',
            className: 'Class 6',
            sectionName: 'A',
            academicYear: '2026-2027',
            status: 'Active',
            qrToken: generateSecureQrToken(),
            qrTokenVersion: 1,
            qrTokenStatus: 'active',
          },
        ],
      }),
    });

    await fetch(`${qrBase}/leaves/sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        leaves: [
          {
            id: 'lv-ocr-1',
            studentDbId: 'stu-7',
            studentId: '2026007',
            studentName: 'Mahmudul Hasan',
            className: 'Class 6',
            sectionName: 'A',
            leaveType: 'Medical',
            startDate: today,
            endDate: today,
            reason: 'Medical Rest',
            status: 'Approved',
          },
        ],
      }),
    });

    const leaveScanResp = await fetch(`${ocrBase}/verify-and-record`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${teacherLogin.token}`,
      },
      body: JSON.stringify({
        recognizedId: '2026007',
        confidence: 91,
        ocrEngine: 'tesseract_local',
        date: today,
        academicYear: '2026-2027',
        className: 'Class 6',
        sectionName: 'A',
        sessionType: 'Morning Assembly',
      }),
    });
    assert.equal(leaveScanResp.status, 200);
    const leaveScanJson = (await leaveScanResp.json()) as {
      ok: boolean;
      code: string;
      record: { status: string };
    };
    assert.equal(leaveScanJson.ok, true);
    assert.equal(leaveScanJson.code, 'APPROVED_LEAVE');
    assert.equal(leaveScanJson.record.status, 'Leave');
    console.log('✓ Test 15 passed: Approved leave respected & OCR /health probe verified');

    // ------------------------------------------------------------------
    // Test 16: Live Session Summary & Audit Trail Integrity
    // ------------------------------------------------------------------
    const summaryResp = await fetch(
      `${ocrBase}/session-summary?date=${encodeURIComponent(today)}&academicYear=2026-2027&className=Class%206&sectionName=A&sessionType=Morning%20Assembly`,
      { headers: { Authorization: `Bearer ${teacherLogin.token}` } }
    );
    assert.equal(summaryResp.status, 200);
    const summaryJson = (await summaryResp.json()) as {
      stats: { totalStudents: number; presentCount: number; lateCount: number; leaveCount: number; pendingCount: number; attendancePct: number };
      logs: Array<unknown>;
    };
    assert.equal(summaryJson.stats.totalStudents, 5); // stu-1, stu-4, stu-5, stu-6, stu-7
    assert.equal(summaryJson.stats.presentCount, 2); // stu-1, stu-4
    assert.equal(summaryJson.stats.lateCount, 2); // stu-5, stu-6
    assert.equal(summaryJson.stats.leaveCount, 1); // stu-7
    assert.equal(summaryJson.stats.pendingCount, 0);
    assert.equal(summaryJson.stats.attendancePct, 80);

    const auditResp = await fetch(`${qrBase}/audit-logs`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(auditResp.status, 200);
    const auditJson = (await auditResp.json()) as { logs: Array<{ action: string }> };
    assert(auditJson.logs.some(l => l.action === 'ocr_low_confidence'));
    assert(auditJson.logs.some(l => l.action === 'ocr_class_section_mismatch'));
    assert(auditJson.logs.some(l => l.action === 'ocr_manual_recorded'));
    assert(auditJson.logs.some(l => l.action === 'ocr_attendance_recorded'));
    console.log('✓ Test 16 passed: Session summary KPIs & OCR security audit logs verified');
  } finally {
    if (prevGeminiKey !== undefined) process.env.GEMINI_API_KEY = prevGeminiKey;
    await new Promise<void>(resolve => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runOcrTests().catch(err => {
  console.error('OCR Attendance integration test failed:', err);
  process.exit(1);
});
