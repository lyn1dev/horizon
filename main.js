(() => {
  'use strict';

  const canvas = document.getElementById('gl-canvas');
  const fallback = document.getElementById('fallback');

  const gl =
    canvas.getContext('webgl2', {
      antialias: false,
      alpha: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    }) ||
    canvas.getContext('webgl', {
      antialias: false,
      alpha: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });

  if (!gl) {
    fallback.hidden = false;
    return;
  }

  const isWebGL2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
  const floatColorExt = isWebGL2 ? gl.getExtension('EXT_color_buffer_float') : null;
  const halfFloatExt = isWebGL2 ? gl.getExtension('EXT_color_buffer_half_float') : gl.getExtension('OES_texture_half_float');
  const halfFloatLinearExt = isWebGL2 ? true : gl.getExtension('OES_texture_half_float_linear');
  const useFloatRT = Boolean(isWebGL2 && floatColorExt) || Boolean(!isWebGL2 && halfFloatExt && halfFloatLinearExt);

  // If RGBA8 fallback is used, pack HDR radiance scaled by 1/HDR_SCALE
  const HDR_SCALE = useFloatRT ? 1.0 : 4.2;

  /* ------------------------------------------------------------
   * Shaders (GLSL ES 1.00 — works on WebGL1 & WebGL2)
   * ------------------------------------------------------------ */
  const VERT_SRC = `
    attribute vec2 aPos;
    varying vec2 vUv;
    void main() {
      vUv = aPos * 0.5 + 0.5;
      gl_Position = vec4(aPos, 0.0, 1.0);
    }
  `;

  const SCENE_FRAG_SRC = `
    precision highp float;

    varying vec2 vUv;

    uniform vec2  uRes;
    uniform float uTime;
    uniform vec3  uCamPos;
    uniform mat3  uCamMat;
    uniform float uFov;
    uniform float uMass;
    uniform float uSpin;
    uniform float uDoppler;
    uniform float uExposure;
    uniform float uPalette;
    uniform float uHdrScale;
    uniform float uQuality;

    // ---------------------------------------------------------
    // Hash & value noise (seamless, branch-free, GPU-fast)
    // ---------------------------------------------------------
    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    float hash13(vec3 p3) {
      p3 = fract(p3 * 0.1031);
      p3 += dot(p3, p3.zyx + 31.32);
      return fract((p3.x + p3.y) * p3.z);
    }

    vec3 hash33(vec3 p3) {
      p3 = fract(p3 * vec3(0.1031, 0.1030, 0.0973));
      p3 += dot(p3, p3.yxz + 33.33);
      return fract((p3.xxy + p3.yxx) * p3.zyx);
    }

    float noise2(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      return mix(
        mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),
        mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x),
        u.y
      );
    }

    float noise3(vec3 p) {
      vec3 i = floor(p);
      vec3 f = fract(p);
      vec3 u = f * f * (3.0 - 2.0 * f);
      float n000 = hash13(i);
      float n100 = hash13(i + vec3(1.0, 0.0, 0.0));
      float n010 = hash13(i + vec3(0.0, 1.0, 0.0));
      float n110 = hash13(i + vec3(1.0, 1.0, 0.0));
      float n001 = hash13(i + vec3(0.0, 0.0, 1.0));
      float n101 = hash13(i + vec3(1.0, 0.0, 1.0));
      float n011 = hash13(i + vec3(0.0, 1.0, 1.0));
      float n111 = hash13(i + vec3(1.0, 1.0, 1.0));
      return mix(
        mix(mix(n000, n100, u.x), mix(n010, n110, u.x), u.y),
        mix(mix(n001, n101, u.x), mix(n011, n111, u.x), u.y),
        u.z
      );
    }

    const mat2 ROT = mat2(0.80, -0.60, 0.60, 0.80);

    float fbm2(vec2 p) {
      float v = 0.0;
      float a = 0.52;
      for (int i = 0; i < 4; i++) {
        v += a * noise2(p);
        p = ROT * p * 2.07 + vec2(11.3, 7.1);
        a *= 0.49;
      }
      return v;
    }

    // ---------------------------------------------------------
    // Color palettes: 0 = SOLAR, 1 = HELIUM, 2 = CRIMSON, 3 = MONO
    // ---------------------------------------------------------
    vec3 samplePalette(float t, float idx) {
      t = clamp(t, 0.0, 1.0);

      // Solar (Interstellar amber / molten gold / cream)
      vec3 s = mix(vec3(0.18, 0.025, 0.008), vec3(0.95, 0.28, 0.04), smoothstep(0.0, 0.42, t));
      s = mix(s, vec3(1.35, 0.72, 0.22), smoothstep(0.32, 0.76, t));
      s = mix(s, vec3(1.95, 1.78, 1.48), smoothstep(0.72, 1.0, t));

      // Helium (deep indigo / electric cyan / ice-blue incandescent core)
      vec3 h = mix(vec3(0.03, 0.025, 0.16), vec3(0.06, 0.24, 0.88), smoothstep(0.0, 0.36, t));
      h = mix(h, vec3(0.14, 0.78, 1.18), smoothstep(0.28, 0.68, t));
      h = mix(h, vec3(1.12, 1.58, 1.95), smoothstep(0.68, 0.92, t));
      h = mix(h, vec3(2.15, 2.32, 2.45), smoothstep(0.88, 1.0, t));

      // Crimson (obsidian / deep ruby / fiery peach)
      vec3 c = mix(vec3(0.10, 0.008, 0.025), vec3(0.86, 0.07, 0.16), smoothstep(0.0, 0.44, t));
      c = mix(c, vec3(1.42, 0.36, 0.24), smoothstep(0.34, 0.78, t));
      c = mix(c, vec3(2.05, 1.68, 1.56), smoothstep(0.74, 1.0, t));

      // Mono (archival silver / platinum)
      vec3 m = mix(vec3(0.08, 0.09, 0.11), vec3(0.55, 0.60, 0.68), smoothstep(0.0, 0.48, t));
      m = mix(m, vec3(1.15, 1.20, 1.28), smoothstep(0.42, 0.80, t));
      m = mix(m, vec3(1.92, 1.96, 2.02), smoothstep(0.76, 1.0, t));

      if (idx < 0.5) return s;
      if (idx < 1.5) return h;
      if (idx < 2.5) return c;
      return m;
    }

    vec3 nebulaTint(float idx) {
      if (idx < 0.5) return vec3(0.08, 0.045, 0.032);
      if (idx < 1.5) return vec3(0.030, 0.052, 0.105);
      if (idx < 2.5) return vec3(0.082, 0.022, 0.036);
      return vec3(0.050, 0.054, 0.062);
    }

    // ---------------------------------------------------------
    // Seamless 3D starfield + faint galactic plane
    // ---------------------------------------------------------
    vec3 starLayer(vec3 d, float scale, float density) {
      vec3 p = d * scale;
      vec3 i = floor(p);
      vec3 f = fract(p) - 0.5;
      vec3 rnd = hash33(i);
      vec3 offset = (rnd - 0.5) * 0.60;
      float dist = length(f - offset);
      float mask = step(density, rnd.z);
      float sharp = smoothstep(0.14, 0.0, dist);
      float core = sharp * sharp;
      // Subtle star temperature tint
      vec3 col = mix(vec3(0.66, 0.84, 1.25), vec3(1.22, 0.92, 0.68), rnd.x);
      float twinkle = 0.88 + 0.12 * sin(uTime * 1.4 + rnd.y * 48.0);
      return col * core * mask * (0.75 + 1.45 * fract(rnd.y * 17.3)) * twinkle;
    }

    vec3 sampleSky(vec3 d) {
      // Slightly tilted galactic dust band so lensing warp pops unmistakably
      vec3 g = normalize(vec3(d.x * 0.94 - d.y * 0.34, d.y * 0.90 + d.x * 0.34 + d.z * 0.22, d.z));
      float band = exp(-abs(g.y) * 4.4);
      float dust = noise3(g * 3.8 + vec3(0.0, 1.7, 0.0)) * 0.65 +
                   noise3(g * 8.6 + vec3(3.1, -0.8, 2.3)) * 0.35;
      float lane = smoothstep(0.28, 0.78, dust);

      vec3 sky = vec3(0.001, 0.002, 0.004);
      sky += nebulaTint(uPalette) * band * (0.35 + 1.15 * lane);
      sky += nebulaTint(uPalette) * 0.16 * noise3(d * 2.4 + vec3(2.4, 0.5, -1.2));

      sky += starLayer(d, 58.0, 0.895) * 1.35;
      sky += starLayer(d, 118.0, 0.88) * 0.92;
      sky += starLayer(d, 195.0, 0.94) * 1.85;
      return sky;
    }

    // ---------------------------------------------------------
    // Seamless swirling accretion disk shader
    // ---------------------------------------------------------
    vec4 shadeDisk(vec3 hit, vec3 rayDir, float rs, float rIn, float rOut) {
      float rad = length(hit.xz);
      if (rad < rIn || rad > rOut) return vec4(0.0);

      float rn = clamp((rad - rIn) / (rOut - rIn), 0.0, 1.0);

      // Keplerian differential angular velocity (inner rings whip faster!)
      float omega = uSpin * 2.65 / pow(max(rad / rs, 0.65), 1.32);
      float twist = uTime * omega * 0.38 - 3.9 * log(max(rad / rs, 0.35));
      float cs = cos(twist);
      float sn = sin(twist);
      vec2 rp1 = mat2(cs, -sn, sn, cs) * (hit.xz / rs);

      float twist2 = uTime * omega * 0.54 - 5.2 * log(max(rad / rs, 0.35));
      float cs2 = cos(twist2);
      float sn2 = sin(twist2);
      vec2 rp2 = mat2(cs2, -sn2, sn2, cs2) * (hit.xz / rs);

      float f1 = fbm2(rp1 * 0.78);
      float f2 = fbm2(rp2 * 1.65 + vec2(4.2, -3.1));

      // Fine photographic ringlets with dark Cassini-like lanes
      float rings = 0.5 + 0.5 * sin(rad / rs * 9.2 + f1 * 3.6 - uTime * 0.16 * uSpin);
      float fine  = 0.5 + 0.5 * sin(rad / rs * 21.5 + f2 * 4.1);
      float gap   = smoothstep(0.18, 0.62, 0.5 + 0.5 * sin(rad / rs * 4.4 + f1 * 1.8));

      float structure = mix(f1, f2, 0.46);
      structure *= 0.45 + 0.55 * rings;
      structure *= 0.74 + 0.26 * fine;
      structure *= 0.38 + 0.62 * gap;
      structure = smoothstep(0.06, 0.78, structure);

      // Smooth radial fade: crisp incandescent inner edge, wispy outer rim
      float innerEdge = smoothstep(0.0, 0.075, rn);
      float outerEdge = pow(max(1.0 - rn, 0.0), 2.15);
      float hotInner = exp(-rn * 6.8);
      float radialEnv = innerEdge * outerEdge;

      // Relativistic Doppler beaming + gravitational redshift
      vec3 tangVel = normalize(vec3(-hit.z, 0.0, hit.x) + vec3(1e-6));
      float beta = clamp(sqrt(0.46 * rs / max(rad, rs * 0.95)), 0.0, 0.58);
      float cosTheta = dot(-rayDir, tangVel);
      float dopplerRaw = 1.0 + beta * cosTheta * 1.55;
      float doppler = mix(1.0, clamp(pow(max(dopplerRaw, 0.18), 1.50), 0.26, 2.25), clamp(uDoppler, 0.0, 1.6));
      float gravRedshift = sqrt(clamp(1.0 - rs / max(rad, rs * 1.12), 0.2, 1.0));

      float temp = clamp(0.12 + 0.78 * (1.0 - rn) * (0.42 + 0.78 * structure) + hotInner * 0.58, 0.0, 1.0);
      temp = clamp(temp + (doppler - 1.0) * 0.16, 0.0, 1.0);

      vec3 col = samplePalette(temp, uPalette);
      float density = clamp(radialEnv * (0.18 + 0.95 * structure + hotInner * 0.38), 0.0, 0.92);
      float brightness = (0.34 + 1.42 * hotInner + 0.98 * structure) * doppler * (0.62 + 0.38 * gravRedshift);

      return vec4(col * brightness * radialEnv * 1.10, density);
    }

    // Exact Schwarzschild null geodesic acceleration
    vec3 geodesicAcc(vec3 p, float rs, float h2) {
      float r2 = max(dot(p, p), 0.01);
      float r = sqrt(r2);
      return -1.5 * rs * h2 * p / (r2 * r2 * r);
    }

    // ---------------------------------------------------------
    // Main geodesic integrator (RK4 for crisp circular shadow)
    // ---------------------------------------------------------
    void main() {
      vec2 uv = (gl_FragCoord.xy - 0.5 * uRes) / min(uRes.x, uRes.y);
      vec3 dir = normalize(uCamMat * normalize(vec3(uv, uFov)));

      float rs = uMass;
      float rHorizon = rs * 1.00;
      float rIn = rs * 2.55;
      float rOut = rs * 9.0;

      vec3 p = uCamPos;
      vec3 d = dir;

      vec3 accum = vec3(0.0);
      float trans = 1.0;
      float minR = 1e6;
      float totalBend = 0.0;
      bool captured = false;

      // Conserved specific angular momentum squared |p x d|^2
      vec3 hVec = cross(p, d);
      float h2 = dot(hVec, hVec);

      const int MAX_STEPS = 192;
      float stepMult = uQuality;

      for (int i = 0; i < MAX_STEPS; i++) {
        float r2 = max(dot(p, p), 0.01);
        float r = sqrt(r2);
        minR = min(minR, r);

        if (r <= rHorizon) {
          captured = true;
          break;
        }
        if (r > 48.0 && dot(p, d) > 0.0) {
          break;
        }
        if (trans < 0.015) {
          break;
        }

        // Fine adaptive stepping near photon sphere (1.5 rs) & equatorial plane
        float planeProx = clamp(abs(p.y) * 0.55, 0.0, 1.0);
        float baseDt = clamp((r - rHorizon * 0.85) * 0.078 + 0.010, 0.012, 0.58);
        if (r < rOut * 1.1 && r > rIn * 0.72) {
          baseDt = min(baseDt, mix(0.055, 0.16, planeProx));
        }
        float dt = baseDt * stepMult;

        // Exact Schwarzschild RK4 step (preserve |v| energy — do NOT re-normalize!)
        vec3 k1p = d;
        vec3 k1d = geodesicAcc(p, rs, h2);

        vec3 p2 = p + 0.5 * dt * k1p;
        vec3 k2p = d + 0.5 * dt * k1d;
        vec3 k2d = geodesicAcc(p2, rs, h2);

        vec3 p3 = p + 0.5 * dt * k2p;
        vec3 k3p = d + 0.5 * dt * k2d;
        vec3 k3d = geodesicAcc(p3, rs, h2);

        vec3 p4 = p + dt * k3p;
        vec3 k4p = d + dt * k3d;
        vec3 k4d = geodesicAcc(p4, rs, h2);

        vec3 pNext = p + (dt / 6.0) * (k1p + 2.0 * k2p + 2.0 * k3p + k4p);
        vec3 dNext = d + (dt / 6.0) * (k1d + 2.0 * k2d + 2.0 * k3d + k4d);

        vec3 dirPrev = normalize(d);
        vec3 dirNext = normalize(dNext);
        totalBend += length(dirNext - dirPrev);

        // Exact equatorial plane crossing (zero stepping rings)
        if ((p.y > 0.0 && pNext.y <= 0.0) || (p.y < 0.0 && pNext.y >= 0.0)) {
          float denom = p.y - pNext.y;
          float tCross = abs(denom) > 1e-6 ? clamp(p.y / denom, 0.0, 1.0) : 0.5;
          vec3 hit = mix(p, pNext, tCross);
          vec4 disk = shadeDisk(hit, dirNext, rs, rIn, rOut);
          accum += trans * disk.rgb;
          trans *= (1.0 - disk.a);
        }

        // Subtle volumetric plasma halo strictly outside inner edge
        float radXZ = length(p.xz);
        if (radXZ > rIn && radXZ < rOut * 0.92) {
          float rn = clamp((radXZ - rIn) / (rOut - rIn), 0.0, 1.0);
          float thickness = mix(0.06, 0.34, rn) * rs;
          float yFade = exp(-(p.y * p.y) / max(thickness * thickness, 0.002));
          if (yFade > 0.03) {
            float glow = yFade * (1.0 - rn) * (1.0 - rn) * 0.018 * dt / max(rs, 0.25);
            vec3 hCol = samplePalette(clamp(0.80 - rn * 0.65, 0.0, 1.0), uPalette);
            accum += trans * hCol * glow;
          }
        }

        p = pNext;
        d = dNext;
      }

      // Escaped rays collect warped starfield + crisp photon ring glint
      if (!captured) {
        accum += trans * sampleSky(normalize(d));

        // Subtle anti-aliased critical photon ring glow (only on unobstructed background rays)
        float ringProx = exp(-pow((minR - rs * 1.56) / (rs * 0.14), 2.0));
        float bendBoost = smoothstep(1.45, 3.0, totalBend);
        float clearRay = smoothstep(0.45, 0.96, trans);
        accum += trans * clearRay * samplePalette(0.95, uPalette) * ringProx * bendBoost * 0.42;
      }
      // Captured rays remain pure infinite obsidian void (zero washed grey inside shadow!)

      accum *= uExposure;
      vec3 outCol = clamp(accum / uHdrScale, 0.0, 1.0);
      gl_FragColor = vec4(outCol, 1.0);
    }
  `;

  const BRIGHT_FRAG_SRC = `
    precision highp float;
    varying vec2 vUv;
    uniform sampler2D uTex;
    uniform float uHdrScale;
    uniform float uThreshold;

    void main() {
      vec3 c = texture2D(uTex, vUv).rgb * uHdrScale;
      float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
      float knee = uThreshold * 0.45;
      float soft = clamp(lum - uThreshold + knee, 0.0, 2.0 * knee);
      soft = (soft * soft) / max(4.0 * knee, 1e-4);
      float contrib = max(soft, lum - uThreshold) / max(lum, 1e-4);
      vec3 bright = c * contrib;
      gl_FragColor = vec4(clamp(bright / uHdrScale, 0.0, 1.0), 1.0);
    }
  `;

  const BLUR_FRAG_SRC = `
    precision highp float;
    varying vec2 vUv;
    uniform sampler2D uTex;
    uniform vec2 uDir;

    void main() {
      vec3 sum = texture2D(uTex, vUv).rgb * 0.2270270270;
      sum += texture2D(uTex, vUv + uDir * 1.3846153846).rgb * 0.3162162162;
      sum += texture2D(uTex, vUv - uDir * 1.3846153846).rgb * 0.3162162162;
      sum += texture2D(uTex, vUv + uDir * 3.2307692308).rgb * 0.0702702703;
      sum += texture2D(uTex, vUv - uDir * 3.2307692308).rgb * 0.0702702703;
      gl_FragColor = vec4(sum, 1.0);
    }
  `;

  const COMP_FRAG_SRC = `
    precision highp float;
    varying vec2 vUv;
    uniform sampler2D uScene;
    uniform sampler2D uBloom;
    uniform sampler2D uStreak;
    uniform vec2 uRes;
    uniform float uTime;
    uniform float uHdrScale;
    uniform float uBloomStrength;

    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    vec3 acesFilm(vec3 x) {
      const float a = 2.51;
      const float b = 0.03;
      const float c = 2.43;
      const float d = 0.59;
      const float e = 0.14;
      return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
    }

    void main() {
      vec2 centered = vUv - 0.5;
      float r2 = dot(centered, centered);

      // Subtle radial chromatic dispersion toward screen corners
      vec2 shift = centered * r2 * 0.008;
      vec3 scene;
      scene.r = texture2D(uScene, vUv + shift).r;
      scene.g = texture2D(uScene, vUv).g;
      scene.b = texture2D(uScene, vUv - shift).b;
      scene *= uHdrScale;

      vec3 bloom = texture2D(uBloom, vUv).rgb * uHdrScale;
      vec3 streak = texture2D(uStreak, vUv).rgb * uHdrScale;

      vec3 col = scene + bloom * (0.68 * uBloomStrength) + streak * (0.28 * uBloomStrength);

      // ACES filmic tone mapping
      col = acesFilm(col);

      // Soft cinematic vignette
      float vig = 1.0 - smoothstep(0.32, 0.98, length(centered * vec2(1.08, 1.0)));
      col *= mix(0.68, 1.0, vig);

      // Linear -> sRGB
      col = pow(max(col, 0.0), vec3(1.0 / 2.2));

      // Ultra-subtle archival film grain
      float grain = (hash12(gl_FragCoord.xy + fract(uTime * 13.7) * 512.0) - 0.5) * 0.022;
      col = clamp(col + grain, 0.0, 1.0);

      gl_FragColor = vec4(col, 1.0);
    }
  `;

  function compileShader(type, src) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      console.error('Shader compile error:', gl.getShaderInfoLog(sh));
      throw new Error(gl.getShaderInfoLog(sh) || 'Shader compile error');
    }
    return sh;
  }

  function createProgram(vsSrc, fsSrc) {
    const prog = gl.createProgram();
    gl.attachShader(prog, compileShader(gl.VERTEX_SHADER, vsSrc));
    gl.attachShader(prog, compileShader(gl.FRAGMENT_SHADER, fsSrc));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.error('Program link error:', gl.getProgramInfoLog(prog));
      throw new Error(gl.getProgramInfoLog(prog) || 'Program link error');
    }
    const uniforms = {};
    const count = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < count; i++) {
      const info = gl.getActiveUniform(prog, i);
      uniforms[info.name] = gl.getUniformLocation(prog, info.name);
    }
    return {
      program: prog,
      aPos: gl.getAttribLocation(prog, 'aPos'),
      u: uniforms,
    };
  }

  let progScene, progBright, progBlur, progComp;
  try {
    progScene = createProgram(VERT_SRC, SCENE_FRAG_SRC);
    progBright = createProgram(VERT_SRC, BRIGHT_FRAG_SRC);
    progBlur = createProgram(VERT_SRC, BLUR_FRAG_SRC);
    progComp = createProgram(VERT_SRC, COMP_FRAG_SRC);
  } catch {
    fallback.hidden = false;
    return;
  }

  // Fullscreen triangle buffer
  const quadBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);

  function bindQuad(prog) {
    gl.useProgram(prog.program);
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.enableVertexAttribArray(prog.aPos);
    gl.vertexAttribPointer(prog.aPos, 2, gl.FLOAT, false, 0, 0);
  }

  function makeFBO(w, h) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    if (useFloatRT && isWebGL2) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    } else if (useFloatRT && !isWebGL2) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, halfFloatExt.HALF_FLOAT_OES, null);
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    }

    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { fbo, tex, w, h };
  }

  function destroyFBO(target) {
    if (!target) return;
    gl.deleteFramebuffer(target.fbo);
    gl.deleteTexture(target.tex);
  }

  /* ------------------------------------------------------------
   * State & Camera Presets
   * ------------------------------------------------------------ */
  const PRESETS = {
    equator: { yaw: 0.35, pitch: 0.135, dist: 16.5, roll: -0.15 },
    graze: { yaw: 0.72, pitch: 0.048, dist: 11.4, roll: -0.20 },
    polar: { yaw: 0.15, pitch: 1.24, dist: 18.2, roll: 0.0 },
    einstein: { yaw: 0.0, pitch: 0.015, dist: 23.0, roll: -0.05 },
  };

  const DEFAULTS = {
    palette: 1,
    mass: 1.0,
    spin: 1.0,
    doppler: 0.95,
    exposure: 0.94,
    bloom: 0.68,
    quality: 'auto',
    autoDrift: true,
  };

  const state = {
    ...DEFAULTS,
    paused: false,
    zen: false,
    drawerOpen: false,
    simTime: 18.0,
    // Camera current & target (smooth inertia)
    yaw: PRESETS.equator.yaw,
    pitch: PRESETS.equator.pitch,
    dist: PRESETS.equator.dist,
    roll: PRESETS.equator.roll,
    tYaw: PRESETS.equator.yaw,
    tPitch: PRESETS.equator.pitch,
    tDist: PRESETS.equator.dist,
    tRoll: PRESETS.equator.roll,
    renderScale: 0.78,
    stepScale: 1.0,
  };

  document.body.dataset.palette = String(state.palette);

  /* ------------------------------------------------------------
   * Procedural Web Audio cosmic drone
   * ------------------------------------------------------------ */
  const audio = {
    ctx: null,
    master: null,
    filter: null,
    oscSub: null,
    oscFifth: null,
    oscShimmer: null,
    lfo: null,
    enabled: false,

    init() {
      if (this.ctx) return;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      const master = ctx.createGain();
      master.gain.value = 0.0;

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 180;
      filter.Q.value = 2.4;

      const sub = ctx.createOscillator();
      sub.type = 'sine';
      sub.frequency.value = 43.65; // F1

      const subGain = ctx.createGain();
      subGain.gain.value = 0.42;

      const fifth = ctx.createOscillator();
      fifth.type = 'sawtooth';
      fifth.frequency.value = 65.41; // C2
      const fifthGain = ctx.createGain();
      fifthGain.gain.value = 0.10;

      const shimmer = ctx.createOscillator();
      shimmer.type = 'triangle';
      shimmer.frequency.value = 130.81; // C3
      shimmer.detune.value = 6;
      const shimmerGain = ctx.createGain();
      shimmerGain.gain.value = 0.05;

      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.11;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = 45;
      lfo.connect(lfoGain);
      lfoGain.connect(filter.frequency);

      sub.connect(subGain).connect(filter);
      fifth.connect(fifthGain).connect(filter);
      shimmer.connect(shimmerGain).connect(filter);
      filter.connect(master).connect(ctx.destination);

      sub.start();
      fifth.start();
      shimmer.start();
      lfo.start();

      this.ctx = ctx;
      this.master = master;
      this.filter = filter;
      this.oscSub = sub;
      this.oscFifth = fifth;
      this.oscShimmer = shimmer;
      this.lfo = lfo;
    },

    toggle() {
      this.init();
      if (!this.ctx) {
        showToast('Web Audio unavailable');
        return false;
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume();
      }
      this.enabled = !this.enabled;
      const now = this.ctx.currentTime;
      this.master.gain.cancelScheduledValues(now);
      this.master.gain.setTargetAtTime(this.enabled ? 0.22 : 0.0, now, 0.25);
      showToast(this.enabled ? 'Horizon drone ON' : 'Horizon drone OFF');
      return this.enabled;
    },

    update(dist, mass, spin) {
      if (!this.ctx || !this.enabled) return;
      const now = this.ctx.currentTime;
      const prox = Math.max(0, Math.min(1, 1 - (dist - 4.2) / 18.0));
      const baseFreq = 38 + mass * 7 - prox * 6;
      this.oscSub.frequency.setTargetAtTime(baseFreq, now, 0.2);
      this.oscFifth.frequency.setTargetAtTime(baseFreq * 1.5, now, 0.2);
      this.oscShimmer.frequency.setTargetAtTime(baseFreq * 3.0 + spin * 4.0, now, 0.25);
      this.filter.frequency.setTargetAtTime(125 + prox * 210 + spin * 45, now, 0.25);
    },
  };

  /* ------------------------------------------------------------
   * Render targets management
   * ------------------------------------------------------------ */
  let rtScene = null;
  let rtBright = null;
  let rtBlurA = null;
  let rtBlurB = null;
  let rtStreakA = null;
  let rtStreakB = null;

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const dispW = Math.max(1, Math.floor(window.innerWidth * dpr));
    const dispH = Math.max(1, Math.floor(window.innerHeight * dpr));

    if (canvas.width !== dispW || canvas.height !== dispH) {
      canvas.width = dispW;
      canvas.height = dispH;
    }

    const scale =
      state.quality === 'high' ? 1.0 : state.quality === 'low' ? 0.52 : state.renderScale;

    const rw = Math.max(160, Math.floor(dispW * scale));
    const rh = Math.max(90, Math.floor(dispH * scale));
    const bw = Math.max(80, Math.floor(rw * 0.35));
    const bh = Math.max(45, Math.floor(rh * 0.35));
    const sw = Math.max(64, Math.floor(rw * 0.22));
    const sh = Math.max(36, Math.floor(rh * 0.16));

    if (rtScene && rtScene.w === rw && rtScene.h === rh) return;

    destroyFBO(rtScene);
    destroyFBO(rtBright);
    destroyFBO(rtBlurA);
    destroyFBO(rtBlurB);
    destroyFBO(rtStreakA);
    destroyFBO(rtStreakB);

    rtScene = makeFBO(rw, rh);
    rtBright = makeFBO(bw, bh);
    rtBlurA = makeFBO(bw, bh);
    rtBlurB = makeFBO(bw, bh);
    rtStreakA = makeFBO(sw, sh);
    rtStreakB = makeFBO(sw, sh);
  }

  /* ------------------------------------------------------------
   * Camera basis helper
   * ------------------------------------------------------------ */
  function computeCamera() {
    const cp = Math.cos(state.pitch);
    const sp = Math.sin(state.pitch);
    const cy = Math.cos(state.yaw);
    const sy = Math.sin(state.yaw);

    const pos = [state.dist * cp * sy, state.dist * sp, state.dist * cp * cy];

    // Forward looking at origin
    const lenP = Math.hypot(pos[0], pos[1], pos[2]) || 1;
    const fwd = [-pos[0] / lenP, -pos[1] / lenP, -pos[2] / lenP];

    // World up
    const up0 = Math.abs(fwd[1]) > 0.98 ? [0, 0, 1] : [0, 1, 0];

    // right = normalize(cross(fwd, up0))
    let rx = fwd[1] * up0[2] - fwd[2] * up0[1];
    let ry = fwd[2] * up0[0] - fwd[0] * up0[2];
    let rz = fwd[0] * up0[1] - fwd[1] * up0[0];
    const rl = Math.hypot(rx, ry, rz) || 1;
    rx /= rl;
    ry /= rl;
    rz /= rl;

    // up = cross(right, fwd)
    let ux = ry * fwd[2] - rz * fwd[1];
    let uy = rz * fwd[0] - rx * fwd[2];
    let uz = rx * fwd[1] - ry * fwd[0];

    // Apply subtle cinematic roll
    const cr = Math.cos(state.roll);
    const sr = Math.sin(state.roll);
    const rRot = [rx * cr + ux * sr, ry * cr + uy * sr, rz * cr + uz * sr];
    const uRot = [-rx * sr + ux * cr, -ry * sr + uy * cr, -rz * sr + uz * cr];

    // Column-major mat3 for GLSL: columns are right, up, forward
    const mat = new Float32Array([
      rRot[0], rRot[1], rRot[2],
      uRot[0], uRot[1], uRot[2],
      fwd[0], fwd[1], fwd[2],
    ]);

    return { pos, mat };
  }

  /* ------------------------------------------------------------
   * Render pass
   * ------------------------------------------------------------ */
  function renderFrame() {
    if (!rtScene) resize();

    const { pos, mat } = computeCamera();
    const aspect = rtScene.w / rtScene.h;
    const fov = aspect < 0.85 ? 0.96 : 1.06;
    const stepScale = state.quality === 'high' ? 0.82 : state.quality === 'low' ? 1.42 : state.stepScale;

    // 1. Geodesic raymarch -> rtScene
    gl.bindFramebuffer(gl.FRAMEBUFFER, rtScene.fbo);
    gl.viewport(0, 0, rtScene.w, rtScene.h);
    bindQuad(progScene);
    gl.uniform2f(progScene.u.uRes, rtScene.w, rtScene.h);
    gl.uniform1f(progScene.u.uTime, state.simTime);
    gl.uniform3f(progScene.u.uCamPos, pos[0], pos[1], pos[2]);
    gl.uniformMatrix3fv(progScene.u.uCamMat, false, mat);
    gl.uniform1f(progScene.u.uFov, fov);
    gl.uniform1f(progScene.u.uMass, state.mass);
    gl.uniform1f(progScene.u.uSpin, state.spin);
    gl.uniform1f(progScene.u.uDoppler, state.doppler);
    gl.uniform1f(progScene.u.uExposure, state.exposure);
    gl.uniform1f(progScene.u.uPalette, state.palette);
    gl.uniform1f(progScene.u.uHdrScale, HDR_SCALE);
    gl.uniform1f(progScene.u.uQuality, stepScale);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // 2. Bright extract -> rtBright
    gl.bindFramebuffer(gl.FRAMEBUFFER, rtBright.fbo);
    gl.viewport(0, 0, rtBright.w, rtBright.h);
    bindQuad(progBright);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, rtScene.tex);
    gl.uniform1i(progBright.u.uTex, 0);
    gl.uniform1f(progBright.u.uHdrScale, HDR_SCALE);
    gl.uniform1f(progBright.u.uThreshold, 0.96);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // 3. Soft isotropic bloom (2 ping-pong passes)
    bindQuad(progBlur);
    gl.uniform1i(progBlur.u.uTex, 0);
    for (let i = 0; i < 2; i++) {
      const spread = i === 0 ? 1.0 : 2.15;
      gl.bindFramebuffer(gl.FRAMEBUFFER, rtBlurA.fbo);
      gl.viewport(0, 0, rtBlurA.w, rtBlurA.h);
      gl.bindTexture(gl.TEXTURE_2D, i === 0 ? rtBright.tex : rtBlurB.tex);
      gl.uniform2f(progBlur.u.uDir, spread / rtBlurA.w, 0.0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      gl.bindFramebuffer(gl.FRAMEBUFFER, rtBlurB.fbo);
      gl.viewport(0, 0, rtBlurB.w, rtBlurB.h);
      gl.bindTexture(gl.TEXTURE_2D, rtBlurA.tex);
      gl.uniform2f(progBlur.u.uDir, 0.0, spread / rtBlurB.h);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    // 4. Horizontal anamorphic flare streak
    gl.bindFramebuffer(gl.FRAMEBUFFER, rtStreakA.fbo);
    gl.viewport(0, 0, rtStreakA.w, rtStreakA.h);
    gl.bindTexture(gl.TEXTURE_2D, rtBright.tex);
    gl.uniform2f(progBlur.u.uDir, 2.8 / rtStreakA.w, 0.0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.bindFramebuffer(gl.FRAMEBUFFER, rtStreakB.fbo);
    gl.viewport(0, 0, rtStreakB.w, rtStreakB.h);
    gl.bindTexture(gl.TEXTURE_2D, rtStreakA.tex);
    gl.uniform2f(progBlur.u.uDir, 6.2 / rtStreakB.w, 0.0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // 5. Final composite -> screen
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    bindQuad(progComp);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, rtScene.tex);
    gl.uniform1i(progComp.u.uScene, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, rtBlurB.tex);
    gl.uniform1i(progComp.u.uBloom, 1);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, rtStreakB.tex);
    gl.uniform1i(progComp.u.uStreak, 2);
    gl.uniform2f(progComp.u.uRes, canvas.width, canvas.height);
    gl.uniform1f(progComp.u.uTime, state.simTime);
    gl.uniform1f(progComp.u.uHdrScale, HDR_SCALE);
    gl.uniform1f(progComp.u.uBloomStrength, state.bloom);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /* ------------------------------------------------------------
   * Interaction (orbit, zoom, pinch)
   * ------------------------------------------------------------ */
  let dragging = false;
  let lastX = 0;
  let lastY = 0;
  let activePointers = new Map();
  let lastPinchDist = 0;

  function onPointerDown(e) {
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (activePointers.size === 1) {
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
    } else if (activePointers.size === 2) {
      dragging = false;
      const pts = [...activePointers.values()];
      lastPinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    }
    canvas.setPointerCapture(e.pointerId);
  }

  function onPointerMove(e) {
    if (!activePointers.has(e.pointerId)) return;
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointers.size === 2) {
      const pts = [...activePointers.values()];
      const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      if (lastPinchDist > 0) {
        state.tDist = clamp(state.tDist * (lastPinchDist / Math.max(d, 10)), 4.0, 28.0);
      }
      lastPinchDist = d;
      clearActivePreset();
      return;
    }

    if (!dragging) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;

    state.tYaw -= dx * 0.0052;
    state.tPitch = clamp(state.tPitch + dy * 0.0046, -1.45, 1.45);
    clearActivePreset();
  }

  function onPointerUp(e) {
    activePointers.delete(e.pointerId);
    if (activePointers.size < 2) lastPinchDist = 0;
    if (activePointers.size === 0) dragging = false;
  }

  function onWheel(e) {
    e.preventDefault();
    const factor = Math.exp(e.deltaY * 0.0011);
    state.tDist = clamp(state.tDist * factor, 4.0, 28.0);
  }

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerUp);
  canvas.addEventListener('wheel', onWheel, { passive: false });

  function clamp(v, lo, hi) {
    return Math.min(hi, Math.max(lo, v));
  }

  /* ------------------------------------------------------------
   * UI Wiring
   * ------------------------------------------------------------ */
  const elDist = document.getElementById('tel-dist');
  const elIncl = document.getElementById('tel-incl');
  const elDil = document.getElementById('tel-dil');
  const elFps = document.getElementById('tel-fps');
  const drawer = document.getElementById('drawer');
  const btnDrawer = document.getElementById('btn-drawer');
  const btnAudio = document.getElementById('btn-audio');
  const btnSnap = document.getElementById('btn-snap');
  const btnZen = document.getElementById('btn-zen');
  const btnZenExit = document.getElementById('btn-zen-exit');
  const btnReset = document.getElementById('btn-reset');
  const btnDrift = document.getElementById('btn-drift');
  const toastEl = document.getElementById('toast');

  let toastTimer = null;
  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 1800);
  }

  function setDrawer(open) {
    state.drawerOpen = open;
    drawer.classList.toggle('open', open);
    drawer.setAttribute('aria-hidden', String(!open));
    btnDrawer.setAttribute('aria-expanded', String(open));
  }

  function setZen(zen) {
    state.zen = zen;
    document.body.classList.toggle('zen', zen);
    btnZen.setAttribute('aria-pressed', String(zen));
    if (zen) setDrawer(false);
  }

  function clearActivePreset() {
    document.querySelectorAll('.preset-btn').forEach((b) => b.classList.remove('active'));
  }

  function applyPreset(name) {
    const p = PRESETS[name];
    if (!p) return;
    state.tYaw = p.yaw;
    state.tPitch = p.pitch;
    state.tDist = p.dist;
    state.tRoll = p.roll;
    document.querySelectorAll('.preset-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.preset === name);
    });
  }

  function takeSnapshot() {
    renderFrame();
    try {
      const url = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = url;
      a.download = `horizon-${Date.now()}.png`;
      a.click();
      showToast('Saved PNG frame');
    } catch {
      showToast('Snapshot failed');
    }
  }

  btnDrawer.addEventListener('click', () => setDrawer(!state.drawerOpen));
  btnAudio.addEventListener('click', () => {
    const on = audio.toggle();
    btnAudio.setAttribute('aria-pressed', String(on));
  });
  btnSnap.addEventListener('click', takeSnapshot);
  btnZen.addEventListener('click', () => setZen(!state.zen));
  btnZenExit.addEventListener('click', () => setZen(false));

  btnDrift.addEventListener('click', () => {
    state.autoDrift = !state.autoDrift;
    btnDrift.classList.toggle('active', state.autoDrift);
    btnDrift.setAttribute('aria-checked', String(state.autoDrift));
  });

  document.querySelectorAll('.preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => applyPreset(btn.dataset.preset));
  });

  document.querySelectorAll('.palette-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = Number(btn.dataset.palette);
      state.palette = p;
      document.body.dataset.palette = String(p);
      document.querySelectorAll('.palette-btn').forEach((b) => b.classList.toggle('active', b === btn));
    });
  });

  document.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.quality = btn.dataset.quality;
      document.querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
      resize();
    });
  });

  function bindSlider(id, outId, key, fmt) {
    const input = document.getElementById(id);
    const out = document.getElementById(outId);
    const sync = () => {
      state[key] = parseFloat(input.value);
      out.textContent = fmt(state[key]);
    };
    input.addEventListener('input', sync);
    return {
      reset() {
        input.value = String(DEFAULTS[key]);
        sync();
      },
    };
  }

  const sliders = [
    bindSlider('slider-mass', 'val-mass', 'mass', (v) => `${v.toFixed(2)} rₛ`),
    bindSlider('slider-spin', 'val-spin', 'spin', (v) => `${v.toFixed(2)}×`),
    bindSlider('slider-doppler', 'val-doppler', 'doppler', (v) => v.toFixed(2)),
    bindSlider('slider-exposure', 'val-exposure', 'exposure', (v) => v.toFixed(2)),
    bindSlider('slider-bloom', 'val-bloom', 'bloom', (v) => v.toFixed(2)),
  ];

  function resetAll() {
    Object.assign(state, DEFAULTS);
    sliders.forEach((s) => s.reset());
    document.body.dataset.palette = String(state.palette);
    document.querySelectorAll('.palette-btn').forEach((b) => {
      b.classList.toggle('active', Number(b.dataset.palette) === state.palette);
    });
    document.querySelectorAll('.seg-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.quality === state.quality);
    });
    btnDrift.classList.toggle('active', state.autoDrift);
    btnDrift.setAttribute('aria-checked', String(state.autoDrift));
    applyPreset('equator');
    resize();
    showToast('Defaults restored');
  }

  btnReset.addEventListener('click', resetAll);

  window.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT') return;
    const k = e.key.toLowerCase();
    if (k === ' ') {
      e.preventDefault();
      state.paused = !state.paused;
      showToast(state.paused ? 'Time paused' : 'Time resumed');
    } else if (k === 'h') {
      setZen(!state.zen);
    } else if (k === 't') {
      setDrawer(!state.drawerOpen);
    } else if (k === 'm') {
      const on = audio.toggle();
      btnAudio.setAttribute('aria-pressed', String(on));
    } else if (k === 'p') {
      takeSnapshot();
    } else if (k === 'r') {
      resetAll();
    } else if (k === '1') {
      applyPreset('equator');
    } else if (k === '2') {
      applyPreset('graze');
    } else if (k === '3') {
      applyPreset('polar');
    } else if (k === '4') {
      applyPreset('einstein');
    }
  });

  window.addEventListener('resize', resize);

  /* ------------------------------------------------------------
   * Animation loop with adaptive resolution governor
   * ------------------------------------------------------------ */
  let lastT = performance.now();
  let fpsFrames = 0;
  let fpsAccum = 0;
  let lastTelUpdate = 0;

  function tick(now) {
    const dt = Math.min((now - lastT) / 1000, 0.08);
    lastT = now;

    if (!state.paused) {
      state.simTime += dt;
      if (state.autoDrift && !dragging && activePointers.size === 0) {
        state.tYaw += dt * 0.048;
      }
    }

    // Smooth camera damping
    const damp = 1.0 - Math.exp(-dt * 6.5);
    state.yaw += (state.tYaw - state.yaw) * damp;
    state.pitch += (state.tPitch - state.pitch) * damp;
    state.dist += (state.tDist - state.dist) * damp;
    state.roll += (state.tRoll - state.roll) * damp;

    renderFrame();
    audio.update(state.dist, state.mass, state.spin);

    // FPS & adaptive scaling
    fpsFrames++;
    fpsAccum += dt;
    if (fpsAccum >= 0.45) {
      const fps = fpsFrames / fpsAccum;
      elFps.textContent = String(Math.round(fps));
      if (state.quality === 'auto') {
        if (fps < 32 && state.renderScale > 0.48) {
          state.renderScale = Math.max(0.48, state.renderScale - 0.08);
          state.stepScale = Math.min(1.38, state.stepScale + 0.1);
          resize();
        } else if (fps > 54 && state.renderScale < 0.96) {
          state.renderScale = Math.min(0.96, state.renderScale + 0.05);
          state.stepScale = Math.max(0.92, state.stepScale - 0.05);
          resize();
        }
      }
      fpsFrames = 0;
      fpsAccum = 0;
    }

    if (now - lastTelUpdate > 90) {
      elDist.textContent = `${state.dist.toFixed(1)} rₛ`;
      elIncl.textContent = `${((state.pitch * 180) / Math.PI).toFixed(1)}°`;
      const dil = Math.sqrt(Math.max(0.0, 1.0 - state.mass / Math.max(state.dist, state.mass + 0.05)));
      elDil.textContent = dil.toFixed(3);
      lastTelUpdate = now;
    }

    requestAnimationFrame(tick);
  }

  resize();
  requestAnimationFrame(tick);
})();
