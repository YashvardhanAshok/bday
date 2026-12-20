/* A Little Birthday Wish: behaviour.
   Breath detection runs entirely on this device. No audio is recorded or sent anywhere. */
(() => {
  'use strict';

  // ---- Tuning: adjust these if blowing is too easy or too hard to trigger ----
  const SENSITIVITY = 4;         // a breath must be about 4x louder than the room's background noise
  const MIN_THRESHOLD = 0.035;   // floor so a very quiet room doesn't trigger on small sounds
  const SUSTAIN_MS = 450;        // airflow must last this long, so clicks and short sounds are ignored
  const SETTLE_MS = 400;        // pause so the music can fade out before the room is measured
  const CALIBRATE_MS = 1000;     // quiet period used to measure the room's background noise
  const REVEAL_DELAY_MS = 3200;  // pause after the candle goes out before the message appears
  const UNSUPPORTED_MSG = 'The microphone isn’t available here, so just tap “Blow the Candle”.';

  // ---- Elements and state ----
  const $ = (sel) => document.querySelector(sel);
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const screens = document.querySelectorAll('.screen');
  const cake = $('#cake-art');
  const flame = $('#flame');
  const smoke = $('#smoke');
  const cakeMsg = $('#cake-msg');
  const micBtn = $('#mic-btn');
  const blowBtn = $('#blow-btn');
  const micNote = $('#mic-note');
  const canvas = $('#fx');
  const ctx = canvas.getContext('2d');
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  const micSupported = Boolean(navigator.mediaDevices?.getUserMedia && AudioCtx);

  let stream = null, audioCtx = null, analyser = null, samples = null;
  let rafId = 0, revealTimer = 0, candleOut = false;
  let calibStart = 0, calibSum = 0, calibCount = 0, threshold = 0, breathStart = 0;

  // ---- Screen navigation ----
  function showScreen(id) {
    screens.forEach((s) => s.classList.toggle('active', s.id === id));
    // Move focus to the new screen's heading so keyboard and screen-reader users land in the right place.
    document.querySelector(`#${id} [tabindex="-1"]`)?.focus({ preventScroll: true });
  }
  document.querySelectorAll('[data-go]').forEach((btn) =>
    btn.addEventListener('click', () => showScreen(btn.dataset.go)));

  // ---- Background hearts, stars and sparkles ----
  if (!reducedMotion) {
    const glyphs = ['♡', '✦', '✧', '⋆'];
    const hues = ['#e6a1b5', '#c3b2e6', '#cfa96b', '#f2b8c8'];
    const layer = $('#bg');
    for (let i = 0; i < 18; i++) {
      const el = document.createElement('span');
      el.textContent = glyphs[i % glyphs.length];
      el.style.cssText =
        `--x:${(Math.random() * 100).toFixed(1)}%;` +
        `--s:${(12 + Math.random() * 14).toFixed(0)}px;` +
        `--c:${hues[i % hues.length]};` +
        `--t:${(14 + Math.random() * 12).toFixed(1)}s;` +
        `--d:-${(Math.random() * 20).toFixed(1)}s`;
      layer.appendChild(el);
    }
  }

  // ---- Microphone controls ----
  if (!micSupported) {
    micBtn.hidden = true;
    micNote.textContent = UNSUPPORTED_MSG;
  }
  micBtn.addEventListener('click', startListening);
  blowBtn.addEventListener('click', blowOut);
  $('#again').addEventListener('click', restart);
  // Release the microphone if the page is hidden (tab switch, screen lock).
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopListening(); });

  // Permission is requested only here, when the person taps the microphone button.
  async function startListening() {
    if (candleOut || stream) return;
    micBtn.disabled = true;
    micNote.textContent = 'Waiting for your permission…';
    // Create the audio context inside the tap so mobile browsers allow it to run.
    audioCtx = new AudioCtx();
    audioCtx.resume?.();
    try {
      // Turn off browser processing so the breath isn't filtered out or auto-boosted.
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
    } catch {
      stopListening();
      micNote.textContent = 'Microphone access wasn’t allowed. No problem: tap “Blow the Candle”.';
      return;
    }
    if (candleOut) { stopListening(); return; }    // the candle was blown out while the prompt was open

    const source = audioCtx.createMediaStreamSource(stream);
    const highpass = audioCtx.createBiquadFilter(); // removes rumble and hum below about 80 Hz
    highpass.type = 'highpass';
    highpass.frequency.value = 80;
    const lowpass = audioCtx.createBiquadFilter();  // keeps the low, airy band where breath is strongest
    lowpass.type = 'lowpass';
    lowpass.frequency.value = 1200;
    analyser = audioCtx.createAnalyser();
    analyser.fftSize = 1024;
    samples = new Float32Array(analyser.fftSize);
    source.connect(highpass).connect(lowpass).connect(analyser);

    BirthdayMusic.duck(true);   // fade the music out so it can't set off the microphone
    calibStart = 0; calibSum = 0; calibCount = 0; threshold = 0; breathStart = 0;
    micBtn.textContent = 'Listening…';
    micNote.textContent = 'Stay quiet for a second while I listen to the room…';
    rafId = requestAnimationFrame(listen);
  }

  // Loudness (RMS) of the filtered sound, roughly 0 to 1.
  function loudness() {
    analyser.getFloatTimeDomainData(samples);
    let sum = 0;
    for (const s of samples) sum += s * s;
    return Math.sqrt(sum / samples.length);
  }

  // Runs every frame while the microphone is on.
  function listen(now) {
    if (!analyser) return;
    const level = loudness();

    if (!threshold) {                          // step 1: calibrate to the room's background noise
      if (!calibStart) calibStart = now + SETTLE_MS;
      if (now >= calibStart) calibSum += level;
      if (now >= calibStart) calibCount++;
      if (now - calibStart >= CALIBRATE_MS) {
        const noise = calibSum / calibCount;
        threshold = Math.max(noise * SENSITIVITY, MIN_THRESHOLD);
        micNote.textContent = 'Listening… blow gently across the microphone.';
      }
    } else if (level > threshold) {            // step 2: the airflow must stay above the threshold
      if (!breathStart) breathStart = now;
      if (now - breathStart >= SUSTAIN_MS) return blowOut();
    } else {
      breathStart = 0;
    }
    rafId = requestAnimationFrame(listen);
  }

  // Turns the microphone off, releases its tracks and frees the audio context.
  function stopListening() {
    cancelAnimationFrame(rafId);
    stream?.getTracks().forEach((t) => t.stop());
    audioCtx?.close().catch(() => {});
    stream = audioCtx = analyser = null;
    BirthdayMusic.duck(false);   // bring the music back in
    if (!candleOut) {
      micBtn.disabled = false;
      micBtn.textContent = 'Turn On Microphone';
    }
  }

  // Shared by the microphone and the "Blow the Candle" button, so both give the same result.
  function blowOut() {
    if (candleOut) return;
    candleOut = true;
    stopListening();
    flame.classList.add('out');
    smoke.classList.add('puff');
    cake.classList.add('joy');
    cakeMsg.textContent = 'Your wish is on its way.';
    micBtn.disabled = true;
    blowBtn.disabled = true;
    celebrate();
    revealTimer = setTimeout(() => showScreen('message'), REVEAL_DELAY_MS);
  }

  // Starts a fresh experience with a relit candle.
  function restart() {
    clearTimeout(revealTimer);
    candleOut = false;
    stopListening();                            // releases the microphone and resets its button
    flame.classList.remove('out');
    smoke.classList.remove('puff');
    cake.classList.remove('joy');
    cakeMsg.textContent = 'Make a wish and blow out the candle!';
    blowBtn.disabled = false;
    micNote.textContent = micSupported ? '' : UNSUPPORTED_MSG;
    showScreen('cake');
  }

  // ---- Celebration: confetti, floating stars and sparkles ----
  const palette = ['#f5c7d3', '#dacdf0', '#cfa96b', '#fff1d2', '#e6a1b5'];
  let particles = [];
  let animating = false;

  function resizeCanvas() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);   // cap for smooth rendering on phones
    canvas.width = innerWidth * dpr;
    canvas.height = innerHeight * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  resizeCanvas();
  addEventListener('resize', resizeCanvas);

  function celebrate() {
    if (reducedMotion) return;                  // people who prefer reduced motion get no particle motion
    const x = innerWidth / 2;
    const y = innerHeight * 0.38;
    for (let i = 0; i < 140; i++) {
      const kind = i < 90 ? 'confetti' : i < 120 ? 'star' : 'sparkle';
      const angle = Math.random() * Math.PI * 2;
      const speed = 3 + Math.random() * 7;
      particles.push({
        kind, x, y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 4,
        size: kind === 'confetti' ? 5 + Math.random() * 4 : 5 + Math.random() * 6,
        rot: Math.random() * Math.PI * 2,
        spin: (Math.random() - 0.5) * 0.3,
        color: palette[i % palette.length],
        life: 1,
      });
    }
    if (!animating) { animating = true; requestAnimationFrame(draw); }
  }

  // Four-point sparkle shape.
  function drawStar(r) {
    ctx.beginPath();
    ctx.moveTo(0, -r);
    ctx.quadraticCurveTo(0, 0, r, 0);
    ctx.quadraticCurveTo(0, 0, 0, r);
    ctx.quadraticCurveTo(0, 0, -r, 0);
    ctx.quadraticCurveTo(0, 0, 0, -r);
    ctx.fill();
  }

  function draw() {
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    particles = particles.filter((p) => p.life > 0);
    for (const p of particles) {
      const falls = p.kind === 'confetti';
      p.vx *= 0.985;
      p.vy = p.vy * 0.985 + (falls ? 0.18 : -0.02);   // confetti falls; stars and sparkles drift up
      p.x += p.vx;
      p.y += p.vy;
      p.rot += p.spin;
      p.life -= falls ? 0.006 : 0.009;
      ctx.globalAlpha = Math.max(p.life, 0);
      ctx.fillStyle = p.color;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      if (falls) {
        ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
      } else if (p.kind === 'star') {
        drawStar(p.size);
      } else {                                       // soft glowing sparkle
        ctx.shadowColor = p.color;
        ctx.shadowBlur = 10;
        ctx.beginPath();
        ctx.arc(0, 0, p.size / 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
      }
      ctx.restore();
    }
    ctx.globalAlpha = 1;
    if (particles.length) requestAnimationFrame(draw);
    else animating = false;
  }
})();
