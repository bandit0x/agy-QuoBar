const VERTEX_SHADER = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aPosition;
void main() {
  gl_Position = vec4(aPosition, 0.0, 1.0);
}`;

const FRAGMENT_SHADER = `#version 300 es
precision highp float;

out vec4 outColor;
uniform vec2 uResolution;
uniform float uPixelRatio;
uniform float uTime;
uniform float uMotion;
uniform float uOpacity;

const float AIR_IOR = 1.0003;
const float GLASS_IOR = 1.52;
const float PI = 3.141592653589793;

float saturate(float value) {
  return clamp(value, 0.0, 1.0);
}

float linearStep(float edge0, float edge1, float value) {
  return clamp((value - edge0) / (edge1 - edge0), 0.0, 1.0);
}

float pow5(float value) {
  float squared = value * value;
  return squared * squared * value;
}

float roundedRectSdf(vec2 point, vec2 halfSize, float radius) {
  vec2 q = abs(point) - halfSize + radius;
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - radius;
}

float fresnelSchlick(float cosine, float f0) {
  return f0 + (1.0 - f0) * pow5(1.0 - saturate(cosine));
}

float ggx(float roughness, float nDotL, float nDotV, float nDotH) {
  if (nDotL <= 0.0) return 0.0;
  float alpha2 = roughness * roughness;
  float denominator = PI * pow(nDotH * nDotH * (alpha2 - 1.0) + 1.0, 2.0);
  float distribution = alpha2 / max(denominator, 0.0001);
  float k = roughness * 0.5;
  float visibility = 1.0 / max(
    (nDotL * (1.0 - k) + k) * (nDotV * (1.0 - k) + k),
    0.0001
  );
  return nDotL * distribution * visibility;
}

vec3 spectralRim(float angle, float rim, float phase) {
  float red = pow(saturate(angle + 0.16 + phase), 4.0);
  float green = pow(saturate(angle + 0.02), 4.0);
  float blue = pow(saturate(angle - 0.13 - phase), 4.0);
  return vec3(red, green, blue) * rim;
}

