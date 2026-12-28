/* Coglock — small WebAudio sound kit.
 * All sounds are synthesized: soft triangle/sine tones and filtered noise ticks.
 * Frequencies stay below ~1.1 kHz and peak gains stay low so nothing is harsh.
 */
(function (root) {
  'use strict';

  var ctx = null;
  var master = null;
  var noiseBuffer = null;
  var enabled = true;
  var MASTER_GAIN = 0.5;

  function ensure() {
    if (ctx) {
      if (ctx.state === 'suspended' && ctx.resume) {
        try { ctx.resume(); } catch (e) { /* ignore */ }
      }
      return ctx;
    }
    var AC = root.AudioContext || root.webkitAudioContext;
    if (!AC) return null;
    try {
      ctx = new AC();
    } catch (e) {
      ctx = null;
      return null;
    }
    master = ctx.createGain();
    master.gain.value = enabled ? MASTER_GAIN : 0;
    master.connect(ctx.destination);
    return ctx;
  }

  function tone(o) {
    var c = ensure();
    if (!c || !enabled) return;
    var t0 = c.currentTime + (o.delay || 0);
    var dur = o.dur || 0.08;
    var peak = o.gain == null ? 0.2 : o.gain;
    var atk = o.attack == null ? 0.008 : o.attack;
    var osc = c.createOscillator();
    var g = c.createGain();
    osc.type = o.type || 'sine';
    osc.frequency.setValueAtTime(o.freq, t0);
    if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t0 + atk);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g);
    g.connect(master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.04);
  }

  function noise(o) {
    var c = ensure();
    if (!c || !enabled) return;
    if (!noiseBuffer) {
      var len = Math.floor(c.sampleRate * 0.25);
      noiseBuffer = c.createBuffer(1, len, c.sampleRate);
      var data = noiseBuffer.getChannelData(0);
      var seed = 1234567;
      for (var i = 0; i < len; i++) {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        data[i] = (seed / 0x3fffffff) - 1;
      }
    }
    var t0 = c.currentTime + (o.delay || 0);
    var dur = o.dur || 0.04;
    var src = c.createBufferSource();
    src.buffer = noiseBuffer;
    var filt = c.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.value = o.freq || 900;
    filt.Q.value = o.q || 1.2;
    var g = c.createGain();
    var peak = o.gain == null ? 0.15 : o.gain;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t0 + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(filt);
    filt.connect(g);
    g.connect(master);
    src.start(t0, 0, dur + 0.02);
    src.stop(t0 + dur + 0.03);
  }

  var api = {
    /* Call from a user gesture so the audio context can start. */
    unlock: function () {
      var c = ensure();
      if (c && c.state === 'suspended' && c.resume) {
        try { c.resume(); } catch (e) { /* ignore */ }
      }
    },
    setMuted: function (muted) {
      enabled = !muted;
      if (ctx && master) {
        var t = ctx.currentTime;
        master.gain.cancelScheduledValues(t);
        master.gain.setTargetAtTime(enabled ? MASTER_GAIN : 0, t, 0.015);
      }
    },
    isMuted: function () {
      return !enabled;
    },
    /* Outer ring ratchet: one soft click per step. */
    tick: function (dir) {
      var up = dir > 0 ? 1 : 0.92;
      tone({ freq: 560 * up, to: 470 * up, type: 'triangle', dur: 0.07, gain: 0.2 });
      noise({ freq: 1500, dur: 0.03, gain: 0.06, q: 2 });
    },
    /* Pinion knob: slightly lower, two-part click. */
    pinion: function (dir) {
      var up = dir > 0 ? 1 : 0.92;
      tone({ freq: 400 * up, to: 320 * up, type: 'triangle', dur: 0.09, gain: 0.22 });
      noise({ freq: 900, dur: 0.05, gain: 0.08, q: 1.4, delay: 0.03 });
    },
    click: function () {
      tone({ freq: 520, type: 'sine', dur: 0.05, gain: 0.14 });
    },
    undo: function () {
      tone({ freq: 360, to: 440, type: 'sine', dur: 0.09, gain: 0.16 });
    },
    deny: function () {
      tone({ freq: 210, to: 170, type: 'sine', dur: 0.14, gain: 0.16 });
    },
    star: function (k, delay) {
      var notes = [660, 784, 988];
      tone({ freq: notes[k % notes.length], type: 'sine', dur: 0.34, gain: 0.18, attack: 0.015, delay: delay || 0 });
      tone({ freq: notes[k % notes.length] * 2, type: 'sine', dur: 0.2, gain: 0.05, attack: 0.015, delay: delay || 0 });
    },
    open: function () {
      var notes = [523.25, 659.25, 783.99, 1046.5];
      for (var i = 0; i < notes.length; i++) {
        tone({ freq: notes[i], type: 'sine', dur: 0.55, gain: 0.17, attack: 0.02, delay: i * 0.085 });
        tone({ freq: notes[i] / 2, type: 'triangle', dur: 0.4, gain: 0.07, attack: 0.03, delay: i * 0.085 });
      }
    }
  };

  root.CoglockAudio = api;
})(typeof window !== 'undefined' ? window : globalThis);
