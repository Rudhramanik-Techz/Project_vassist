import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { loadDetector, detect } from './detector.js';
import { HazardMonitor, locate, steps, where } from './hazards.js';
import { say, setMuted, hush, PRIORITY } from './speech.js';
import { record } from './recorder.js';
import { AgentError, FINDABLE, answer, canGuideNow, look, transcribe } from './agent.js';

const GUIDE_EVERY_MS = 30000;
const $ = (id) => document.getElementById(id);
const video = $('video'), overlay = $('overlay');
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

const monitor = new HazardMonitor();
let items = [];            // what the detector sees right now
let alertsOn = true;
let finding = null;        // { label, lastSaid, time }
let guiding = null;        // { destination, last, blocked }
let recording = null;
let busy = false;

function tell(text, priority = PRIORITY.info) {
  if (say(text, priority)) $('caption').textContent = text;
}

// ---------- Camera ----------

async function startCamera() {
  stopCamera();
  video.srcObject = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: 'environment', width: { ideal: 640 }, height: { ideal: 480 } },
  });
  await video.play();
}

function stopCamera() {
  video.srcObject?.getTracks().forEach((t) => t.stop());
  video.srcObject = null;
}

// ---------- Live hazard detection (on the phone, offline) ----------

async function watch() {
  const times = [];
  let failures = 0, lastFrame = -1, frameSeenAt = performance.now();
  for (;;) {
    await pause(40);
    if (document.hidden) {
      frameSeenAt = performance.now();
      continue;
    }
    const started = performance.now();
    if (video.currentTime === lastFrame || !video.videoWidth) {
      // A frozen camera must never look like a clear path.
      if (started - frameSeenAt > 4000) {
        frameSeenAt = started;
        items = [];
        tell('The camera stopped. Please wait.', PRIORITY.danger);
        await startCamera().catch(() => {});
      }
      continue;
    }
    lastFrame = video.currentTime;
    frameSeenAt = started;

    try {
      const { boxes, frame } = await detect(video);
      items = boxes.map((b) => locate(b, frame));
      failures = 0;
      times.push(performance.now() - started);
      if (times.length > 30) times.shift();
      draw(frame, times);
      react();
    } catch (error) {
      console.error(error);
      items = [];
      if (++failures % 20 === 1) tell('Obstacle alerts are not working.', PRIORITY.danger);
      await pause(500);
    }
  }
}

function react() {
  const now = Date.now();
  const hazard = monitor.update(items, now);
  if (hazard && guiding) guiding.blocked = true;
  // Dangers always vibrate, even with the voice off or the microphone open.
  if (hazard?.danger) Haptics.vibrate({ duration: 500 });
  if (hazard && alertsOn) {
    if (!hazard.danger) Haptics.impact({ style: ImpactStyle.Medium });
    tell(hazard.text, hazard.danger ? PRIORITY.danger : PRIORITY.info);
  }
  if (finding) track(now);
}

function track(now) {
  const target = items.filter((i) => i.label === finding.label)
    .sort((a, b) => a.distance - b.distance)[0];
  if (!target) return;
  if (target.sized && target.position === 'ahead' && target.distance < 0.9) {
    tell(`The ${target.label} is right in front of you.`, PRIORITY.answer);
    Haptics.vibrate({ duration: 200 });
    finding = null;
    return;
  }
  const text = `${target.label} ${where(target)}${target.sized ? `, ${steps(target.distance)}` : ''}.`;
  const elapsed = now - finding.time;
  if (elapsed > 6000 || (elapsed > 2500 && text !== finding.lastSaid)) {
    finding.time = now;
    finding.lastSaid = text;
    tell(text);
  }
}

function draw(frame, times) {
  overlay.width = frame.width;
  overlay.height = frame.height;
  const ctx = overlay.getContext('2d');
  ctx.lineWidth = frame.width / 120;
  ctx.font = `600 ${frame.width / 24}px system-ui`;
  for (const i of items) {
    ctx.strokeStyle = ctx.fillStyle = ['#fff', '#ffd60a', '#ff5a4f'][i.level];
    ctx.strokeRect(i.x1, i.y1, i.x2 - i.x1, i.y2 - i.y1);
    const distance = i.sized ? ` ${i.distance.toFixed(1)} m` : '';
    ctx.fillText(i.label + distance, i.x1 + 6, Math.max(i.y1 + frame.width / 20, 24));
  }
  const average = times.reduce((a, b) => a + b, 0) / times.length;
  $('latency').textContent = `Detection ${Math.round(average)} ms`;
}

// ---------- Agent (vision model on Groq) ----------

