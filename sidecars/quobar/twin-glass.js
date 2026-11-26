(function () {
  const atlases = {
    standard: '/twin-glass-standard.webp',
    narrow: '/twin-glass-narrow.webp',
  };
  const reflectionAtlas = '/twin-glass-reflections.webp';
  const waterlineAtlas = '/twin-glass-waterline.webp';
  const cavityAtlas = '/twin-glass-cavity.webp';

  const textures = {};
  const loadedTextures = {};
  const tileWidth = 172;
  const tileHeight = 108;
  const columns = 9;
  const rowsPerColor = 6;
  const clamp = (value, minimum, maximum) => Math.max(minimum, Math.min(maximum, value));

  async function decode(url) {
    const image = new Image();
    image.src = url;
    await image.decode();
    return image;
  }

  let highlights;
  function getLoadedTwinGlass(layout) {
    return loadedTextures[layout];
  }

  function loadTwinGlass(layout) {
    highlights ??= Promise.all([decode(reflectionAtlas), decode(waterlineAtlas), decode(cavityAtlas)]).catch((err) => {
      highlights = undefined;
      throw err;
    });
    return (textures[layout] ??= Promise.all([decode(atlases[layout]), highlights])
      .then(([frames, [reflections, waterline, cavity]]) => {
        const loaded = { frames, reflections, waterline, cavity };
        loadedTextures[layout] = loaded;
        return loaded;
      })
      .catch((err) => {
        delete textures[layout];
        throw err;
      }));
  }

  const clingColors = {
    blue: {
      filmPeak: 'rgba(118, 182, 255, 0.42)',
      filmMid: 'rgba(68, 118, 214, 0.28)',
      filmFade: 'rgba(52, 98, 196, 0)',
      lipBack: 'rgba(165, 205, 255, 0.22)',
      lipCenter: 'rgba(58, 96, 178, 0.36)',
      lipFront: 'rgba(198, 238, 255, 0.44)',
      glint: 'rgba(210, 244, 255, 0.52)',
    },
    violet: {
      filmPeak: 'rgba(222, 148, 255, 0.42)',
      filmMid: 'rgba(154, 86, 198, 0.28)',
      filmFade: 'rgba(126, 58, 164, 0)',
      lipBack: 'rgba(236, 188, 255, 0.22)',
      lipCenter: 'rgba(116, 62, 148, 0.36)',
      lipFront: 'rgba(252, 224, 255, 0.44)',
      glint: 'rgba(255, 228, 255, 0.52)',
    },
  };

  function drawClingingFilm(context, cx, cy, rx, ry, narrow, violet, side, wetV, edgeV, filmStrength) {
    const { cavityHalfWidth } = window.QuoBarGeminiFluid;
    const span = edgeV - wetV;
    if (span <= 0.012 || filmStrength <= 0.01) return;

    const palette = violet ? clingColors.violet : clingColors.blue;
    const vTop = clamp(wetV, -0.96, 0.94);
    const vRoot = clamp(edgeV + 0.04, -0.90, 0.98);
    const steps = 22;
    const outer = [];
    const inner = [];
    const sheenPts = [];
    const rootThickness = (narrow ? 0.125 : 0.105) * (0.4 + 0.6 * filmStrength);

    for (let i = 0; i <= steps; i += 1) {
      const s = i / steps;
      const v = vTop + (vRoot - vTop) * s;
      const hw = cavityHalfWidth(v, narrow);
      const wallX = cx + side * hw * rx;
      const wallY = cy + v * ry;
      outer.push([wallX + side * 4, wallY]);

      const sheetThickness = 0.024 * Math.sin(Math.PI * Math.min(1, s * 1.1)) * filmStrength;
      const filletFlare = rootThickness * Math.pow(s, 2.4);
      const inward = (sheetThickness + filletFlare) * rx;
      inner.push([wallX - side * inward, wallY]);
      sheenPts.push([wallX - side * inward * 0.42, wallY]);
    }

    context.save();
    context.filter = `blur(${Math.max(0.8, rx * 0.014).toFixed(2)}px)`;
    context.beginPath();
    context.moveTo(outer[0][0], outer[0][1]);
    for (let i = 1; i <= steps; i += 1) context.lineTo(outer[i][0], outer[i][1]);
    for (let i = steps; i >= 0; i -= 1) context.lineTo(inner[i][0], inner[i][1]);
    context.closePath();

    const wallEdgeX = cx + side * rx * 0.95;
    const fadeEdgeX = wallEdgeX - side * rootThickness * rx * 1.15;
    const lateralGrad = context.createLinearGradient(wallEdgeX, 0, fadeEdgeX, 0);
    lateralGrad.addColorStop(0, palette.filmPeak);
    lateralGrad.addColorStop(0.55, palette.filmMid);
    lateralGrad.addColorStop(1, palette.filmFade);

    context.fillStyle = lateralGrad;
    context.globalAlpha = clamp(filmStrength * 0.85, 0, 0.85);
    context.fill();

    context.beginPath();
    context.moveTo(sheenPts[0][0], sheenPts[0][1]);
    for (let i = 1; i <= steps; i += 1) context.lineTo(sheenPts[i][0], sheenPts[i][1]);
    const sheenGrad = context.createLinearGradient(0, cy + vTop * ry, 0, cy + vRoot * ry);
    sheenGrad.addColorStop(0, 'rgba(255, 255, 255, 0)');
    sheenGrad.addColorStop(0.32, palette.glint);
    sheenGrad.addColorStop(0.78, palette.lipBack);
    sheenGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
    context.strokeStyle = sheenGrad;
    context.globalAlpha = clamp(filmStrength * 0.42, 0, 0.42);
    context.lineWidth = Math.max(0.9, rx * 0.016);
    context.stroke();
    context.restore();
  }

  function drawBakedTwinGlass(context, texture, layout, width, height, violet, percent, fluidState) {
    const { cavityHalfWidth, twinMeniscusRatio } = window.QuoBarGeminiFluid;
    context.clearRect(0, 0, width, height);
    context.save();
    const narrow = layout === 'narrow';
    const sampleMeniscus = tileHeight * twinMeniscusRatio(violet ? 0.24 : 0.82, narrow);
    const activeSurge = Boolean(fluidState?.active);

    if (!activeSurge) {
      const frame = Math.min(50, Math.max(0, percent / 2));
      const lower = Math.floor(frame);
      const upperAlpha = frame - lower;
      const paint = (tile, opacity) => {
        context.globalAlpha = opacity;
        const x = (tile % columns) * tileWidth;
        const y = (Math.floor(tile / columns) + (violet ? rowsPerColor : 0)) * tileHeight;
        context.drawImage(texture.frames, x, y, tileWidth, tileHeight, 0, 0, width, height);
      };
      paint(lower, 1);
      if (upperAlpha > 0) paint(lower + 1, upperAlpha);
      const position = twinMeniscusRatio(frame / 50, narrow);
      const meniscus = position * height;
      context.save();
      context.globalAlpha = narrow ? 0.96 : Math.min(1, frame / 3, (51 - frame) / 2);
      context.globalCompositeOperation = 'source-atop';
      const cavityX = Number(violet) * tileWidth;
      const cavityY = narrow ? tileHeight : 0;
      if (meniscus > 0) {
        context.drawImage(texture.cavity, cavityX, cavityY, tileWidth, sampleMeniscus, 0, 0, width, meniscus);
      }
      if (meniscus < height) {
        context.drawImage(texture.cavity, cavityX, cavityY + sampleMeniscus, tileWidth, tileHeight - sampleMeniscus, 0, meniscus, width, height - meniscus);
      }
      context.restore();
      if (frame > 0 && frame < 50) {
        const power = narrow ? 4 : 2;
        const chord = Math.max(0, 1 - Math.abs(2 * position - 1) ** power) ** (1 / power);
        const span = width * chord;
        const depth = height * (narrow ? 0.115 : 0.11) * Math.min(1, frame / 5, (50 - frame) / 4);
        context.save();
        context.globalAlpha = narrow ? 0.5 : 0.19;
        context.globalCompositeOperation = 'source-atop';
        const row = (narrow ? 2 : 0) + Number(violet);
        context.drawImage(texture.waterline, 0, row * 16, tileWidth, 16, (width - span) / 2, position * height - depth / 2, span, depth);
        context.restore();
      }
      context.globalAlpha = 1;
      context.globalCompositeOperation = 'source-atop';
      const foot = 4 + (narrow ? 2 : 0) + Number(violet);
      const sampleHeight = height * (narrow ? 0.22 : 0.28);
      context.globalAlpha = Math.min(1, Math.max(0, percent / 21)) * (narrow ? 1 : 0.35);
      context.drawImage(texture.waterline, 0, foot * 16, tileWidth, 16, width * 0.07, height * 0.95 - sampleHeight, width * 0.86, sampleHeight);
      context.globalAlpha = narrow ? 1 : 0.34;
      context.drawImage(texture.reflections, violet ? tileWidth : 0, narrow ? tileHeight : 0, tileWidth, tileHeight, 0, 0, width, height);
      context.restore();
      return;
    }

    const level = clamp(percent / 100, 0, 1);
    const colorRowOffset = violet ? rowsPerColor : 0;
    const cavityX = Number(violet) * tileWidth;
    const cavityY = narrow ? tileHeight : 0;
    const cavityAlpha = narrow ? 0.96 : clamp(level * 12, 0.35, 1);
    const surgeBlend = clamp((fluidState?.intensity ?? 0) * 1.6, 0, 1);

    context.drawImage(texture.frames, 0, colorRowOffset * tileHeight, tileWidth, tileHeight, 0, 0, width, height);
    context.save();
    context.globalCompositeOperation = 'source-atop';
    context.globalAlpha = cavityAlpha;
    context.drawImage(texture.cavity, cavityX, cavityY, tileWidth, sampleMeniscus, 0, 0, width, height);
    context.restore();

    if (level > 0.004 && fluidState) {
      const cx = width * 0.5;
      const cy = height * 0.5;
      const rx = width * 0.5;
      const ry = height * 0.5;
      const surfSteps = 32;
      const surfPts = [];
      let minSurfY = height;
      for (let i = 0; i <= surfSteps; i += 1) {
        const xi = -1 + (2 * i) / surfSteps;
        const sv = fluidState.surfaceV(xi);
        const hw = cavityHalfWidth(sv, narrow);
        const px = cx + xi * hw * rx;
        const py = cy + sv * ry;
        if (py < minSurfY) minSurfY = py;
        surfPts.push([px, py]);
      }

      const bulkPath = new Path2D();
      bulkPath.moveTo(-4, surfPts[0][1]);
      for (let i = 0; i <= surfSteps; i += 1) bulkPath.lineTo(surfPts[i][0], surfPts[i][1]);
      bulkPath.lineTo(width + 4, surfPts[surfSteps][1]);
      bulkPath.lineTo(width + 4, height + 4);
      bulkPath.lineTo(-4, height + 4);
      bulkPath.closePath();

      context.save();
      context.clip(bulkPath);
      context.globalCompositeOperation = 'source-atop';
      const fullTileX = (50 % columns) * tileWidth;
      const fullTileY = (Math.floor(50 / columns) + colorRowOffset) * tileHeight;
      context.globalAlpha = clamp(level / 0.045, 0.35, 1);
      context.drawImage(texture.frames, fullTileX, fullTileY, tileWidth, tileHeight, 0, 0, width, height);

      const wetTop = clamp(minSurfY - height * 0.02, 0, height - 1);
      context.globalAlpha = cavityAlpha;
      context.drawImage(texture.cavity, cavityX, cavityY + sampleMeniscus, tileWidth, tileHeight - sampleMeniscus, 0, wetTop, width, height - wetTop);

      const foot = 4 + (narrow ? 2 : 0) + Number(violet);
      const sampleHeight = height * (narrow ? 0.22 : 0.28);
      const footShift = -fluidState.tilt * width * 0.08;
      context.globalAlpha = Math.min(1, Math.max(0, percent / 21)) * (narrow ? 1 : 0.35);
      context.drawImage(texture.waterline, 0, foot * 16, tileWidth, 16, width * 0.07 + footShift, height * 0.95 - sampleHeight, width * 0.86, sampleHeight);
      context.restore();

      context.save();
      context.globalCompositeOperation = 'source-atop';
      drawClingingFilm(context, cx, cy, rx, ry, narrow, violet, -1, fluidState.wetL, fluidState.edgeL, fluidState.filmL);
      drawClingingFilm(context, cx, cy, rx, ry, narrow, violet, 1, fluidState.wetR, fluidState.edgeR, fluidState.filmR);

      if (surgeBlend > 0.01) {
        const palette = violet ? clingColors.violet : clingColors.blue;
        const bandHalf = Math.min(height * 0.075, height * 0.24 * level);
        const midY = surfPts[Math.floor(surfSteps / 2)][1];
        const lipPath = new Path2D();
        lipPath.moveTo(surfPts[0][0] - 2, surfPts[0][1]);
        for (let i = 1; i <= surfSteps; i += 1) {
          lipPath.lineTo(surfPts[i][0], surfPts[i][1] - bandHalf * Math.sin((i / surfSteps) * Math.PI));
        }
        lipPath.lineTo(surfPts[surfSteps][0] + 2, surfPts[surfSteps][1]);
        for (let i = surfSteps; i >= 0; i -= 1) {
          lipPath.lineTo(surfPts[i][0], surfPts[i][1] + bandHalf * Math.sin((i / surfSteps) * Math.PI));
        }
        lipPath.closePath();

        context.save();
        context.filter = `blur(${Math.max(1, height * 0.016).toFixed(2)}px)`;
        const lipGrad = context.createLinearGradient(0, midY - bandHalf, 0, midY + bandHalf);
        lipGrad.addColorStop(0, 'rgba(255, 255, 255, 0)');
        lipGrad.addColorStop(0.28, palette.lipBack);
        lipGrad.addColorStop(0.54, palette.lipCenter);
        lipGrad.addColorStop(0.78, palette.lipFront);
        lipGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
        context.globalAlpha = Math.min(1, level * 5) * (narrow ? 0.64 : 0.48) * surgeBlend;
        context.fillStyle = lipGrad;
        context.fill(lipPath);
        context.restore();
      }

      const leftPt = surfPts[0];
      const rightPt = surfPts[surfSteps];
      const chordLen = Math.hypot(rightPt[0] - leftPt[0], rightPt[1] - leftPt[1]);
      const angle = Math.atan2(rightPt[1] - leftPt[1], rightPt[0] - leftPt[0]);
      const wlDepth = height * (narrow ? 0.115 : 0.11) * Math.min(1, level * 5);
      const wlRow = (narrow ? 2 : 0) + Number(violet);
      context.save();
      context.translate((leftPt[0] + rightPt[0]) * 0.5, (leftPt[1] + rightPt[1]) * 0.5);
      context.rotate(angle);
      context.globalAlpha = Math.min(1, level * 5) * (narrow ? 0.48 : 0.22);
      context.drawImage(texture.waterline, 0, wlRow * 16, tileWidth, 16, -chordLen * 0.5, -wlDepth * 0.5, chordLen, wlDepth);
      context.restore();
      context.restore();
    }

    context.globalCompositeOperation = 'source-atop';
    context.globalAlpha = narrow ? 1 : 0.34;
    context.drawImage(texture.reflections, violet ? tileWidth : 0, narrow ? tileHeight : 0, tileWidth, tileHeight, 0, 0, width, height);
    context.restore();
  }

  window.QuoBarTwinGlass = { loadTwinGlass, getLoadedTwinGlass, drawBakedTwinGlass };
})();
