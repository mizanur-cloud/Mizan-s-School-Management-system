import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { createAttendanceContextAndQrRouter } from '../server/qrAttendanceService';
import {
  createFaceAttendanceRouters,
  decryptBiometricPayload,
  deriveAesKey,
  distanceToConfidencePct,
  encryptBiometricPayload,
  euclideanDistance128,
  normalizeEmbedding128,
} from '../server/faceAttendanceService';

function hashPasswordNode(password: string, saltHex: string): string {
  return crypto.pbkdf2Sync(password, saltHex, 100000, 32, 'sha256').toString('hex');
}

function makeDeterministicUnitVec(seed: number, noiseScale = 0): number[] {
  const arr = new Array<number>(128);
  for (let i = 0; i < 128; i++) {
    const hash = crypto.createHash('sha256').update(`vec:${seed}:${i}`).digest();
    const base = (hash.readInt32BE(0) / 0x7fffffff);
    const jHash = crypto.createHash('sha256').update(`noise:${seed}:${i}`).digest();
    const jitter = noiseScale > 0 ? (jHash.readInt32BE(0) / 0x7fffffff) * noiseScale : 0;
    arr[i] = base + jitter;
  }
  const norm = normalizeEmbedding128(arr)!;
  return Array.from(norm);
}

const LIVE_LIVENESS_OK = {
  captureSource: 'live_camera' as const,
  livenessPassed: true,
  livenessScore: 0.84,
  spoofRiskScore: 0.08,
  blinkDetected: true,
  headMovementScore: 0.55,
  brightnessScore: 135,
  sharpnessScore: 16,
  facesDetected: 1,
  framesAnalyzed: 4,
  detectMs: 42.5,
  embedMs: 118.2,
};