async function withAgent(task) {
  if (busy) return;
  busy = true;
  $('ask').disabled = true;
  $('ask').textContent = 'Thinking';
  try {
    await task();
  } catch (error) {
    console.error(error);
    tell(error instanceof AgentError ? error.message : 'Something went wrong. Please try again.', PRIORITY.answer);
  } finally {
    busy = false;
    $('ask').disabled = false;
    $('ask').textContent = 'Ask';
  }
}

const wait = (text) => tell(text, PRIORITY.answer);

function act({ say: text, action, target }) {
  if (action === 'find' && FINDABLE.includes(target)) {
    setGuiding(null);
    finding = { label: target, lastSaid: '', time: Date.now() };
  } else if (action === 'guide' || action === 'find') {
    finding = null;
    setGuiding(target);
  } else if (action === 'stop') {
    finding = null;
    setGuiding(null);
  }
  tell(text, PRIORITY.answer);
}

/** destination: a place, '' for "just keep me on a clear path", or null to stop. */
function setGuiding(destination) {
  guiding = destination === null ? null : { destination, last: Date.now(), blocked: false };
  $('guide').setAttribute('aria-pressed', String(guiding !== null));
}

async function guideTick() {
  if (!guiding || busy || recording || document.hidden || !video.videoWidth) return;
  const due = guiding.blocked || Date.now() - guiding.last > GUIDE_EVERY_MS;
  if (!due || !canGuideNow()) return;
  await guideOnce();
}

async function guideOnce() {
  const session = guiding;
  session.last = Date.now();
  session.blocked = false;
  const goal = session.destination ? `I am walking to: ${session.destination}.` : 'I am walking forward.';
  try {
    const reply = await look(video, `${goal} Give my next walking instruction: where the free space is, how many steps, and how to get round anything in the way. Use action "stop" only if I have arrived, otherwise "none".`, items, { remember: false });
    if (guiding !== session) return;
    tell(reply.say);
    if (reply.action === 'stop') setGuiding(null);
  } catch (error) {
    if (guiding === session) tell(error instanceof AgentError ? error.message : 'Guidance failed. I will try again.');
  }
}

// ---------- Buttons ----------

$('ask').onclick = async () => {
  if (recording) return recording.stop();
  if (busy) return;
  busy = true; // blocks a second tap while the microphone opens
  try {
    await setMuted(true);
    recording = await record();
  } catch (error) {
    console.error(error);
    await setMuted(false);
    tell('I need the microphone. Please allow it in settings.', PRIORITY.answer);
    return;
  } finally {
    busy = false;
  }
  Haptics.impact({ style: ImpactStyle.Heavy });
  $('ask').classList.add('listening');
  $('ask').textContent = 'Listening';
  const audio = await recording.done;
  recording = null;
  $('ask').classList.remove('listening');
  $('ask').textContent = 'Ask';
  await setMuted(false);
  Haptics.impact({ style: ImpactStyle.Light });

  if (!audio) return tell('I did not hear anything.', PRIORITY.answer);
  await withAgent(async () => {
    const question = await transcribe(audio);
    if (!question) return tell('I did not catch that.', PRIORITY.answer);
    $('caption').textContent = question;
    act(await answer(video, question, () => items, wait));
  });
};

$('describe').onclick = () => withAgent(async () => {
  tell('Looking.', PRIORITY.answer);
  const reply = await answer(video, 'Describe what is in front of me and whether I can walk forward.', () => items, wait);
  act({ ...reply, action: 'none' });
});

$('guide').onclick = () => {
  if (guiding) {
    setGuiding(null);
    hush();
    tell('Guidance off.', PRIORITY.answer);
  } else {
    finding = null;
    setGuiding('');
    tell('Guidance on.', PRIORITY.answer);
    guideOnce();
  }
};

$('alerts').onclick = () => {
  alertsOn = !alertsOn;
  $('alerts').setAttribute('aria-pressed', String(alertsOn));
  $('alerts').textContent = alertsOn ? 'Alerts on' : 'Alerts off';
  tell(alertsOn ? 'Voice alerts on.' : 'Voice alerts off. Dangers will still vibrate.', PRIORITY.answer);
};

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    recording?.stop();
    stopCamera();
    hush();
  } else {
    startCamera().catch(() => tell('The camera did not restart.', PRIORITY.danger));
  }
});

// ---------- Start ----------

try {
  tell('Starting V-Assist.');
  await startCamera();
  await loadDetector();
  tell('V-Assist is ready. Tap the bottom of the screen to ask a question.', PRIORITY.answer);
  setInterval(guideTick, 1000);
  watch();
} catch (error) {
  console.error(error);
  tell(error.name === 'NotAllowedError'
    ? 'V-Assist needs the camera. Please allow it in settings, then open the app again.'
    : 'V-Assist could not start. Please close it and open it again.', PRIORITY.danger);
}
