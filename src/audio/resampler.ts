/**
 * Continuous-phase linear-interpolation stereo audio resampler.
 * Preserves fractional sample phase and previous-packet boundary samples across
 * consecutive PCM packets so sample-rate conversions (e.g. 44.1 kHz -> 48 kHz)
 * remain phase-continuous with zero clicks or metallic aliasing.
 */
export class ContinuousResampler {
  private phase = 0;
  private prevL = 0;
  private prevR = 0;
  private initialized = false;

  public reset(): void {
    this.phase = 0;
    this.prevL = 0;
    this.prevR = 0;
    this.initialized = false;
  }

  public resampleInt16Interleaved(
    pcm: Int16Array,
    channels: number,
    srcRate: number,
    dstRate: number
  ): { left: Float32Array; right: Float32Array } {
    const ch = Math.max(1, channels);
    const frameCount = Math.floor(pcm.length / ch);
    if (frameCount <= 0) {
      return { left: new Float32Array(0), right: new Float32Array(0) };
    }

    const safeSrc = srcRate > 0 ? srcRate : 48000;
    const safeDst = dstRate > 0 ? dstRate : 48000;

    // Fast exact path when VM and host sample rates match
    if (safeSrc === safeDst) {
      const left = new Float32Array(frameCount);
      const right = new Float32Array(frameCount);
      for (let i = 0; i < frameCount; i++) {
        const base = i * ch;
        const l = pcm[base] / 32768;
        const r = ch > 1 ? pcm[base + 1] / 32768 : l;
        left[i] = l;
        right[i] = r;
      }
      this.prevL = left[frameCount - 1];
      this.prevR = right[frameCount - 1];
      this.phase = 0;
      this.initialized = true;
      return { left, right };
    }

    const step = safeSrc / safeDst;
    const estimatedOut = Math.ceil((frameCount - this.phase) / step) + 2;
    const tmpL = new Float32Array(Math.max(1, estimatedOut));
    const tmpR = new Float32Array(Math.max(1, estimatedOut));

    if (!this.initialized) {
      this.prevL = pcm[0] / 32768;
      this.prevR = (ch > 1 ? pcm[1] : pcm[0]) / 32768;
      this.phase = 0;
      this.initialized = true;
    }

    let outIdx = 0;
    let pos = this.phase;

    while (pos < frameCount - 1) {
      const idx0 = Math.floor(pos);
      const frac = pos - idx0;

      let l0: number;
      let r0: number;
      if (idx0 < 0) {
        l0 = this.prevL;
        r0 = this.prevR;
      } else {
        const b0 = idx0 * ch;
        l0 = pcm[b0] / 32768;
        r0 = ch > 1 ? pcm[b0 + 1] / 32768 : l0;
      }

      const idx1 = idx0 + 1;
      const b1 = idx1 * ch;
      const l1 = pcm[b1] / 32768;
      const r1 = ch > 1 ? pcm[b1 + 1] / 32768 : l1;

      tmpL[outIdx] = l0 + (l1 - l0) * frac;
      tmpR[outIdx] = r0 + (r1 - r0) * frac;
      outIdx++;
      pos += step;
    }

    // Carry negative fractional offset relative to the next packet's sample 0
    this.prevL = pcm[(frameCount - 1) * ch] / 32768;
    this.prevR = (ch > 1 ? pcm[(frameCount - 1) * ch + 1] : pcm[(frameCount - 1) * ch]) / 32768;
    this.phase = pos - frameCount;

    return {
      left: tmpL.subarray(0, outIdx),
      right: tmpR.subarray(0, outIdx),
    };
  }
}
