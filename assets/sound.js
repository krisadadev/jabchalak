/* All sounds are made in the browser, so there are no audio files to load or license. */
window.Sound = function (ctx) {
  'use strict';
  var out = ctx.createGain(), room = ctx.createConvolver(), wet = ctx.createGain(), limit = ctx.createDynamicsCompressor();
  limit.threshold.value = -12; limit.ratio.value = 8; limit.attack.value = 0.003; limit.release.value = 0.2;
  out.gain.value = 0.8; wet.gain.value = 0.32;
  out.connect(limit); room.connect(wet).connect(limit); limit.connect(ctx.destination);

  // Two seconds of fading noise: the echo of a hall.
  var rate = ctx.sampleRate, echo = ctx.createBuffer(2, rate * 2, rate), hiss = ctx.createBuffer(1, rate * 2, rate);
  [0, 1].forEach(function (side) {
    var d = echo.getChannelData(side);
    for (var i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 3.2);
  });
  var h = hiss.getChannelData(0);
  for (var i = 0; i < h.length; i++) h[i] = Math.random() * 2 - 1;
  room.buffer = echo;

  function voice(target, echoes) {
    var g = ctx.createGain();
    g.connect(target || out);
    if (echoes) g.connect(room);
    return g;
  }
  function tone(type, freq, t, length, volume, target, echoes, slideTo) {
    var o = ctx.createOscillator(), g = voice(target, echoes);
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + length);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(volume, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + length);
    o.connect(g); o.start(t); o.stop(t + length + 0.02);
  }
  function noise(t, length, volume, type, freq, target, echoes) {
    var s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = voice(target, echoes);
    s.buffer = hiss; s.loop = true; f.type = type; f.frequency.value = freq;
    g.gain.setValueAtTime(volume, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + length);
    s.connect(f).connect(g); s.start(t, Math.random()); s.stop(t + length + 0.02);
  }
  // A wooden bar struck with a soft mallet.
  function bar(freq, wait, volume, target) {
    var t = ctx.currentTime + (wait || 0);
    tone('sine', freq, t, 0.55, volume, target, true);
    tone('sine', freq * 3.98, t, 0.12, volume * 0.35, target, true);
  }
  function drum(t, volume, target) {
    tone('sine', 120, t, 0.42, volume, target, true, 46);
    noise(t, 0.05, volume * 0.25, 'lowpass', 900, target);
  }

  // Drum roll, heartbeat and a rising chord. Everything stops together at the end of "length".
  function suspense(length) {
    var bus = ctx.createGain(), start = ctx.currentTime + 0.03, end = start + length, t, p;
    bus.connect(out);
    for (t = start; t < end - 0.05; t += 0.052 + Math.random() * 0.006) {
      p = (t - start) / length;
      noise(t, 0.06, 0.03 + 0.2 * p * p, 'bandpass', 1300 + 1500 * p, bus, true);
    }
    for (t = start; t < end - 0.1; t += 0.82 - 0.5 * p) {
      p = (t - start) / length;
      drum(t, 0.38 + 0.3 * p, bus);
      if (p < 0.6) drum(t + 0.2, 0.2 + 0.15 * p, bus);
    }
    var soft = ctx.createBiquadFilter(), pad = voice(bus, true);
    soft.type = 'lowpass'; soft.Q.value = 2;
    soft.frequency.setValueAtTime(260, start); soft.frequency.exponentialRampToValueAtTime(3200, end);
    pad.gain.setValueAtTime(0.0001, start); pad.gain.exponentialRampToValueAtTime(0.03, start + length * 0.3);
    pad.gain.linearRampToValueAtTime(0.085, end - 0.03); pad.gain.linearRampToValueAtTime(0, end);
    soft.connect(pad);
    [146.8, 220, 293.7, 440].forEach(function (f, n) {
      [-5, 5].forEach(function (cents) {
        var o = ctx.createOscillator();
        o.type = 'sawtooth'; o.detune.setValueAtTime(cents, start); o.detune.linearRampToValueAtTime(cents + 500, end);
        o.frequency.value = f + n * 0.3;
        o.connect(soft); o.start(start); o.stop(end + 0.02);
      });
    });
    return function stop() { bus.gain.cancelScheduledValues(0); bus.gain.setTargetAtTime(0, ctx.currentTime, 0.02); setTimeout(function () { bus.disconnect(); }, 300); };
  }
  // One bar per passing name, climbing a five-note scale.
  function tick(progress) {
    var scale = [0, 2, 4, 7, 9], n = Math.floor(progress * 13) + Math.floor(Math.random() * 2);
    bar(293.7 * Math.pow(2, (scale[n % 5] + 12 * Math.floor(n / 5)) / 12), 0, 0.13 + 0.1 * progress);
  }
  function chord(notes, wait, length, volume) {
    var t = ctx.currentTime + wait;
    notes.forEach(function (f, n) {
      tone('triangle', f, t + n * 0.018, length, volume, null, true);
      tone('sine', f * 2, t + n * 0.018, length * 0.7, volume * 0.4, null, true);
    });
  }
  function reveal() {
    var t = ctx.currentTime;
    drum(t, 0.95); drum(t + 0.36, 0.8);
    noise(t, 2.2, 0.34, 'highpass', 5200, null, true);
    chord([392, 493.9, 587.3], 0, 0.3, 0.26);
    chord([392, 493.9, 587.3], 0.19, 0.22, 0.24);
    chord([392, 523.3, 659.3, 784], 0.36, 2.2, 0.3);
    [1046.5, 1318.5, 1568, 2093, 2637].forEach(function (f, n) { bar(f, 0.5 + n * 0.075, 0.17); });
  }
  function finale() {
    [[523.3, 0], [659.3, 0.16], [784, 0.32], [1046.5, 0.48], [784, 0.72], [1046.5, 0.88], [1318.5, 1.04]].forEach(function (x) { bar(x[0], x[1] + 1.5, 0.2); });
    chord([349.2, 440, 523.3], 1.5, 0.7, 0.09); chord([392, 493.9, 587.3], 2.2, 0.35, 0.09);
    chord([261.6, 392, 523.3, 659.3, 1046.5], 2.56, 2.6, 0.13);
    drum(ctx.currentTime + 2.56, 0.7); noise(ctx.currentTime + 2.56, 2.2, 0.16, 'highpass', 5200, null, true);
  }
  return { bar: bar, suspense: suspense, tick: tick, reveal: reveal, finale: finale,
    mute: function (off) { limit.disconnect(); if (!off) limit.connect(ctx.destination); } };
};
