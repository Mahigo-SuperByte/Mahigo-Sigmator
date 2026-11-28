/**
 * WebAudeer Virtual Speaker Driver
 * Injected into every page and frame inside the Puppeteer Chromium VM via
 * page.evaluateOnNewDocument.
 *
 * Uses an AudioWorkletProcessor on Chromium's dedicated real-time audio thread
 * (with automatic ScriptProcessorNode fallback if a page's CSP blocks blob
 * worklets) so heavy JS/WebGL sites like TurboWarp never starve audio capture.
 */
export function getWebAudeerInitScript(bufferSize: number = 1024): string {
  // AudioWorklet accumulates in 128-sample render quanta; 1024 (~21-23ms) is crisp & low-lag
  const safeBufferSize =
    bufferSize === 1024 || bufferSize === 2048 || bufferSize === 4096 ? bufferSize : 1024;

  return `
(() => {
  if (window.__webaudeerInstalled) return;
  window.__webaudeerInstalled = true;

  const CHUNK_FRAMES = ${safeBufferSize};
  const internalNodes = new WeakSet();
  const tappedContexts = new WeakMap();
  const tappedMedia = new WeakSet();
  let contextCount = 0;
  let mediaCount = 0;
  let lastSampleRate = 48000;
  let sharedMediaCtx = null;

  const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  function bytesToBase64(bytes) {
    let out = '';
    const len = bytes.length;
    for (let i = 0; i < len; i += 3) {
      const b0 = bytes[i];
      const b1 = i + 1 < len ? bytes[i + 1] : 0;
      const b2 = i + 2 < len ? bytes[i + 2] : 0;
      const triplet = (b0 << 16) | (b1 << 8) | b2;
      out += B64_CHARS[(triplet >> 18) & 63];
      out += B64_CHARS[(triplet >> 12) & 63];
      out += i + 1 < len ? B64_CHARS[(triplet >> 6) & 63] : '=';
      out += i + 2 < len ? B64_CHARS[triplet & 63] : '=';
    }
    return out;
  }

  function pushStats() {
    try {
      if (typeof window.__webaudeerStats === 'function') {
        window.__webaudeerStats(JSON.stringify({
          audioContexts: contextCount,
          mediaElements: mediaCount,
          sampleRate: lastSampleRate
        }));
      }
    } catch {}
  }

  function sendPcmBuffer(sampleRate, pcmInt16) {
    if (typeof window.__webaudeerPcm !== 'function') return;
    try {
      const b64 = bytesToBase64(new Uint8Array(pcmInt16.buffer, pcmInt16.byteOffset, pcmInt16.byteLength));
      window.__webaudeerPcm(sampleRate + '|' + b64);
    } catch {}
  }

  const WORKLET_PROCESSOR_CODE = \`
    class WebAudeerTapProcessor extends AudioWorkletProcessor {
      constructor(options) {
        super();
        const opts = (options && options.processorOptions) || {};
        this.chunkFrames = opts.chunkFrames || 1024;
        this.pcm = new Int16Array(this.chunkFrames * 2);
        this.writeFrame = 0;
        this.hasSignal = false;
        this.silentTail = 0;
      }

      process(inputs) {
        const input = inputs[0];
        if (!input || input.length === 0) return true;
        const left = input[0];
        const right = input.length > 1 ? input[1] : left;
        if (!left) return true;

        const frames = left.length;
        for (let i = 0; i < frames; i++) {
          const l = left[i];
          const r = right ? right[i] : l;
          if (!this.hasSignal && (l > 0.00012 || l < -0.00012 || r > 0.00012 || r < -0.00012)) {
            this.hasSignal = true;
          }
          const cl = l < -1 ? -1 : l > 1 ? 1 : l;
          const cr = r < -1 ? -1 : r > 1 ? 1 : r;
          const base = this.writeFrame * 2;
          this.pcm[base] = cl < 0 ? cl * 0x8000 : cl * 0x7fff;
          this.pcm[base + 1] = cr < 0 ? cr * 0x8000 : cr * 0x7fff;
          this.writeFrame += 1;

          if (this.writeFrame >= this.chunkFrames) {
            if (this.hasSignal) {
              this.silentTail = Math.max(2, Math.round(10240 / this.chunkFrames));
            }
            if (this.hasSignal || this.silentTail > 0) {
              if (!this.hasSignal) this.silentTail -= 1;
              const copy = new Int16Array(this.pcm);
              this.port.postMessage(copy.buffer, [copy.buffer]);
            }
            this.writeFrame = 0;
            this.hasSignal = false;
          }
        }
        return true;
      }
    }
    registerProcessor('webaudeer-vm-tap', WebAudeerTapProcessor);
  \`;

  function attachFallbackScriptProcessor(ctx, tapGain, silentOut) {
    const procSize = CHUNK_FRAMES >= 2048 ? 2048 : 1024;
    const processor = ctx.createScriptProcessor(procSize, 2, 2);
    internalNodes.add(processor);
    OrigConnect.call(tapGain, processor);
    OrigConnect.call(processor, silentOut);
    OrigConnect.call(silentOut, ctx.destination);

    let silentTail = 0;
    processor.onaudioprocess = (ev) => {
      const input = ev.inputBuffer;
      const left = input.getChannelData(0);
      const right = input.numberOfChannels > 1 ? input.getChannelData(1) : left;
      const len = left.length;
      const pcm = new Int16Array(len * 2);
      let hasSignal = false;
      for (let i = 0; i < len; i++) {
        const l = left[i];
        const r = right ? right[i] : l;
        if (!hasSignal && (l > 0.00012 || l < -0.00012 || r > 0.00012 || r < -0.00012)) {
          hasSignal = true;
        }
        const cl = l < -1 ? -1 : l > 1 ? 1 : l;
        const cr = r < -1 ? -1 : r > 1 ? 1 : r;
        pcm[i * 2] = cl < 0 ? cl * 0x8000 : cl * 0x7fff;
        pcm[i * 2 + 1] = cr < 0 ? cr * 0x8000 : cr * 0x7fff;
      }
      if (hasSignal) silentTail = 8;
      if (hasSignal || silentTail > 0) {
        if (!hasSignal) silentTail -= 1;
        sendPcmBuffer(ctx.sampleRate || 48000, pcm);
      }
    };
  }

  function attachTapToContext(ctx) {
    if (!ctx) return null;
    if (tappedContexts.has(ctx)) return tappedContexts.get(ctx);
    lastSampleRate = ctx.sampleRate || 48000;

    try {
      const tapGain = OrigCreateGain.call(ctx);
      const silentOut = OrigCreateGain.call(ctx);
      silentOut.gain.value = 0;

      internalNodes.add(tapGain);
      internalNodes.add(silentOut);

      const entry = { tapGain, silentOut, ready: false };
      tappedContexts.set(ctx, entry);
      contextCount += 1;
      pushStats();

      if (ctx.audioWorklet && typeof AudioWorkletNode === 'function') {
        try {
          const blob = new Blob([WORKLET_PROCESSOR_CODE], { type: 'application/javascript' });
          const url = URL.createObjectURL(blob);
          ctx.audioWorklet
            .addModule(url)
            .then(() => {
              URL.revokeObjectURL(url);
              const workletNode = new AudioWorkletNode(ctx, 'webaudeer-vm-tap', {
                numberOfInputs: 1,
                numberOfOutputs: 1,
                channelCount: 2,
                channelCountMode: 'explicit',
                processorOptions: { chunkFrames: CHUNK_FRAMES },
              });
              internalNodes.add(workletNode);
              workletNode.port.onmessage = (ev) => {
                if (ev.data instanceof ArrayBuffer) {
                  sendPcmBuffer(ctx.sampleRate || 48000, new Int16Array(ev.data));
                }
              };
              OrigConnect.call(tapGain, workletNode);
              OrigConnect.call(workletNode, silentOut);
              OrigConnect.call(silentOut, ctx.destination);
              entry.ready = true;
            })
            .catch(() => {
              URL.revokeObjectURL(url);
              attachFallbackScriptProcessor(ctx, tapGain, silentOut);
              entry.ready = true;
            });
        } catch {
          attachFallbackScriptProcessor(ctx, tapGain, silentOut);
          entry.ready = true;
        }
      } else {
        attachFallbackScriptProcessor(ctx, tapGain, silentOut);
        entry.ready = true;
      }

      return entry;
    } catch {
      return null;
    }
  }

  const NativeAudioContext = window.AudioContext || window.webkitAudioContext;
  if (!NativeAudioContext) return;

  const OrigConnect = AudioNode.prototype.connect;
  const OrigDisconnect = AudioNode.prototype.disconnect;
  const OrigCreateGain = NativeAudioContext.prototype.createGain;

  function wrapAudioContextCtor(name) {
    const Orig = window[name];
    if (typeof Orig !== 'function') return;
    const Wrapped = function(...args) {
      const ctx = new Orig(...args);
      attachTapToContext(ctx);
      return ctx;
    };
    Wrapped.prototype = Orig.prototype;
    try {
      Object.setPrototypeOf(Wrapped, Orig);
    } catch {}
    window[name] = Wrapped;
  }
  wrapAudioContextCtor('AudioContext');
  if (window.webkitAudioContext && window.webkitAudioContext !== window.AudioContext) {
    wrapAudioContextCtor('webkitAudioContext');
  }

  AudioNode.prototype.connect = function(destination, outputIndex, inputIndex) {
    const result = OrigConnect.apply(this, arguments);
    try {
      if (
        !internalNodes.has(this) &&
        destination &&
        this.context &&
        destination === this.context.destination
      ) {
        const tap = attachTapToContext(this.context);
        if (tap && tap.tapGain) {
          OrigConnect.call(this, tap.tapGain, outputIndex || 0, 0);
        }
      }
    } catch {}
    return result;
  };

  AudioNode.prototype.disconnect = function(destination, outputIndex, inputIndex) {
    try {
      if (!internalNodes.has(this) && this.context && tappedContexts.has(this.context)) {
        const tap = tappedContexts.get(this.context);
        if (tap && tap.tapGain) {
          if (arguments.length === 0) {
            try { OrigDisconnect.call(this, tap.tapGain); } catch {}
          } else if (destination === this.context.destination) {
            try { OrigDisconnect.call(this, tap.tapGain, outputIndex || 0, 0); } catch {}
          }
        }
      }
    } catch {}
    return OrigDisconnect.apply(this, arguments);
  };

  function tapMediaElement(el) {
    if (!el || tappedMedia.has(el)) return;
    tappedMedia.add(el);

    try {
      if (!sharedMediaCtx) {
        sharedMediaCtx = new NativeAudioContext();
      }
      if (sharedMediaCtx.state === 'suspended') {
        sharedMediaCtx.resume().catch(() => {});
      }

      const tap = attachTapToContext(sharedMediaCtx);
      if (!tap) return;

      const stream = typeof el.captureStream === 'function'
        ? el.captureStream()
        : typeof el.mozCaptureStream === 'function'
          ? el.mozCaptureStream()
          : null;

      if (stream) {
        const connectStream = () => {
          try {
            if (stream.getAudioTracks().length > 0) {
              const src = sharedMediaCtx.createMediaStreamSource(stream);
              OrigConnect.call(src, tap.tapGain);
              mediaCount += 1;
              pushStats();
            }
          } catch {}
        };
        connectStream();
        stream.addEventListener('addtrack', connectStream);
      } else {
        const src = sharedMediaCtx.createMediaElementSource(el);
        OrigConnect.call(src, tap.tapGain);
        OrigConnect.call(src, sharedMediaCtx.destination);
        mediaCount += 1;
        pushStats();
      }
    } catch {}
  }

  const origPlay = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function() {
    tapMediaElement(this);
    if (sharedMediaCtx && sharedMediaCtx.state === 'suspended') {
      sharedMediaCtx.resume().catch(() => {});
    }
    return origPlay.apply(this, arguments);
  };

  window.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('audio, video').forEach((el) => {
      el.addEventListener('play', () => tapMediaElement(el), { once: true });
    });
    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        for (const node of m.addedNodes) {
          if (node instanceof HTMLMediaElement) {
            node.addEventListener('play', () => tapMediaElement(node), { once: true });
          } else if (node instanceof Element) {
            node.querySelectorAll('audio, video').forEach((el) => {
              el.addEventListener('play', () => tapMediaElement(el), { once: true });
            });
          }
        }
      }
    });
    if (document.body) {
      observer.observe(document.body, { childList: true, subtree: true });
    }
  });
})();
`;
}
