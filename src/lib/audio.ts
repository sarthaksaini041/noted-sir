/** Sarvam's cloning API does not accept the WebM that browsers record, so every clip becomes a mono WAV first. */
function toWav(samples: Float32Array, rate: number, name: string) {
  const view = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const ascii = (at: number, text: string) => [...text].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  ascii(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  ascii(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, "data");
  view.setUint32(40, samples.length * 2, true);
  samples.forEach((s, i) => view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 0x7fff, true));
  return new File([view.buffer as ArrayBuffer], name, { type: "audio/wav" });
}

/** Decodes any audio the browser can play and cuts it into mono WAV clips of at most `seconds`. */
export async function toClips(blob: Blob, seconds: number, maxClips: number, rate = 16_000) {
  const decoded = await new OfflineAudioContext(1, 1, rate).decodeAudioData(await blob.arrayBuffer());
  const offline = new OfflineAudioContext(1, Math.max(1, Math.ceil(decoded.duration * rate)), rate);
  const source = offline.createBufferSource();
  source.buffer = decoded;
  source.connect(offline.destination);
  source.start();
  const samples = (await offline.startRendering()).getChannelData(0);
  const size = seconds * rate;
  const clips: File[] = [];
  for (let at = 0; at < samples.length && clips.length < maxClips; at += size)
    clips.push(toWav(samples.slice(at, at + size), rate, `clip-${clips.length}.wav`));
  return { clips, duration: decoded.duration, cut: samples.length > size * maxClips };
}

/** `soFar` is everything recorded up to now, so words can appear while you are still talking. */
export type Recording = { soFar: () => Blob; stop: () => Promise<Blob>; cancel: () => void };

/** Records the mic and reports loudness from 0 to 1 on every frame. */
export async function record(
  onLevel: (level: number) => void,
  signal: AbortSignal = new AbortController().signal,
): Promise<Recording> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
  let context: AudioContext | undefined;
  let frame = 0;
  const close = () => {
    cancelAnimationFrame(frame);
    stream.getTracks().forEach((t) => t.stop());
    void context?.close();
    if (!signal.aborted) onLevel(0);
  };

  try {
    // The permission prompt may outlive the component that opened it.
    signal.throwIfAborted();
    const recorder = new MediaRecorder(stream);
    context = new AudioContext();
    const analyser = context.createAnalyser();
    analyser.fftSize = 512;
    context.createMediaStreamSource(stream).connect(analyser);
    const wave = new Float32Array(analyser.fftSize);
    let level = 0;
    const tick = () => {
      analyser.getFloatTimeDomainData(wave);
      const rms = Math.sqrt(wave.reduce((sum, v) => sum + v * v, 0) / wave.length);
      level = Math.min(1, Math.max(rms * 7, level * 0.86));
      onLevel(level);
      frame = requestAnimationFrame(tick);
    };

    const chunks: Blob[] = [];
    const soFar = () => new Blob(chunks, { type: recorder.mimeType });
    recorder.ondataavailable = (e) => chunks.push(e.data);
    recorder.start(500);
    tick();
    const cancel = () => {
      signal.removeEventListener("abort", cancel);
      if (recorder.state !== "inactive") recorder.stop();
      close();
    };
    signal.addEventListener("abort", cancel, { once: true });
    return {
      soFar,
      stop: () =>
        new Promise((resolve, reject) => {
          if (recorder.state === "inactive") {
            cancel();
            reject(new Error("The microphone disconnected. Try again."));
            return;
          }
          recorder.onstop = () => resolve(soFar());
          recorder.onerror = () => reject(new Error("The recording failed. Try again."));
          cancel();
        }),
      cancel,
    };
  } catch (e) {
    close();
    throw e;
  }
}

export const micProblem = (error: unknown) =>
  error instanceof DOMException && error.name === "NotAllowedError"
    ? "The mic is blocked. Allow it in your browser to record."
    : error instanceof DOMException && error.name === "NotFoundError"
      ? "I can’t find a microphone."
      : "The mic didn’t start. Check your microphone and try again.";
