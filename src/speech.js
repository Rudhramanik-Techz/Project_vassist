// Speaks one thing at a time using the phone's free built-in voice.
// A hazard interrupts anything; nothing interrupts a hazard.
import { TextToSpeech } from '@capacitor-community/text-to-speech';

export const PRIORITY = { info: 1, answer: 2, danger: 3 };

let current = null;
let waiting = null;
let muted = false;

/** Returns false if something more important is being said. */
export function say(text, priority = PRIORITY.info) {
  if (muted) return false;
  const item = { text, priority };
  if (current && priority < current.priority) {
    if (priority === PRIORITY.answer) waiting = item;
    return false;
  }
  // An answer cut off by a hazard is repeated once afterwards.
  if (priority === PRIORITY.danger && current?.priority === PRIORITY.answer && !current.repeated) {
    waiting = { ...current, repeated: true };
  }
  play(item);
  return true;
}

export function hush() {
  current = waiting = null;
  return TextToSpeech.stop().catch(() => {});
}

/** Silences all speech, so the microphone does not record it. */
export async function setMuted(value) {
  muted = value;
  if (value) await hush();
}

async function play(item) {
  current = item;
  // An interrupted or failed utterance may never report back, hence the timeout.
  const limit = new Promise((r) => setTimeout(r, 3000 + item.text.length * 110));
  const speech = TextToSpeech.speak({ text: item.text, lang: 'en-US', rate: 1.1 }).catch(() => {});
  await Promise.race([speech, limit]);
  if (current !== item) return;
  current = null;
  if (waiting) {
    const next = waiting;
    waiting = null;
    play(next);
  }
}
