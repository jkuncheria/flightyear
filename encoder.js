// Client-side, silent, portrait video export. No upload or external encoder.
(() => {
  'use strict';

  const FPS = 30;
  const BITRATE = 5_000_000;
  const text = s => new TextEncoder().encode(s);
  const zeros = n => new Uint8Array(n);
  const u16 = n => Uint8Array.of(n >>> 8, n);
  const u32 = n => Uint8Array.of(n >>> 24, n >>> 16, n >>> 8, n);
  const matrix = () => join(u32(65536), zeros(12), u32(65536), zeros(12), u32(1 << 30));

  function join(...arrays) {
    const bytes = zeros(arrays.reduce((n, a) => n + a.length, 0));
    let start = 0;
    for (const a of arrays) {
      bytes.set(a, start);
      start += a.length;
    }
    return bytes;
  }

  function box(type, ...fields) {
    return join(u32(8 + fields.reduce((n, a) => n + a.length, 0)), text(type), ...fields);
  }

  // ISO BMFF, single AVC video track. Encoded frames stay in one chunk, in
  // playback order. A timescale of FPS gives each frame exactly one tick.
  function makeMp4(width, height, config, samples, keyframes) {
    const length = samples.length;
    const ftyp = box('ftyp', text('isom'), u32(512), text('isomiso2avc1mp41'));
    const timing = join(zeros(8), u32(FPS), u32(length));
    const mvhd = box('mvhd', u32(0), timing, u32(65536), u16(256), zeros(10),
      matrix(), zeros(24), u32(2));
    const tkhd = box('tkhd', u32(7), zeros(8), u32(1), u32(0), u32(length),
      zeros(16), matrix(), u32(width * 65536), u32(height * 65536));
    const mdhd = box('mdhd', u32(0), timing, u16(0x55c4), u16(0));
    const hdlr = box('hdlr', zeros(8), text('vide'), zeros(12), text('VideoHandler\0'));
    const vmhd = box('vmhd', u32(1), zeros(8));
    const dinf = box('dinf', box('dref', u32(0), u32(1), box('url ', u32(1))));
    const avc1 = box('avc1', zeros(6), u16(1), zeros(16), u16(width), u16(height),
      u32(72 * 65536), u32(72 * 65536), zeros(4), u16(1), zeros(32),
      u16(24), u16(65535), box('avcC', config));
    const stsd = box('stsd', u32(0), u32(1), avc1);
    const stts = box('stts', u32(0), u32(1), u32(length), u32(1));
    const stsc = box('stsc', u32(0), u32(1), u32(1), u32(length), u32(1));
    const stss = box('stss', u32(0), u32(keyframes.length), ...keyframes.map(u32));
    const sizes = new DataView(new ArrayBuffer(4 * length));
    samples.forEach((s, i) => sizes.setUint32(4 * i, s.byteLength));
    const stsz = box('stsz', zeros(8), u32(length), new Uint8Array(sizes.buffer));

    function movie(offset) {
      const stco = box('stco', u32(0), u32(1), u32(offset));
      const table = box('stbl', stsd, stts, stsc, stsz, stco, stss);
      const media = box('mdia', mdhd, hdlr, box('minf', vmhd, dinf, table));
      return box('moov', mvhd, box('trak', tkhd, media));
    }

    // Put all indexes before the media for immediate playback.
    const header = movie(ftyp.length + movie(0).length + 8);
    const mdatSize = samples.reduce((size, s) => size + s.byteLength, 8);
    if (mdatSize >= 2 ** 32) throw new Error('The video exceeds the MP4 size limit.');
    return new Blob([ftyp, header, u32(mdatSize), text('mdat'), ...samples],
      {type: 'video/mp4'});
  }

  function check(signal) {
    if (signal?.aborted) throw new DOMException('Export cancelled', 'AbortError');
  }

  async function chooseConfig(width, height) {
    if (!window.VideoEncoder || !window.VideoFrame) return;
    for (const codec of ['avc1.42E01F', 'avc1.4D401F', 'avc1.640028']) {
      const options = { codec, width, height, bitrate: BITRATE, framerate: FPS,
        latencyMode: 'realtime', avc: { format: 'avc' } };
      if ((await VideoEncoder.isConfigSupported(options)).supported) return options;
    }
  }

  async function encodeAvc(canvas, globe, onProgress, signal, options) {
    const count = Math.max(1, Math.round(globe.duration * FPS));
    const frames = [], keys = [];
    let config, failure;
    const encoder = new VideoEncoder({
      output(chunk, metadata) {
        if (failure) return;
        if (metadata?.decoderConfig?.description) {
          const info = new Uint8Array(metadata.decoderConfig.description);
          if (config && (config.length !== info.length || config.some((v, i) => v !== info[i]))) {
            failure = new Error('Video format changed during export.');
            return;
          }
          config = info.slice();
        }
        // Disallow frame drops and reordering in our fixed-rate MP4 track.
        if (Math.abs(chunk.timestamp - frames.length * 1e6 / FPS) > 1) {
          failure = new Error('The device reordered or skipped a frame.');
          return;
        }
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        frames.push(data);
        if (chunk.type === 'key') keys.push(frames.length);
      },
      error(e) { failure = e; }
    });
    const close = () => { if (encoder.state !== 'closed') encoder.close(); };
    signal?.addEventListener('abort', close, {once: true});
    try {
      check(signal);
      encoder.configure(options);
      for (let i = 0; i < count; i++) {
        check(signal);
        if (failure) throw failure;
        globe.draw(i / FPS);
        const timestamp = Math.round(i * 1e6 / FPS);
        const frame = new VideoFrame(canvas, {
          timestamp, duration: Math.round((i + 1) * 1e6 / FPS) - timestamp
        });
        try {
          encoder.encode(frame, {keyFrame: i % (FPS * 2) === 0});
        } finally {
          frame.close();
        }
        if (i % 4 === 0 || encoder.encodeQueueSize >= 4) {
          onProgress(i / count);
          // Yield to rendering and abort events, and bound raw frame memory.
          do {
            await new Promise(resolve => setTimeout(resolve, 4));
            check(signal);
            if (failure) throw failure;
          } while (encoder.encodeQueueSize >= 4);
        }
        if ((i + 1) % (2 * FPS) === 0) await encoder.flush();
      }
      await encoder.flush();
      check(signal);
      if (failure) throw failure;
      if (!config || frames.length !== count || keys[0] !== 1) {
        throw new Error('Incomplete video output.');
      }
      return {blob: makeMp4(canvas.width, canvas.height, config, frames, keys), ext: 'mp4'};
    } finally {
      signal?.removeEventListener('abort', close);
      close();
    }
  }

  // Older browsers can record the same canvas in real time instead.
  async function record(canvas, globe, onProgress, signal) {
    check(signal);
    if (!window.MediaRecorder || !canvas.captureStream) {
      throw new Error('To save a video, open this page in a recent version of Chrome or Safari.');
    }
    const types = ['video/mp4;codecs=avc1.42E01F', 'video/mp4', 'video/webm;codecs=vp8', 'video/webm'];
    const stream = canvas.captureStream(FPS);
    let recorder, raf, timer, abort;
    const parts = [];
    try {
      for (const type of types) {
        if (!MediaRecorder.isTypeSupported(type)) continue;
        try {
          recorder = new MediaRecorder(stream, {mimeType: type, videoBitsPerSecond: BITRATE});
          break;
        } catch { /* Try another codec. */ }
      }
      if (!recorder) recorder = new MediaRecorder(stream);
      await new Promise((resolve, reject) => {
        recorder.ondataavailable = e => { if (e.data.size) parts.push(e.data); };
        recorder.onerror = e => reject(e.error || new Error('Video recording failed.'));
        recorder.onstop = resolve;
        abort = () => reject(new DOMException('Export cancelled', 'AbortError'));
        signal?.addEventListener('abort', abort, {once: true});
        const start = performance.now();
        let prev = -1;
        const draw = () => {
          try {
            check(signal);
            if (document.hidden) throw new Error('Keep this tab visible while exporting. Please try again.');
            const t = Math.min(globe.duration, (performance.now() - start) / 1000);
            const i = Math.floor(t * FPS);
            if (i > prev) {
              globe.draw(t);
              onProgress(Math.min(0.999, t / globe.duration));
              prev = i;
            }
            if (t < globe.duration) raf = requestAnimationFrame(draw);
            else if (recorder.state !== 'inactive') recorder.stop();
          } catch (e) { reject(e); }
        };
        recorder.start();
        draw();
        timer = setTimeout(() => reject(new Error('Recording stalled. Keep this tab visible while exporting.')),
          globe.duration * 1000 + 8000);
      });
      check(signal);
      if (!parts.length) throw new Error('No video recorded. Try exporting in a desktop browser.');
      const mp4 = /mp4/i.test(parts[0].type || recorder.mimeType);
      return { blob: new Blob(parts, {type: mp4 ? 'video/mp4' : 'video/webm'}), ext: mp4 ? 'mp4' : 'webm' };
    } finally {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      if (abort) signal?.removeEventListener('abort', abort);
      if (recorder?.state === 'recording') recorder.stop();
      stream.getTracks().forEach(track => track.stop());
    }
  }

  window.encodeFlight = async (canvas, globe, onProgress = () => {}, signal) => {
    check(signal);
    onProgress(0);
    let output;
    try {
      const options = await chooseConfig(canvas.width, canvas.height);
      if (options) output = await encodeAvc(canvas, globe, onProgress, signal, options);
    } catch (error) {
      check(signal);
      console.warn('Switching to real-time video recording.', error);
      onProgress(0);
    }
    if (!output) output = await record(canvas, globe, onProgress, signal);
    check(signal);
    onProgress(1);
    return output;
  };
})();
