// The reasoning layer: sends what the camera sees to a vision model on Groq and
// gets back something to say plus an action for the app to carry out.
import { steps, where } from './hazards.js';

const API = 'https://api.groq.com/openai/v1';
const KEY = import.meta.env?.VITE_GROQ_API_KEY;
const VISION_MODEL = 'qwen/qwen3.8-27b';
const SPEECH_MODEL = 'whisper-large-v3-turbo';

// Objects worth asking for by name. Kept short because every call pays for it.
export const FINDABLE = ['person', 'bicycle', 'car', 'motorcycle', 'bus', 'bench', 'dog', 'cat',
  'backpack', 'umbrella', 'handbag', 'suitcase', 'bottle', 'cup', 'chair', 'couch', 'bed',
  'dining table', 'toilet', 'tv', 'laptop', 'remote', 'cell phone', 'sink', 'refrigerator', 'book'];

const SYSTEM = `You are V-Assist, the eyes of a blind person who is walking. The photo is the live view from the phone they hold at chest height, pointing forward. Your reply is read aloud.

Rules for "say":
- At most two short sentences. No markdown.
- Lead with anything dangerous: steps, kerbs, drops, holes, wet or uneven ground, vehicles, low obstacles, glass.
- Explain what things mean for their route, not just what they are: "A chair is blocking the way to the door, pass it on the left."
- Use left, right, ahead and a number of steps. Never say "here", "there" or refer to colours alone.
- Only state what the photo shows. If it is dark, blurred or unclear, say so and ask them to adjust the phone. A photo cannot prove a path is safe: say it "looks clear" for a number of steps, never that it "is clear" or "safe". Never tell them to cross a road; describe the traffic and leave the decision to them.

Choose one "action":
- "find": they want to locate an object from this list, and it should be tracked live: ${FINDABLE.join(', ')}. Put the exact list name in "target".
- "guide": they want continuous walking directions, or want to reach something not in the list (door, stairs, exit). Put the destination in "target", or "" if none.
- "stop": they want to stop finding or guiding.
- "none": anything else, such as a question about the scene or reading text.

Reply only with JSON: {"say": string, "action": "find"|"guide"|"stop"|"none", "target": string}`;

const history = [];
let lastLook = 0;

export class AgentError extends Error {}

async function post(path, body, headers = {}) {
  if (!KEY) throw new AgentError('The Groq key is missing. Add it to the dot E N V file and rebuild.');
  // Not AbortSignal.timeout(): older phones lack it.
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 15000);
  let response;
  try {
    response = await fetch(API + path, {
      method: 'POST',
      headers: { Authorization: `Bearer ${KEY}`, ...headers },
      body,
      signal: abort.signal,
    });
  } catch {
    throw new AgentError('I cannot reach the internet. Obstacle alerts still work.');
  } finally {
    clearTimeout(timer);
  }
  if (response.ok) return response.json();
  const details = await response.text();
  console.error('Groq', response.status, details);
  if (response.status === 429) {
    const wait = waitSeconds(details);
    const error = new AgentError(wait > 120
      ? "Today's free limit is used up. Obstacle alerts still work."
      : `Too many requests. Try again in ${wait} seconds.`);
    error.wait = wait;
    throw error;
  }
  if (response.status === 401) throw new AgentError('The Groq key was rejected.');
  throw new AgentError('Sorry, that did not work. Please try again.');
}

// Browsers hide Groq's retry-after header, so read "try again in 1m17.5s" instead.
export function waitSeconds(details) {
  const [, h, m, s] = details.match(/try again in (?:(\d+)h)?(?:(\d+)m(?!s))?(?:([\d.]+)s)?/) ?? [];
  return Math.ceil((h ?? 0) * 3600 + (m ?? 0) * 60 + Number(s ?? 0)) || 20;
}

export async function transcribe(blob) {
  const form = new FormData();
  form.append('file', blob, blob.type.includes('mp4') ? 'speech.mp4' : 'speech.webm');
  form.append('model', SPEECH_MODEL);
  form.append('language', 'en');
  return (await post('/audio/transcriptions', form)).text.trim();
}

/**
 * The free tier refills enough for one photo every 21 seconds or so. Spacing out
 * automatic guidance leaves room for the person's own questions.
 */
export const canGuideNow = () => Date.now() - lastLook > 22000;

/** Answers a question from the person, waiting out a short rate limit. */
export async function answer(video, question, getItems, onWait) {
  try {
    return await look(video, question, getItems());
  } catch (error) {
    if (!(error.wait <= 25)) throw error;
    onWait(`One moment, about ${error.wait} seconds.`);
    await new Promise((r) => setTimeout(r, error.wait * 1000));
    // Takes a new photo: the person may have moved.
    return look(video, question, getItems());
  }
}

export async function look(video, request, items, { remember = true } = {}) {
  lastLook = Date.now();

  const seen = items.filter((i) => i.sized).slice(0, 8)
    .map((i) => `${i.label} ${where(i)} about ${steps(i.distance)}`).join('; ');
  const text = `${request}\n\n(Distance sensor estimates: ${seen || 'nothing recognised'})`;

  const data = await post('/chat/completions', JSON.stringify({
    model: VISION_MODEL,
    reasoning_effort: 'none',
    temperature: 0.2,
    max_tokens: 200,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: SYSTEM },
      ...history,
      { role: 'user', content: [
        { type: 'text', text },
        { type: 'image_url', image_url: { url: snapshot(video) } },
      ] },
    ],
  }), { 'Content-Type': 'application/json' });

  const reply = data.choices[0].message.content;
  let result;
  try {
    result = JSON.parse(reply);
  } catch {
    throw new AgentError('Sorry, I did not get a clear answer. Please try again.');
  }
  if (remember) {
    history.push({ role: 'user', content: request }, { role: 'assistant', content: reply });
    history.splice(0, Math.max(0, history.length - 6));
  }
  return { say: String(result.say ?? ''), action: result.action, target: String(result.target ?? '') };
}

function snapshot(video) {
  const scale = 640 / Math.max(video.videoWidth, video.videoHeight);
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth * scale;
  canvas.height = video.videoHeight * scale;
  canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.75);
}
