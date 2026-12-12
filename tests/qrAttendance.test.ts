import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { createQrAttendanceRouter } from '../server/qrAttendanceService';
import {
  buildOpaqueQrPayload,
  extractOpaqueQrToken,
  generateSecureQrToken,
  getBangladeshDateTime,
} from '../src/utils/qrTokenGenerator';

function hashPasswordNode(password: string, saltHex: string): string {
  return crypto.pbkdf2Sync(password, saltHex, 100000, 32, 'sha256').toString('hex');
}

async function runTests() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'idsc-qr-test-'));
  const app = express();
  app.use(express.json({ limit: '4mb' }));

  app.use(
    '/api/qr-attendance',
    createQrAttendanceRouter({
      dataDir: tmpDir,
      verifyFirebaseBearer: async token => {
        if (token === 'fb-admin-token') {
          return { username: 'fb-admin@idsc.edu.bd', role: 'admin', authSource: 'firebase' };
        }
        return null;
      },
    })
  );

  const server = await new Promise<http.Server>(resolve => {
    const srv = app.listen(0, '127.0.0.1', () => resolve(srv));
  });

  const addr = server.address();
  assert(addr && typeof addr === 'object', 'Failed to bind ephemeral server port');
  const baseUrl = `http://127.0.0.1:${addr.port}/api/qr-attendance`;

  try {
    const dhakaNow = getBangladeshDateTime();
    const today = dhakaNow.dateIso;

    // ------------------------------------------------------------------
    // Test 11a: Unauthenticated requests must return 401
    // ------------------------------------------------------------------
    const unauthResp = await fetch(`${baseUrl}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rawPayload: 'idsc2:testtoken1234567890',
        date: today,
        academicYear: '2026-2027',
        className: 'Class 6',
        sectionName: 'A',
        sessionType: 'Morning Assembly',
      }),
    });
    assert.equal(unauthResp.status, 401, 'Unauthenticated scan must fail with 401');
    console.log('✓ Test 11a passed: Unauthenticated /scan returns 401');

    // ------------------------------------------------------------------
    // Setup: Bootstrap Admin + Sync Teacher & Accountant operators
    // ------------------------------------------------------------------
    const bootResp = await fetch(`${baseUrl}/operators/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'admin1',
        fullName: 'Headmaster Admin',
        password: 'AdminPass123!',
      }),
    });
    assert.equal(bootResp.status, 200);
    const bootJson = (await bootResp.json()) as { token: string };
    const adminToken = bootJson.token;
    assert(adminToken.startsWith('op.'), 'Admin operator token issued');

    // Sync accountant and teacher accounts
    const accSalt = crypto.randomBytes(16).toString('hex');
    const tchSalt = crypto.randomBytes(16).toString('hex');
    const syncOpsResp = await fetch(`${baseUrl}/operators/sync`, {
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

    const accLoginResp = await fetch(`${baseUrl}/operator-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'accountant1', password: 'AccPass123!' }),
    });
    const accLogin = (await accLoginResp.json()) as { token: string };
    const accountantToken = accLogin.token;

    // Test 11b: Unauthorized role (accountant) cannot scan -> 403
    const accScanResp = await fetch(`${baseUrl}/scan`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accountantToken}`,
      },
      body: JSON.stringify({
        rawPayload: 'idsc2:testtoken1234567890',
        date: today,
        academicYear: '2026-2027',
        className: 'Class 6',
        sectionName: 'A',
        sessionType: 'Morning Assembly',
      }),
    });
    assert.equal(accScanResp.status, 403, 'Accountant role must be blocked with 403');
    console.log('✓ Test 11b passed: Disallowed role returns 403');

    // Sync sample students with cryptographic tokens (no PII in token)
    const tokenStu1 = generateSecureQrToken();
    const tokenStu2 = generateSecureQrToken();
    const tokenStu3 = generateSecureQrToken();
    const tokenStu4 = generateSecureQrToken();
    const tokenStu5 = generateSecureQrToken();

    assert.equal(extractOpaqueQrToken(buildOpaqueQrPayload(tokenStu1)), tokenStu1);

    const studentsPayload = [
      {
        id: 'stu-1',
        studentId: 'STU-101',
        admissionNo: 'ADM-101',
        rollNumber: '1',
        nameEn: 'Arafat Rahman',
        nameBn: 'আরাফাত রহমান',
        className: 'Class 6',
        sectionName: 'A',
        academicYear: '2026-2027',
        status: 'Active',
        qrToken: tokenStu1,
        qrTokenVersion: 1,
        qrTokenStatus: 'active',
      },
      {
        id: 'stu-2',
        studentId: 'STU-102',
        admissionNo: 'ADM-102',
        rollNumber: '2',
        nameEn: 'Nusrat Jahan',
        nameBn: 'নুসরাত জাহান',
        className: 'Class 6',
        sectionName: 'B', // Section B
        academicYear: '2026-2027',
        status: 'Active',
        qrToken: tokenStu2,
        qrTokenVersion: 1,
        qrTokenStatus: 'active',
      },
      {
        id: 'stu-3',
        studentId: 'STU-103',
        admissionNo: 'ADM-103',
        rollNumber: '3',
        nameEn: 'Tahmid Hasan',
        nameBn: 'তাহমিদ হাসান',
        className: 'Class 7', // Class 7
        sectionName: 'A',
        academicYear: '2026-2027',
        status: 'Active',
        qrToken: tokenStu3,
        qrTokenVersion: 1,
        qrTokenStatus: 'active',
      },
      {
        id: 'stu-4',
        studentId: 'STU-104',
        admissionNo: 'ADM-104',
        rollNumber: '4',
        nameEn: 'Mehedi Karim',
        nameBn: 'মেহেদী করিম',
        className: 'Class 6',
        sectionName: 'A',
        academicYear: '2026-2027',
        status: 'Active',
        qrToken: tokenStu4,
        qrTokenVersion: 1,
        qrTokenStatus: 'active',
      },
      {
        id: 'stu-5',
        studentId: 'STU-105',
        admissionNo: 'ADM-105',
        rollNumber: '5',
        nameEn: 'Sadia Islam',
        nameBn: 'সাদিয়া ইসলাম',
        className: 'Class 6',
        sectionName: 'A',
        academicYear: '2026-2027',
        status: 'Active',
        qrToken: tokenStu5,
        qrTokenVersion: 1,
        qrTokenStatus: 'active',
      },
    ];

    const syncStuResp = await fetch(`${baseUrl}/students/sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ students: studentsPayload }),
    });
    assert.equal(syncStuResp.status, 200);

    // Ensure lateCutoffTime is in the future first so Test 1 marks Present cleanly
    await fetch(`${baseUrl}/settings`, {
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
      }),
    });

    // ------------------------------------------------------------------
    // Test 1: Valid QR Scan -> Present ("ATTENDANCE SUCCESSFULLY RECORDED!")
    // ------------------------------------------------------------------
    const scan1Resp = await fetch(`${baseUrl}/scan`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        rawPayload: buildOpaqueQrPayload(tokenStu1),
        date: today,
        academicYear: '2026-2027',
        className: 'Class 6',
        sectionName: 'A',
        sessionType: 'Morning Assembly',
      }),
    });
    assert.equal(scan1Resp.status, 200);
    const scan1Json = (await scan1Resp.json()) as { ok: boolean; code: string; message: string; record: { status: string } };
    assert.equal(scan1Json.ok, true);
    assert.equal(scan1Json.code, 'RECORDED');
    assert.equal(scan1Json.message, 'ATTENDANCE SUCCESSFULLY RECORDED!');
    assert.equal(scan1Json.record.status, 'Present');
    console.log('✓ Test 1 passed: Valid QR scan records Present');

    // ------------------------------------------------------------------
    // Test 2: Invalid / Spoofed QR ("INVALID QR CODE — Student verification failed.")
    // ------------------------------------------------------------------
    const invalidResp = await fetch(`${baseUrl}/scan`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        rawPayload: 'idsc-stu:stu-1', // Legacy insecure ID format rejected!
        date: today,
        academicYear: '2026-2027',
        className: 'Class 6',
        sectionName: 'A',
        sessionType: 'Morning Assembly',
      }),
    });
    assert.equal(invalidResp.status, 400);
    const invalidJson = (await invalidResp.json()) as { code: string; message: string };
    assert.equal(invalidJson.code, 'INVALID_QR');
    assert.equal(invalidJson.message, 'INVALID QR CODE — Student verification failed.');
    console.log('✓ Test 2 passed: Invalid / spoofed QR rejected cleanly');

    // ------------------------------------------------------------------
    // Test 3: Duplicate Scan ("ALREADY PRESENT — Attendance has already been recorded.")
    // ------------------------------------------------------------------
    const dupResp = await fetch(`${baseUrl}/scan`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        rawPayload: buildOpaqueQrPayload(tokenStu1),
        date: today,
        academicYear: '2026-2027',
        className: 'Class 6',
        sectionName: 'A',
        sessionType: 'Morning Assembly',
      }),
    });
    const dupJson = (await dupResp.json()) as { ok: boolean; duplicate: boolean; code: string; message: string };
    assert.equal(dupJson.ok, false);
    assert.equal(dupJson.duplicate, true);
    assert.equal(dupJson.code, 'ALREADY_PRESENT');
    assert.equal(dupJson.message, 'ALREADY PRESENT — Attendance has already been recorded.');
    console.log('✓ Test 3 passed: Duplicate scan blocked without second record');

    // ------------------------------------------------------------------
    // Test 4: Wrong Section (stu-2 is Section B scanned into Section A -> 409 WRONG_SECTION)
    // ------------------------------------------------------------------
    const wrongSecResp = await fetch(`${baseUrl}/scan`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        rawPayload: buildOpaqueQrPayload(tokenStu2),
        date: today,
        academicYear: '2026-2027',
        className: 'Class 6',
        sectionName: 'A',
        sessionType: 'Morning Assembly',
      }),
    });
    assert.equal(wrongSecResp.status, 409);
    const wrongSecJson = (await wrongSecResp.json()) as { code: string };
    assert.equal(wrongSecJson.code, 'WRONG_SECTION');
    console.log('✓ Test 4 passed: Wrong Section student rejected');

    // ------------------------------------------------------------------
    // Test 5: Wrong Class (stu-3 is Class 7 scanned into Class 6 -> 409 WRONG_CLASS)
    // ------------------------------------------------------------------
    const wrongClsResp = await fetch(`${baseUrl}/scan`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        rawPayload: buildOpaqueQrPayload(tokenStu3),
        date: today,
        academicYear: '2026-2027',
        className: 'Class 6',
        sectionName: 'A',
        sessionType: 'Morning Assembly',
      }),
    });
    assert.equal(wrongClsResp.status, 409);
    const wrongClsJson = (await wrongClsResp.json()) as { code: string };
    assert.equal(wrongClsJson.code, 'WRONG_CLASS');
    console.log('✓ Test 5 passed: Wrong Class student rejected');

    // ------------------------------------------------------------------
    // Test 6: Late Attendance (lateCutoffTime 00:00 -> automatic Late status)
    // ------------------------------------------------------------------
    await fetch(`${baseUrl}/settings`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ lateCutoffTime: '00:00' }),
    });

    const lateScanResp = await fetch(`${baseUrl}/scan`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        rawPayload: buildOpaqueQrPayload(tokenStu4),
        date: today,
        academicYear: '2026-2027',
        className: 'Class 6',
        sectionName: 'A',
        sessionType: 'Morning Assembly',
      }),
    });
    const lateScanJson = (await lateScanResp.json()) as { ok: boolean; record: { status: string } };
    assert.equal(lateScanJson.ok, true);
    assert.equal(lateScanJson.record.status, 'Late');
    console.log('✓ Test 6 passed: Late Cutoff automatically marks Late');

    // ------------------------------------------------------------------
    // Test 7: Approved Leave respected during Close Session (and does not become Absent)
    // ------------------------------------------------------------------
    await fetch(`${baseUrl}/leaves/sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        leaves: [
          {
            id: 'lv-1',
            studentDbId: 'stu-5',
            studentId: 'STU-105',
            studentName: 'Sadia Islam',
            className: 'Class 6',
            sectionName: 'A',
            leaveType: 'Medical',
            startDate: today,
            endDate: today,
            reason: 'Fever',
            status: 'Approved',
          },
        ],
      }),
    });

    // Add one unscanned Class 6 A student (stu-6) to verify Absent vs Leave on session close
    const tokenStu6 = generateSecureQrToken();
    await fetch(`${baseUrl}/students/sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        students: [
          {
            id: 'stu-6',
            studentId: 'STU-106',
            admissionNo: 'ADM-106',
            rollNumber: '6',
            nameEn: 'Karim Uddin',
            nameBn: 'করিম উদ্দিন',
            className: 'Class 6',
            sectionName: 'A',
            academicYear: '2026-2027',
            status: 'Active',
            qrToken: tokenStu6,
            qrTokenVersion: 1,
            qrTokenStatus: 'active',
          },
        ],
      }),
    });

    const closeResp = await fetch(`${baseUrl}/session/close`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        date: today,
        academicYear: '2026-2027',
        className: 'Class 6',
        sectionName: 'A',
        sessionType: 'Morning Assembly',
      }),
    });
    const closeJson = (await closeResp.json()) as {
      ok: boolean;
      markedAbsent: number;
      markedLeave: number;
      createdRecords: Array<{ studentDbId: string; status: string }>;
    };
    assert.equal(closeJson.ok, true);
    assert.equal(closeJson.markedLeave, 1, 'Approved leave student must be marked Leave');
    assert.equal(closeJson.markedAbsent, 1, 'Unscanned non-leave student must be marked Absent');
    console.log('✓ Test 7 passed: Approved Leave & Session Close Absent finalization verified');

    // ------------------------------------------------------------------
    // Test 10: Offline Queue Sync & Deduplication Reconciliation
    // ------------------------------------------------------------------
    const syncQueueResp = await fetch(`${baseUrl}/sync-queue`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        items: [
          {
            id: 'q-new',
            rawPayload: buildOpaqueQrPayload(tokenStu1),
            date: today,
            academicYear: '2026-2027',
            className: 'Class 6',
            sectionName: 'A',
            sessionType: 'Period-wise Class',
            periodIndex: 2,
            scannedAtIso: new Date().toISOString(),
            deviceId: 'offline-dev-1',
          },
          {
            id: 'q-dup',
            rawPayload: buildOpaqueQrPayload(tokenStu1),
            date: today,
            academicYear: '2026-2027',
            className: 'Class 6',
            sectionName: 'A',
            sessionType: 'Morning Assembly', // Already recorded in Test 1
            scannedAtIso: new Date().toISOString(),
            deviceId: 'offline-dev-1',
          },
        ],
      }),
    });
    const syncQueueJson = (await syncQueueResp.json()) as {
      results: Array<{ queueId: string; status: string }>;
    };
    assert.equal(syncQueueJson.results.find(r => r.queueId === 'q-new')?.status, 'synced');
    assert.equal(syncQueueJson.results.find(r => r.queueId === 'q-dup')?.status, 'duplicate');
    console.log('✓ Test 10 passed: Offline queue batch sync reconciles & deduplicates');

    // ------------------------------------------------------------------
    // Test 13: QR Regeneration & Permanent Revocation of Old Token
    // ------------------------------------------------------------------
    const newTokenStu1 = generateSecureQrToken();
    const revokeResp = await fetch(`${baseUrl}/tokens/revoke`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        studentDbId: 'stu-1',
        newToken: newTokenStu1,
        oldToken: tokenStu1,
      }),
    });
    assert.equal(revokeResp.status, 200);

    // Attempt scanning OLD token in Period 3 -> MUST FAIL with 403 INVALID_QR!
    const oldTokenScan = await fetch(`${baseUrl}/scan`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        rawPayload: buildOpaqueQrPayload(tokenStu1),
        date: today,
        academicYear: '2026-2027',
        className: 'Class 6',
        sectionName: 'A',
        sessionType: 'Period-wise Class',
        periodIndex: 3,
      }),
    });
    assert.equal(oldTokenScan.status, 403, 'Revoked QR token must be rejected');
    const oldTokenJson = (await oldTokenScan.json()) as { code: string; message: string };
    assert.equal(oldTokenJson.code, 'INVALID_QR');

    // Attempt scanning NEW regenerated token in Period 3 -> MUST SUCCEED!
    const newTokenScan = await fetch(`${baseUrl}/scan`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        rawPayload: buildOpaqueQrPayload(newTokenStu1),
        date: today,
        academicYear: '2026-2027',
        className: 'Class 6',
        sectionName: 'A',
        sessionType: 'Period-wise Class',
        periodIndex: 3,
      }),
    });
    assert.equal(newTokenScan.status, 200);
    const newTokenJson = (await newTokenScan.json()) as { ok: boolean };
    assert.equal(newTokenJson.ok, true);
    console.log('✓ Test 13 passed: Old QR revoked & new QR works seamlessly');

    // ------------------------------------------------------------------
    // Test 14: Simultaneous Concurrent Scans -> Strictly 1 Recorded, N-1 Duplicate
    // ------------------------------------------------------------------
    const parallelPromises = Array.from({ length: 8 }, () =>
      fetch(`${baseUrl}/scan`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          rawPayload: buildOpaqueQrPayload(newTokenStu1),
          date: today,
          academicYear: '2026-2027',
          className: 'Class 6',
          sectionName: 'A',
          sessionType: 'Period-wise Class',
          periodIndex: 4,
        }),
      }).then(r => r.json() as Promise<{ ok: boolean; code: string }>)
    );
    const parallelResults = await Promise.all(parallelPromises);
    const recordedCount = parallelResults.filter(r => r.ok && r.code === 'RECORDED').length;
    const dupCount = parallelResults.filter(r => !r.ok && r.code === 'ALREADY_PRESENT').length;
    assert.equal(recordedCount, 1, 'Mutex lock must guarantee exactly 1 RECORDED');
    assert.equal(dupCount, 7, 'Remaining 7 concurrent scans must receive ALREADY_PRESENT');

    // Verify server state contains strictly 1 log for period 4
    const stateResp = await fetch(
      `${baseUrl}/session-state?date=${encodeURIComponent(today)}&academicYear=2026-2027&className=Class%206&sectionName=A&sessionType=Period-wise%20Class&periodIndex=4`,
      { headers: { Authorization: `Bearer ${adminToken}` } }
    );
    const stateJson = (await stateResp.json()) as { logs: Array<unknown> };
    assert.equal(stateJson.logs.length, 1);
    console.log('✓ Test 14 passed: 8 parallel concurrent scans serialized atomically to 1 record');

    // Verify Firebase Bearer hook works too
    const fbResp = await fetch(`${baseUrl}/audit-logs`, {
      headers: { Authorization: 'Bearer fb-admin-token' },
    });
    assert.equal(fbResp.status, 200);
    const fbJson = (await fbResp.json()) as { logs: Array<unknown> };
    assert(fbJson.logs.length >= 4, 'Audit logs persisted on server');
    console.log('✓ Test 12/Audit passed: Server audit trail & session state verified');
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runTests().catch(err => {
  console.error('QR Attendance integration test failed:', err);
  process.exit(1);
});
