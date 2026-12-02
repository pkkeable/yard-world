// Helper for scripts/assets/sky.mjs: a small Radiance .hdr (RGBE) reader, equirectangular sky
// analysis (sun position, sun / sky energy) and a quick preview tonemapper. Depends only on sharp.
//
// Image space used everywhere in this file:
//   x: 0..W-1 left to right, y: 0..H-1 top to bottom (row 0 = zenith, row H/2 = horizon).
// Directions follow three.js equirectUv(): u = atan2(dir.z, dir.x) / 2pi + 0.5, so the image centre
// column (u = 0.5) looks along +X, u = 0.75 along +Z, u = 0.25 along -Z and the left/right edge along -X.
import fs from 'node:fs';
import sharp from 'sharp';

/** Parse a Radiance .hdr file. Returns { width, height, data: Float32Array(w*h*3) linear RGB, rows top to bottom }. */
export function readHDR(file) {
  const buf = fs.readFileSync(file);
  let pos = 0;
  const line = () => {
    let s = '';
    while (pos < buf.length) { const c = buf[pos++]; if (c === 10) break; s += String.fromCharCode(c); }
    return s;
  };
  const magic = line();
  if (!/^#\?(RADIANCE|RGBE)/.test(magic)) throw new Error(`Not a Radiance HDR: ${file}`);
  let exposure = 1;
  for (;;) {
    const l = line();
    if (l === '') break;
    const m = /^EXPOSURE=\s*([\d.eE+-]+)/.exec(l);
    if (m) exposure *= parseFloat(m[1]);
    if (/^FORMAT=/.test(l) && !/32-bit_rle_rgbe/.test(l)) throw new Error(`Unsupported HDR format: ${l}`);
  }
  const res = /^-Y (\d+) \+X (\d+)$/.exec(line());
  if (!res) throw new Error(`Unsupported HDR orientation in ${file}`);
  const height = +res[1], width = +res[2];
  const data = new Float32Array(width * height * 3);
  const scan = new Uint8Array(width * 4);
  for (let y = 0; y < height; y++) {
    const rle = width >= 8 && width <= 32767 && buf[pos] === 2 && buf[pos + 1] === 2 && !(buf[pos + 2] & 0x80);
    if (rle) {
      if (((buf[pos + 2] << 8) | buf[pos + 3]) !== width) throw new Error('HDR scanline width mismatch');
      pos += 4;
      for (let c = 0; c < 4; c++) {
        let x = 0;
        while (x < width) {
          let count = buf[pos++];
          if (count > 128) { count -= 128; scan.fill(buf[pos++], c * width + x, c * width + x + count); }
          else { scan.set(buf.subarray(pos, pos + count), c * width + x); pos += count; }
          x += count;
        }
      }
    } else {
      // flat (not run-length encoded) scanline: RGBE interleaved
      for (let x = 0; x < width; x++) for (let c = 0; c < 4; c++) scan[c * width + x] = buf[pos++];
    }
    for (let x = 0; x < width; x++) {
      const e = scan[3 * width + x];
      if (!e) continue;
      const f = Math.pow(2, e - 136) / exposure;
      const o = (y * width + x) * 3;
      data[o] = scan[x] * f; data[o + 1] = scan[width + x] * f; data[o + 2] = scan[2 * width + x] * f;
    }
  }
  return { width, height, data };
}

export const luminance = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const pct = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(p * sorted.length)))];

/** Unit direction for equirect coordinates (u from the left edge, v from the TOP edge), three.js equirectUv() convention. */
export function dirFromUV(u, v) {
  const phi = (u - 0.5) * 2 * Math.PI, el = (0.5 - v) * Math.PI;
  return [Math.cos(el) * Math.cos(phi), Math.sin(el), Math.cos(el) * Math.sin(phi)];
}