void main() {
  vec2 fragment = vec2(gl_FragCoord.x, uResolution.y - gl_FragCoord.y);
  vec2 center = uResolution * 0.5;
  vec2 local = fragment - center;
  float ratio = uPixelRatio;
  float logicalHeight = uResolution.y / ratio;
  float radius = (logicalHeight < 100.0 ? 28.0 : 34.0) * ratio;
  vec2 halfSize = uResolution * 0.5 - vec2(0.75 * ratio);
  float sd = roundedRectSdf(local, halfSize, radius);
  float antialias = max(1.0, ratio);
  float mask = 1.0 - smoothstep(-antialias, 0.0, sd);
  if (mask <= 0.0) {
    outColor = vec4(0.0);
    return;
  }

  vec2 uv = fragment / uResolution;
  float edgeWidth = (logicalHeight < 100.0 ? 13.0 : 18.0) * ratio;
  float rim = pow(linearStep(-edgeWidth, 0.0, sd), 3.4);
  float wall = linearStep(-edgeWidth, -1.0 * ratio, sd);
  float wallCore = pow(wall, 1.45);

  float gradientStep = max(0.8 * ratio, 1.0);
  vec2 gradient = vec2(
    roundedRectSdf(local + vec2(gradientStep, 0.0), halfSize, radius)
      - roundedRectSdf(local - vec2(gradientStep, 0.0), halfSize, radius),
    roundedRectSdf(local + vec2(0.0, gradientStep), halfSize, radius)
      - roundedRectSdf(local - vec2(0.0, gradientStep), halfSize, radius)
  );
  vec2 edgeNormal = normalize(gradient + vec2(0.0001));
  vec3 normal = normalize(vec3(edgeNormal * mix(0.05, 1.42, rim), -1.0 + rim * 0.86));

  float topDome = exp(-pow((uv.x - 0.5) * 1.5, 2.0))
    * exp(-pow((uv.y + 0.02) * 3.1, 2.0));
  float sideDepth = pow(abs(uv.x - 0.5) * 2.0, 1.7);
  float bottomDepth = smoothstep(0.6, 1.0, uv.y);
  vec3 base = vec3(0.006, 0.026, 0.043);
  base += vec3(0.055, 0.13, 0.18) * topDome;
  base *= 1.0 - sideDepth * 0.18;
  base *= 1.0 - bottomDepth * 0.22;

  float opticalDepth = wallCore * (1.0 - rim * 0.34);
  vec3 absorption = exp(-vec3(0.52, 0.19, 0.08) * opticalDepth);
  vec3 glass = base * absorption;
  glass += vec3(0.025, 0.085, 0.12) * wallCore;

  vec3 view = vec3(0.0, 0.0, -1.0);
  float lightDrift = sin(uTime * 0.24) * 0.09 + uMotion * 0.16;
  vec3 light = normalize(vec3(-0.58 + lightDrift, -0.72, -0.5));
  vec3 halfVector = normalize(light + view);
  float nDotV = saturate(dot(normal, view));
  float nDotL = saturate(dot(normal, light));
  float nDotH = saturate(dot(normal, halfVector));
  float f0 = pow((GLASS_IOR - AIR_IOR) / (GLASS_IOR + AIR_IOR), 2.0);
  float fresnel = fresnelSchlick(nDotV, f0);
  float specular = ggx(0.22, nDotL, nDotV, nDotH);

  float lightAngle = dot(edgeNormal, normalize(vec2(-0.62 + lightDrift, -0.78)));
  float spectralPhase = sin(uTime * 0.19) * 0.025 + uMotion * 0.035;
  vec3 dispersion = spectralRim(abs(lightAngle), pow(rim, 1.55), spectralPhase);
  dispersion += spectralRim(abs(-lightAngle), pow(rim, 2.2), -spectralPhase).bgr * 0.38;

  glass = mix(glass, vec3(0.44, 0.75, 0.91), fresnel * rim * 0.7);
  glass += vec3(0.92, 0.985, 1.0) * specular * rim * 0.9;
  glass += dispersion * vec3(0.22, 0.35, 0.46);

  float outerLine = exp(-pow((sd + 0.9 * ratio) / (0.72 * ratio), 2.0));
  float innerLine = exp(-pow((sd + edgeWidth * 0.84) / (0.92 * ratio), 2.0));
  float internalBounce = exp(-pow((sd + edgeWidth * 0.48) / (2.8 * ratio), 2.0));
  glass += vec3(0.7, 0.92, 1.0) * outerLine * 0.54;
  glass += vec3(0.54, 0.88, 1.0) * innerLine * 0.42;
  glass += vec3(0.05, 0.26, 0.38) * internalBounce * 0.38;

  float topReflection = exp(-pow((uv.y - 0.022) / 0.018, 2.0))
    * smoothstep(0.03, 0.18, uv.x)
    * (1.0 - smoothstep(0.46, 0.78, uv.x));
  float lowerReflection = exp(-pow((uv.y - 0.965) / 0.028, 2.0))
    * smoothstep(0.12, 0.4, uv.x)
    * (1.0 - smoothstep(0.63, 0.92, uv.x));
  glass += vec3(0.78, 0.95, 1.0) * topReflection * 0.42;
  glass += vec3(0.1, 0.53, 0.68) * lowerReflection * 0.22;

  float alpha = mask * uOpacity * 0.98 * (0.84 + rim * 0.16);
  outColor = vec4(pow(max(glass, vec3(0.0)), vec3(0.92)), alpha);
}`;

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('Unable to create shell shader');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const detail = gl.getShaderInfoLog(shader) ?? 'Unknown shell shader error';
    gl.deleteShader(shader);
    throw new Error(detail);
  }
  return shader;
}

export function createOpticalShellRenderer(canvas) {
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    antialias: true,
    depth: false,
    premultipliedAlpha: true,
  });
  if (!gl) return null;

  const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
  const program = gl.createProgram();
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(program) ?? 'Unable to link shell program');
  }

  const quad = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  const uniforms = {
    resolution: gl.getUniformLocation(program, 'uResolution'),
    pixelRatio: gl.getUniformLocation(program, 'uPixelRatio'),
    time: gl.getUniformLocation(program, 'uTime'),
    motion: gl.getUniformLocation(program, 'uMotion'),
    opacity: gl.getUniformLocation(program, 'uOpacity'),
  };

  return {
    render(timeMs, motion = 0, opacity = 0.96) {
      const logicalWidth = canvas.clientWidth;
      const logicalHeight = canvas.clientHeight;
      if (logicalWidth <= 0 || logicalHeight <= 0) return;
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.max(1, Math.round(logicalWidth * ratio));
      const height = Math.max(1, Math.round(logicalHeight * ratio));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      gl.viewport(0, 0, width, height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(program);
      gl.uniform2f(uniforms.resolution, width, height);
      gl.uniform1f(uniforms.pixelRatio, ratio);
      gl.uniform1f(uniforms.time, timeMs / 1000);
      gl.uniform1f(uniforms.motion, motion);
      gl.uniform1f(uniforms.opacity, opacity);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
    destroy() {
      gl.deleteBuffer(quad);
      gl.deleteProgram(program);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
    },
  };
}
