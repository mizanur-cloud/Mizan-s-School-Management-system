export interface RoiBoxRatio {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const DEFAULT_OCR_ROI_RATIO: RoiBoxRatio = {
  x: 0.14,
  y: 0.24,
  w: 0.72,
  h: 0.46,
};

export interface ImageQualityMetrics {
  meanLuminance: number;
  contrastSpan: number;
  sharpnessScore: number;
  brightPaperRatio: number;
  paperDetected: boolean;
  isLowLight: boolean;
  isBlurry: boolean;
}

export interface PreprocessedOcrFrame {
  /** Crisp grayscale + contrast-stretched + denoised + sharpened image for Vision OCR */
  enhancedDataUrl: string;
  /** Adaptive thresholded binary black-on-white canvas for local Tesseract OCR */
  binaryCanvas: HTMLCanvasElement;
  /** Preview data URL for optional operator inspection */
  binaryDataUrl: string;
  quality: ImageQualityMetrics;
  width: number;
  height: number;
}

export interface ParsedIdExtraction {
  primaryId: string | null;
  detectedIds: string[];
  multipleIdsDetected: boolean;
}

const BANGLA_DIGITS: Record<string, string> = {
  '০': '0',
  '১': '1',
  '২': '2',
  '৩': '3',
  '৪': '4',
  '৫': '5',
  '৬': '6',
  '৭': '7',
  '৮': '8',
  '৯': '9',
};

export function normalizeBanglaDigits(text: string): string {
  return text.replace(/[০-৯]/g, ch => BANGLA_DIGITS[ch] ?? ch);
}

export function normalizeStudentIdString(raw: string): string {
  return normalizeBanglaDigits(raw || '')
    .trim()
    .toUpperCase()
    .replace(/^(STUDENT\s*ID|STD\s*ID|ID\s*NO|ROLL\s*NO|ID|NO|ROLL)\s*[:#.-]?\s*/i, '')
    .replace(/[\s_.,:;'"`~!?()[\]{}<>|\\/*+]+/g, '')
    .replace(/^-+|-+$/g, '');
}

/**
 * Extracts plausible numeric or prefixed-alphanumeric Student IDs from OCR text.
 * Flags `multipleIdsDetected: true` when 2+ distinct multi-digit IDs are present in frame.
 */
export function extractIdCandidatesFromText(rawText: string): ParsedIdExtraction {
  const normalizedInput = normalizeBanglaDigits(rawText || '').toUpperCase();
  // Match groups like 2026001, 1045, STU-102, 26-0045, allowing inner single spaces inside hand-spaced digits on same line
  const lines = normalizedInput
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean);

  const candidateSet = new Set<string>();

  for (const line of lines) {
    // Strip common prefixes first
    const cleanedLine = line.replace(/^(STUDENT\s*ID|STD\s*ID|ID\s*NO|ID|ROLL)\s*[:#.-]?\s*/i, '');
    // Match explicit token clusters (digits or alphanumeric IDs with digits)
    const tokenMatches = cleanedLine.match(/\b(?:[A-Z]{1,5}-?)?\d(?:[\s-]?\d){2,11}\b/g) || [];
    for (const m of tokenMatches) {
      const compact = normalizeStudentIdString(m);
      // Require at least 3 digits to avoid stray noise like "1" or page numbers
      const digitCount = (compact.match(/\d/g) || []).length;
      if (digitCount >= 3 && compact.length <= 20) {
        candidateSet.add(compact);
      }
    }

    // Fallback: if whole line is purely spaced digits e.g. "2 0 2 6 0 1 4"
    const lineCompact = normalizeStudentIdString(cleanedLine);
    if (/^(?:[A-Z]{1,4}-?)?\d{3,12}$/.test(lineCompact)) {
      candidateSet.add(lineCompact);
    }
  }

  const detectedIds = Array.from(candidateSet);
  // If multiple distinct digit-bearing tokens exist on separate positions/lines, block ambiguous save!
  return {
    primaryId: detectedIds.length === 1 ? detectedIds[0] : detectedIds[0] || null,
    detectedIds,
    multipleIdsDetected: detectedIds.length > 1,
  };
}

function quickSort9(arr: Uint8Array): number {
  // 9-element insertion sort for 3x3 median denoising
  for (let i = 1; i < 9; i++) {
    const key = arr[i];
    let j = i - 1;
    while (j >= 0 && arr[j] > key) {
      arr[j + 1] = arr[j];
      j--;
    }
    arr[j + 1] = key;
  }
  return arr[4];
}

/**
 * Estimates dominant skew angle via variance of horizontal ink projections (-8 deg to +8 deg)
 * and rotates the grayscale buffer cleanly when slant exceeds 1.2 degrees.
 */
function deskewGrayscaleBuffer(
  gray: Uint8Array,
  w: number,
  h: number
): Uint8Array {
  // Downsample 2x for fast angle search
  const dw = Math.max(16, Math.floor(w / 2));
  const dh = Math.max(16, Math.floor(h / 2));
  const small = new Uint8Array(dw * dh);
  let sum = 0;
  for (let y = 0; y < dh; y++) {
    const sy = y * 2;
    for (let x = 0; x < dw; x++) {
      const val = gray[sy * w + x * 2];
      small[y * dw + x] = val;
      sum += val;
    }
  }
  const threshold = (sum / (dw * dh)) * 0.85;
  const cx = dw / 2;
  const cy = dh / 2;

  let bestAngle = 0;
  let bestScore = -1;

  for (let deg = -7; deg <= 7; deg += 1.4) {
    const rad = (deg * Math.PI) / 180;
    const sinA = Math.sin(rad);
    const cosA = Math.cos(rad);
    const rowProj = new Float32Array(dh);

    for (let y = 0; y < dh; y++) {
      const dy = y - cy;
      for (let x = 0; x < dw; x++) {
        if (small[y * dw + x] >= threshold) continue;
        const ry = Math.round(-(x - cx) * sinA + dy * cosA + cy);
        if (ry >= 0 && ry < dh) {
          rowProj[ry] += 1;
        }
      }
    }

    let varianceScore = 0;
    for (let r = 0; r < dh; r++) {
      varianceScore += rowProj[r] * rowProj[r];
    }
    if (varianceScore > bestScore) {
      bestScore = varianceScore;
      bestAngle = deg;
    }
  }

  if (Math.abs(bestAngle) < 1.3) {
    return gray;
  }

  const out = new Uint8Array(w * h);
  const rad = (bestAngle * Math.PI) / 180;
  const sinA = Math.sin(rad);
  const cosA = Math.cos(rad);
  const midX = w / 2;
  const midY = h / 2;

  for (let y = 0; y < h; y++) {
    const dy = y - midY;
    for (let x = 0; x < w; x++) {
      const dx = x - midX;
      const sx = Math.round(dx * cosA + dy * sinA + midX);
      const sy = Math.round(-dx * sinA + dy * cosA + midY);
      if (sx >= 0 && sx < w && sy >= 0 && sy < h) {
        out[y * w + x] = gray[sy * w + sx];
      } else {
        out[y * w + x] = 245;
      }
    }
  }
  return out;
}

/**
 * Crops the rectangular scanning guide, evaluates lighting/blur/paper presence,
 * and applies deskew, contrast stretch, 3x3 median denoise, unsharp sharpening,
 * and Sauvola/local adaptive binarization.
 */
export function preprocessSourceFrameForOcr(
  source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement,
  roiRatio: RoiBoxRatio = DEFAULT_OCR_ROI_RATIO,
  useFullFrameForImage = false
): PreprocessedOcrFrame | null {
  const srcW =
    source instanceof HTMLVideoElement
      ? source.videoWidth
      : source instanceof HTMLImageElement
      ? source.naturalWidth || source.width
      : source.width;
  const srcH =
    source instanceof HTMLVideoElement
      ? source.videoHeight
      : source instanceof HTMLImageElement
      ? source.naturalHeight || source.height
      : source.height;

  if (!srcW || !srcH) return null;

  const cropX = useFullFrameForImage ? 0 : Math.max(0, Math.round(srcW * roiRatio.x));
  const cropY = useFullFrameForImage ? 0 : Math.max(0, Math.round(srcH * roiRatio.y));
  const cropW = useFullFrameForImage ? srcW : Math.max(32, Math.round(srcW * roiRatio.w));
  const cropH = useFullFrameForImage ? srcH : Math.max(32, Math.round(srcH * roiRatio.h));

  // Normalize working resolution for crisp OCR without slowing mobile devices
  const maxWidth = 680;
  const scale = cropW > maxWidth ? maxWidth / cropW : cropW < 360 ? Math.min(2, 480 / cropW) : 1;
  const targetW = Math.max(64, Math.round(cropW * scale));
  const targetH = Math.max(48, Math.round(cropH * scale));

  const workCanvas = document.createElement('canvas');
  workCanvas.width = targetW;
  workCanvas.height = targetH;
  const ctx = workCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  ctx.drawImage(source, cropX, cropY, cropW, cropH, 0, 0, targetW, targetH);
  const rawImage = ctx.getImageData(0, 0, targetW, targetH);
  const data = rawImage.data;
  const totalPixels = targetW * targetH;

  // 1. Grayscale conversion + bright-paper ratio + histogram
  const gray = new Uint8Array(totalPixels);
  const hist = new Uint32Array(256);
  let lumSum = 0;
  let brightWhiteCount = 0;

  for (let i = 0; i < totalPixels; i++) {
    const idx = i * 4;
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];
    const l = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    gray[i] = l;
    hist[l]++;
    lumSum += l;

    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    if (l >= 128 && maxC - minC <= 46) {
      brightWhiteCount++;
    }
  }

  const meanLuminance = lumSum / totalPixels;
  const brightPaperRatio = brightWhiteCount / totalPixels;

  // Find 2nd and 98th percentile luminance for contrast span
  const lowTarget = totalPixels * 0.02;
  const highTarget = totalPixels * 0.98;
  let accum = 0;
  let p2 = 0;
  let p98 = 255;
  let foundLow = false;
  for (let v = 0; v < 256; v++) {
    accum += hist[v];
    if (!foundLow && accum >= lowTarget) {
      p2 = v;
      foundLow = true;
    }
    if (accum >= highTarget) {
      p98 = v;
      break;
    }
  }
  const contrastSpan = Math.max(1, p98 - p2);

  // 2. Laplacian variance for blur / sharpness estimation
  let lapSum = 0;
  let lapSqSum = 0;
  let lapSamples = 0;
  for (let y = 1; y < targetH - 1; y += 2) {
    for (let x = 1; x < targetW - 1; x += 2) {
      const i = y * targetW + x;
      const lap =
        gray[i - targetW] +
        gray[i + targetW] +
        gray[i - 1] +
        gray[i + 1] -
        4 * gray[i];
      lapSum += lap;
      lapSqSum += lap * lap;
      lapSamples++;
    }
  }
  const lapMean = lapSamples > 0 ? lapSum / lapSamples : 0;
  const sharpnessScore =
    lapSamples > 0 ? Math.max(0, lapSqSum / lapSamples - lapMean * lapMean) : 0;

  // 3. Contrast stretch onto stretched buffer
  const stretched = new Uint8Array(totalPixels);
  for (let i = 0; i < totalPixels; i++) {
    const val = ((gray[i] - p2) * 255) / contrastSpan;
    stretched[i] = val < 0 ? 0 : val > 255 ? 255 : Math.round(val);
  }

  // 4. Deskew minor paper tilt
  const deskewed = deskewGrayscaleBuffer(stretched, targetW, targetH);

  // 5. 3x3 median noise reduction
  const denoised = new Uint8Array(deskewed);
  const win = new Uint8Array(9);
  for (let y = 1; y < targetH - 1; y++) {
    const rowOff = y * targetW;
    for (let x = 1; x < targetW - 1; x++) {
      const i = rowOff + x;
      win[0] = deskewed[i - targetW - 1];
      win[1] = deskewed[i - targetW];
      win[2] = deskewed[i - targetW + 1];
      win[3] = deskewed[i - 1];
      win[4] = deskewed[i];
      win[5] = deskewed[i + 1];
      win[6] = deskewed[i + targetW - 1];
      win[7] = deskewed[i + targetW];
      win[8] = deskewed[i + targetW + 1];
      denoised[i] = quickSort9(win);
    }
  }

  // 6. Unsharp / edge-crisping sharpen pass (natural grayscale output)
  const sharpened = new Uint8Array(denoised);
  for (let y = 1; y < targetH - 1; y++) {
    const rowOff = y * targetW;
    for (let x = 1; x < targetW - 1; x++) {
      const i = rowOff + x;
      const sharp =
        5 * denoised[i] -
        denoised[i - 1] -
        denoised[i + 1] -
        denoised[i - targetW] -
        denoised[i + targetW];
      const blended = Math.round(denoised[i] * 0.45 + sharp * 0.55);
      sharpened[i] = blended < 0 ? 0 : blended > 255 ? 255 : blended;
    }
  }

  // Write enhanced grayscale image back to workCanvas
  const enhancedImage = ctx.createImageData(targetW, targetH);
  for (let i = 0; i < totalPixels; i++) {
    const v = sharpened[i];
    const p = i * 4;
    enhancedImage.data[p] = v;
    enhancedImage.data[p + 1] = v;
    enhancedImage.data[p + 2] = v;
    enhancedImage.data[p + 3] = 255;
  }
  ctx.putImageData(enhancedImage, 0, 0);
  const enhancedDataUrl = workCanvas.toDataURL('image/jpeg', 0.88);

  // 7. Adaptive local mean thresholding (integral image) -> binaryCanvas for Tesseract
  const integral = new Float64Array((targetW + 1) * (targetH + 1));
  const stride = targetW + 1;
  for (let y = 1; y <= targetH; y++) {
    let rowRunning = 0;
    for (let x = 1; x <= targetW; x++) {
      rowRunning += sharpened[(y - 1) * targetW + (x - 1)];
      integral[y * stride + x] = integral[(y - 1) * stride + x] + rowRunning;
    }
  }

  const binaryCanvas = document.createElement('canvas');
  binaryCanvas.width = targetW;
  binaryCanvas.height = targetH;
  const binCtx = binaryCanvas.getContext('2d', { willReadFrequently: true });
  if (!binCtx) return null;
  const binImg = binCtx.createImageData(targetW, targetH);

  const halfWin = Math.max(9, Math.round(Math.min(targetW, targetH) * 0.055));
  const biasOffset = 14;
  let darkInkPixels = 0;

  for (let y = 0; y < targetH; y++) {
    const y0 = Math.max(0, y - halfWin);
    const y1 = Math.min(targetH - 1, y + halfWin);
    for (let x = 0; x < targetW; x++) {
      const x0 = Math.max(0, x - halfWin);
      const x1 = Math.min(targetW - 1, x + halfWin);
      const area = (x1 - x0 + 1) * (y1 - y0 + 1);
      const sumRegion =
        integral[(y1 + 1) * stride + (x1 + 1)] -
        integral[y0 * stride + (x1 + 1)] -
        integral[(y1 + 1) * stride + x0] +
        integral[y0 * stride + x0];
      const localMean = sumRegion / area;
      const val = sharpened[y * targetW + x];
      const isInk = val < localMean - biasOffset && val < 195;
      if (isInk) darkInkPixels++;
      const outVal = isInk ? 0 : 255;
      const p = (y * targetW + x) * 4;
      binImg.data[p] = outVal;
      binImg.data[p + 1] = outVal;
      binImg.data[p + 2] = outVal;
      binImg.data[p + 3] = 255;
    }
  }
  binCtx.putImageData(binImg, 0, 0);
  const binaryDataUrl = binaryCanvas.toDataURL('image/png');

  const inkRatio = darkInkPixels / totalPixels;
  const paperDetected =
    useFullFrameForImage ||
    (brightPaperRatio >= 0.18 && contrastSpan >= 35) ||
    (brightPaperRatio >= 0.12 && inkRatio >= 0.008 && inkRatio <= 0.42);
  const isLowLight = meanLuminance < 52 || contrastSpan < 26;
  const isBlurry = paperDetected && !isLowLight && sharpnessScore < 32;

  return {
    enhancedDataUrl,
    binaryCanvas,
    binaryDataUrl,
    quality: {
      meanLuminance: Math.round(meanLuminance),
      contrastSpan: Math.round(contrastSpan),
      sharpnessScore: Math.round(sharpnessScore),
      brightPaperRatio: Number(brightPaperRatio.toFixed(3)),
      paperDetected,
      isLowLight,
      isBlurry,
    },
    width: targetW,
    height: targetH,
  };
}