/**
 * Analyse an equirectangular sky HDR.
 *
 * Sun position: the brightest pixel is found; when it is a real sun (far brighter than the sky) the sun
 * centre is the luminance-weighted centroid, on the unit sphere, of the pixels within `sunRadiusDeg` of it
 * that exceed 10% of the peak. For an overcast sky (no disc) the "sun" is the centroid of the brightest
 * 2% of the upper hemisphere instead and sunVisible is false.
 *
 * Clamp: `skyMaxAway` is the brightest upper-hemisphere pixel more than `awayDeg` from the sun centre, i.e. the
 * brightest ordinary cloud / sky outside the sun's aureole. clamp = ceil(1.25 * skyMaxAway) unless given.
 *
 * Energy split: radiance above the clamp within `awayDeg` of the sun (disc + aureole) is "sun"; everything
 * else (including the clamped remainder) is "sky". The clamp scales RGB so that luminance <= clamp.
 *   sunIrradianceRGB           integral of the excess radiance over solid angle = irradiance on a surface
 *                              facing the sun = colour * intensity of an equivalent three.js DirectionalLight.
 *   skyIrradianceHorizontalRGB cosine-weighted integral of the clamped upper hemisphere on an upward-facing surface.
 *   skyIrradianceSunFacingRGB  the same for a surface facing the sun (upper hemisphere only).
 *   skyMeanLuminance           solid-angle-weighted mean luminance of the clamped upper hemisphere.
 * A white Lambert surface shows radiance = irradiance / pi.
 */
