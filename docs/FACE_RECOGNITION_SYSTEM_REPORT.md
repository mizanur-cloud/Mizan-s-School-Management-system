# IDSC AI-Powered Face Recognition Attendance System — Technical & Security Report

## 1. System Architecture Overview
The IDSC Face Recognition Attendance System is integrated into the IDSC Smart School ERP using a two-tier privacy-preserving architecture:
- **Client Biometric Engine (`src/erp/services/faceRecognitionEngine.ts`)**: Runs neural inference locally in the browser using self-hosted `@vladmandic/face-api` models under `/public/models/face/` (`TinyFaceDetector`, `FaceLandmark68TinyNet`, and ResNet-34 `FaceRecognitionNet`). Live video frames never stream raw video to the backend for attendance matching; only normalized 128-D facial feature descriptors and anti-spoofing/liveness telemetry are transmitted over authenticated requests.
- **Server Biometric & Attendance Engine (`server/faceAttendanceService.ts`, mounted on `/server.ts`)**: Manages AES-256-GCM encrypted biometric storage, indexed in-memory `Float32Array` vector matching, liveness policy checks, per-person/per-date atomic duplicate locking, multi-category attendance (`Student`, `Teacher`, `Staff`), unified synchronization with `qrAttendanceService`, failure logging, and immutable audit trails.

## 2. Facial Recognition & Anti-Spoofing Pipeline
1. **Detection & Quality Gate**: `TinyFaceDetector` locates faces on downscaled live WebRTC video frames. Frames with `0` faces, `> 1` faces, low brightness (`< 28`), overexposure (`> 246`), or small/distant face boxes (`< 14%` width) are flagged before embedding extraction.
2. **Liveness & Presentation Attack Detection**:
   - Tracks a rolling temporal buffer (`LiveFaceSessionTracker`) across consecutive video frames:
   - **Eye Aspect Ratio (EAR)**: Monitors blink and natural eyelid movement across 68 landmarks (`leftEye`, `rightEye`).
   - **Nose-to-Eye Micro-Parallax**: Tracks subtle 3D head movement relative to face box dimensions.
   - **Specular Glare & Screen Artifact Scoring**: Measures clipped highlight glare and blue-tinted LCD/OLED color skew alongside frozen-frame pixel delta (`framePixelDelta`).
   - **Static Photo Upload Block**: Enrollment and attendance check-in explicitly reject `captureSource: 'uploaded_photo'`.
3. **128-D Feature Matching & Ambiguity Margin**:
   - Vectors are L2-normalized (`normalizeEmbedding128`) and compared via Euclidean distance against both the enrolled centroid and multi-angle vectors.
   - Configurable distance threshold (default `0.54`) plus a second-best distinctness margin (`minDistinctMargin = 0.035`) prevents uncertain borderline accepts.

## 3. REST API Specification (Mounted in `server.ts`)
- `POST /api/face/sync-roster` — Sync Teacher & Staff metadata to server directory.
- `GET /api/face/roster-status` — Returns biometric enrollment status & guardian consent state (zero template vectors exposed).
- `POST /api/face/consent` — Records guardian/staff consent or non-biometric alternative (`qr` / `manual`).
- `POST /api/face/enroll` — Encrypts 1–5 live 128-D embeddings via AES-256-GCM (requires `guardianConsentGranted: true` for minor students).
- `DELETE /api/face/enrollment` — Permanently deletes biometric templates upon withdrawal/opt-out.
- `POST /api/face/verify` — Verifies a live probe embedding against encrypted server index without returning stored vectors.
- `POST /api/attendance/check-in` — Verifies identity server-side (or authorized manual fallback), enforces 1-entry-per-session locking, computes `Present`/`Late`/`Leave`, and updates unified student/staff attendance logs.
- `POST /api/attendance/check-out` — Records authorized check-out once per existing daily check-in.
- `GET /api/attendance/today` — Live category stats (`Student`, `Teacher`, `Staff`), search, and recent failure feed.
- `GET /api/attendance/reports` — Daily, weekly, and monthly attendance reports with Excel & PDF export support in UI.
- `POST /api/attendance/manual-correct` — Authorized manual status override with mandatory audit reason.
- `GET /api/face/failures` & `GET /api/face/audit` — Failure logs and Admin-only biometric audit logs.
- `POST /api/face/benchmark` — Measures server vector matching speed across synthetic `Float32Array` templates.

## 4. Security & Privacy Controls
- **Encryption at Rest**: Biometric feature vectors are encrypted with `AES-256-GCM` using AAD binding (`${category}:${personDbId}`) and server-side key (`process.env.BIOMETRIC_ENCRYPTION_KEY` or `0o600` `.data/biometric-master.key`).
- **Zero Frontend Template Exposure**: Plaintext embeddings are never persisted to disk and never returned by any REST endpoint or stored in browser `IndexedDB` for verification.
- **Consent & Non-Biometric Alternatives**: Facial enrollment is optional; minor students require explicit parental/guardian consent; users can switch to `QR` or `Manual` at any time and wipe enrolled templates via `DELETE /api/face/enrollment`.
- **RBAC & Rate Limiting**: Protected via Firebase ID token / HMAC operator authentication, role checks (`admin`/`teacher` vs `accountant`), and sliding-window rate limiting (`60 req / 10s` per actor).
- **Data Retention Policy**: Automatic startup purge removes expired enrollments beyond `retentionDays` (default `365` days).

## 5. Automated Verification & Measured Benchmarks
Automated verification via `tests/faceAttendance.test.ts` (run on Node/tsx) verified:
- AES-256-GCM AAD tampering rejection and ciphertext-only persistence on disk.
- RBAC enforcement (`401` unauthenticated, `403` disallowed roles & Admin-only audit endpoint).
- Mandatory guardian consent rejection (`403 CONSENT_REQUIRED`) and static image upload blocking (`403 STATIC_UPLOAD_BLOCKED`).
- Spoof alert rejection (`422 SPOOF_DETECTED`), unknown face rejection (`404 UNKNOWN_PERSON`), concurrent check-in race serialization (5 parallel requests -> 1 accepted, 4 `409` duplicate rejections), check-out duplicate prevention, and immediate template withdrawal deletion.
- **Measured Server Vector Index Lookup Benchmark**: **1.553 ms** average across **2,500 indexed 128-D templates** (target verified on CPU `Float32Array` index). Client detection/embedding timings depend on end-user device GPU/WebGL/WASM hardware and are surfaced live in the kiosk telemetry bar rather than assumed fixed.

## 6. Known Limitations & Operational Notes
- Software liveness (EAR blink, landmark micro-parallax, specular glare & frame-delta checks) mitigates casual printed photo and mobile-screen spoofs, but does not replace hardware IR depth sensors against high-resolution replay attacks.
- Recognition reliability depends on adequate ambient lighting (`brightness >= 28`), single-person framing, and multi-angle live enrollment samples.
- Always configure `BIOMETRIC_ENCRYPTION_KEY` as a 32-byte server secret in production environments (never prefixed with `VITE_`).
