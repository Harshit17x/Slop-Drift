import { synthWaves, cycleHz } from '../audio/engineSynth.js';

export const FPS = 24;
const RATE = 48000;
const text = value => new TextEncoder().encode(value);
const bytes = (...v) => new Uint8Array(v);
function number(n) {
  const result = [];
  do {
    result.unshift(n & 255);
    n = Math.floor(n / 256);
  } while (n > 0);
  return new Uint8Array(result);
}
function float(n) {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, n);
  return new Uint8Array(view.buffer);
}

// All elements are bounded by the 12 second capture. Write known lengths,
// millisecond block offsets and a single cluster (the signed limit is 32 s).
function element(id, ...parts) {
  const data = new Blob(parts);
  const len = data.size;
  if (len >= 0x0fffffff) throw new RangeError('Clip too large');
  const size = len < 127 ? bytes(128 + len) : number(0x10000000 + len);
  return new Blob([number(id), size, data]);
}
const uint = (id, value) => element(id, number(value));

export function webm(width, height, frames, video, audio) {
  if (!video.length || video.length !== frames || !video[0].key) throw new Error('Incomplete clip');
  const header = element(0x1a45dfa3, uint(0x4286, 1), uint(0x42f7, 1), uint(0x42f2, 4),
    uint(0x42f3, 8), element(0x4282, text('webm')), uint(0x4287, 4), uint(0x4285, 2));
  const app = text('Slop Drift');
  const info = element(0x1549a966, uint(0x2ad7b1, 1000000), element(0x4d80, app),
    element(0x5741, app), element(0x4489, float(frames * 1000 / FPS)));
  const tracks = [element(0xae, uint(0xd7, 1), uint(0x73c5, 1), uint(0x83, 1),
    element(0x86, text('V_VP8')), uint(0x23e383, Math.round(1e9 / FPS)),
    element(0xe0, uint(0xb0, width), uint(0xba, height)))];
  if (audio.length) {
    const skip = Math.max(0, Math.round(-audio[0].timestamp * RATE / 1e6));
    tracks.push(element(0xae, uint(0xd7, 2), uint(0x73c5, 2), uint(0x83, 2),
      element(0x86, text('A_OPUS')), element(0x63a2, text('OpusHead'),
        bytes(1, 1, skip, skip >> 8, 128, 187, 0, 0, 0, 0, 0)),
      uint(0x56aa, Math.round(skip * 1e9 / RATE)), uint(0x56bb, 80000000),
      element(0xe1, element(0xb5, float(RATE)), uint(0x9f, 1))));
  }
  const chunks = video.concat(audio).sort((a, b) => a.timestamp - b.timestamp);
  const blocks = chunks.map(c => {
    const ms = Math.round((c.timestamp - (c.track === 2 ? audio[0].timestamp : 0)) / 1000);
    return element(0xa3, bytes(128 + c.track, ms >> 8, ms, c.key ? 128 : 0), c.data);
  });
  const segment = element(0x18538067, info, element(0x1654ae6b, ...tracks),
    element(0x1f43b675, uint(0xe7, 0), ...blocks));
  return new File([header, segment], 'slop-drift.webm', { type: 'video/webm' });
}

function collect(list, track) {
  return chunk => {
    const data = new Uint8Array(chunk.byteLength);
    chunk.copyTo(data);
    list.push({ track, data, key: chunk.type === 'key', timestamp: chunk.timestamp });
  };
}

// Ghosts store motion, not an audio track. Render the game's own per-car exhaust
// oscillator from replay speed, without opening a device or recording a microphone.
async function engineTrack(rec) {
  const { sound, speeds } = rec;
  if (!sound?.volume || !globalThis.AudioEncoder || !globalThis.OfflineAudioContext) return [];
  const config = { codec: 'opus', sampleRate: RATE, numberOfChannels: 1, bitrate: 64000 };
  if (!(await AudioEncoder.isConfigSupported(config)).supported || rec.cancelled) return [];
  const length = speeds.length * RATE / FPS;
  const ctx = new OfflineAudioContext(1, length, RATE);
  const wave = synthWaves(sound.synth || {}).low;
  const engine = ctx.createOscillator(), gain = ctx.createGain();
  engine.setPeriodicWave(ctx.createPeriodicWave(wave.real, wave.imag));
  engine.connect(gain).connect(ctx.destination);
  gain.gain.setValueAtTime(0, 0);
  let gear = 1;
  speeds.forEach((v,i) => {
    const t = i / FPS, speed = Math.min(95, v);
    if (speed > 12 * gear + 3 && gear < 6) gear++;
    if (speed < 12 * (gear - 1) - 1 && gear > 1) gear--;
    const rpm = Math.min(7400, 950 + 480 * speed / gear);
    engine.frequency.linearRampToValueAtTime(cycleHz(rpm), t);
    gain.gain.linearRampToValueAtTime((.13 + rpm / 34000) * sound.volume, t + .008);
  });
  gain.gain.linearRampToValueAtTime(0, length / RATE);
  engine.start();
  const samples = (await ctx.startRendering()).getChannelData(0);
  if (rec.cancelled) return [];
  const audio = [];
  const enc = new AudioEncoder({ output: collect(audio, 2), error: () => {} });
  try {
    enc.configure(config);
    for (let i = 0; i < samples.length; i += 960) {
      const data = samples.subarray(i, i + 960);
      const block = new AudioData({ format: 'f32', sampleRate: RATE, numberOfFrames: data.length,
        numberOfChannels: 1, timestamp: Math.round(i * 1e6 / RATE), data });
      try { enc.encode(block); } finally { block.close(); }
    }
    await enc.flush();
    return audio;
  } finally { if (enc.state !== 'closed') enc.close(); }
}

export function recording(canvas, sound, onError) {
  const video = [], speeds = [];
  const encoder = new VideoEncoder({ output: collect(video, 1), error: onError });
  try {
    encoder.configure({ codec: 'vp8', width: canvas.width, height: canvas.height,
      framerate: FPS, bitrate: 3600000, latencyMode: 'quality' });
  } catch (error) { encoder.close(); throw error; }
  return {
    encoder, speeds, sound, state: 'recording',
    add(speed) {
      const index = speeds.length;
      // Read back before enqueueing. This bounds the lifetime of GPU-backed
      // surfaces on software WebGL and mobile browsers with small frame pools.
      const { width, height } = canvas;
      const pixels = canvas.getContext('2d').getImageData(0, 0, width, height);
      const frame = new VideoFrame(pixels.data, { format: 'RGBA', codedWidth: width,
        codedHeight: height, timestamp: Math.round(index * 1e6 / FPS) });
      try { encoder.encode(frame, { keyFrame: index % (FPS * 2) === 0 }); }
      finally { frame.close(); }
      speeds.push(speed || 0);
      if (speeds.length % 12 === 0) {
        this.draining = true;
        encoder.flush().then(() => { this.draining = false; }, onError);
      }
    },
    close() {
      this.cancelled = true;
      if (encoder.state !== 'closed') encoder.close();
    },
    async finish() {
      this.state = 'saving';
      await encoder.flush();
      const audio = await engineTrack(this).catch(() => []);
      if (this.cancelled) return null;
      return { file: webm(canvas.width, canvas.height, speeds.length, video, audio), audible: !!audio.length };
    },
  };
}