export function analyseSky({ width: W, height: H, data }, { sunRadiusDeg = 5, awayDeg = 10, clamp: clampOpt } = {}) {
  const n = W * H;
  const L = new Float32Array(n);
  let peak = 0, peakI = 0;
  for (let i = 0; i < n; i++) {
    const l = luminance(data[i * 3], data[i * 3 + 1], data[i * 3 + 2]);
    L[i] = l;
    if (l > peak) { peak = l; peakI = i; }
  }
  const cosPhi = new Float64Array(W), sinPhi = new Float64Array(W);
  for (let x = 0; x < W; x++) { const phi = ((x + 0.5) / W - 0.5) * 2 * Math.PI; cosPhi[x] = Math.cos(phi); sinPhi[x] = Math.sin(phi); }
  const cosEl = new Float64Array(H), sinEl = new Float64Array(H), dOmega = new Float64Array(H);
  for (let y = 0; y < H; y++) {
    const el = (0.5 - (y + 0.5) / H) * Math.PI;
    cosEl[y] = Math.cos(el); sinEl[y] = Math.sin(el);
    dOmega[y] = (2 * Math.PI / W) * (Math.PI / H) * cosEl[y];
  }
  const dot = (x, y, s) => cosEl[y] * cosPhi[x] * s[0] + sinEl[y] * s[1] + cosEl[y] * sinPhi[x] * s[2];
  const cosR = Math.cos(sunRadiusDeg * Math.PI / 180);
  const cosAway = Math.cos(awayDeg * Math.PI / 180);
  const half = Math.floor(H / 2);
  const py = Math.floor(peakI / W), px = peakI % W;
  const p0 = [cosEl[py] * cosPhi[px], sinEl[py], cosEl[py] * sinPhi[px]];

  // is there a sun disc? compare the peak with the ordinary sky away from it
  const away0 = [];
  for (let y = 0; y < half; y++) for (let x = 0; x < W; x++) if (dot(x, y, p0) < cosR) away0.push(L[y * W + x]);
  const sorted0 = Float32Array.from(away0).sort();          // typed arrays sort numerically
  const sky98 = pct(sorted0, 0.98);
  const sunVisible = peak > 200 * pct(sorted0, 0.5);

  // sun centre
  const c = [0, 0, 0];
  if (sunVisible) {
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (L[i] > peak * 0.1 && dot(x, y, p0) >= cosR) {
        const w = L[i] * dOmega[y];
        c[0] += cosEl[y] * cosPhi[x] * w; c[1] += sinEl[y] * w; c[2] += cosEl[y] * sinPhi[x] * w;
      }
    }
  } else {
    for (let y = 0; y < half; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (L[i] > sky98) {
        const w = (L[i] - sky98) * dOmega[y];
        c[0] += cosEl[y] * cosPhi[x] * w; c[1] += sinEl[y] * w; c[2] += cosEl[y] * sinPhi[x] * w;
      }
    }
  }
  const len = Math.hypot(c[0], c[1], c[2]);
  const sun = c.map((v) => v / len);
  const sunEl = Math.asin(sun[1]), sunPhi = Math.atan2(sun[2], sun[0]);

  // ordinary sky brightness: upper hemisphere outside the sun's aureole
  const away = [];
  for (let y = 0; y < half; y++) for (let x = 0; x < W; x++) if (dot(x, y, sun) < cosAway) away.push(L[y * W + x]);
  const sorted = Float32Array.from(away).sort();
  const skyMaxAway = sorted[sorted.length - 1];
  const clamp = clampOpt ?? Math.ceil(skyMaxAway * 1.25);

  // energy split
  const sunE = [0, 0, 0], skyEh = [0, 0, 0], skyEn = [0, 0, 0], skySum = [0, 0, 0];
  let skyOmega = 0, strayExcess = 0, clampedPixels = 0, unclampedLumSum = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x, o = i * 3;
      const keep = L[i] > clamp ? clamp / L[i] : 1;
      const d = dot(x, y, sun);
      if (keep < 1) {
        clampedPixels++;
        if (d >= cosAway) for (let k = 0; k < 3; k++) sunE[k] += data[o + k] * (1 - keep) * dOmega[y];
        else strayExcess += L[i] * (1 - keep) * dOmega[y];
      }
      if (y < half) {
        for (let k = 0; k < 3; k++) {
          const v = data[o + k] * keep * dOmega[y];
          skySum[k] += v; skyEh[k] += v * sinEl[y]; if (d > 0) skyEn[k] += v * d;
        }
        unclampedLumSum += L[i] * dOmega[y];
        skyOmega += dOmega[y];
      }
    }
  }
  const lum3 = (v) => luminance(v[0], v[1], v[2]);
  const skyMean = skySum.map((v) => v / skyOmega);
  const sunLum = lum3(sunE);
  return {
    width: W, height: H,
    sunVisible,
    sunU: sunPhi / (2 * Math.PI) + 0.5,
    sunV: 0.5 - sunEl / Math.PI,                          // from the TOP edge: 0 = zenith, 0.5 = horizon
    sunAzimuthDeg: sunPhi * 180 / Math.PI,
    sunElevationDeg: sunEl * 180 / Math.PI,
    sunDirection: sun,
    peakLuminance: peak, peakPixel: [px, py],
    clamp, skyMaxAway, clampedPixels,
    skyPercentiles: { p05: pct(sorted, 0.05), p25: pct(sorted, 0.25), p50: pct(sorted, 0.5), p75: pct(sorted, 0.75), p95: pct(sorted, 0.95), p99: pct(sorted, 0.99) },
    sunIrradianceRGB: sunE, sunIrradiance: sunLum, strayExcess,
    skyMeanRGB: skyMean, skyMeanLuminance: lum3(skyMean), skyMedianLuminance: pct(sorted, 0.5),
    skyMeanLuminanceUnclamped: unclampedLumSum / skyOmega,
    skyIrradianceHorizontalRGB: skyEh, skyIrradianceHorizontal: lum3(skyEh),
    skyIrradianceSunFacingRGB: skyEn, skyIrradianceSunFacing: lum3(skyEn),
    whiteHorizontalRadiance: (sunLum * Math.max(0, Math.sin(sunEl)) + lum3(skyEh)) / Math.PI,
    whiteSunFacingRadiance: (sunLum + lum3(skyEn)) / Math.PI,
  };
}

/** Quick preview tonemap (exposure, soft shoulder, sRGB) of a parsed HDR to an 8-bit sharp image. */
export function tonemapPreview({ width, height, data }, exposure = 1, clamp = Infinity) {
  const out = Buffer.alloc(width * height * 3);
  for (let i = 0; i < width * height * 3; i++) {
    let v = Math.min(data[i], clamp) * exposure;
    v = v / (1 + v * 0.6);
    v = v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
    out[i] = Math.max(0, Math.min(255, Math.round(v * 255)));
  }
  return sharp(out, { raw: { width, height, channels: 3 } });
}
