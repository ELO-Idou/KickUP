(function (global) {
  'use strict';

  /**
   * KickParticleOrbAvatar - Zero-dependency, 100% Canvas 2D transparent
   * 3D-projected hollow stardust particle sphere with organic spherical-harmonic
   * deformation, audio reactivity, velocity comet drag, and 4x4 Bayer dithering.
   *
   * Drop-in usage in 12-sidekick.js / agent.js:
   *   KickParticleOrbAvatar.draw(ctx, {
   *     x: sidekick.x,
   *     y: sidekick.y,
   *     size: 180,
   *     state: sidekick.state,       // 'idle' | 'listening' | 'thinking' | 'talking'
   *     audioLevel: sidekick.level,  // 0.0 .. 1.0
   *     bands: [b0, b1, b2, b3],     // optional 4-band frequency array
   *     time: performance.now() / 1000,
   *     preset: 'white',             // 'white' | 'cyan' | 'crimson' | 'violet' | 'gold'
   *     deform: 1.0,                 // 0.0 .. 1.6
   *     vx: sidekick.vx,             // horizontal velocity (px/s)
   *     vy: sidekick.vy,             // vertical velocity (px/s)
   *     lookX: 0,                    // -1.0 .. 1.0 cursor gaze X
   *     lookY: 0,                    // -1.0 .. 1.0 cursor gaze Y
   *     eyeStyle: 'pill',            // 'pill' | 'round' | 'matrix'
   *     dither: false                // optional 4x4 Bayer ordered dither
   *   });
   */

  const PRESETS = {
    white: {
      id: 'white',
      name: 'Stardust White',
      hex: '#ffffff',
      swatch: 'radial-gradient(circle at 35% 35%, #ffffff 0%, #cbd5e1 65%, #475569 100%)',
      coreRgb: [255, 255, 255],
      rimRgb:  [236, 242, 255],
      dimRgb:  [158, 168, 186],
      ditherDark: [96, 104, 120],
      ditherMid:  [196, 204, 220]
    },
    cyan: {
      id: 'cyan',
      name: 'Electric Cyan',
      hex: '#00f0ff',
      swatch: 'radial-gradient(circle at 35% 35%, #e0ffff 0%, #00f0ff 55%, #0284c7 100%)',
      coreRgb: [220, 252, 255],
      rimRgb:  [0, 240, 255],
      dimRgb:  [18, 122, 168],
      ditherDark: [12, 82, 118],
      ditherMid:  [0, 218, 255]
    },
    crimson: {
      id: 'crimson',
      name: 'Crimson Core',
      hex: '#ff3b1f',
      swatch: 'radial-gradient(circle at 35% 35%, #ffd2b8 0%, #ff3b1f 55%, #991b1b 100%)',
      coreRgb: [255, 218, 196],
      rimRgb:  [255, 68, 36],
      dimRgb:  [164, 28, 20],
      ditherDark: [118, 18, 14],
      ditherMid:  [255, 76, 42]
    },
    violet: {
      id: 'violet',
      name: 'Neon Violet',
      hex: '#c060ff',
      swatch: 'radial-gradient(circle at 35% 35%, #f5e1ff 0%, #c060ff 55%, #6d28d9 100%)',
      coreRgb: [246, 220, 255],
      rimRgb:  [198, 96, 255],
      dimRgb:  [108, 42, 172],
      ditherDark: [78, 28, 134],
      ditherMid:  [198, 104, 255]
    },
    gold: {
      id: 'gold',
      name: 'Solar Gold',
      hex: '#ffb82e',
      swatch: 'radial-gradient(circle at 35% 35%, #fff7d6 0%, #ffb82e 55%, #b45309 100%)',
      coreRgb: [255, 244, 208],
      rimRgb:  [255, 186, 46],
      dimRgb:  [168, 96, 18],
      ditherDark: [126, 70, 14],
      ditherMid:  [255, 186, 52]
    }
  };

  // 4x4 Bayer Ordered Dither Matrix (matches 10-dither.js aesthetic)
  const BAYER_4X4 = [
    [ 0,  8,  2, 10],
    [12,  4, 14,  6],
    [ 3, 11,  1,  9],
    [15,  7, 13,  5]
  ];

  // Deterministic PRNG (Mulberry32) so particle distribution is 100% consistent
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Generate 2,600 deterministic 3D particles on a hollow unit sphere
  // Latitude/longitude + golden-angle hybrid with slight polar clustering
  const COUNT = 2600;
  const pTheta = new Float32Array(COUNT); // azimuth [0 .. 2*PI]
  const pPhi   = new Float32Array(COUNT); // polar angle [0 .. PI]
  const pRadJ  = new Float32Array(COUNT); // tiny radial jitter
  const pSize  = new Float32Array(COUNT); // base pixel size [0.7 .. 1.9]
  const pPhase = new Float32Array(COUNT); // individual shimmer phase
  const pDrag  = new Float32Array(COUNT); // individual velocity-drag sensitivity

  (function initParticles() {
    const rand = mulberry32(0xA17D50F3);
    const goldenAngle = Math.PI * (3 - Math.sqrt(5));

    for (let i = 0; i < COUNT; i++) {
      const u = (i + 0.5) / COUNT;
      // Blend uniform sphere cos(phi) with latitude-weighted polar clustering
      // so top and bottom poles have subtle luminous stardust caps
      const uniformPhi = Math.acos(1 - 2 * u);
      const polarBiasPhi = u * Math.PI;
      const mix = 0.36; // 36% latitude-weighted for subtle polar clustering
      const phi = uniformPhi * (1 - mix) + polarBiasPhi * mix + (rand() - 0.5) * 0.045;

      const theta = (i * goldenAngle + (rand() - 0.5) * 0.14) % (Math.PI * 2);

      pPhi[i]   = Math.max(0.01, Math.min(Math.PI - 0.01, phi));
      pTheta[i] = theta;
      // Hollow shell with slight feathery radial micro-jitter
      pRadJ[i]  = 1.0 + (rand() - 0.5) * 0.075 + (rand() > 0.92 ? (rand() - 0.5) * 0.11 : 0);
      pSize[i]  = 0.7 + Math.pow(rand(), 1.65) * 1.2; // mostly fine dust (0.7..1.9)
      pPhase[i] = rand() * Math.PI * 2;
      pDrag[i]  = 0.45 + rand() * 0.95;
    }
  })();

  // Offscreen dither buffers (allocated once, zero per-frame GC)
  const DITHER_SRC = 240;
  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = DITHER_SRC;
  srcCanvas.height = DITHER_SRC;
  const srcCtx = srcCanvas.getContext('2d');

  const DITHER_RES = 112;
  const ditherCanvas = document.createElement('canvas');
  ditherCanvas.width = DITHER_RES;
  ditherCanvas.height = DITHER_RES;
  const ditherCtx = ditherCanvas.getContext('2d', { willReadFrequently: true });

  // Smoothed internal color interpolation
  // Smooth colour state, kept per drawing context: the overlay, the header and every look tile draw at once,
  // each with its own preset and its own clock.
  const paints = new WeakMap();
  const paintFor = (ctx, preset) => {
    let p = paints.get(ctx);
    if (!p) {
      p = {
        core: preset.coreRgb.slice(), rim: preset.rimRgb.slice(), dim: preset.dimRgb.slice(), t: 0,
        // Automatic natural blinking (every 2.8 - 5.2s, occasional double-blink), desynced per context.
        blink: { nextBlink: 2.6 + Math.random() * 2.6, blinking: false, startTime: 0, duration: 0.16, doublePending: false },
      };
      paints.set(ctx, p);
    }
    return p;
  };

  function getBlinkOpenness(time, paint) {
    const blinkState = paint.blink;
    if (!blinkState.blinking && time >= blinkState.nextBlink) {
      blinkState.blinking = true;
      blinkState.startTime = time;
      blinkState.duration = 0.14 + (Math.sin(time * 17.3) * 0.5 + 0.5) * 0.05;
      if (!blinkState.doublePending && ((Math.sin(time * 43.7) * 0.5 + 0.5) < 0.24)) {
        blinkState.doublePending = true;
      } else {
        blinkState.doublePending = false;
      }
    }
    if (blinkState.blinking) {
      const p = (time - blinkState.startTime) / blinkState.duration;
      if (p >= 1) {
        blinkState.blinking = false;
        blinkState.nextBlink = blinkState.doublePending
          ? time + 0.13
          : time + 2.8 + (Math.sin(time * 29.1) * 0.5 + 0.5) * 2.4;
        return 1.0;
      }
      // Smooth sine squash to 0.06 at midpoint
      return Math.max(0.06, 1.0 - Math.sin(p * Math.PI) * 0.94);
    }
    return 1.0;
  }

  /**
   * Renders TWO EXPRESSIVE GLOWING EYES squarely in the dark sparse center
   * of the stardust sphere, with gaze parallax, blinking, and state emotions.
   */
  function renderEyes(ctx, cx, cy, size, state, audioLevel, time, lookX, lookY, eyeStyle, paint) {
    const rCore = Math.round(paint.core[0]), gCore = Math.round(paint.core[1]), bCore = Math.round(paint.core[2]);
    const rRim  = Math.round(paint.rim[0]),  gRim  = Math.round(paint.rim[1]),  bRim  = Math.round(paint.rim[2]);
    const coreColor = `rgb(${rCore},${gCore},${bCore})`;
    const rimColor  = `rgb(${rRim},${gRim},${bRim})`;

    const blink = getBlinkOpenness(time, paint);
    const scale = size / 180;

    // Gaze offset with subtle 3D spherical parallax + state-specific scan/drift
    let gx = lookX;
    let gy = lookY;
    if (state === 'idle') {
      gx += Math.sin(time * 0.7) * 0.12;
      gy += Math.cos(time * 0.55) * 0.08;
    } else if (state === 'thinking') {
      gx = gx * 0.35 + Math.sin(time * 2.1) * 0.58;
      gy = gy * 0.35 - 0.24 + Math.cos(time * 1.4) * 0.12;
    }

    const offsetX = gx * size * 0.105;
    const offsetY = gy * size * 0.085;

    // Base eye geometry
    const spacing = size * 0.125;
    let baseW = size * 0.072;
    let baseH = size * 0.128;
    let tilt = 0;
    let bounceY = 0;
    let glowBoost = 1.0;

    if (state === 'idle') {
      baseH *= 1.0 + Math.sin(time * 1.45) * 0.03;
    } else if (state === 'listening') {
      baseW *= 1.08 + audioLevel * 0.1;
      baseH *= 1.14 + audioLevel * 0.16;
      glowBoost = 1.15 + audioLevel * 0.45;
    } else if (state === 'thinking') {
      baseW *= 1.04;
      baseH *= 0.72;
      tilt = 0.12; // subtle thoughtful inward tilt
      glowBoost = 1.05;
    } else if (state === 'talking') {
      baseW *= 1.06 + audioLevel * 0.12;
      baseH *= 1.02 + audioLevel * 0.24;
      bounceY = -audioLevel * size * 0.025 + Math.sin(time * 12) * audioLevel * size * 0.01;
      glowBoost = 1.2 + audioLevel * 0.65;
    }

    const finalH = Math.max(2.2 * scale, baseH * blink);

    ctx.save();
    ctx.translate(cx + offsetX, cy + offsetY + bounceY);

    for (let side = -1; side <= 1; side += 2) {
      const ex = side * spacing;
      // Subtle 3D foreshortening when looking left/right
      const depthScale = 1 - side * gx * 0.08;
      const ew = baseW * depthScale;
      const eh = finalH * (state === 'thinking' ? (1 - side * Math.sin(time * 2.1) * 0.08) : 1);

      // Alternating glow during thinking
      const thinkPulse = state === 'thinking'
        ? (0.78 + 0.22 * Math.sin(time * 3.8 + side * 1.4))
        : 1.0;

      ctx.save();
      ctx.translate(ex, 0);
      if (tilt !== 0) ctx.rotate(side * -tilt);

      // 1. Soft additive luminescence halo behind each eye
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const haloR = Math.max(ew, eh) * (1.25 + audioLevel * 0.35);
      const hg = ctx.createRadialGradient(0, 0, Math.min(ew, eh) * 0.15, 0, 0, haloR);
      hg.addColorStop(0, `rgba(${rRim},${gRim},${bRim},${Math.min(0.85, 0.42 * glowBoost * thinkPulse)})`);
      hg.addColorStop(0.55, `rgba(${rRim},${gRim},${bRim},${Math.min(0.45, 0.16 * glowBoost * thinkPulse)})`);
      hg.addColorStop(1, `rgba(${rRim},${gRim},${bRim},0)`);
      ctx.fillStyle = hg;
      ctx.beginPath();
      ctx.arc(0, 0, haloR, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // 2. Render Eye Shape by Style: 'pill' | 'round' | 'matrix'
      ctx.globalAlpha = Math.min(1, 0.92 * thinkPulse);

      if (eyeStyle === 'matrix') {
        // Crisp 5x7 pixel/dot-cluster eye
        const cols = 5;
        const rows = Math.max(1, Math.round(7 * blink));
        const cellW = (ew * 1.35) / cols;
        const cellH = (Math.max(ew * 0.35, eh * 1.15)) / Math.max(1, rows);
        const dotR = Math.max(0.8, Math.min(cellW, cellH) * 0.36);

        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            // Round off the 4 outer corners when open
            if (rows >= 5 && (r === 0 || r === rows - 1) && (c === 0 || c === cols - 1)) continue;
            // Happy lower-lid upward curve when talking
            if (state === 'talking' && rows >= 5 && r === rows - 1 && c >= 1 && c <= 3 && audioLevel > 0.25) continue;

            const dx = (c - (cols - 1) * 0.5) * cellW;
            const dy = (r - (rows - 1) * 0.5) * cellH;
            const isCenter = Math.abs(c - 2) <= 1 && Math.abs(r - (rows - 1) * 0.5) <= 1.5;

            ctx.fillStyle = isCenter ? coreColor : rimColor;
            ctx.beginPath();
            ctx.arc(dx, dy, dotR, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      } else if (eyeStyle === 'round') {
        // Soft glowing orb eye with inner white specular core
        const radX = ew * 0.68;
        const radY = Math.max(1.8 * scale, eh * 0.54);
        ctx.fillStyle = rimColor;
        ctx.beginPath();
        ctx.ellipse(0, 0, radX, radY, 0, 0, Math.PI * 2);
        ctx.fill();

        // Bright inner core
        ctx.fillStyle = coreColor;
        ctx.beginPath();
        ctx.ellipse(0, 0, radX * 0.68, radY * 0.68, 0, 0, Math.PI * 2);
        ctx.fill();

        // Crisp specular highlight dot when open
        if (blink > 0.45) {
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(-radX * 0.25, -radY * 0.28, Math.max(1.2, radX * 0.22), 0, Math.PI * 2);
          ctx.fill();
        }
      } else {
        // Default 'pill': Sleek rounded vertical capsule (EVE / modern AI)
        const rad = Math.min(ew * 0.5, eh * 0.5);
        ctx.fillStyle = rimColor;
        ctx.beginPath();
        ctx.roundRect(-ew * 0.5, -eh * 0.5, ew, eh, rad);
        ctx.fill();

        // Bright white-hot inner capsule core
        const iw = ew * 0.68;
        const ih = eh * 0.78;
        ctx.fillStyle = coreColor;
        ctx.beginPath();
        ctx.roundRect(-iw * 0.5, -ih * 0.5, iw, ih, Math.min(iw, ih) * 0.5);
        ctx.fill();
      }

      // Talking State: Subtle happy lower-lid arc for lively expression (pill & round)
      if (state === 'talking' && eyeStyle !== 'matrix' && blink > 0.5 && audioLevel > 0.18) {
        ctx.save();
        ctx.globalCompositeOperation = 'destination-out';
        ctx.beginPath();
        ctx.ellipse(0, eh * 0.56, ew * 0.62, eh * (0.22 + audioLevel * 0.14), 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      ctx.restore();
    }

    ctx.restore();
  }

  /**
   * Core 3D-projected particle sphere renderer onto any 2D context at (cx, cy).
   */
  function renderParticles(ctx, cx, cy, size, preset, state, audioLevel, bands, time, deform, vx, vy, paint) {
    const dt = paint.t ? Math.max(0, Math.min(0.05, time - paint.t)) : 0.016;
    paint.t = time;
    const lerp = Math.min(1, dt * 8);

    for (let c = 0; c < 3; c++) {
      paint.core[c] += (preset.coreRgb[c] - paint.core[c]) * lerp;
      paint.rim[c]  += (preset.rimRgb[c]  - paint.rim[c])  * lerp;
      paint.dim[c]  += (preset.dimRgb[c]  - paint.dim[c])  * lerp;
    }

    const rCore = Math.round(paint.core[0]), gCore = Math.round(paint.core[1]), bCore = Math.round(paint.core[2]);
    const rRim  = Math.round(paint.rim[0]),  gRim  = Math.round(paint.rim[1]),  bRim  = Math.round(paint.rim[2]);
    const rDim  = Math.round(paint.dim[0]),  gDim  = Math.round(paint.dim[1]),  bDim  = Math.round(paint.dim[2]);

    const b0 = bands && bands[0] != null ? bands[0] : audioLevel;
    const b1 = bands && bands[1] != null ? bands[1] : audioLevel * 0.85;
    const b2 = bands && bands[2] != null ? bands[2] : audioLevel * 0.7;

    // Rotation speeds & velocity-based tilt
    const rotSpeedY = state === 'thinking' ? 1.05 : (state === 'talking' ? 0.58 : (state === 'listening' ? 0.42 : 0.24));
    const rotY = time * rotSpeedY + Math.max(-0.55, Math.min(0.55, -vx * 0.00055));
    const rotX = Math.sin(time * (state === 'thinking' ? 0.85 : 0.32)) * 0.24 + Math.max(-0.45, Math.min(0.45, vy * 0.00045));

    const cosY = Math.cos(rotY), sinY = Math.sin(rotY);
    const cosX = Math.cos(rotX), sinX = Math.sin(rotX);

    // Velocity comet drag in screen-space (clamped)
    const dragX = Math.max(-28, Math.min(28, -vx * 0.022 * deform));
    const dragY = Math.max(-28, Math.min(28, -vy * 0.022 * deform));

    const radius = size * 0.455;
    const fov = 3.1;
    const sizeScale = size / 180;
    const halfPI = Math.PI * 0.5;

    // Precompute color strings for fast batched fills
    const dimColor  = `rgb(${rDim},${gDim},${bDim})`;
    const rimColor  = `rgb(${rRim},${gRim},${bRim})`;
    const coreColor = `rgb(${rCore},${gCore},${bCore})`;

    ctx.save();
    ctx.translate(cx, cy);

    // Pass 1: Back & mid-layer crisp dust particles
    // Pass 2: Bright front/limb particles with subtle additive ('lighter') luminescence
    const brightX = [];
    const brightY = [];
    const brightS = [];
    const brightA = [];

    for (let i = 0; i < COUNT; i++) {
      let theta = pTheta[i];
      const phi = pPhi[i];
      const ph  = pPhase[i];
      let r = pRadJ[i];

      // --- ORGANIC 3D SPHERICAL-HARMONIC DEFORMATION PER STATE ---
      if (state === 'idle') {
        // Gentle low-frequency spherical harmonic breathing & micro-shimmer
        const breath = Math.sin(time * 1.45) * 0.025
          + Math.sin(phi * 2.0 + time * 1.1) * Math.cos(theta * 2.0 - time * 0.85) * 0.042;
        r += breath * deform;
      } else if (state === 'listening') {
        // Pole-to-pole sound wave ripples + amplitude expansion + peak dust scatter
        const poleWave = Math.sin(phi * 6.0 - time * 7.2) * (0.028 + b0 * 0.095);
        const harm = Math.sin(theta * 3.0 + time * 3.2) * Math.sin(phi * 2.0) * (0.02 + b1 * 0.075);
        const scatter = (audioLevel > 0.35 ? Math.sin(ph * 5.0 + time * 14.0) * (audioLevel - 0.35) * 0.16 : 0);
        r += (poleWave + harm + audioLevel * 0.08 + scatter) * deform;
      } else if (state === 'thinking') {
        // Dual-axis orbital vortex swirl + twisting equatorial/helical pinch
        const eqDist = Math.abs(phi - halfPI) / halfPI; // 0 at equator, 1 at poles
        const twist = Math.sin(time * 2.4 + phi * 3.0) * 0.55 * (1 - eqDist * 0.4) * deform;
        theta += twist;
        const helix = Math.sin(theta * 3.0 + phi * 4.0 - time * 5.2) * 0.075;
        const pinch = -Math.cos(phi * 2.0) * (0.04 + Math.sin(time * 3.4) * 0.045);
        r += (helix + pinch) * deform;
      } else if (state === 'talking') {
        // Expressive multi-lobe 3D liquid-cloud deformation driven by bass/mid/treble
        const h1 = Math.sin(3.0 * theta + time * 5.4) * Math.cos(2.0 * phi - time * 3.8) * (0.045 + b0 * 0.16);
        const h2 = Math.cos(4.0 * theta - time * 7.2) * Math.sin(3.0 * phi + time * 4.6) * (0.03 + b1 * 0.13);
        const burst = Math.sin(ph * 3.0 + time * 15.0) * b2 * 0.14;
        const swell = audioLevel * 0.11;
        r += (h1 + h2 + burst + swell) * deform;
      }

      // Spherical to 3D Cartesian
      const sinPhi = Math.sin(phi);
      const x0 = r * sinPhi * Math.cos(theta);
      const y0 = r * Math.cos(phi);
      const z0 = r * sinPhi * Math.sin(theta);

      // Rotate around Y axis
      const x1 = x0 * cosY - z0 * sinY;
      const z1 = x0 * sinY + z0 * cosY;

      // Rotate around X axis
      const y2 = y0 * cosX - z1 * sinX;
      const z2 = y0 * sinX + z1 * cosX;

      // Perspective projection
      const persp = fov / (fov - z2);
      const dragWeight = (0.35 + (1 - Math.abs(z2) * 0.65) * 0.65) * pDrag[i];
      const sx = x1 * radius * persp + dragX * dragWeight;
      const sy = y2 * radius * persp + dragY * dragWeight;

      // Fresnel limb factor: 0 at center (facing camera), 1 at outer rim/edge
      const rLen = Math.sqrt(x1 * x1 + y2 * y2 + z2 * z2) || 1;
      const nz = z2 / rLen; // view-space normal Z (-1 back .. +1 front)
      const limb = Math.pow(1 - Math.abs(nz), 1.55); // dense bright rim, sparse dark interior

      // Subtle polar cap luminescence
      const poleBoost = Math.pow(Math.abs(y0 / r), 5.0) * 0.35;

      // Depth attenuation (front brighter than back, but limb stays bright all around)
      const depthFactor = 0.42 + (nz + 1) * 0.29;
      const shimmer = 0.86 + Math.sin(time * 3.2 + ph) * 0.14;
      const audioBoost = state === 'talking' ? (1 + audioLevel * 0.45) : (1 + audioLevel * 0.22);

      const alpha = Math.min(1, (0.14 + limb * 0.82 + poleBoost) * depthFactor * shimmer * audioBoost);
      if (alpha < 0.05) continue;

      const pxSize = Math.max(0.65, pSize[i] * sizeScale * (0.72 + persp * 0.28) * (0.85 + limb * 0.35));

      // Separate bright front/limb stardust for additive luminescence pass
      if (alpha > 0.62 && (limb > 0.48 || poleBoost > 0.18 || (state === 'talking' && audioLevel > 0.35))) {
        brightX.push(sx);
        brightY.push(sy);
        brightS.push(pxSize);
        brightA.push(alpha);
      } else {
        ctx.fillStyle = nz > 0.15 ? rimColor : dimColor;
        ctx.globalAlpha = alpha;
        ctx.fillRect(sx - pxSize * 0.5, sy - pxSize * 0.5, pxSize, pxSize);
      }
    }

    // Draw bright front & limb particles with crisp additive ('lighter') stardust glow
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = coreColor;
    for (let j = 0; j < brightX.length; j++) {
      const s = brightS[j];
      ctx.globalAlpha = brightA[j];
      ctx.fillRect(brightX[j] - s * 0.5, brightY[j] - s * 0.5, s, s);
    }

    ctx.restore();
  }

  /**
   * Optional 4x4 Bayer Ordered Dither Pass (matching 10-dither.js aesthetic)
   */
  function applyBayerDither(preset) {
    ditherCtx.clearRect(0, 0, DITHER_RES, DITHER_RES);
    ditherCtx.drawImage(srcCanvas, 0, 0, DITHER_RES, DITHER_RES);
    const imgData = ditherCtx.getImageData(0, 0, DITHER_RES, DITHER_RES);
    const d = imgData.data;
    const dk = preset.ditherDark;
    const md = preset.ditherMid;

    for (let y = 0; y < DITHER_RES; y++) {
      const row = BAYER_4X4[y & 3];
      for (let x = 0; x < DITHER_RES; x++) {
        const i = (y * DITHER_RES + x) * 4;
        const a = d[i + 3];
        if (a < 24) {
          d[i + 3] = 0;
          continue;
        }
        const lum = ((0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) / 255) * (a / 255);
        const thr = (row[x & 3] + 0.5) / 16;
        const sc = lum * 3.1;
        const lv = Math.floor(sc) + (sc - Math.floor(sc) > thr ? 1 : 0);

        if (lv <= 0) {
          d[i + 3] = 0;
        } else if (lv === 1) {
          d[i] = dk[0]; d[i + 1] = dk[1]; d[i + 2] = dk[2]; d[i + 3] = 255;
        } else if (lv === 2) {
          d[i] = md[0]; d[i + 1] = md[1]; d[i + 2] = md[2]; d[i + 3] = 255;
        } else {
          d[i] = 255; d[i + 1] = 255; d[i + 2] = 255; d[i + 3] = 255;
        }
      }
    }
    ditherCtx.putImageData(imgData, 0, 0);
    return ditherCanvas;
  }

  /**
   * Public Drop-In Render Method:
   * KickParticleOrbAvatar.draw(ctx, opts)
   */
  function draw(ctx, opts) {
    if (!ctx) return;
    const o = opts || {};
    const x = o.x || 0;
    const y = o.y || 0;
    const size = o.size || 180;
    const state = o.state || 'idle';
    const audioLevel = Math.max(0, Math.min(1, o.audioLevel || 0));
    const bands = o.bands || null;
    const time = o.time != null ? o.time : (performance.now() * 0.001);
    const preset = PRESETS[o.preset] || PRESETS.white;
    const paint = paintFor(ctx, preset);
    const deform = o.deform != null ? o.deform : 1.0;
    const vx = o.vx || 0;
    const vy = o.vy || 0;
    const lookX = Math.max(-1, Math.min(1, o.lookX || 0));
    const lookY = Math.max(-1, Math.min(1, o.lookY || 0));
    const eyeStyle = o.eyeStyle || 'pill';
    const dither = !!o.dither;

    const hoverY = Math.sin(time * 1.9) * (state === 'idle' ? 3.5 : 2.0);

    if (dither) {
      srcCtx.clearRect(0, 0, DITHER_SRC, DITHER_SRC);
      renderParticles(
        srcCtx,
        DITHER_SRC * 0.5,
        DITHER_SRC * 0.5,
        DITHER_SRC * 0.72,
        preset, state, audioLevel, bands, time, deform, vx, vy, paint
      );
      renderEyes(
        srcCtx,
        DITHER_SRC * 0.5,
        DITHER_SRC * 0.5,
        DITHER_SRC * 0.72,
        state, audioLevel, time, lookX, lookY, eyeStyle, paint
      );
      const dBuf = applyBayerDither(preset);
      const drawDim = size * 1.38;
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(dBuf, x - drawDim * 0.5, y + hoverY - drawDim * 0.5, drawDim, drawDim);
      ctx.restore();
    } else {
      renderParticles(
        ctx,
        x,
        y + hoverY,
        size,
        preset, state, audioLevel, bands, time, deform, vx, vy, paint
      );
      renderEyes(
        ctx,
        x,
        y + hoverY,
        size,
        state, audioLevel, time, lookX, lookY, eyeStyle, paint
      );
    }
  }

  global.KickParticleOrbAvatar = {
    PRESETS: PRESETS,
    draw: draw
  };
})(window);