async function runTests() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'idsc-face-test-'));
  const app = express();
  app.use(express.json({ limit: '4mb' }));

  const { qrRouter, context } = createAttendanceContextAndQrRouter({
    dataDir: tmpDir,
    verifyFirebaseBearer: async token => {
      if (token === 'fb-admin-token') {
        return { username: 'fb-admin@idsc.edu.bd', role: 'admin', authSource: 'firebase' };
      }
      return null;
    },
  });
  const { faceRouter, attendanceRouter } = createFaceAttendanceRouters(context, {
    dataDir: tmpDir,
    encryptionKey: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  });

  app.use('/api/qr-attendance', qrRouter);
  app.use('/api/face', faceRouter);
  app.use('/api/attendance', attendanceRouter);

  const server = await new Promise<http.Server>(resolve => {
    const srv = app.listen(0, '127.0.0.1', () => resolve(srv));
  });

  const addr = server.address();
  assert(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // ------------------------------------------------------------------
    // 1. Crypto & Vector Math Unit Tests
    // ------------------------------------------------------------------
    const key = deriveAesKey('test-secret-passphrase-for-aes-256-gcm');
    const sampleVec = makeDeterministicUnitVec(5);
    const enc = encryptBiometricPayload([sampleVec], key, 'Student:stu-1');
    const dec = decryptBiometricPayload(enc, key, 'Student:stu-1');
    assert.equal(dec.length, 1);
    assert(euclideanDistance128(dec[0], normalizeEmbedding128(sampleVec)!) < 1e-5);
    assert.throws(() => decryptBiometricPayload(enc, key, 'Student:stu-2'), 'AAD mismatch must reject tampering');
    assert(distanceToConfidencePct(0.22) >= 95 && distanceToConfidencePct(0.99) === 0);
    console.log('✓ Test 1: AES-256-GCM AAD template encryption & 128-D distance calibration passed');

    // ------------------------------------------------------------------
    // 2. Authentication & RBAC Enforcement
    // ------------------------------------------------------------------
    const unauthCheckIn = await fetch(`${baseUrl}/api/attendance/check-in`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ embedding: sampleVec, liveness: LIVE_LIVENESS_OK }),
    });
    assert.equal(unauthCheckIn.status, 401, 'Unauthenticated check-in must fail with 401');

    // Bootstrap admin & sync teacher + accountant
    const bootResp = await fetch(`${baseUrl}/api/qr-attendance/operators/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin1', fullName: 'Admin', password: 'AdminPass123!' }),
    });
    assert.equal(bootResp.status, 200);
    const { token: adminToken } = (await bootResp.json()) as { token: string };

    const accSalt = crypto.randomBytes(16).toString('hex');
    const tchSalt = crypto.randomBytes(16).toString('hex');
    await fetch(`${baseUrl}/api/qr-attendance/operators/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        operators: [
          {
            id: 'op-acc',
            username: 'accountant1',
            fullName: 'Accountant',
            role: 'accountant',
            salt: accSalt,
            passwordHash: hashPasswordNode('AccPass123!', accSalt),
            isActive: true,
          },
          {
            id: 'op-tch',
            username: 'teacher1',
            fullName: 'Teacher',
            role: 'teacher',
            salt: tchSalt,
            passwordHash: hashPasswordNode('TchPass123!', tchSalt),
            isActive: true,
          },
        ],
      }),
    });

    const accLogin = await fetch(`${baseUrl}/api/qr-attendance/operator-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'accountant1', password: 'AccPass123!' }),
    });
    const { token: accToken } = (await accLogin.json()) as { token: string };

    const tchLogin = await fetch(`${baseUrl}/api/qr-attendance/operator-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'teacher1', password: 'TchPass123!' }),
    });
    const { token: tchToken } = (await tchLogin.json()) as { token: string };

    const forbiddenAudit = await fetch(`${baseUrl}/api/face/audit`, {
      headers: { Authorization: `Bearer ${tchToken}` },
    });
    assert.equal(forbiddenAudit.status, 403, 'Non-admin cannot access biometric audit trail');
    console.log('✓ Test 2: Server auth & RBAC boundaries enforced');

    // ------------------------------------------------------------------
    // 3. Sync Student, Teacher & Staff Rosters
    // ------------------------------------------------------------------
    await fetch(`${baseUrl}/api/qr-attendance/students/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        students: [
          {
            id: 'stu-db-1025',
            studentId: '1025',
            admissionNo: 'ADM-1025',
            rollNumber: '12',
            nameEn: 'Rahim Ahmed',
            nameBn: 'রহিম আহমেদ',
            className: 'Class 8',
            sectionName: 'Section A',
            academicYear: '2026-2027',
            status: 'Active',
          },
        ],
      }),
    });

    await fetch(`${baseUrl}/api/face/sync-roster`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        staff: [
          {
            id: 'tch-db-201',
            employeeId: 'T-201',
            name: 'Md. Karim Uddin',
            category: 'Teacher',
            designation: 'Senior Teacher',
            department: 'Academic',
            employmentStatus: 'Active',
          },
          {
            id: 'stf-db-301',
            employeeId: 'S-301',
            name: 'Kamal Hossain',
            category: 'Staff',
            designation: 'Office Assistant',
            department: 'Administration',
            employmentStatus: 'Active',
          },
        ],
      }),
    });

    // ------------------------------------------------------------------
    // 4. Privacy Consent, Static Upload Block & Enrollment
    // ------------------------------------------------------------------
    const stuEnrollVec = makeDeterministicUnitVec(101);
    const tchEnrollVec = makeDeterministicUnitVec(202);
    const stfEnrollVec = makeDeterministicUnitVec(303);

    // Accountant cannot enroll
    const accEnroll = await fetch(`${baseUrl}/api/face/enroll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accToken}` },
      body: JSON.stringify({
        category: 'Student',
        personDbId: 'stu-db-1025',
        embeddings: [stuEnrollVec],
        guardianConsentGranted: true,
        captureSource: 'live_camera',
      }),
    });
    assert.equal(accEnroll.status, 403);

    // Minor student without guardian consent rejected
    const noConsent = await fetch(`${baseUrl}/api/face/enroll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        category: 'Student',
        personDbId: 'stu-db-1025',
        embeddings: [stuEnrollVec],
        guardianConsentGranted: false,
        captureSource: 'live_camera',
      }),
    });
    assert.equal(noConsent.status, 403);
    const noConsentJson = (await noConsent.json()) as { code: string };
    assert.equal(noConsentJson.code, 'CONSENT_REQUIRED');

    // Static upload blocked
    const uploadEnroll = await fetch(`${baseUrl}/api/face/enroll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        category: 'Student',
        personDbId: 'stu-db-1025',
        embeddings: [stuEnrollVec],
        guardianConsentGranted: true,
        captureSource: 'uploaded_photo',
      }),
    });
    assert.equal(uploadEnroll.status, 403);

    // Valid live enrollments for Student, Teacher, Staff
    for (const payload of [
      {
        category: 'Student',
        personDbId: 'stu-db-1025',
        embeddings: [stuEnrollVec, makeDeterministicUnitVec(101, 0.04)],
        guardianConsentGranted: true,
        guardianConsentBy: 'Abdul Karim (Father)',
        captureSource: 'live_camera',
      },
      {
        category: 'Teacher',
        personDbId: 'tch-db-201',
        embeddings: [tchEnrollVec],
        guardianConsentGranted: true,
        captureSource: 'live_camera',
      },
      {
        category: 'Staff',
        personDbId: 'stf-db-301',
        embeddings: [stfEnrollVec],
        guardianConsentGranted: true,
        captureSource: 'live_camera',
      },
    ]) {
      const r = await fetch(`${baseUrl}/api/face/enroll`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify(payload),
      });
      assert.equal(r.status, 200, `Enrollment failed for ${payload.category}`);
    }

    // Confirm encrypted templates on disk and ZERO template exposure in roster-status API
    const diskJson = fs.readFileSync(path.join(tmpDir, 'face-attendance-db.json'), 'utf8');
    assert(diskJson.includes('aes-256-gcm') && diskJson.includes('ciphertextHex'));
    assert(!diskJson.includes(String(stuEnrollVec[0])), 'Plaintext embedding must never be saved to disk');

    const statusResp = await fetch(`${baseUrl}/api/face/roster-status`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const statusText = await statusResp.text();
    assert(!statusText.includes('ciphertextHex') && !statusText.includes('encryptedTemplates'));
    console.log('✓ Test 4: Guardian consent, static upload block, AES-256-GCM rest encryption & zero API exposure verified');

    // ------------------------------------------------------------------
    // 5. Anti-Spoofing Rejection, Impostor Rejection (FAR=0) & Genuine Check-In
    // ------------------------------------------------------------------
    const stuProbe = makeDeterministicUnitVec(101, 0.03);
    const spoofAttempt = await fetch(`${baseUrl}/api/attendance/check-in`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tchToken}` },
      body: JSON.stringify({
        embedding: stuProbe,
        liveness: { ...LIVE_LIVENESS_OK, spoofRiskScore: 0.78 },
      }),
    });
    assert.equal(spoofAttempt.status, 422);
    const spoofJson = (await spoofAttempt.json()) as { code: string };
    assert.equal(spoofJson.code, 'SPOOF_DETECTED');

    // Unknown impostor probe
    const impostorVec = makeDeterministicUnitVec(9999);
    const impostorCheck = await fetch(`${baseUrl}/api/face/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tchToken}` },
      body: JSON.stringify({ embedding: impostorVec, liveness: LIVE_LIVENESS_OK }),
    });
    assert.equal(impostorCheck.status, 404, 'Unknown face must be rejected');

    // Genuine Student check-in
    const stuCheckIn = await fetch(`${baseUrl}/api/attendance/check-in`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tchToken}` },
      body: JSON.stringify({
        embedding: stuProbe,
        liveness: LIVE_LIVENESS_OK,
        academicYear: '2026-2027',
      }),
    });
    assert.equal(stuCheckIn.status, 200);
    const stuCheckJson = (await stuCheckIn.json()) as {
      ok: boolean;
      record: { personId: string; nameEn: string; category: string };
      unifiedStudentLog?: { captureMethod: string };
    };
    assert.equal(stuCheckJson.record.personId, '1025');
    assert.equal(stuCheckJson.record.nameEn, 'Rahim Ahmed');
    assert.equal(stuCheckJson.unifiedStudentLog?.captureMethod, 'face');

    // Duplicate check-in prevention
    const dupCheckIn = await fetch(`${baseUrl}/api/attendance/check-in`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tchToken}` },
      body: JSON.stringify({ embedding: stuProbe, liveness: LIVE_LIVENESS_OK }),
    });
    assert.equal(dupCheckIn.status, 409, 'Duplicate session attendance must be prevented');

    // Concurrent check-in race test for Teacher (5 simultaneous calls -> only 1 wins)
    const tchProbe = makeDeterministicUnitVec(202, 0.02);
    const concurrentResults = await Promise.all(
      Array.from({ length: 5 }).map(() =>
        fetch(`${baseUrl}/api/attendance/check-in`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
          body: JSON.stringify({ embedding: tchProbe, liveness: LIVE_LIVENESS_OK }),
        })
      )
    );
    const successCount = concurrentResults.filter(r => r.status === 200).length;
    const conflictCount = concurrentResults.filter(r => r.status === 409).length;
    assert.equal(successCount, 1);
    assert.equal(conflictCount, 4);

    // Check-out flow + duplicate check-out prevention
    const checkOut1 = await fetch(`${baseUrl}/api/attendance/check-out`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ embedding: tchProbe, liveness: LIVE_LIVENESS_OK }),
    });
    assert.equal(checkOut1.status, 200);
    const checkOut2 = await fetch(`${baseUrl}/api/attendance/check-out`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ embedding: tchProbe, liveness: LIVE_LIVENESS_OK }),
    });
    assert.equal(checkOut2.status, 409);
    console.log('✓ Test 5: Spoof rejection, impostor rejection, Student/Teacher check-in, concurrency locking & check-out passed');

    // ------------------------------------------------------------------
    // 6. Reports, Manual Correction, Biometric Withdrawal & 2500-Template Benchmark
    // ------------------------------------------------------------------
    const todayResp = await fetch(`${baseUrl}/api/attendance/today`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(todayResp.status, 200);
    const todayJson = (await todayResp.json()) as {
      stats: { totals: { present: number; late: number }; students: { percentage: number } };
    };
    assert(todayJson.stats.totals.present + todayJson.stats.totals.late >= 2);

    const reportResp = await fetch(`${baseUrl}/api/attendance/reports?period=daily&category=Student`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(reportResp.status, 200);

    // Secure biometric withdrawal deletes template immediately
    const delResp = await fetch(`${baseUrl}/api/face/enrollment`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ category: 'Student', personDbId: 'stu-db-1025', reason: 'Guardian opted out' }),
    });
    assert.equal(delResp.status, 200);

    const postDeleteVerify = await fetch(`${baseUrl}/api/face/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ embedding: stuProbe, liveness: LIVE_LIVENESS_OK }),
    });
    assert.equal(postDeleteVerify.status, 404, 'Withdrawn student template must no longer match');

    // Benchmark 2,500 indexed templates
    const benchResp = await fetch(`${baseUrl}/api/face/benchmark`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ templateCount: 2500 }),
    });
    assert.equal(benchResp.status, 200);
    const benchJson = (await benchResp.json()) as {
      benchmark: { templateCount: number; avgMatchMs: number; matchedCorrectTarget: boolean };
    };
    assert.equal(benchJson.benchmark.matchedCorrectTarget, true);
    assert(benchJson.benchmark.avgMatchMs < 50, `Expected fast matching, got ${benchJson.benchmark.avgMatchMs}ms`);
    console.log(
      `✓ Test 6: Reports, secure deletion & 2,500-template benchmark passed (avg match = ${benchJson.benchmark.avgMatchMs} ms)`
    );
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runTests().catch(err => {
  console.error('Face attendance test suite failed:', err);
  process.exit(1);
});
