import { ContinuousResampler } from './resampler';

/**
 * WebAudeer Client Speaker Engine
 * Receives stereo Int16 PCM packets from the Puppeteer Chromium VM, resamples
 * smoothly across packet boundaries (e.g. 44.1 kHz TurboWarp -> 48 kHz host),
 * buffers in a jitter-compensated AudioWorklet ring buffer, and outputs through
 * GainNode + AnalyserNode.
 */

const WORKLET_CODE = `
class WebAudeerSpeakerProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.capacity = 48000;
    this.ringL = new Float32Array(this.capacity);
    this.ringR = new Float32Array(this.capacity);
    this.writePos = 0;
    this.readPos = 0;
    this.buffered = 0;
    this.playing = false;
    this.lastOutL = 0;
    this.lastOutR = 0;

    this.port.onmessage = (ev) => {
      const msg = ev.data;
      if (!msg || !msg.left || !msg.right) return;
      const left = msg.left;
      const right = msg.right;
      const len = left.length;

      // Cap buffer at ~140ms to keep audio tightly synced without drift/lag
      const maxBuf = Math.floor(sampleRate * 0.14);
      if (this.buffered + len > maxBuf) {
        const targetBuf = Math.floor(sampleRate * 0.055);
        const drop = Math.max(0, this.buffered + len - targetBuf);
        this.readPos = (this.readPos + drop) % this.capacity;
        this.buffered = Math.max(0, this.buffered - drop);
      }

      for (let i = 0; i < len; i++) {
        this.ringL[this.writePos] = left[i];
        this.ringR[this.writePos] = right[i];
        this.writePos = (this.writePos + 1) % this.capacity;
      }
      this.buffered = Math.min(this.capacity, this.buffered + len);
    };
  }

  process(_inputs, outputs) {
    const out = outputs[0];
    if (!out || out.length === 0) return true;
    const outL = out[0];
    const outR = out[1] || out[0];
    const frames = outL.length;

    // Wait for a 35ms jitter cushion before starting playback from silence/underrun
    const prebufferTarget = Math.floor(sampleRate * 0.035);
    if (!this.playing) {
      if (this.buffered >= prebufferTarget) {
        this.playing = true;
      } else {
        outL.fill(0);
        outR.fill(0);
        this.lastOutL = 0;
        this.lastOutR = 0;
        return true;
      }
    }

    if (this.buffered >= frames) {
      for (let i = 0; i < frames; i++) {
        outL[i] = this.ringL[this.readPos];
        outR[i] = this.ringR[this.readPos];
        this.readPos = (this.readPos + 1) % this.capacity;
      }
      this.buffered -= frames;
      this.lastOutL = outL[frames - 1];
      this.lastOutR = outR[frames - 1];
    } else {
      // Drain remaining samples and smoothly ramp down to avoid underrun clicks
      const avail = this.buffered;
      for (let i = 0; i < avail; i++) {
        outL[i] = this.ringL[this.readPos];
        outR[i] = this.ringR[this.readPos];
        this.readPos = (this.readPos + 1) % this.capacity;
      }
      let tailL = avail > 0 ? outL[avail - 1] : this.lastOutL;
      let tailR = avail > 0 ? outR[avail - 1] : this.lastOutR;
      for (let i = avail; i < frames; i++) {
        tailL *= 0.85;
        tailR *= 0.85;
        outL[i] = tailL;
        outR[i] = tailR;
      }
      this.buffered = 0;
      this.playing = false;
      this.lastOutL = 0;
      this.lastOutR = 0;
    }

    return true;
  }
}
registerProcessor('webaudeer-speaker', WebAudeerSpeakerProcessor);
`;

export class WebAudeerClient {
  private ctx: AudioContext | null = null;
  private gainNode: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private fallbackProcessor: ScriptProcessorNode | null = null;
  private initializing = false;
  private resampler = new ContinuousResampler();

  private fallbackRingL = new Float32Array(48000);
  private fallbackRingR = new Float32Array(48000);
  private fbWrite = 0;
  private fbRead = 0;
  private fbBuffered = 0;

  private muted = false;
  private volume = 1.0;
  private currentRms = 0;
  private freqData = new Uint8Array(128);
  private targetSampleRate = 48000;

  public async unlock(): Promise<AudioContextState> {
    if (!this.ctx && !this.initializing) {
      this.initializing = true;
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ctx = new AudioCtx({ latencyHint: 'interactive' });
        this.ctx = ctx;

        this.gainNode = ctx.createGain();
        this.gainNode.gain.value = this.muted ? 0 : this.volume;

        this.analyser = ctx.createAnalyser();
        this.analyser.fftSize = 256;
        this.analyser.smoothingTimeConstant = 0.72;
        this.freqData = new Uint8Array(this.analyser.frequencyBinCount);

        if (ctx.audioWorklet) {
          const blob = new Blob([WORKLET_CODE], { type: 'application/javascript' });
          const url = URL.createObjectURL(blob);
          try {
            await ctx.audioWorklet.addModule(url);
            this.workletNode = new AudioWorkletNode(ctx, 'webaudeer-speaker', {
              numberOfInputs: 0,
              numberOfOutputs: 1,
              outputChannelCount: [2],
            });
            this.workletNode.connect(this.gainNode);
          } finally {
            URL.revokeObjectURL(url);
          }
        } else {
          this.attachFallbackProcessor(ctx);
        }

        this.gainNode.connect(this.analyser);
        this.analyser.connect(ctx.destination);
      } catch {
        if (this.ctx && !this.workletNode && !this.fallbackProcessor) {
          this.attachFallbackProcessor(this.ctx);
          this.gainNode?.connect(this.analyser!);
          this.analyser?.connect(this.ctx.destination);
        }
      } finally {
        this.initializing = false;
      }
    }

