// Records one spoken question and stops by itself when the person stops talking.
const MAX_MS = 12000;
const NO_SPEECH_MS = 6000;
const PAUSE_MS = 1400;

/** Returns { stop, done }. `done` resolves to an audio Blob, or null if nothing was said. */
export async function record() {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true },
  });
  const audio = new AudioContext();
  const analyser = audio.createAnalyser();
  audio.createMediaStreamSource(stream).connect(analyser);
  const samples = new Float32Array(analyser.fftSize);

  const recorder = new MediaRecorder(stream);
  const chunks = [];
  recorder.ondataavailable = (e) => chunks.push(e.data);

  const started = performance.now();
  let floor = Infinity, spoke = false, lastLoud = started, byHand = false;
  const timer = setInterval(() => {
    analyser.getFloatTimeDomainData(samples);
    const level = Math.sqrt(samples.reduce((sum, v) => sum + v * v, 0) / samples.length);
    const now = performance.now();
    if (level > 0) floor = Math.min(floor, level);
    if (level > Math.max(0.012, floor * 3)) {
      spoke = true;
      lastLoud = now;
    }
    const finished = spoke ? now - lastLoud > PAUSE_MS : now - started > NO_SPEECH_MS;
    if (finished || now - started > MAX_MS) stop();
  }, 60);

  function stop() {
    if (recorder.state !== 'inactive') recorder.stop();
  }

  const done = new Promise((resolve) => {
    recorder.onstop = () => {
      clearInterval(timer);
      stream.getTracks().forEach((t) => t.stop());
      audio.close();
      resolve(spoke || byHand ? new Blob(chunks, { type: recorder.mimeType }) : null);
    };
  });
  recorder.start();
  return { done, stop: () => { byHand = true; stop(); } };
}
