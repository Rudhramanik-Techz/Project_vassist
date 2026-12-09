// On-device object detection. Works with no internet connection.
// The model itself runs in DetectorPlugin.java.
import { registerPlugin } from '@capacitor/core';
import { LABELS } from './labels.js';

const WIDTH = 320, HEIGHT = 416; // fixed input size of the exported model
const MIN_CONFIDENCE = 0.4;

const Detector = registerPlugin('Detector');
const canvas = document.createElement('canvas');
canvas.width = WIDTH;
canvas.height = HEIGHT;
const ctx = canvas.getContext('2d', { willReadFrequently: true });

export const loadDetector = () => Detector.prepare();

/** Detects objects in the current video frame. Call one at a time. */
export async function detect(video) {
  const width = video.videoWidth, height = video.videoHeight;
  const scale = Math.min(WIDTH / width, HEIGHT / height);
  const dx = (WIDTH - width * scale) / 2, dy = (HEIGHT - height * scale) / 2;
  ctx.fillStyle = 'rgb(114,114,114)';
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  ctx.drawImage(video, dx, dy, width * scale, height * scale);

  const image = canvas.toDataURL('image/jpeg', 0.9).split(',')[1];
  const { rows } = await Detector.detect({ image, minConfidence: MIN_CONFIDENCE });
  const clampX = (x) => Math.min(width, Math.max(0, (x - dx) / scale));
  const clampY = (y) => Math.min(height, Math.max(0, (y - dy) / scale));
  return {
    frame: { width, height },
    boxes: rows.map(([x1, y1, x2, y2, score, label]) => ({
      x1: clampX(x1), y1: clampY(y1), x2: clampX(x2), y2: clampY(y2), score, label: LABELS[label],
    })),
  };
}
