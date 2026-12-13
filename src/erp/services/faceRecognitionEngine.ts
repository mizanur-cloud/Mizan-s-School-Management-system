import * as faceapi from '@vladmandic/face-api';

export interface FaceModelStatus {
  loaded: boolean;
  loading: boolean;
  backend: string;
  loadMs: number;
  error?: string;
}

export interface FaceBoxNormalized {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LiveLivenessTelemetry {
  captureSource: 'live_camera' | 'uploaded_photo';
  livenessPassed: boolean;
  livenessScore: number;
  spoofRiskScore: number;
  blinkDetected: boolean;
  headMovementScore: number;
  brightnessScore: number;
  sharpnessScore: number;
  glareRatio: number;
  facesDetected: number;
  framesAnalyzed: number;
  detectMs: number;
  embedMs: number;
  hint: string;
}

export interface FrameAnalysisResult {
  status:
    | 'READY_NO_FACE'
    | 'MULTIPLE_FACES'
    | 'POOR_LIGHTING'
    | 'FACE_OUT_OF_GUIDE'
    | 'SPOOF_SUSPECTED'
    | 'LIVENESS_PENDING'
    | 'FACE_VERIFIED_READY';
  message: string;
  facesCount: number;
  box?: FaceBoxNormalized;
  embedding?: number[];
  liveness: LiveLivenessTelemetry;
}

const MODEL_URI = '/models/face';

let modelsLoaded = false;
let modelsLoadingPromise: Promise<FaceModelStatus> | null = null;
let cachedStatus: FaceModelStatus = {
  loaded: false,
  loading: false,
  backend: 'initializing',
  loadMs: 0,
};

export function getFaceModelStatus(): FaceModelStatus {
  return cachedStatus;
}

export async function ensureFaceModelsLoaded(): Promise<FaceModelStatus> {
  if (modelsLoaded) return cachedStatus;
  if (modelsLoadingPromise) return modelsLoadingPromise;

  modelsLoadingPromise = (async () => {
    const t0 = performance.now();
    cachedStatus = {
      loaded: false,
      loading: true,
      backend: 'loading',
      loadMs: 0,
    };

    try {
      // Load fast TinyFaceDetector + 68TinyLandmarks + ResNet-34 128-D faceRecognitionNet locally
      await Promise.all([
        faceapi.nets.tinyFaceDetector.loadFromUri(MODEL_URI),
        faceapi.nets.faceLandmark68TinyNet.loadFromUri(MODEL_URI),
        faceapi.nets.faceRecognitionNet.loadFromUri(MODEL_URI),
      ]);

      const tfObj = (faceapi as unknown as { tf?: { getBackend?: () => string; ready?: () => Promise<void> } }).tf;
      if (tfObj?.ready) {
        await tfObj.ready();
      }
      const backend = tfObj?.getBackend?.() || 'webgl';
      const loadMs = Math.round(performance.now() - t0);
      modelsLoaded = true;
      cachedStatus = {
        loaded: true,
        loading: false,
        backend,
        loadMs,
      };
      return cachedStatus;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load local face recognition models.';
      cachedStatus = {
        loaded: false,
        loading: false,
        backend: 'error',
        loadMs: Math.round(performance.now() - t0),
        error: msg,
      };
      modelsLoadingPromise = null;
      throw err;
    }
  })();

  return modelsLoadingPromise;
}

function distPt(a: { x: number; y: number }, b: { x: number; y: number }): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.hypot(dx, dy);
}

/**
 * Eye Aspect Ratio (EAR) from 6 consecutive eye landmark points (Soukupová & Čech).
 */
function computeEyeAspectRatio(pts: Array<{ x: number; y: number }>): number {
  if (pts.length < 6) return 0.28;
  const v1 = distPt(pts[1], pts[5]);
  const v2 = distPt(pts[2], pts[4]);
  const h = distPt(pts[0], pts[3]);
  if (h < 1e-4) return 0.28;
  return (v1 + v2) / (2 * h);
}

/**
 * Computes average luminance, Laplacian gradient sharpness, specular glare ratio, and frame motion diff
 * on an offscreen downscaled 320px analysis canvas.
 */
