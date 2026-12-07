(function (global) {
  'use strict';

  /**
   * KickHelmetAvatar - Zero-dependency, 100% Canvas 2D transparent floating
   * cyber-helmet head renderer with internal optical bloom & Bayer 4x4 dithering.
   *
   * Usage:
   *   KickHelmetAvatar.draw(ctx, {
   *     x: 200, y: 200, size: 136,
   *     preset: 'cyan',         // 'cyan' | 'emerald' | 'amber' | 'purple' | 'orange'
   *     state: 'listening',     // 'idle' | 'listening' | 'thinking' | 'talking'
   *     audioLevel: 0.45,       // 0.0 .. 1.0
   *     time: performance.now(),// ms
   *     lookX: 0.2,             // -1.0 .. 1.0
   *     lookY: -0.1,            // -1.0 .. 1.0
   *     dither: false           // optional 4x4 Bayer ordered dither
   *   });
   */

  const PRESETS = {
    cyan:    { id: 'cyan',    name: 'Aero MK-VII',     iconName: 'Lightning', icon: 'lightning', hex: '#00f0ff', rgb: [0, 240, 255],   darkRgb: [0, 56, 72] },
    emerald: { id: 'emerald', name: 'Sentinel TAC-4',  iconName: 'Shield',    icon: 'shield',    hex: '#00ff88', rgb: [0, 255, 136],   darkRgb: [0, 62, 34] },
    amber:   { id: 'amber',   name: 'Sovereign Prime', iconName: 'Crown',     icon: 'crown',     hex: '#ffb800', rgb: [255, 184, 0],   darkRgb: [72, 48, 0] },
    purple:  { id: 'purple',  name: 'Spectre Stealth', iconName: 'Diamond',   icon: 'diamond',   hex: '#b44cff', rgb: [180, 76, 255],  darkRgb: [46, 18, 76] },
    orange:  { id: 'orange',  name: 'Vanguard Fury',   iconName: 'Flame',     icon: 'flame',     hex: '#ff5500', rgb: [255, 85, 0],    darkRgb: [76, 22, 0] }
  };

  const BAYER_4X4 = [
    [ 0,  8,  2, 10],
    [12,  4, 14,  6],
    [ 3, 11,  1,  9],
    [15,  7, 13,  5]
  ];

  // Internal offscreen buffers (transparent, no dark boxes)
  const BUF = 360;
  const BLOOM_BUF = 180;
  const DITHER_BUF = 128;

  const baseCanvas = document.createElement('canvas');
  baseCanvas.width = BUF;
  baseCanvas.height = BUF;
  const baseCtx = baseCanvas.getContext('2d');

  const emissiveCanvas = document.createElement('canvas');
  emissiveCanvas.width = BUF;
  emissiveCanvas.height = BUF;
  const emissiveCtx = emissiveCanvas.getContext('2d');

  const bloomCanvas = document.createElement('canvas');
  bloomCanvas.width = BLOOM_BUF;
  bloomCanvas.height = BLOOM_BUF;
  const bloomCtx = bloomCanvas.getContext('2d');

  const ditherCanvas = document.createElement('canvas');
  ditherCanvas.width = DITHER_BUF;
  ditherCanvas.height = DITHER_BUF;
  const ditherCtx = ditherCanvas.getContext('2d', { willReadFrequently: true });

  // Smooth internal color state for seamless preset morphing. Kept per drawing context: the desktop overlay,
  // the settings preview and every look tile draw at once, each with its own preset and its own clock.
  const paints = new WeakMap();
  const paintFor = (ctx, presetObj) => {
    let p = paints.get(ctx);
    if (!p) {
      // Start on the preset itself, so a fresh tile shows its own colourway on the very first frame.
      p = { rgb: presetObj.rgb.slice(), darkRgb: presetObj.darkRgb.slice(), ms: 0 };
      paints.set(ctx, p);
    }
    return p;
  };

  function rgba(rgb, a) {
    return `rgba(${Math.round(rgb[0])},${Math.round(rgb[1])},${Math.round(rgb[2])},${a})`;
  }

  function drawEmblem(c, iconType, cx, cy, r, colorStr, boost) {
    c.save();
    c.translate(cx, cy);
    c.fillStyle = colorStr;
    c.strokeStyle = colorStr;
    c.lineJoin = 'round';
    c.lineCap = 'round';

    if (iconType === 'lightning') {
      c.beginPath();
      c.moveTo(r * 0.18, -r * 0.96);
      c.lineTo(-r * 0.62, r * 0.08);
      c.lineTo(-r * 0.04, r * 0.08);
      c.lineTo(-r * 0.22, r * 0.96);
      c.lineTo(r * 0.64, -r * 0.12);
      c.lineTo(r * 0.06, -r * 0.12);
      c.closePath();
      c.fill();
      c.fillStyle = `rgba(255,255,255,${0.45 + boost * 0.45})`;
      c.scale(0.54, 0.64);
      c.fill();
    } else if (iconType === 'shield') {
      c.beginPath();
      c.moveTo(0, -r * 0.9);
      c.lineTo(r * 0.8, -r * 0.54);
      c.lineTo(r * 0.72, r * 0.14);
      c.quadraticCurveTo(r * 0.58, r * 0.72, 0, r * 0.98);
      c.quadraticCurveTo(-r * 0.58, r * 0.72, -r * 0.72, r * 0.14);
      c.lineTo(-r * 0.8, -r * 0.54);
      c.closePath();
      c.lineWidth = r * 0.17;
      c.stroke();
      c.globalAlpha *= 0.26 + boost * 0.22;
      c.fill();
      c.globalAlpha = 0.9;
      c.beginPath();
      c.moveTo(-r * 0.34, -r * 0.1);
      c.lineTo(0, r * 0.24);
      c.lineTo(r * 0.34, -r * 0.1);
      c.lineWidth = r * 0.13;
      c.strokeStyle = '#ffffff';
      c.stroke();
    } else if (iconType === 'crown') {
      c.beginPath();
      c.moveTo(-r * 0.82, r * 0.48);
      c.lineTo(-r * 0.94, -r * 0.34);
      c.lineTo(-r * 0.42, r * 0.08);
      c.lineTo(0, -r * 0.68);
      c.lineTo(r * 0.42, r * 0.08);
      c.lineTo(r * 0.94, -r * 0.34);
      c.lineTo(r * 0.82, r * 0.48);
      c.closePath();
      c.fill();
      c.fillRect(-r * 0.76, r * 0.62, r * 1.52, r * 0.16);
      c.fillStyle = '#ffffff';
      [[-0.94, -0.34], [0, -0.68], [0.94, -0.34]].forEach(([jx, jy]) => {
        c.beginPath();
        c.arc(jx * r, jy * r, r * 0.095, 0, Math.PI * 2);
        c.fill();
      });
    } else if (iconType === 'diamond') {
      c.beginPath();
      c.moveTo(-r * 0.56, -r * 0.68);
      c.lineTo(r * 0.56, -r * 0.68);
      c.lineTo(r * 0.94, -r * 0.14);
      c.lineTo(0, r * 0.9);
      c.lineTo(-r * 0.94, -r * 0.14);
      c.closePath();
      c.lineWidth = r * 0.14;
      c.stroke();
      c.beginPath();
      c.moveTo(-r * 0.94, -r * 0.14);
      c.lineTo(r * 0.94, -r * 0.14);
      c.moveTo(-r * 0.56, -r * 0.68);
      c.lineTo(-r * 0.3, -r * 0.14);
      c.lineTo(0, r * 0.9);
      c.moveTo(r * 0.56, -r * 0.68);
      c.lineTo(r * 0.3, -r * 0.14);
      c.lineTo(0, r * 0.9);
      c.lineWidth = r * 0.085;
      c.stroke();
    } else if (iconType === 'flame') {
      c.beginPath();
      c.moveTo(0, -r * 0.96);
      c.bezierCurveTo(r * 0.54, -r * 0.42, r * 0.86, r * 0.06, r * 0.62, r * 0.6);
      c.bezierCurveTo(r * 0.44, r * 0.94, -r * 0.44, r * 0.94, -r * 0.62, r * 0.6);
      c.bezierCurveTo(-r * 0.86, r * 0.06, -r * 0.48, -r * 0.36, -r * 0.12, -r * 0.56);
      c.bezierCurveTo(-r * 0.24, -r * 0.2, -r * 0.1, -r * 0.1, 0, -r * 0.96);
      c.closePath();
      c.fill();
      c.fillStyle = `rgba(255,245,220,${0.65 + boost * 0.3})`;
      c.beginPath();
      c.moveTo(0, -r * 0.22);
      c.bezierCurveTo(r * 0.28, r * 0.15, r * 0.3, r * 0.6, 0, r * 0.74);
      c.bezierCurveTo(-r * 0.3, r * 0.6, -r * 0.28, r * 0.15, 0, -r * 0.22);
      c.fill();
    }
    c.restore();
  }

  function renderHeadToBuffers(presetObj, rgb, stateName, audioLevel, timeSec, lookX, lookY) {
    baseCtx.clearRect(0, 0, BUF, BUF);
    emissiveCtx.clearRect(0, 0, BUF, BUF);

    const cx = BUF * 0.5;
    const cy = BUF * 0.47;
    const s = BUF / 360;
    const id = presetObj.id;
    const neon = rgba(rgb, 1);

    // 2.5D parallax shifts per depth plane
    const pNeckX = lookX * 5 * s,   pNeckY = lookY * 4 * s;
    const pHeadX = lookX * 11 * s,  pHeadY = lookY * 8 * s;
    const pVisorX = lookX * 16 * s, pVisorY = lookY * 11 * s;

    // -----------------------------------------------------------------------
    // 1. COMPACT TAPERED CYBERNETIC NECK / COLLAR (NO WIDE SHOULDERS)
    // -----------------------------------------------------------------------
    baseCtx.save();
    emissiveCtx.save();
    baseCtx.translate(cx + pNeckX, cy + pNeckY);
    emissiveCtx.translate(cx + pNeckX, cy + pNeckY);

    // Tapered obsidian collar base
    baseCtx.beginPath();
    baseCtx.moveTo(-36 * s, 66 * s);
    baseCtx.lineTo(36 * s, 66 * s);
    baseCtx.quadraticCurveTo(46 * s, 102 * s, 26 * s, 114 * s);
    baseCtx.lineTo(0, 120 * s);
    baseCtx.lineTo(-26 * s, 114 * s);
    baseCtx.quadraticCurveTo(-46 * s, 102 * s, -36 * s, 66 * s);
    baseCtx.closePath();

    const neckGrad = baseCtx.createLinearGradient(-40 * s, 70 * s, 40 * s, 118 * s);
    neckGrad.addColorStop(0, '#07090d');
    neckGrad.addColorStop(0.35, '#202633');
    neckGrad.addColorStop(0.55, '#0c0f15');
    neckGrad.addColorStop(0.8, '#1a202c');
    neckGrad.addColorStop(1, '#050609');
    baseCtx.fillStyle = neckGrad;
    baseCtx.fill();

    // Articulated spine ribs
    for (let ry = 80; ry <= 104; ry += 11) {
      baseCtx.fillStyle = '#151924';
      baseCtx.beginPath();
      baseCtx.roundRect(-16 * s, ry * s, 32 * s, 5.5 * s, 2.5 * s);
      baseCtx.fill();
      baseCtx.strokeStyle = 'rgba(255,255,255,0.12)';
      baseCtx.lineWidth = 0.8 * s;
      baseCtx.stroke();
    }

    // Subtle neon collar accent arc (Base + Emissive)
    [baseCtx, emissiveCtx].forEach((c, idx) => {
      c.strokeStyle = rgba(rgb, idx ? 0.75 : 0.9);
      c.lineWidth = (idx ? 2.6 : 1.8) * s;
      c.lineCap = 'round';
      c.beginPath();
      c.moveTo(-26 * s, 108 * s);
      c.quadraticCurveTo(0, 118 * s, 26 * s, 108 * s);
      c.stroke();
    });

    baseCtx.restore();
    emissiveCtx.restore();

    // -----------------------------------------------------------------------
    // 2. SCULPTED HELMET SHELL & DISTINCT SIDE EAR ASSEMBLIES
    // -----------------------------------------------------------------------
    baseCtx.save();
    emissiveCtx.save();
    baseCtx.translate(cx + pHeadX, cy + pHeadY);
    emissiveCtx.translate(cx + pHeadX, cy + pHeadY);

    // Side Ear Assemblies per preset
    [-1, 1].forEach(dir => {
      if (id === 'amber') {
        // Sleek gilded winged ear-fins
        const finPath = (c) => {
          c.beginPath();
          c.moveTo(dir * 66 * s, 12 * s);
          c.lineTo(dir * 92 * s, -34 * s);
          c.lineTo(dir * 100 * s, -94 * s);
          c.lineTo(dir * 82 * s, -58 * s);
          c.lineTo(dir * 70 * s, -30 * s);
          c.closePath();
        };
        finPath(baseCtx);
        const fg = baseCtx.createLinearGradient(dir * 66 * s, -94 * s, dir * 100 * s, 12 * s);
        fg.addColorStop(0, '#ffe07d');
        fg.addColorStop(0.5, '#996500');
        fg.addColorStop(1, '#18140d');
        baseCtx.fillStyle = fg;
        baseCtx.fill();
        finPath(emissiveCtx);
        emissiveCtx.strokeStyle = neon;
        emissiveCtx.lineWidth = 1.8 * s;
        emissiveCtx.stroke();
      } else if (id === 'emerald') {
        // Tactical sensor pods
        baseCtx.fillStyle = '#151a24';
        baseCtx.beginPath();
        baseCtx.roundRect(dir > 0 ? 70 * s : -90 * s, -56 * s, 20 * s, 34 * s, 5 * s);
        baseCtx.fill();
        baseCtx.strokeStyle = 'rgba(255,255,255,0.16)';
        baseCtx.lineWidth = 1 * s;
        baseCtx.stroke();
        [baseCtx, emissiveCtx].forEach(c => {
          c.fillStyle = neon;
          c.beginPath();
          c.arc(dir * 80 * s, -39 * s, 4 * s, 0, Math.PI * 2);
          c.fill();
        });
      } else if (id === 'purple') {
        // Stealth twin-strip ear-pods
        baseCtx.fillStyle = '#10121c';
        baseCtx.beginPath();
        baseCtx.roundRect(dir > 0 ? 68 * s : -86 * s, -32 * s, 18 * s, 60 * s, 7 * s);
        baseCtx.fill();
        [baseCtx, emissiveCtx].forEach(c => {
          c.strokeStyle = neon;
          c.lineWidth = 2 * s;
          c.beginPath();
          c.moveTo(dir * 76 * s, -22 * s);
          c.lineTo(dir * 76 * s, 18 * s);
          c.stroke();
        });
      } else if (id === 'orange') {
        // Vented cyber-warrior intakes
        baseCtx.fillStyle = '#171212';
        baseCtx.beginPath();
        baseCtx.roundRect(dir > 0 ? 68 * s : -90 * s, -34 * s, 22 * s, 64 * s, 8 * s);
        baseCtx.fill();
        [baseCtx, emissiveCtx].forEach(c => {
          c.strokeStyle = neon;
          c.lineWidth = 2 * s;
          for (let vy = -18; vy <= 14; vy += 10) {
            c.beginPath();
            c.moveTo(dir * 73 * s, vy * s);
            c.lineTo(dir * 85 * s, (vy + 4) * s);
            c.stroke();
          }
        });
      } else {
        // Cyan: Sleek acoustic ear-pods
        baseCtx.fillStyle = '#121622';
        baseCtx.beginPath();
        baseCtx.roundRect(dir > 0 ? 68 * s : -84 * s, -28 * s, 16 * s, 54 * s, 8 * s);
        baseCtx.fill();
        [baseCtx, emissiveCtx].forEach(c => {
          c.strokeStyle = neon;
          c.lineWidth = 1.8 * s;
          c.beginPath();
          c.arc(dir * 76 * s, -1 * s, 7.5 * s, 0, Math.PI * 2);
          c.stroke();
        });
      }
    });

    // Main Helmet Shell Silhouettes
    const shellPath = (c) => {
      c.beginPath();
      if (id === 'emerald') {
        c.moveTo(0, -112 * s);
        c.lineTo(50 * s, -104 * s);
        c.lineTo(78 * s, -60 * s);
        c.lineTo(74 * s, 14 * s);
        c.lineTo(52 * s, 78 * s);
        c.lineTo(24 * s, 92 * s);
        c.lineTo(-24 * s, 92 * s);
        c.lineTo(-52 * s, 78 * s);
        c.lineTo(-74 * s, 14 * s);
        c.lineTo(-78 * s, -60 * s);
        c.lineTo(-50 * s, -104 * s);
      } else if (id === 'purple') {
        c.moveTo(0, -114 * s);
        c.bezierCurveTo(56 * s, -112 * s, 78 * s, -66 * s, 76 * s, -12 * s);
        c.lineTo(62 * s, 46 * s);
        c.lineTo(22 * s, 94 * s);
        c.lineTo(0, 98 * s);
        c.lineTo(-22 * s, 94 * s);
        c.lineTo(-62 * s, 46 * s);
        c.lineTo(-76 * s, -12 * s);
        c.bezierCurveTo(-78 * s, -66 * s, -56 * s, -112 * s, 0, -114 * s);
      } else if (id === 'orange') {
        c.moveTo(0, -113 * s);
        c.bezierCurveTo(70 * s, -113 * s, 84 * s, -58 * s, 78 * s, 4 * s);
        c.bezierCurveTo(72 * s, 54 * s, 44 * s, 88 * s, 0, 95 * s);
        c.bezierCurveTo(-44 * s, 88 * s, -72 * s, 54 * s, -78 * s, 4 * s);
        c.bezierCurveTo(-84 * s, -58 * s, -70 * s, -113 * s, 0, -113 * s);
      } else {
        c.moveTo(0, -114 * s);
        c.bezierCurveTo(64 * s, -114 * s, 80 * s, -60 * s, 74 * s, -2 * s);
        c.bezierCurveTo(68 * s, 50 * s, 44 * s, 86 * s, 0, 94 * s);
        c.bezierCurveTo(-44 * s, 86 * s, -68 * s, 50 * s, -74 * s, -2 * s);
        c.bezierCurveTo(-80 * s, -60 * s, -64 * s, -114 * s, 0, -114 * s);
      }
      c.closePath();
    };

    shellPath(baseCtx);
    const shGrad = baseCtx.createRadialGradient(-22 * s, -72 * s, 8 * s, 0, -4 * s, 128 * s);
    shGrad.addColorStop(0, '#454e61');
    shGrad.addColorStop(0.28, '#1a202c');
    shGrad.addColorStop(0.72, '#0a0c12');
    shGrad.addColorStop(1, '#040508');
    baseCtx.fillStyle = shGrad;
    baseCtx.fill();

    // Overhead metallic crown specular highlight + chin bounce light
    baseCtx.save();
    baseCtx.clip();
    const specGrad = baseCtx.createLinearGradient(0, -112 * s, 0, -62 * s);
    specGrad.addColorStop(0, 'rgba(255,255,255,0.34)');
    specGrad.addColorStop(0.65, 'rgba(255,255,255,0.05)');
    specGrad.addColorStop(1, 'rgba(255,255,255,0)');
    baseCtx.fillStyle = specGrad;
    baseCtx.beginPath();
    baseCtx.ellipse(0, -88 * s, 44 * s, 17 * s, 0, 0, Math.PI * 2);
    baseCtx.fill();

    const chinBounce = baseCtx.createRadialGradient(0, 86 * s, 6 * s, 0, 84 * s, 56 * s);
    chinBounce.addColorStop(0, rgba(rgb, 0.25 + audioLevel * 0.45));
    chinBounce.addColorStop(1, 'rgba(0,0,0,0)');
    baseCtx.fillStyle = chinBounce;
    baseCtx.fillRect(-85 * s, 30 * s, 170 * s, 72 * s);
    baseCtx.restore();

    // Fresnel Rim Lighting (Base + Emissive)
    shellPath(baseCtx);
    baseCtx.strokeStyle = rgba(rgb, 0.55 + audioLevel * 0.42);
    baseCtx.lineWidth = (1.8 + audioLevel * 1.1) * s;
    baseCtx.stroke();

    shellPath(emissiveCtx);
    emissiveCtx.strokeStyle = rgba(rgb, 0.45 + audioLevel * 0.5);
    emissiveCtx.lineWidth = (2.2 + audioLevel * 1.5) * s;
    emissiveCtx.stroke();

    baseCtx.restore();
    emissiveCtx.restore();

    // -----------------------------------------------------------------------
    // 3. RECESSED SMOKED-GLASS VISOR, HOLOGRAPHIC ICON & AUDIO VISUALS
    // -----------------------------------------------------------------------
    baseCtx.save();
    emissiveCtx.save();
    baseCtx.translate(cx + pVisorX, cy + pVisorY);
    emissiveCtx.translate(cx + pVisorX, cy + pVisorY);

    const visorPath = (c) => {
      c.beginPath();
      if (id === 'emerald') {
        c.moveTo(0, -56 * s);
        c.lineTo(44 * s, -62 * s);
        c.lineTo(59 * s, -35 * s);
        c.lineTo(52 * s, 22 * s);
        c.lineTo(28 * s, 64 * s);
        c.lineTo(-28 * s, 64 * s);
        c.lineTo(-52 * s, 22 * s);
        c.lineTo(-59 * s, -35 * s);
        c.lineTo(-44 * s, -62 * s);
      } else if (id === 'purple') {
        c.moveTo(0, -50 * s);
        c.lineTo(48 * s, -65 * s);
        c.lineTo(60 * s, -30 * s);
        c.lineTo(50 * s, 30 * s);
        c.lineTo(0, 74 * s);
        c.lineTo(-50 * s, 30 * s);
        c.lineTo(-60 * s, -30 * s);
        c.lineTo(-48 * s, -65 * s);
      } else if (id === 'orange') {
        c.moveTo(0, -54 * s);
        c.bezierCurveTo(44 * s, -64 * s, 62 * s, -44 * s, 58 * s, 4 * s);
        c.bezierCurveTo(54 * s, 46 * s, 32 * s, 72 * s, 0, 76 * s);
        c.bezierCurveTo(-32 * s, 72 * s, -54 * s, 46 * s, -58 * s, 4 * s);
        c.bezierCurveTo(-62 * s, -44 * s, -44 * s, -64 * s, 0, -54 * s);
      } else {
        c.moveTo(0, -62 * s);
        c.bezierCurveTo(48 * s, -62 * s, 62 * s, -38 * s, 58 * s, 6 * s);
        c.bezierCurveTo(54 * s, 48 * s, 32 * s, 74 * s, 0, 78 * s);
        c.bezierCurveTo(-32 * s, 74 * s, -54 * s, 48 * s, -58 * s, 6 * s);
        c.bezierCurveTo(-62 * s, -38 * s, -48 * s, -62 * s, 0, -62 * s);
      }
      c.closePath();
    };

    visorPath(baseCtx);
    const vGrad = baseCtx.createRadialGradient(0, 0, 4 * s, 0, 8 * s, 82 * s);
    vGrad.addColorStop(0, '#0b0f17');
    vGrad.addColorStop(0.6, '#040508');
    vGrad.addColorStop(1, '#000000');
    baseCtx.fillStyle = vGrad;
    baseCtx.fill();

    // Clip interior of visor
    baseCtx.save();
    emissiveCtx.save();
    visorPath(baseCtx);
    baseCtx.clip();
    visorPath(emissiveCtx);
    emissiveCtx.clip();

    // Talking State: Circular equalizer bars + symmetrical waveform
    if (stateName === 'talking') {
      [baseCtx, emissiveCtx].forEach((c, isEm) => {
        const bars = 20;
        const innerR = 29 * s;
        for (let i = 0; i < bars; i++) {
          const a = (i / bars) * Math.PI * 2 - Math.PI / 2;
          const wave = Math.abs(Math.sin(timeSec * 12 + i * 0.85));
          const amp = (2 + audioLevel * (10 + wave * 14)) * s;
          c.strokeStyle = rgba(rgb, isEm ? 0.9 : 0.75);
          c.lineWidth = (isEm ? 2.6 : 1.8) * s;
          c.lineCap = 'round';
          c.beginPath();
          c.moveTo(Math.cos(a) * innerR, Math.sin(a) * innerR + 2 * s);
          c.lineTo(Math.cos(a) * (innerR + amp), Math.sin(a) * (innerR + amp) + 2 * s);
          c.stroke();
        }
        // Lower symmetrical waveform
        c.beginPath();
        const ww = 104 * s;
        for (let i = 0; i <= 32; i++) {
          const t = i / 32;
          const wx = -ww / 2 + t * ww;
          const env = Math.sin(t * Math.PI);
          const wy = 45 * s + Math.sin(t * 16 + timeSec * 18) * (2 + audioLevel * 18) * s * env;
          if (i === 0) c.moveTo(wx, wy); else c.lineTo(wx, wy);
        }
        c.strokeStyle = isEm ? neon : '#ffffff';
        c.lineWidth = (isEm ? 2.8 : 1.3) * s;
        c.stroke();
      });
    }

    // Thinking State: Horizontal neon visor scanline
    if (stateName === 'thinking') {
      const scanY = Math.sin(timeSec * 3.2) * 62 * s;
      const dir = Math.cos(timeSec * 3.2) >= 0 ? 1 : -1;
      [baseCtx, emissiveCtx].forEach(c => {
        const tg = c.createLinearGradient(0, scanY - dir * 32 * s, 0, scanY + dir * 6 * s);
        tg.addColorStop(0, 'rgba(0,0,0,0)');
        tg.addColorStop(0.85, rgba(rgb, 0.6));
        tg.addColorStop(1, 'rgba(0,0,0,0)');
        c.fillStyle = tg;
        c.fillRect(-66 * s, Math.min(scanY - dir * 32 * s, scanY + dir * 6 * s), 132 * s, 38 * s);
        c.fillStyle = '#ffffff';
        c.fillRect(-66 * s, scanY - 1 * s, 132 * s, 2 * s);
      });
    }

    // Holographic Visor Emblem
    const iconScale = 1 + audioLevel * 0.22;
    drawEmblem(baseCtx, presetObj.icon, 0, 2 * s, 22 * s * iconScale, neon, audioLevel);
    drawEmblem(emissiveCtx, presetObj.icon, 0, 2 * s, 23 * s * iconScale, neon, audioLevel);

    // Curved Smoked-Glass Studio Reflection Overlay (ON TOP of emblem)
    const refGrad = baseCtx.createLinearGradient(-56 * s, -62 * s, 24 * s, 24 * s);
    refGrad.addColorStop(0, 'rgba(255,255,255,0.26)');
    refGrad.addColorStop(0.35, 'rgba(255,255,255,0.06)');
    refGrad.addColorStop(0.6, 'rgba(255,255,255,0)');
    baseCtx.fillStyle = refGrad;
    baseCtx.beginPath();
    baseCtx.ellipse(-18 * s - lookX * 5 * s, -28 * s - lookY * 4 * s, 46 * s, 28 * s, -0.45, 0, Math.PI * 2);
    baseCtx.fill();

    baseCtx.restore();
    emissiveCtx.restore();

    // Neon Visor Perimeter Trim (Base + Emissive)
    visorPath(baseCtx);
    baseCtx.strokeStyle = neon;
    baseCtx.lineWidth = (2.1 + audioLevel * 1.1) * s;
    baseCtx.stroke();

    visorPath(emissiveCtx);
    emissiveCtx.strokeStyle = neon;
    emissiveCtx.lineWidth = (2.6 + audioLevel * 1.8) * s;
    emissiveCtx.stroke();

    baseCtx.restore();
    emissiveCtx.restore();
  }

  function applyBayerDither(sourceCanvas, rgb, darkRgb) {
    ditherCtx.clearRect(0, 0, DITHER_BUF, DITHER_BUF);
    ditherCtx.drawImage(sourceCanvas, 0, 0, DITHER_BUF, DITHER_BUF);
    const imgData = ditherCtx.getImageData(0, 0, DITHER_BUF, DITHER_BUF);
    const d = imgData.data;
    const [tr, tg, tb] = rgb;
    const [dr, dg, db] = darkRgb;

    for (let y = 0; y < DITHER_BUF; y++) {
      const row = BAYER_4X4[y & 3];
      for (let x = 0; x < DITHER_BUF; x++) {
        const i = (y * DITHER_BUF + x) * 4;
        if (d[i + 3] < 28) { d[i + 3] = 0; continue; }
        const lum = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) / 255;
        const thresh = (row[x & 3] + 0.5) / 16;
        const sc = lum * 3.1;
        const lv = Math.floor(sc) + (sc - Math.floor(sc) > thresh ? 1 : 0);
        if (lv <= 0) { d[i] = 10; d[i+1] = 12; d[i+2] = 18; d[i+3] = 255; }
        else if (lv === 1) { d[i] = dr; d[i+1] = dg; d[i+2] = db; d[i+3] = 255; }
        else if (lv === 2) { d[i] = tr; d[i+1] = tg; d[i+2] = tb; d[i+3] = 255; }
        else { d[i] = 255; d[i+1] = 255; d[i+2] = 255; d[i+3] = 255; }
      }
    }
    ditherCtx.putImageData(imgData, 0, 0);
    return ditherCanvas;
  }

  function draw(ctx, opts) {
    const o = opts || {};
    const x = o.x || 0;
    const y = o.y || 0;
    const size = o.size || 136;
    const presetObj = PRESETS[o.preset] || PRESETS.cyan;
    const stateName = o.state || 'idle';
    const audioLevel = Math.max(0, Math.min(1, o.audioLevel || 0));
    const nowMs = Number.isFinite(o.time) ? o.time : performance.now();
    const timeSec = nowMs * 0.001;
    const lookX = Math.max(-1, Math.min(1, o.lookX || 0));
    const lookY = Math.max(-1, Math.min(1, o.lookY || 0));
    const dither = !!o.dither;
    const paint = paintFor(ctx, presetObj);

    // Smooth color interpolation, forward in time only: callers have independent clocks, so a step back is
    // simply no change rather than a jump that can overshoot into NaN.
    const dt = paint.ms ? Math.max(0, Math.min(0.05, (nowMs - paint.ms) * 0.001)) : 0.016;
    paint.ms = nowMs;
    const lerp = Math.min(1, dt * 8);
    for (let i = 0; i < 3; i++) {
      paint.rgb[i] += (presetObj.rgb[i] - paint.rgb[i]) * lerp;
      paint.darkRgb[i] += (presetObj.darkRgb[i] - paint.darkRgb[i]) * lerp;
    }

    const neon = rgba(paint.rgb, 1);
    const hoverY = Math.sin(timeSec * 2.4) * (size * 0.028);
    const forwardLean = stateName === 'listening' ? 1.04 : 1.0;
    const breathScale = forwardLean + Math.sin(timeSec * 2.6) * 0.012 + audioLevel * 0.045;

    // 1. Render head & emissive layer to transparent offscreen buffers
    renderHeadToBuffers(presetObj, paint.rgb, stateName, audioLevel, timeSec, lookX, lookY);

    ctx.save();
    ctx.translate(x, y + hoverY);

    // 2. State-driven transparent HUD rings around the floating head
    const hudR = size * 0.56 + audioLevel * (size * 0.08);
    if (stateName === 'listening') {
      // Expanding pulsing outer HUD rings
      for (let r = 0; r < 2; r++) {
        const phase = (timeSec * 0.85 + r * 0.5) % 1;
        const rad = size * 0.46 + phase * (size * 0.28 + audioLevel * size * 0.14);
        ctx.beginPath();
        ctx.arc(0, 0, rad, 0, Math.PI * 2);
        ctx.strokeStyle = neon;
        ctx.lineWidth = 1.6 + audioLevel * 1.4;
        ctx.globalAlpha = (1 - phase) * (0.45 + audioLevel * 0.45);
        ctx.stroke();
      }
    } else if (stateName === 'thinking') {
      // Counter-rotating segmented HUD arcs
      ctx.save();
      ctx.rotate(timeSec * 1.8);
      ctx.strokeStyle = neon;
      ctx.lineWidth = Math.max(1.5, size * 0.014);
      ctx.globalAlpha = 0.72;
      ctx.setLineDash([size * 0.18, size * 0.1, size * 0.05, size * 0.1]);
      ctx.beginPath();
      ctx.arc(0, 0, hudR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      ctx.save();
      ctx.rotate(-timeSec * 2.4);
      ctx.strokeStyle = neon;
      ctx.lineWidth = Math.max(1.2, size * 0.011);
      ctx.globalAlpha = 0.48;
      ctx.setLineDash([size * 0.1, size * 0.14]);
      ctx.beginPath();
      ctx.arc(0, 0, hudR + size * 0.075, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    } else {
      // Subtle ambient ring for idle / talking
      ctx.save();
      ctx.rotate(timeSec * 0.25);
      ctx.strokeStyle = neon;
      ctx.lineWidth = Math.max(1, size * 0.009);
      ctx.globalAlpha = stateName === 'talking' ? 0.35 + audioLevel * 0.45 : 0.18;
      ctx.setLineDash([size * 0.22, size * 0.12]);
      ctx.beginPath();
      ctx.arc(0, 0, hudR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 3. Draw Floating Head + Optical Neon Bloom (100% alpha-transparent)
    ctx.scale(breathScale, breathScale);
    const drawDim = size * 1.28; // headroom for ear-fins & bloom

    if (dither) {
      const dithered = applyBayerDither(baseCanvas, paint.rgb, paint.darkRgb);
      ctx.imageSmoothingEnabled = false;
      ctx.globalAlpha = 1;
      ctx.drawImage(dithered, -drawDim / 2, -drawDim / 2, drawDim, drawDim);
    } else {
      ctx.imageSmoothingEnabled = true;

      // Soft ambient neon halo behind head (works on dark, light & alpha backdrops)
      bloomCtx.clearRect(0, 0, BLOOM_BUF, BLOOM_BUF);
      bloomCtx.save();
      const blurPx = 5 + audioLevel * 7;
      bloomCtx.filter = `blur(${blurPx.toFixed(1)}px)`;
      bloomCtx.drawImage(emissiveCanvas, 0, 0, BLOOM_BUF, BLOOM_BUF);
      bloomCtx.restore();

      // Base sculpted helmet
      ctx.globalAlpha = 1;
      ctx.drawImage(baseCanvas, -drawDim / 2, -drawDim / 2, drawDim, drawDim);

      // Additive optical bloom pass (isolated to emissive alpha, zero dark box)
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = stateName === 'idle'
        ? 0.42 + Math.sin(timeSec * 2.4) * 0.12
        : Math.min(1, 0.52 + audioLevel * 0.8);
      ctx.drawImage(bloomCanvas, -drawDim / 2, -drawDim / 2, drawDim, drawDim);

      ctx.globalAlpha = Math.min(0.85, 0.25 + audioLevel * 0.65);
      ctx.drawImage(emissiveCanvas, -drawDim / 2, -drawDim / 2, drawDim, drawDim);
      ctx.restore();
    }

    ctx.restore();
  }

  global.KickHelmetAvatar = {
    PRESETS: PRESETS,
    draw: draw
  };
})(window);