    if (this.ctx && this.ctx.state === 'suspended') {
      await this.ctx.resume().catch(() => {});
    }
    return this.ctx ? this.ctx.state : 'suspended';
  }

  private attachFallbackProcessor(ctx: AudioContext): void {
    const proc = ctx.createScriptProcessor(1024, 0, 2);
    proc.onaudioprocess = (ev) => {
      const outL = ev.outputBuffer.getChannelData(0);
      const outR = ev.outputBuffer.getChannelData(1);
      const frames = outL.length;
      const avail = Math.min(frames, this.fbBuffered);
      for (let i = 0; i < avail; i++) {
        outL[i] = this.fallbackRingL[this.fbRead];
        outR[i] = this.fallbackRingR[this.fbRead];
        this.fbRead = (this.fbRead + 1) % this.fallbackRingL.length;
      }
      for (let i = avail; i < frames; i++) {
        outL[i] = 0;
        outR[i] = 0;
      }
      this.fbBuffered -= avail;
    };
    proc.connect(this.gainNode!);
    this.fallbackProcessor = proc;
  }

  public pushPcmPacket(packetBuffer: ArrayBuffer): void {
    if (packetBuffer.byteLength < 7) return;
    const view = new DataView(packetBuffer);
    const srcSampleRate = view.getUint32(1, true) || 48000;
    const channels = view.getUint8(5) || 2;
    if (srcSampleRate !== this.targetSampleRate) {
      this.resampler.reset();
    }
    this.targetSampleRate = srcSampleRate;

    const pcmByteLength = packetBuffer.byteLength - 6;
    const sampleCount = Math.floor(pcmByteLength / 2);
    const pcm = new Int16Array(packetBuffer, 6, sampleCount);
    if (sampleCount <= 0) return;

    let sumSq = 0;
    for (let i = 0; i < sampleCount; i++) {
      const f = pcm[i] / 32768;
      sumSq += f * f;
    }
    const rms = Math.sqrt(sumSq / sampleCount);
    this.currentRms = this.muted ? 0 : Math.min(1, rms * this.volume);

    if (!this.ctx || this.ctx.state !== 'running') return;

    const { left, right } = this.resampler.resampleInt16Interleaved(
      pcm,
      channels,
      srcSampleRate,
      this.ctx.sampleRate
    );
    if (left.length === 0) return;

    // Copy into transferable Float32Arrays for AudioWorklet zero-copy transfer
    const outL = new Float32Array(left);
    const outR = new Float32Array(right);

    if (this.workletNode) {
      this.workletNode.port.postMessage({ left: outL, right: outR }, [outL.buffer, outR.buffer]);
    } else if (this.fallbackProcessor) {
      const cap = this.fallbackRingL.length;
      for (let i = 0; i < outL.length; i++) {
        this.fallbackRingL[this.fbWrite] = outL[i];
        this.fallbackRingR[this.fbWrite] = outR[i];
        this.fbWrite = (this.fbWrite + 1) % cap;
      }
      this.fbBuffered = Math.min(cap, this.fbBuffered + outL.length);
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.gainNode && this.ctx) {
      this.gainNode.gain.setTargetAtTime(muted ? 0 : this.volume, this.ctx.currentTime, 0.015);
    }
    if (muted) this.currentRms = 0;
  }

  public setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1.5, volume));
    if (this.gainNode && this.ctx && !this.muted) {
      this.gainNode.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.015);
    }
  }

  public getSpectrum(target: Uint8Array): Uint8Array {
    if (this.analyser && this.ctx?.state === 'running' && !this.muted) {
      this.analyser.getByteFrequencyData(this.freqData);
      target.set(this.freqData.subarray(0, target.length));
    } else {
      target.fill(0);
    }
    return target;
  }

  public getRms(): number {
    this.currentRms *= 0.9;
    return this.currentRms;
  }

  public getState(): {
    contextState: AudioContextState | 'uninitialized';
    hostSampleRate: number;
    vmSampleRate: number;
  } {
    return {
      contextState: this.ctx ? this.ctx.state : 'uninitialized',
      hostSampleRate: this.ctx?.sampleRate || 48000,
      vmSampleRate: this.targetSampleRate,
    };
  }

  public dispose(): void {
    try {
      this.workletNode?.disconnect();
      this.fallbackProcessor?.disconnect();
      this.gainNode?.disconnect();
      this.analyser?.disconnect();
      void this.ctx?.close();
    } catch {}
    this.workletNode = null;
    this.fallbackProcessor = null;
    this.gainNode = null;
    this.analyser = null;
    this.ctx = null;
  }
}
