/* Birthday soundtrack: two short pieces made from synthesized sound (Web Audio API).
   No audio files and no network requests are used.
   "Happy Birthday" uses the traditional melody, which is in the public domain.
   "Sweet Wishes" is an original arrangement. */
const BirthdayMusic = (() => {
  'use strict';

  const VOLUME = 0.55;                                   // overall loudness of the music
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  const musicBtn = document.getElementById('music-btn');
  const TAP_EVENTS = ['pointerdown', 'keydown', 'touchstart'];

  // Chords as MIDI note numbers (60 = middle C), with a bass note for each chord.
  const CHORDS = { C: [60, 64, 67], F: [60, 65, 69], G: [59, 62, 67], Bb: [58, 62, 65], Am: [57, 60, 64] };
  const BASS = { C: 36, F: 29, G: 31, Bb: 34, Am: 33 };

  // Each track has one chord per bar. Melody notes are [MIDI note, length in beats].
  const TRACKS = [
    {
      bpm: 84, beats: 3, voice: 'bell',                  // 3/4 time, music-box sound
      chords: ['C', 'F', 'C', 'G', 'F', 'C', 'Bb', 'C'],
      melody: [[60, .5], [60, .5], [62, 1], [60, 1], [65, 1], [64, 2],
        [60, .5], [60, .5], [62, 1], [60, 1], [67, 1], [65, 2],
        [60, .5], [60, .5], [72, 1], [69, 1], [65, 1], [64, .5], [62, 1.5],
        [70, .5], [70, .5], [69, 1], [65, 1], [67, 1], [65, 2]],
    },
    {
      bpm: 76, beats: 4, voice: 'keys',                   // 4/4 time, warm keys sound
      chords: ['C', 'C', 'Am', 'Am', 'F', 'F', 'G', 'G'],
      melody: [[76, 1], [74, 1], [72, 1], [67, 1], [69, 2], [67, 1], [64, 1],
        [69, 1], [72, 1], [76, 2], [74, 1], [72, 1], [69, 2],
        [69, 1], [65, 1], [69, 1], [72, 1], [77, 2], [76, 1], [74, 1],
        [74, 1], [71, 1], [67, 1], [71, 1], [74, 2], [67, 2]],
    },
  ];

  let ctx = null, bus = null, out = null;               // audio graph
  let started = false, userOn = true, ducked = false;
  let nextTime = 0, passIndex = 0;

  const freq = (midi) => 440 * 2 ** ((midi - 69) / 12);

  // Audio graph: instruments -> bus -> reverb and compressor -> master level -> speakers.
  function build() {
    ctx = new AudioCtx();
    // A warm room reverb, generated from decaying noise so no impulse file is needed.
    const len = ctx.sampleRate * 2.6;
    const ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const data = ir.getChannelData(c);
      for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3;
    }
    const reverb = ctx.createConvolver();
    reverb.buffer = ir;
    const send = ctx.createGain();
    send.gain.value = 0.35;
    const comp = ctx.createDynamicsCompressor();        // gentle compression keeps the mix smooth
    comp.threshold.value = -18;
    comp.ratio.value = 4;
    bus = ctx.createGain();
    out = ctx.createGain();                              // master level: fades for mute, mic and tab changes
    out.gain.value = 0;
    bus.connect(comp);
    bus.connect(send);
    send.connect(reverb);
    reverb.connect(comp);
    comp.connect(out);
    out.connect(ctx.destination);
  }

  // Bell or music-box note: a sine with a soft octave overtone that rings and fades.
  function bell(midi, when, dur) {
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, when);
    env.gain.exponentialRampToValueAtTime(0.2, when + 0.01);
    env.gain.exponentialRampToValueAtTime(0.0001, when + dur * 1.8);
    env.connect(bus);
    [[1, 1], [2, 0.12]].forEach(([mult, amp]) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = freq(midi) * mult;
      gain.gain.value = amp;
      osc.connect(gain).connect(env);
      osc.start(when);
      osc.stop(when + dur * 1.8 + 0.1);
    });
  }

  // Warm keys note: a soft triangle wave with a gentle swell and release.
  function keys(midi, when, dur) {
    const end = when + dur;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, when);
    env.gain.exponentialRampToValueAtTime(0.14, when + 0.04);
    env.gain.setValueAtTime(0.14, end - 0.2);
    env.gain.exponentialRampToValueAtTime(0.0001, end + 0.25);
    env.connect(bus);
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.value = freq(midi);
    osc.connect(env);
    osc.start(when);
    osc.stop(end + 0.3);
  }

  // Soft pad under each chord: slightly detuned triangle waves, low-passed, with long fades.
  function pad(notes, when, dur) {
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, when);
    env.gain.exponentialRampToValueAtTime(0.05, when + 0.9);
    env.gain.setValueAtTime(0.05, when + dur);
    env.gain.exponentialRampToValueAtTime(0.0001, when + dur + 1.2);
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 900;
    filter.connect(env);
    env.connect(bus);
    for (const midi of notes) {
      for (const detune of [-6, 6]) {
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.value = freq(midi);
        osc.detune.value = detune;
        osc.connect(filter);
        osc.start(when);
        osc.stop(when + dur + 1.4);
      }
    }
  }

  // Gentle bass note on the first beat of each bar.
  function bass(midi, when) {
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, when);
    env.gain.exponentialRampToValueAtTime(0.18, when + 0.05);
    env.gain.exponentialRampToValueAtTime(0.0001, when + 1.6);
    env.connect(bus);
    const osc = ctx.createOscillator();
    osc.frequency.value = freq(midi);
    osc.connect(env);
    osc.start(when);
    osc.stop(when + 1.7);
  }

  // Schedules one full pass through a track, starting at time t0. Returns the pass length in seconds.
  function schedulePass(track, t0) {
    const beat = 60 / track.bpm;
    const barLen = track.beats * beat;
    track.chords.forEach((name, bar) => {
      const t = t0 + bar * barLen;
      pad(CHORDS[name], t, barLen);
      bass(BASS[name], t);
    });
    let t = t0;
    for (const [midi, length] of track.melody) {
      const dur = length * beat;
      (track.voice === 'bell' ? bell : keys)(midi, t, dur);
      t += dur;
    }
    return track.chords.length * barLen;
  }

  // Lookahead scheduler: keeps about a second of music queued, alternating between the two tracks.
  function tick() {
    while (nextTime < ctx.currentTime + 1) {
      nextTime += schedulePass(TRACKS[passIndex % TRACKS.length], nextTime);
      passIndex++;
    }
  }

  // Sets the master level: silent when muted, ducked for the microphone, or not started yet.
  function setLevel() {
    if (!out) return;
    const target = userOn && !ducked && started ? VOLUME : 0;
    out.gain.setTargetAtTime(target, ctx.currentTime, ducked ? 0.05 : 0.4);
  }

  // Starts the music if the browser allows sound right now. Returns false if it must wait for a tap.
  async function play() {
    if (!AudioCtx) return false;
    if (!ctx) build();
    if (ctx.state !== 'running') await ctx.resume().catch(() => {});
    if (ctx.state !== 'running') return false;
    if (!started) {
      started = true;
      nextTime = ctx.currentTime + 0.2;
      setInterval(tick, 200);
      tick();
    }
    setLevel();
    return true;
  }

  // Browsers block sound until the visitor interacts with the page, so the first tap starts the music.
  async function unlock() {
    if (await play()) TAP_EVENTS.forEach((ev) => removeEventListener(ev, unlock, true));
  }

  if (AudioCtx) {
    play();                                              // try to start as soon as the page loads
    TAP_EVENTS.forEach((ev) => addEventListener(ev, unlock, true));
  }

  // Music on/off button.
  musicBtn?.addEventListener('click', () => {
    userOn = !userOn;
    musicBtn.textContent = userOn ? '♪ Music on' : '♪ Music off';
    if (userOn) play();
    else setLevel();
  });

  // Pause the music when the tab is hidden, and resume it when the visitor comes back.
  document.addEventListener('visibilitychange', () => {
    if (!ctx) return;
    if (document.hidden) ctx.suspend();
    else if (started && userOn) ctx.resume();
  });

  return {
    // Fades the music out (true) or back in (false). Used while the microphone listens.
    duck(on) {
      ducked = on;
      setLevel();
    },
  };
})();
