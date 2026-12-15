import { FPS, recording } from './ClipEncoding.js';
export class ReplayClip {
  constructor(notify) {
    this.notify = notify;
    this.mime = ['video/webm;codecs=vp8', 'video/webm', 'video/mp4']
      .find(type => globalThis.MediaRecorder?.isTypeSupported?.(type));
    this.fixed = Boolean(globalThis.VideoEncoder && globalThis.VideoFrame);
    this.streamSupported = Boolean(this.mime && globalThis.HTMLCanvasElement?.prototype.captureStream);
    this.supported = this.fixed || this.streamSupported;
  }

  // During export, advance a single frame at a time. Slow devices take longer
  // to finish encoding, but do not skip the exit or change the replay speed.
  step(dt) {
    if (!this.rec?.encoder) return dt;
    return this.rec.state === 'recording' && !this.rec.draining ? 1 / FPS : 0;
  }

  start(vertical = false, options = null) {
    this.clear();
    if (!this.supported) return false;
    try {
      const canvas = document.createElement('canvas');
      canvas.width = vertical ? 540 : 960;
      canvas.height = vertical ? 960 : 540;
      this.ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: !!options && this.fixed });
      if (!this.ctx) throw new Error();
      if (options && this.fixed) {
        const rec = recording(canvas, options, () => {
          if (this.rec !== rec) return;
          this.disableFixed();
        });
        this.rec = rec;
        this.notify('recording', options.volume > 0 && !!globalThis.AudioEncoder);
        return true;
      }
      this.stream = canvas.captureStream(30);
      const rec = new MediaRecorder(this.stream, { mimeType: this.mime, videoBitsPerSecond: 3500000 });
      const parts = [];
      this.rec = rec;
      rec.ondataavailable = e => { if (e.data?.size) parts.push(e.data); };
      rec.onerror = () => { if (this.rec === rec) this.fail(); };
      rec.onstop = () => {
        if (this.rec !== rec) return;
        const type = (rec.mimeType || this.mime).split(';')[0];
        this.clear();
        if (!parts.length) { this.fail(); return; }
        this.file = new File(parts, 'slop-drift.' + (type === 'video/mp4' ? 'mp4' : 'webm'), { type });
        this.notify('ready');
      };
      rec.start(500);
      this.timer = setTimeout(() => this.stop(), 12000);
      this.notify('recording');
      return true;
    } catch {
      if (options && this.fixed) this.disableFixed();
      else this.fail();
      return false;
    }
  }

  disableFixed() {
    this.clear();
    this.fixed = false;
    this.supported = this.streamSupported;
    this.notify(this.supported ? 'failed' : 'unsupported');
  }

  frame(source, speed = 0) {
    if (!this.ctx || this.rec?.state !== 'recording') return;
    const { width, height } = this.ctx.canvas;
    const scale = Math.max(width / source.width, height / source.height);
    const w = width / scale, h = height / scale;
    try {
      this.ctx.drawImage(source, (source.width - w) / 2, (source.height - h) / 2, w, h, 0, 0, width, height);
      if (this.rec.encoder) {
        this.rec.add(speed);
        if (this.rec.speeds.length >= 12 * FPS) this.stop();
      }
    }
    catch { this.fail(); }
  }

  stop() {
    if (this.rec?.state !== 'recording') return;
    this.notify('saving');
    const rec = this.rec;
    if (!rec.encoder) return rec.stop();
    rec.finish().then(result => {
      if (this.rec !== rec || !result) return;
      this.clear();
      this.file = result.file;
      this.notify('ready', result.audible);
    }).catch(() => { if (this.rec === rec) this.fail(); });
  }

  download() {
    if (!this.file) return;
    const a = document.createElement('a');
    a.download = this.file.name;
    a.href = URL.createObjectURL(this.file);
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }

  fail() {
    this.clear();
    this.notify('failed');
  }

  clear() {
    clearTimeout(this.timer);
    const rec = this.rec;
    this.rec = this.file = this.ctx = null;
    if (rec?.encoder) rec.close();
    else if (rec?.state === 'recording') rec.stop();
    this.stream?.getTracks().forEach(track => track.stop());
    this.stream = null;
  }
}
