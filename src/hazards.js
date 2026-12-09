// Turns raw YOLO boxes into "what matters to someone walking forward".
// Pure functions and no browser APIs, so it can be unit tested.

const STEP_M = 0.7;
const PATH_HALF_WIDTH_M = 0.45;
// Focal length as a fraction of the frame's long side (typical phone main camera).
const FOCAL = 0.73;

// Approximate real size in metres: [height, width]. Classes not listed are
// never announced as hazards (they can still be searched for).
const SIZES = {
  person: [1.65, 0.5], bicycle: [1.1, 1.2], car: [1.5, 1.8], motorcycle: [1.2, 0.9],
  bus: [3, 2.5], truck: [3, 2.4], train: [3.8, 3], 'fire hydrant': [0.7, 0.3],
  'stop sign': [0.75, 0.75], 'parking meter': [1.2, 0.3], bench: [0.85, 1.4],
  cat: [0.25, 0.3], dog: [0.5, 0.5], horse: [1.6, 1], sheep: [0.8, 0.7], cow: [1.4, 1],
  elephant: [2.8, 2], suitcase: [0.6, 0.45], chair: [0.9, 0.5], couch: [0.85, 1.8],
  'potted plant': [0.7, 0.4], bed: [0.6, 1.5], 'dining table': [0.75, 1.2],
  toilet: [0.75, 0.4], refrigerator: [1.7, 0.7],
};
const VEHICLES = new Set(['bicycle', 'car', 'motorcycle', 'bus', 'truck', 'train']);

const LEVEL = { none: 0, warning: 1, danger: 2 };

/** Adds distance, position and danger level to a detection. */
export function locate(det, frame) {
  const { label, x1, y1, x2, y2 } = det;
  const focal = FOCAL * Math.max(frame.width, frame.height);
  const [realH, realW] = SIZES[label] ?? [0.3, 0.3];

  let distance = (realH * focal) / Math.max(1, y2 - y1);
  const edge = frame.height * 0.02;
  if (y1 < edge || y2 > frame.height - edge) {
    // Cut off by the frame, so its height looks too small and it seems too far.
    distance = Math.min(distance, (realW * focal) / Math.max(1, x2 - x1));
  }

  const toMetres = (x) => ((x - frame.width / 2) * distance) / focal;
  const inPath = toMetres(x1) < PATH_HALF_WIDTH_M && toMetres(x2) > -PATH_HALF_WIDTH_M;
  const centre = (x1 + x2) / 2 / frame.width;
  const position = inPath ? 'ahead' : centre < 0.5 ? 'left' : 'right';

  // `sized` is false when the distance is only a rough guess.
  return { ...det, distance, position, sized: label in SIZES, level: levelOf(label, distance, inPath) };
}

function levelOf(label, distance, inPath) {
  if (!SIZES[label]) return LEVEL.none;
  if (VEHICLES.has(label)) {
    if (distance < (inPath ? 6 : 2.5)) return LEVEL.danger;
    return inPath && distance < 12 ? LEVEL.warning : LEVEL.none;
  }
  if (!inPath) return LEVEL.none;
  if (distance < 1.5) return LEVEL.danger;
  return distance < 3.5 ? LEVEL.warning : LEVEL.none;
}

export function steps(distance) {
  const n = Math.max(1, Math.round(distance / STEP_M));
  return n === 1 ? '1 step' : `${n} steps`;
}

export function where(item) {
  return item.position === 'ahead' ? 'ahead' : `on your ${item.position}`;
}

const capital = (s) => s[0].toUpperCase() + s.slice(1);

export function hazardText(h) {
  if (h.level === LEVEL.danger) return `Stop. ${capital(h.label)} ${where(h)}, ${steps(h.distance)}.`;
  return `${capital(h.label)} in your path, ${steps(h.distance)}.`;
}

/**
 * Decides when to speak. A hazard must appear in two frames in a row (filters
 * flicker). It is repeated if it gets more dangerous, if a cooldown passes, or if
 * it left the view for a second and a new one appeared.
 */
export class HazardMonitor {
  #streak = new Map();
  #spoken = new Map();

  update(items, now) {
    const worst = new Map();
    for (const item of items) {
      if (item.level === LEVEL.none) continue;
      const other = worst.get(item.label);
      if (!other || moreUrgent(item, other) < 0) worst.set(item.label, item);
    }

    const streak = new Map();
    for (const label of worst.keys()) streak.set(label, (this.#streak.get(label) ?? 0) + 1);
    this.#streak = streak;

    for (const [label, last] of this.#spoken) {
      if (worst.has(label)) last.seen = now;
      else if (now - last.seen > 1000) this.#spoken.delete(label);
    }

    const due = [...worst.values()].filter((h) => {
      if (streak.get(h.label) < 2) return false;
      const last = this.#spoken.get(h.label);
      if (!last || h.level > last.level) return true;
      return now - last.time > (h.level === LEVEL.danger ? 4000 : 8000);
    });
    const hazard = due.sort(moreUrgent)[0];
    if (!hazard) return null;
    this.#spoken.set(hazard.label, { level: hazard.level, time: now, seen: now });
    return { ...hazard, danger: hazard.level === LEVEL.danger, text: hazardText(hazard) };
  }
}

const moreUrgent = (a, b) => b.level - a.level || a.distance - b.distance;
