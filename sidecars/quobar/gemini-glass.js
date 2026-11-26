(function () {
  const WET_TILES = { iris: 1, indigo: 2, orchid: 3 };
  let atlasPromise;

  function loadGeminiGlass(url = '/gemini-glass.webp') {
    if (!atlasPromise) {
      const image = new Image();
      image.src = url;
      atlasPromise = image.decode().then(() => image).catch((err) => {
        atlasPromise = undefined;
        throw err;
      });
    }
    return atlasPromise;
  }

  function drawGeminiGlass(
    context,
    atlas,
    accent,
    width,
    height,
    percent,
    nodes,
    time,
    ambientMotion,
    phase,
    flow,
    agitation,
    lateralMomentum,
  ) {
    const { ambientBreezeOffset } = window.QuoBarFluid;
    const tile = atlas.naturalHeight;
    context.clearRect(0, 0, width, height);
    context.drawImage(atlas, 0, 0, tile, tile, 0, 0, width, height);
    const level = Math.max(0, Math.min(1, percent / 100));
    if (!level) return;

    const surfaceY = height * (0.94 - 0.80 * level);
    const halfDepth = height * Math.min(0.087, 0.39 * level, 0.035 + 0.4 * (1 - level));
    const tileX = WET_TILES[accent] * tile;
    const pixels = context.canvas.width;
    const disturbed = nodes.some((offset) => Math.abs(offset) > 0.05);
    const bands = disturbed || ambientMotion ? nodes.length - 1 : 1;
    const strips = Math.min(bands, pixels);
    const tilt = (nodes[nodes.length - 1] - nodes[0]) / height;
    const seconds = ambientMotion ? time / 1000 : 0;
    const swell = Math.sin(seconds * 0.28 + phase);
    const refraction = ambientMotion
      ? Math.max(-0.12, Math.min(0.12, tilt * 0.52 + swell * 0.007 - lateralMomentum * 0.10))
      : 0;
    const refract = (x, strength) => x + Math.sin(Math.PI * x) * refraction * strength;

    context.save();
    context.globalAlpha = Math.min(1, level / 0.045);
    for (let i = 0; i < strips; i += 1) {
      const left = Math.round(i * pixels / strips) / pixels;
      const right = Math.round((i + 1) * pixels / strips) / pixels;
      const x = (left + right) * 0.5;
      const wave = -nodes[Math.round(x * (nodes.length - 1))]
        + (ambientMotion
          ? ambientBreezeOffset(x, time, disturbed, phase)
            + height * (lateralMomentum * (2 * x - 1) * 0.10 + agitation * Math.sin(x * 8.5 - seconds * 1.8 + phase) * 0.035)
          : 0);
      const displacement = Math.min(surfaceY - halfDepth, Math.max(-surfaceY + halfDepth, wave)) * Math.min(1, level * 9);
      const back = surfaceY - halfDepth + displacement;
      const front = surfaceY + halfDepth + displacement;
      const foot = Math.max(height * 0.79, front + 0.20 * (height - front));
      const paint = (from, to, top, bottom, strength) => {
        const start = refract(left, strength);
        const end = refract(right, strength);
        context.drawImage(
          atlas,
          tileX + start * tile,
          from * tile,
          (end - start) * tile,
          (to - from) * tile,
          left * width,
          top,
          (right - left) * width,
          bottom - top,
        );
      };
      paint(0.35, 0.54, back, front, 1);
      paint(0.54, 0.79, front, foot, 0.65);
      paint(0.79, 1.0, foot, height, -0.32);

      if (ambientMotion && agitation > 0.008) {
        const glint = ((1 + Math.sin(x * 32 - seconds * 1.8 + phase)) / 2) ** 9;
        const sheen = context.createLinearGradient(0, back, 0, front + halfDepth);
        sheen.addColorStop(0, 'transparent');
        sheen.addColorStop(0.56, `rgba(227,244,255,${glint * agitation * 0.42})`);
        sheen.addColorStop(1, 'transparent');
        context.fillStyle = sheen;
        context.fillRect(left * width, back, (right - left) * width, front + halfDepth - back);
      }
    }

    if (ambientMotion && agitation > 0.008 && level > 0.08) {
      const top = surfaceY + halfDepth + 3;
      const depth = height * 0.94 - top;
      context.lineWidth = 0.7;
      for (let i = 0; i < 10 && depth > 0; i += 1) {
        const seed = (i * 0.61803398875 + phase / (2 * Math.PI)) % 1;
        const travel = (seed + seconds * (0.045 + seed * 0.035)) % 1;
        const x = width * (0.11 + seed * 0.78) + Math.sin(seconds + i + travel * 5) * 1.5 + Math.sin(flow[0]) * 3;
        context.beginPath();
        context.arc(x, top + depth * (1 - travel), 0.65 + seed * 0.65, 0, Math.PI * 2);
        context.strokeStyle = `rgba(230,244,255,${Math.sin(travel * Math.PI) * agitation * 0.65})`;
        context.stroke();
      }
    }
    context.restore();
  }

  window.QuoBarGlass = { loadGeminiGlass, drawGeminiGlass };
})();
