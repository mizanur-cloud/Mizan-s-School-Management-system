import { createWorker, PSM, type Worker } from 'tesseract.js';
import { extractIdCandidatesFromText } from './ocrImageProcessor';

export interface LocalOcrResult {
  rawText: string;
  primaryId: string | null;
  detectedIds: string[];
  multipleIdsDetected: boolean;
  confidence: number; // 0..100
  engine: 'tesseract_local';
}

let workerPromise: Promise<Worker> | null = null;

async function getSharedWorker(): Promise<Worker> {
  if (!workerPromise) {
    workerPromise = (async () => {
      const worker = await createWorker('eng', 1, {
        errorHandler: () => {
          // handled silently in scanner status
        },
      });
      await worker.setParameters({
        tessedit_char_whitelist: '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz- ',
        tessedit_pageseg_mode: PSM.SINGLE_BLOCK,
      });
      return worker;
    })().catch(err => {
      workerPromise = null;
      throw err;
    });
  }
  return workerPromise;
}

export async function terminateLocalOcrWorker(): Promise<void> {
  if (!workerPromise) return;
  try {
    const worker = await workerPromise;
    await worker.terminate();
  } catch {
    // ignore cleanup errors
  } finally {
    workerPromise = null;
  }
}

export async function recognizeStudentIdLocally(
  imageInput: HTMLCanvasElement | string
): Promise<LocalOcrResult> {
  const worker = await getSharedWorker();
  const result = await worker.recognize(imageInput);
  const rawText = (result?.data?.text || '').trim();
  const baseConfidence = Math.round(Number(result?.data?.confidence || 0));

  const parsed = extractIdCandidatesFromText(rawText);

  // If no valid multi-digit ID extracted, confidence for ID match is capped low
  const effectiveConfidence = parsed.primaryId
    ? Math.max(0, Math.min(100, baseConfidence))
    : 0;

  return {
    rawText,
    primaryId: parsed.primaryId,
    detectedIds: parsed.detectedIds,
    multipleIdsDetected: parsed.multipleIdsDetected,
    confidence: effectiveConfidence,
    engine: 'tesseract_local',
  };
}
