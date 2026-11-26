(function () {
  const clamp = (value, minimum, maximum) => Math.max(minimum, Math.min(maximum, value));

  function seededVariation(seed, salt) {
    const value = Math.sin((seed + salt) * 12989.8) * 43758.5453;
    return (value - Math.floor(value)) * 2 - 1;
  }

  function deriveFluidDynamics(remainingPercent, chamberSeed) {
    const depth = clamp(remainingPercent, 0, 100) / 100;
    const seed = ((chamberSeed % 1) + 1) % 1;
    const phaseOffset = seed * Math.PI * 2;
    const freeSpace = Math.sin(Math.PI * depth);
    return {
      tension: 0.25 - depth * 0.13 + seededVariation(seed, 0.17) * 0.025,
      damping: 0.925 + depth * 0.054 + seededVariation(seed, 0.41) * 0.006,
      surfaceImpulse: (0.5 + freeSpace * 1.15) * (1 + seededVariation(seed, 0.63) * 0.15),
      surfaceResponse: 0.92 + (1 - depth) * 0.18 + seededVariation(seed, 1.07) * 0.12,
      surfaceWaveFrequency: 3.5 - depth * 2.7 + seededVariation(seed, 1.31) * 0.3,
      surfaceRestoring: (0.014 + 0.12 * (1 - depth) ** 2) * (1 + seededVariation(seed, 1.53) * 0.2),
      surfaceMaxDisplacement: 13 * freeSpace ** 1.7,
      bodyImpulse: 0.6 + depth * 0.8 + seededVariation(seed, 0.79) * 0.25,
      bodyResponseX: 0.7 + depth * 0.6 + seededVariation(seed, 1.61) * 0.2,
      bodyResponseY: 0.93 + (1 - depth) * 0.2 + seededVariation(seed, 1.83) * 0.14,
      bodyCrossCoupling: Math.sin(phaseOffset * 1.37) * 0.24,
      bodyDamping: 0.925 + depth * 0.052 + seededVariation(seed, 2.11) * 0.012,
      timeScale: 1.3 - depth * 0.62 + seededVariation(seed, 0.93) * 0.18,
      flowScale: 0.78 + depth * 0.38 + seededVariation(seed, 2.37) * 0.18,
      phaseOffset,
    };
  }

  function ambientBreezeOffset(normalizedX, timeMs, active, phaseOffset = 0) {
    const x = clamp(normalizedX, 0, 1);
    const timeSeconds = timeMs / 1000;
    const wave =
      Math.sin(x * 8.5 + timeSeconds * 0.28 + phaseOffset) * 0.42
      + Math.sin(x * 15.5 - timeSeconds * 0.19 - phaseOffset * 0.73) * 0.16;
    return wave * (active ? 0.18 : 0.72);
  }

  class FluidImpulseLag {
    constructor() { this.wall = [0, 0]; this.body = [0, 0]; }
    push(x, y, released) {
      const gain = released ? 2.15 : 1;
      this.wall[0] += clamp(x, -2.4, 2.4) * gain;
      this.wall[1] += clamp(y, -2, 2) * gain;
    }
    step(elapsedMs) {
      const interval = elapsedMs / 130;
      const decay = Math.exp(-interval);
      const delivered = [0, 0];
      for (let i = 0; i < 2; i += 1) {
        const wall = this.wall[i], body = this.body[i];
        this.wall[i] = wall * decay;
        this.body[i] = (body + wall * interval) * decay;
        delivered[i] = wall + body - this.wall[i] - this.body[i];
      }
      if (Math.max(...this.wall.map(Math.abs), ...this.body.map(Math.abs)) < 0.001) {
        this.reset();
        return null;
      }
      return delivered;
    }
    reset() { this.wall.fill(0); this.body.fill(0); }
  }

  class FluidSurface {
    constructor(nodeCount = 56) {
      this.heights = new Float32Array(nodeCount);
      this.velocities = new Float32Array(nodeCount);
      this.accelerations = new Float32Array(nodeCount);
      this.energy = 0;
      this.configure(deriveFluidDynamics(50, 0.5));
    }
    configure(dynamics) {
      this.tension = dynamics.tension; this.damping = dynamics.damping;
      this.surfaceImpulse = dynamics.surfaceImpulse; this.surfaceResponse = dynamics.surfaceResponse;
      this.surfaceWaveFrequency = dynamics.surfaceWaveFrequency; this.surfaceWavePhase = dynamics.phaseOffset;
      this.surfaceRestoring = dynamics.surfaceRestoring; this.surfaceMaxDisplacement = dynamics.surfaceMaxDisplacement;
      this.timeScale = dynamics.timeScale;
    }
    disturb(accelerationX, accelerationY, release = false) {
      const horizontal = clamp(accelerationX, -2.4, 2.4);
      const vertical = clamp(accelerationY, -2, 2);
      const strength = (release ? 1.16 : 0.52) * this.surfaceImpulse;
      const last = this.heights.length - 1;
      for (let index = 0; index <= last; index += 1) {
        const normalized = index / last;
        const wallBias = (normalized - 0.5) * 2;
        const primaryWave = Math.sin(normalized * Math.PI * this.surfaceWaveFrequency + this.surfaceWavePhase);
        const secondaryWave = Math.sin(normalized * Math.PI * (this.surfaceWaveFrequency * 1.65 + 0.35) - this.surfaceWavePhase * 0.61);
        const responseProfile = clamp(1 + primaryWave * 0.42 + secondaryWave * 0.18, 0.42, 1.58);
        const pressurePulse = Math.sin(normalized * Math.PI) * vertical * 0.12 * responseProfile;
        this.velocities[index] += (-horizontal * wallBias * strength * responseProfile + pressurePulse) * this.surfaceResponse;
      }
      this.energy = Math.max(this.energy, Math.abs(horizontal) * 8 + Math.abs(vertical) * 3 + 0.8);
    }
    step(frameScale = 1) {
      const scale = clamp(frameScale * this.timeScale, 0.35, 2);
      const steps = Math.ceil(scale);
      for (let s = 0; s < steps; s += 1) if (!this.stepOnce(scale / steps)) return false;
      return true;
    }
    stepOnce(scale) {
      const count = this.heights.length;
      let total = 0, kinetic = 0;
      for (let i = 0; i < count; i += 1) {
        const left = i === 0 ? this.heights[1] : this.heights[i - 1];
        const right = i === count - 1 ? this.heights[count - 2] : this.heights[i + 1];
        const wallSpring = this.surfaceRestoring * (i === 0 || i === count - 1 ? 1.4 : 1);
        this.accelerations[i] = (left + right - 2 * this.heights[i]) * this.tension - this.heights[i] * wallSpring;
      }
      for (let i = 0; i < count; i += 1) {
        this.velocities[i] = (this.velocities[i] + this.accelerations[i] * scale) * Math.pow(this.damping, scale);
        this.heights[i] = clamp(this.heights[i] + this.velocities[i] * scale, -this.surfaceMaxDisplacement, this.surfaceMaxDisplacement);
        total += this.heights[i];
        kinetic += Math.abs(this.velocities[i]) + Math.abs(this.heights[i]) * 0.035;
      }
      const mean = total / count;
      let peak = 0;
      for (let i = 0; i < count; i += 1) { this.heights[i] -= mean; peak = Math.max(peak, Math.abs(this.heights[i])); }
      if (peak > this.surfaceMaxDisplacement) {
        const correction = this.surfaceMaxDisplacement / peak;
        for (let i = 0; i < count; i += 1) this.heights[i] *= correction;
      }
      this.energy = this.energy * Math.pow(0.974, scale) + kinetic / count;
      if (this.energy < 0.055 && kinetic / count < 0.045) { this.reset(); return false; }
      return true;
    }
    reset() { this.energy = 0; this.heights.fill(0); this.velocities.fill(0); }
  }

  class FluidBodyMomentum {
    constructor() { this.momentumX = 0; this.momentumY = 0; this.displacementX = 0; this.displacementY = 0; this.configure(deriveFluidDynamics(50, 0.5)); }
    configure(dynamics) {
      this.impulseScale = dynamics.bodyImpulse; this.responseX = dynamics.bodyResponseX;
      this.responseY = dynamics.bodyResponseY; this.crossCoupling = dynamics.bodyCrossCoupling;
      this.damping = dynamics.bodyDamping; this.timeScale = dynamics.timeScale;
    }
    disturb(accelerationX, accelerationY, release = false) {
      const impulse = (release ? 0.18 : 0.085) * this.impulseScale;
      const inputX = clamp(accelerationX, -2.4, 2.4), inputY = clamp(accelerationY, -2, 2);
      this.momentumX = clamp(this.momentumX + (inputX * this.responseX + inputY * this.crossCoupling) * impulse, -2.8, 2.8);
      this.momentumY = clamp(this.momentumY + (inputY * this.responseY + inputX * this.crossCoupling * 0.65) * impulse, -2.2, 2.2);
    }
    step(frameScale = 1) {
      const scale = clamp(frameScale * this.timeScale, 0.35, 2);
      this.displacementX += this.momentumX * scale * 0.032;
      this.displacementY += this.momentumY * scale * 0.025;
      this.momentumX *= Math.pow(this.damping, scale);
      this.momentumY *= Math.pow(this.damping - 0.004, scale);
      return this.agitation > 0.008;
    }
    get offset() { return [this.displacementX, this.displacementY]; }
    get agitation() { return clamp(Math.hypot(this.momentumX, this.momentumY) / 2.2, 0, 1); }
    get lateralMomentum() { return clamp(this.momentumX / 2.2, -1, 1); }
    reset() { this.momentumX = 0; this.momentumY = 0; this.displacementX = 0; this.displacementY = 0; }
  }

  window.QuoBarFluid = { deriveFluidDynamics, ambientBreezeOffset, FluidImpulseLag, FluidSurface, FluidBodyMomentum };
})();