function computeImageQualityAndGlare(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  box: { x: number; y: number; width: number; height: number },
  prevLumaSample: Uint8Array | null
): {
  brightness: number;
  sharpness: number;
  glareRatio: number;
  framePixelDelta: number;
  currentLumaSample: Uint8Array;
} {
  const x0 = Math.max(0, Math.floor(box.x));
  const y0 = Math.max(0, Math.floor(box.y));
  const bw = Math.max(8, Math.min(width - x0, Math.floor(box.width)));
  const bh = Math.max(8, Math.min(height - y0, Math.floor(box.height)));

  const imgData = ctx.getImageData(x0, y0, bw, bh);
  const data = imgData.data;

  let lumaSum = 0;
  let glarePixels = 0;
  let colorTempSkewSum = 0;
  let edgeSum = 0;
  let edgeCount = 0;

  const stride = Math.max(2, Math.floor(Math.min(bw, bh) / 36));
  let sampleCount = 0;

  // Fixed 16x16 grid downsampled luma signature across whole analysis frame for anti-freeze check
  const fullData = ctx.getImageData(0, 0, width, height).data;
  const gridSig = new Uint8Array(16 * 16);
  let frameDeltaSum = 0;
  for (let gy = 0; gy < 16; gy++) {
    const py = Math.min(height - 1, Math.floor(((gy + 0.5) / 16) * height));
    for (let gx = 0; gx < 16; gx++) {
      const px = Math.min(width - 1, Math.floor(((gx + 0.5) / 16) * width));
      const idx = (py * width + px) * 4;
      const luma = Math.round(0.299 * fullData[idx] + 0.587 * fullData[idx + 1] + 0.114 * fullData[idx + 2]);
      const cellIdx = gy * 16 + gx;
      gridSig[cellIdx] = luma;
      if (prevLumaSample) {
        frameDeltaSum += Math.abs(luma - prevLumaSample[cellIdx]);
      }
    }
  }
  const framePixelDelta = prevLumaSample ? frameDeltaSum / gridSig.length : 5;

  for (let y = 1; y < bh - 1; y += stride) {
    for (let x = 1; x < bw - 1; x += stride) {
      const idx = (y * bw + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      lumaSum += luma;
      sampleCount++;

      // Specular glare / backlit mobile screen hot spots
      if (r >= 248 && g >= 248 && b >= 248) {
        glarePixels++;
      }
      // Strong blue-screen tint check (common on uncalibrated OLED/LCD phone screens held to camera)
      if (b - r > 38 && luma > 95) {
        colorTempSkewSum++;
      }

      // Simple local gradient contrast for sharpness & blur detection
      const idxRight = (y * bw + (x + 1)) * 4;
      const idxDown = ((y + 1) * bw + x) * 4;
      const lRight = 0.299 * data[idxRight] + 0.587 * data[idxRight + 1] + 0.114 * data[idxRight + 2];
      const lDown = 0.299 * data[idxDown] + 0.587 * data[idxDown + 1] + 0.114 * data[idxDown + 2];
      edgeSum += Math.abs(luma - lRight) + Math.abs(luma - lDown);
      edgeCount++;
    }
  }

  const brightness = sampleCount > 0 ? lumaSum / sampleCount : 0;
  const glareRatio = sampleCount > 0 ? (glarePixels + colorTempSkewSum * 0.45) / sampleCount : 0;
  const sharpness = edgeCount > 0 ? edgeSum / edgeCount : 0;

  return {
    brightness,
    sharpness,
    glareRatio,
    framePixelDelta,
    currentLumaSample: gridSig,
  };
}

interface FrameObservation {
  ts: number;
  ear: number;
  noseRatioX: number;
  noseRatioY: number;
  glareRatio: number;
  sharpness: number;
  framePixelDelta: number;
}

/**
 * Maintains short-window temporal liveness & anti-spoofing history across consecutive live video frames.
 */
export class LiveFaceSessionTracker {
  private history: FrameObservation[] = [];
  private prevLumaSample: Uint8Array | null = null;
  private workCanvas: HTMLCanvasElement | null = null;
  private workCtx: CanvasRenderingContext2D | null = null;

  reset() {
    this.history = [];
    this.prevLumaSample = null;
  }

  private getCanvas(targetW: number, targetH: number): {
    canvas: HTMLCanvasElement;
    ctx: CanvasRenderingContext2D;
  } {
    if (!this.workCanvas) {
      this.workCanvas = document.createElement('canvas');
      this.workCtx = this.workCanvas.getContext('2d', { willReadFrequently: true });
    }
    if (this.workCanvas.width !== targetW) this.workCanvas.width = targetW;
    if (this.workCanvas.height !== targetH) this.workCanvas.height = targetH;
    return { canvas: this.workCanvas, ctx: this.workCtx! };
  }

  async analyzeLiveVideoFrame(video: HTMLVideoElement): Promise<FrameAnalysisResult> {
    await ensureFaceModelsLoaded();

    if (!video || video.readyState < 2 || video.videoWidth < 64 || video.videoHeight < 64) {
      return {
        status: 'READY_NO_FACE',
        message: 'Camera initializing…',
        facesCount: 0,
        liveness: {
          captureSource: 'live_camera',
          livenessPassed: false,
          livenessScore: 0,
          spoofRiskScore: 0,
          blinkDetected: false,
          headMovementScore: 0,
          brightnessScore: 0,
          sharpnessScore: 0,
          glareRatio: 0,
          facesDetected: 0,
          framesAnalyzed: 0,
          detectMs: 0,
          embedMs: 0,
          hint: 'Waiting for camera video stream',
        },
      };
    }

    // Downscale video frame to max width 384px for sub-120ms face detection while preserving landmark fidelity
    const maxW = 384;
    const scale = Math.min(1, maxW / video.videoWidth);
    const w = Math.max(120, Math.round(video.videoWidth * scale));
    const h = Math.max(90, Math.round(video.videoHeight * scale));
    const { canvas, ctx } = this.getCanvas(w, h);
    ctx.drawImage(video, 0, 0, w, h);

    const tDetect0 = performance.now();
    const detectorOpts = new faceapi.TinyFaceDetectorOptions({
      inputSize: 320,
      scoreThreshold: 0.48,
    });

    const detected = await faceapi
      .detectAllFaces(canvas, detectorOpts)
      .withFaceLandmarks(true);
    const detectMs = Number((performance.now() - tDetect0).toFixed(1));

    if (!detected || detected.length === 0) {
      this.history = this.history.slice(-2);
      return {
        status: 'READY_NO_FACE',
        message: 'Position one face clearly inside the guide.',
        facesCount: 0,
        liveness: {
          captureSource: 'live_camera',
          livenessPassed: false,
          livenessScore: 0,
          spoofRiskScore: 0,
          blinkDetected: false,
          headMovementScore: 0,
          brightnessScore: 0,
          sharpnessScore: 0,
          glareRatio: 0,
          facesDetected: 0,
          framesAnalyzed: this.history.length,
          detectMs,
          embedMs: 0,
          hint: 'No face detected',
        },
      };
    }

    if (detected.length > 1) {
      return {
        status: 'MULTIPLE_FACES',
        message: `Multiple faces detected (${detected.length}). Only one person allowed at a time.`,
        facesCount: detected.length,
        liveness: {
          captureSource: 'live_camera',
          livenessPassed: false,
          livenessScore: 0,
          spoofRiskScore: 0.2,
          blinkDetected: false,
          headMovementScore: 0,
          brightnessScore: 100,
          sharpnessScore: 10,
          glareRatio: 0,
          facesDetected: detected.length,
          framesAnalyzed: this.history.length,
          detectMs,
          embedMs: 0,
          hint: 'Only one person in frame',
        },
      };
    }

    const primary = detected[0];
    const box = primary.detection.box;
    const normBox: FaceBoxNormalized = {
      x: Number((box.x / w).toFixed(3)),
      y: Number((box.y / h).toFixed(3)),
      width: Number((box.width / w).toFixed(3)),
      height: Number((box.height / h).toFixed(3)),
    };

    const quality = computeImageQualityAndGlare(ctx, w, h, box, this.prevLumaSample);
    this.prevLumaSample = quality.currentLumaSample;

    const landmarks = primary.landmarks;
    const leftEye = landmarks.getLeftEye();
    const rightEye = landmarks.getRightEye();
    const nose = landmarks.getNose();
    const avgEar = (computeEyeAspectRatio(leftEye) + computeEyeAspectRatio(rightEye)) / 2;

    const eyeMidX = (leftEye[0].x + rightEye[3].x) / 2;
    const eyeMidY = (leftEye[0].y + rightEye[3].y) / 2;
    const noseTip = nose[3] || nose[Math.floor(nose.length / 2)] || { x: eyeMidX, y: eyeMidY };
    const noseRatioX = (noseTip.x - eyeMidX) / Math.max(12, box.width);
    const noseRatioY = (noseTip.y - eyeMidY) / Math.max(12, box.height);

    const now = Date.now();
    this.history.push({
      ts: now,
      ear: avgEar,
      noseRatioX,
      noseRatioY,
      glareRatio: quality.glareRatio,
      sharpness: quality.sharpness,
      framePixelDelta: quality.framePixelDelta,
    });
    this.history = this.history.filter(obs => now - obs.ts <= 5000).slice(-10);

    // Check lighting & framing size
    if (quality.brightness < 28 || quality.brightness > 246) {
      return {
        status: 'POOR_LIGHTING',
        message:
          quality.brightness < 28
            ? 'Poor lighting detected. Increase brightness or face a light source.'
            : 'Excessive backlight/glare detected. Avoid direct bright glare.',
        facesCount: 1,
        box: normBox,
        liveness: {
          captureSource: 'live_camera',
          livenessPassed: false,
          livenessScore: 0.2,
          spoofRiskScore: 0.35,
          blinkDetected: false,
          headMovementScore: 0,
          brightnessScore: Math.round(quality.brightness),
          sharpnessScore: Number(quality.sharpness.toFixed(1)),
          glareRatio: Number(quality.glareRatio.toFixed(3)),
          facesDetected: 1,
          framesAnalyzed: this.history.length,
          detectMs,
          embedMs: 0,
          hint: 'Adjust lighting',
        },
      };
    }

    if (normBox.width < 0.14 || normBox.height < 0.16) {
      return {
        status: 'FACE_OUT_OF_GUIDE',
        message: 'Move slightly closer so your face fills the guide oval.',
        facesCount: 1,
        box: normBox,
        liveness: {
          captureSource: 'live_camera',
          livenessPassed: false,
          livenessScore: 0.25,
          spoofRiskScore: 0.2,
          blinkDetected: false,
          headMovementScore: 0,
          brightnessScore: Math.round(quality.brightness),
          sharpnessScore: Number(quality.sharpness.toFixed(1)),
          glareRatio: Number(quality.glareRatio.toFixed(3)),
          facesDetected: 1,
          framesAnalyzed: this.history.length,
          detectMs,
          embedMs: 0,
          hint: 'Move closer to camera',
        },
      };
    }

    // Temporal liveness + anti-spoofing scoring over recent frames
    const framesCount = this.history.length;
    const ears = this.history.map(o => o.ear);
    const minEar = Math.min(...ears);
    const maxEar = Math.max(...ears);
    const earDelta = maxEar - minEar;
    const blinkDetected = minEar < 0.225 || earDelta >= 0.038;

    const noseXs = this.history.map(o => o.noseRatioX);
    const noseYs = this.history.map(o => o.noseRatioY);
    const parallaxSpan =
      Math.max(...noseXs) - Math.min(...noseXs) + (Math.max(...noseYs) - Math.min(...noseYs));
    const headMovementScore = Math.min(1, parallaxSpan / 0.035);

    const avgGlare = this.history.reduce((s, o) => s + o.glareRatio, 0) / framesCount;
    const avgDelta = this.history.reduce((s, o) => s + o.framePixelDelta, 0) / framesCount;
    const frozenFrameSuspicion = framesCount >= 4 && avgDelta < 0.85 ? 0.42 : 0;
    const glareSuspicion = avgGlare > 0.14 ? Math.min(0.55, avgGlare * 2.1) : avgGlare * 1.1;
    const blurSuspicion = quality.sharpness < 4.5 ? 0.25 : 0;
    const spoofRiskScore = Number(
      Math.min(1, frozenFrameSuspicion + glareSuspicion + blurSuspicion).toFixed(3)
    );

    const temporalMotionComponent = Math.min(1, avgDelta / 3.2);
    const rawLiveness =
      (blinkDetected ? 0.46 : Math.min(0.28, earDelta * 5.5)) +
      headMovementScore * 0.34 +
      temporalMotionComponent * 0.25 -
      spoofRiskScore * 0.45;
    const livenessScore = Number(Math.max(0, Math.min(1, rawLiveness)).toFixed(3));

    if (spoofRiskScore > 0.46) {
      return {
        status: 'SPOOF_SUSPECTED',
        message: 'Anti-spoofing alert: Screen glare or static photograph detected. Present a live face.',
        facesCount: 1,
        box: normBox,
        liveness: {
          captureSource: 'live_camera',
          livenessPassed: false,
          livenessScore,
          spoofRiskScore,
          blinkDetected,
          headMovementScore: Number(headMovementScore.toFixed(3)),
          brightnessScore: Math.round(quality.brightness),
          sharpnessScore: Number(quality.sharpness.toFixed(1)),
          glareRatio: Number(quality.glareRatio.toFixed(3)),
          facesDetected: 1,
          framesAnalyzed: framesCount,
          detectMs,
          embedMs: 0,
          hint: 'Spoof attempt flagged',
        },
      };
    }

    const livenessReady = framesCount >= 2 && (livenessScore >= 0.42 || blinkDetected || framesCount >= 4 && avgDelta >= 1.2);
    if (!livenessReady) {
      return {
        status: 'LIVENESS_PENDING',
        message: 'Verifying live presence… blink naturally or turn head slightly.',
        facesCount: 1,
        box: normBox,
        liveness: {
          captureSource: 'live_camera',
          livenessPassed: false,
          livenessScore,
          spoofRiskScore,
          blinkDetected,
          headMovementScore: Number(headMovementScore.toFixed(3)),
          brightnessScore: Math.round(quality.brightness),
          sharpnessScore: Number(quality.sharpness.toFixed(1)),
          glareRatio: Number(quality.glareRatio.toFixed(3)),
          facesDetected: 1,
          framesAnalyzed: framesCount,
          detectMs,
          embedMs: 0,
          hint: 'Blink or turn slightly',
        },
      };
    }

    // Extract 128-D aligned facial embedding using ResNet-34
    const tEmbed0 = performance.now();
    const withDescriptor = await faceapi
      .detectSingleFace(canvas, detectorOpts)
      .withFaceLandmarks(true)
      .withFaceDescriptor();
    const embedMs = Number((performance.now() - tEmbed0).toFixed(1));

    if (!withDescriptor?.descriptor) {
      return {
        status: 'LIVENESS_PENDING',
        message: 'Align face straight inside the guide for feature extraction…',
        facesCount: 1,
        box: normBox,
        liveness: {
          captureSource: 'live_camera',
          livenessPassed: false,
          livenessScore,
          spoofRiskScore,
          blinkDetected,
          headMovementScore: Number(headMovementScore.toFixed(3)),
          brightnessScore: Math.round(quality.brightness),
          sharpnessScore: Number(quality.sharpness.toFixed(1)),
          glareRatio: Number(quality.glareRatio.toFixed(3)),
          facesDetected: 1,
          framesAnalyzed: framesCount,
          detectMs,
          embedMs,
          hint: 'Hold face steady',
        },
      };
    }

    return {
      status: 'FACE_VERIFIED_READY',
      message: 'Live face captured — verifying biometric identity…',
      facesCount: 1,
      box: normBox,
      embedding: Array.from(withDescriptor.descriptor),
      liveness: {
        captureSource: 'live_camera',
        livenessPassed: true,
        livenessScore: Math.max(0.62, livenessScore),
        spoofRiskScore,
        blinkDetected,
        headMovementScore: Number(headMovementScore.toFixed(3)),
        brightnessScore: Math.round(quality.brightness),
        sharpnessScore: Number(quality.sharpness.toFixed(1)),
        glareRatio: Number(quality.glareRatio.toFixed(3)),
        facesDetected: 1,
        framesAnalyzed: framesCount,
        detectMs,
        embedMs,
        hint: 'Live verification ready',
      },
    };
  }
}

/**
 * Play crisp audio confirmation tone respecting scanAudioChimeEnabled setting.
 */
export function playFaceAttendanceTone(kind: 'success' | 'error' | 'duplicate', enabled: boolean) {
  if (!enabled || typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);

    if (kind === 'success') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(660, now);
      osc.frequency.setValueAtTime(880, now + 0.08);
      gain.gain.setValueAtTime(0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
      osc.start(now);
      osc.stop(now + 0.25);
    } else if (kind === 'duplicate') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.setValueAtTime(420, now + 0.09);
      gain.gain.setValueAtTime(0.07, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      osc.start(now);
      osc.stop(now + 0.23);
    } else {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(240, now);
      osc.frequency.setValueAtTime(180, now + 0.11);
      gain.gain.setValueAtTime(0.06, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
      osc.start(now);
      osc.stop(now + 0.26);
    }

    setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 350);
  } catch {
    // Ignore audio context autoplay blocks
  }
}
