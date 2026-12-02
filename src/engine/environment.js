// Sky, sun and shadows.
//
// - The sun's direction is computed from the site (latitude, date, clock time, which way is north).
// - An HDRI panorama lights the scene (image-based lighting) and a sharp copy of it is the visible sky.
//   The panorama is turned so its sun lines up with the computed sun.
// - One directional light is the sun and casts the only real-time shadows, fitted tightly to the yard.
import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { loadHDR, loadJSON, texture } from './assets.js';

const DEG = Math.PI / 180;
// Light levels. The sky panoramas are normalised to an average brightness of about 1, the sun is
// several times stronger (a clear day), and EXPOSURE brings the total back into range for the screen.
const SUN_STRENGTH = 8.5;
export const EXPOSURE = 0.42;
const clamp01 = (x) => Math.min(1, Math.max(0, x));
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

/**
 * Sun position for a site.
 *   site: { latitude, month, day, solarNoon (clock time when the sun is highest, default 13), northOffsetDeg }
 *   hours: clock time, e.g. 14.5 = 2:30 pm
 * Returns { elevation, azimuth } in degrees (azimuth clockwise from north) and `direction`,
 * a unit vector pointing from the yard toward the sun in scene coordinates.
 * Scene axes: +x = right (east when north is toward the house), +z = toward the back fence, +y = up.
 */
export function sunPosition(site, hours) {
  const lat = (site.latitude ?? 40) * DEG;
  const month = site.month ?? 6, day = site.day ?? 21;
  const cumulative = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
  const dayOfYear = cumulative[Math.min(11, Math.max(0, month - 1))] + day;
  const decl = 23.44 * DEG * Math.sin((2 * Math.PI * (284 + dayOfYear)) / 365);
  const solarNoon = site.solarNoon ?? 13;
  const H = 15 * DEG * (hours - solarNoon);
  const sinEl = Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(H);
  const el = Math.asin(Math.max(-1, Math.min(1, sinEl)));
  const az = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(lat) - Math.tan(decl) * Math.cos(lat)) + Math.PI;
  // compass -> scene. With northToward "house", north is -z. northOffsetDeg turns north clockwise (seen from above).
  const base = { house: 0, right: 90, back: 180, left: 270 }[site.northToward ?? 'house'] ?? 0;
  const off = (base + (site.northOffsetDeg ?? 0)) * DEG;
  const north = new THREE.Vector3(Math.sin(off), 0, -Math.cos(off));
  const east = new THREE.Vector3(Math.cos(off), 0, Math.sin(off));
  const direction = new THREE.Vector3()
    .addScaledVector(east, Math.cos(el) * Math.sin(az))
    .addScaledVector(north, Math.cos(el) * Math.cos(az))
    .addScaledVector(new THREE.Vector3(0, 1, 0), Math.sin(el))
    .normalize();
  return { elevation: el / DEG, azimuth: ((az / DEG) % 360 + 360) % 360, direction };
}

// Equirectangular sky drawn on the inside of a big sphere. Handles both the sharp display image
// (already tone mapped: we undo ACES so the final tone-mapping pass brings it back unchanged)
// and the HDR image used to capture the lighting environment.
const DOME_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * p;
  gl_Position.z = gl_Position.w; // always at the far plane
}`;
const DOME_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D map;
uniform float rotation;      // radians added to the azimuth lookup
uniform vec2 crop;           // v range (0 = nadir, 1 = zenith) that the texture covers
uniform float exposure;
uniform float displayReferred; // 1 = texture is a tone-mapped sRGB picture, 0 = linear HDR
uniform float hdrClamp;      // clamp for HDR values (removes the sun disk from the lighting capture)
uniform vec3 groundColor;
uniform vec3 tint;
uniform mat3 acesInInv;
uniform mat3 acesOutInv;
varying vec3 vDir;
const float PI = 3.141592653589793;
vec3 inverseAces(vec3 y) {
  y = clamp(y, 0.0, 0.985);
  vec3 f = clamp(acesOutInv * y, 0.0, 0.985);
  vec3 a = 1.0 - 0.983729 * f;
  vec3 b = 0.0245786 - 0.4329510 * f;
  vec3 c = -(0.000090537 + 0.238081 * f);
  vec3 v = (-b + sqrt(max(b * b - 4.0 * a * c, 0.0))) / (2.0 * a);
  return max(acesInInv * v, 0.0) * 0.6;
}
void main() {
  vec3 d = normalize(vDir);
  float u = (atan(d.z, d.x) + rotation) / (2.0 * PI) + 0.5;
  float v = asin(clamp(d.y, -1.0, 1.0)) / PI + 0.5;
  float tv = clamp((v - crop.x) / (crop.y - crop.x), 0.002, 0.998);
  vec3 c = texture2D(map, vec2(u, tv)).rgb;
  if (displayReferred > 0.5) c = inverseAces(c);
  c = min(c, vec3(hdrClamp));
  // below the horizon: fade into a ground colour so light from below is not sky blue
  float below = smoothstep(0.0, -0.06, d.y);
  c = mix(c, groundColor, below);
  gl_FragColor = vec4(c * tint * exposure, 1.0);
  // no-ops when drawing into the post-processing buffer; applied when drawing straight to the screen (low quality)
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

function domeMaterial() {
  // matrices from three's ACESFilmicToneMapping (tonemapping_pars_fragment), inverted here
  const acesIn = new THREE.Matrix3().set(0.59719, 0.35458, 0.04823, 0.07600, 0.90834, 0.01566, 0.02840, 0.13383, 0.83777);
  const acesOut = new THREE.Matrix3().set(1.60475, -0.53108, -0.07367, -0.10208, 1.10813, -0.00605, -0.00327, -0.07276, 1.07602);
  return new THREE.ShaderMaterial({
    vertexShader: DOME_VERT,
    fragmentShader: DOME_FRAG,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: true,
    toneMapped: true,
    uniforms: {
      map: { value: null },
      rotation: { value: 0 },
      crop: { value: new THREE.Vector2(0, 1) },
      exposure: { value: 1 },
      displayReferred: { value: 0 },
      hdrClamp: { value: 1e6 },
      groundColor: { value: new THREE.Color(0.09, 0.11, 0.07) },
      tint: { value: new THREE.Color(1, 1, 1) },
      acesInInv: { value: acesIn.clone().invert() },
      acesOutInv: { value: acesOut.clone().invert() },
    },
  });
}

export class Environment {
  /**
   * @param {THREE.Scene} scene
   * @param {import('./renderer.js').Renderer} renderer
   * @param {object} preset quality preset
   */
  constructor(scene, renderer, preset) {
    this.scene = scene;
    this.renderer = renderer;
    this.preset = preset;
    this.site = {};
    this.hours = 14;
    this.sun = { elevation: 60, azimuth: 200, direction: new THREE.Vector3(0.3, 0.8, 0.5).normalize() };
    this.bounds = new THREE.Box3(new THREE.Vector3(-4, 0, -18), new THREE.Vector3(69, 26, 41));
    this.skies = {};       // id -> { meta, hdr, sharp }
    this.activeSky = null;

    // the sun
    this.light = new THREE.DirectionalLight(0xffffff, 3);
    this.light.castShadow = true;
    this.light.shadow.bias = -0.0004;
    this.light.shadow.normalBias = 0.035;
    scene.add(this.light, this.light.target);
    this._applyShadowPreset();

    // visible sky
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), domeMaterial());
    this.dome.name = 'sky';
    this.dome.scale.setScalar(900);
    this.dome.frustumCulled = false;
    this.dome.renderOrder = -10;
    scene.add(this.dome);

    // lighting capture (image-based lighting)
    this.pmrem = new THREE.PMREMGenerator(renderer.three);
    this.envScene = new THREE.Scene();
    this.envDome = new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), domeMaterial());
    this.envScene.add(this.envDome);
    this.envTarget = null;
    this._envDirty = true;
    this._proceduralSky = null;
  }

  /** Load the sky panoramas listed in public/assets/hdri/meta.json. Falls back to a computed sky. */
  async load() {
    const meta = await loadJSON('assets/hdri/meta.json');
    const list = Array.isArray(meta) ? meta : meta && Array.isArray(meta.skies) ? meta.skies : [];
    for (const m of list) {
      if (!m || !m.id) continue;
      const f = m.files || {};
      const entry = { meta: m, hdr: null, sharp: null };
      const hdrFile = f.hdr1k || f.hdr || f.hdr2k;
      if (hdrFile) {
        try {
          entry.hdr = await loadHDR(`assets/hdri/${hdrFile}`);
          entry.hdr.wrapS = THREE.RepeatWrapping;
          entry.hdr.minFilter = entry.hdr.magFilter = THREE.LinearFilter;
          entry.hdr.generateMipmaps = false;
          entry.hdr.needsUpdate = true;
        } catch (err) { console.warn(`Sky ${m.id}: ${err.message}`); }
      }
      if (f.sky) {
        const t = texture(`assets/hdri/${f.sky}`, { srgb: true, tile: 1, anisotropy: 1 });
        t.wrapT = THREE.ClampToEdgeWrapping;
        t.minFilter = t.magFilter = THREE.LinearFilter;
        t.generateMipmaps = false;
        entry.sharp = t;
      }
      if (entry.hdr || entry.sharp) this.skies[m.id] = entry;
    }
    this._refresh();
  }

  setPreset(preset) { this.preset = preset; this._applyShadowPreset(); this._fitShadow(); }

  _applyShadowPreset() {
    const s = this.light.shadow;
    const size = Math.min(this.preset.shadowMapSize, this.renderer.three.capabilities.maxTextureSize);
    if (s.mapSize.x !== size) {
      s.mapSize.set(size, size);
      if (s.map) { s.map.dispose(); s.map = null; }
    }
    s.radius = this.preset.shadowRadius;
  }

  /** Tell the environment about the site and yard size (from the layout). */
  setSite(site, yard) {
    this.site = site || {};
    const w = yard?.width ?? 60, d = yard?.depth ?? 40;
    this.bounds.set(new THREE.Vector3(-4, -7, -18), new THREE.Vector3(w + 4, 26, d + 4));
    this._refresh();
  }

  /** Clock time in hours (6 = 6 am, 14.5 = 2:30 pm). */
  setTime(hours) { this.hours = hours; this._refresh(); }

  _pickSky() {
    const el = this.sun.elevation;
    const want = el < 20 && this.skies.golden ? 'golden' : 'day';
    return this.skies[want] || this.skies.day || Object.values(this.skies)[0] || null;
  }

  _refresh() {
    this.sun = sunPosition(this.site, this.hours);
    const { elevation: el, direction: dir } = this.sun;

    // sun light: colour warms and intensity falls as the sun gets low
    const day = smooth(-1, 10, el);
    const high = smooth(4, 38, el);
    this.light.color.setRGB(1, 0.62 + 0.34 * high, 0.36 + 0.54 * high);
    this.light.intensity = SUN_STRENGTH * day * (0.4 + 0.6 * Math.sin(Math.max(0, el) * DEG));
    this.light.visible = day > 0.01;
    this._fitShadow();

    // sky panorama, turned so its own sun matches ours
    const sky = this._pickSky();
    this.activeSky = sky;
    const skyLevel = 0.4 + 0.6 * smooth(-4, 28, el);
    // like eyes (or a camera) adjusting: open up the exposure as the sun gets low
    this.renderer.three.toneMappingExposure = EXPOSURE * (1 + 0.8 * (1 - smooth(4, 32, el)));
    if (sky) {
      const m = sky.meta;
      // equirect lookup: u = (atan(z, x) + rotation) / 2pi + 0.5  => rotation = (sunU - 0.5) * 2pi - atan(dir.z, dir.x)
      const sunU = m.sunU ?? 0.5;
      const rot = (sunU - 0.5) * 2 * Math.PI - Math.atan2(dir.z, dir.x);
      const bg = this.dome.material.uniforms;
      const useSharp = !!sky.sharp;
      bg.map.value = useSharp ? sky.sharp : sky.hdr;
      bg.displayReferred.value = useSharp ? 1 : 0;
      bg.crop.value.set(useSharp ? (m.crop?.[0] ?? 0) : 0, useSharp ? (m.crop?.[1] ?? 1) : 1);
      bg.rotation.value = rot;
      bg.exposure.value = (useSharp ? 1 / EXPOSURE : (m.exposure ?? 1)) * (0.55 + 0.45 * skyLevel);
      bg.hdrClamp.value = useSharp ? 1e6 : 12;
      const env = this.envDome.material.uniforms;
      env.map.value = sky.hdr || sky.sharp;
      env.displayReferred.value = sky.hdr ? 0 : 1;
      env.crop.value.set(sky.hdr ? 0 : (m.crop?.[0] ?? 0), sky.hdr ? 1 : (m.crop?.[1] ?? 1));
      env.rotation.value = rot;
      env.exposure.value = (m.exposure ?? 1);
      env.hdrClamp.value = m.clamp ?? 6; // drop the sun disk: the directional light supplies it
      // light bouncing up off the sunlit lawn (about 15% of what lands on it), so undersides of roofs and tree
      // crowns are lit from below instead of going black
      const landing = this.light.intensity * Math.sin(Math.max(0, el) * DEG) + 3.3 * skyLevel;
      const bounce = (0.13 * landing) / Math.PI / (m.exposure ?? 1);
      env.groundColor.value.setRGB(0.93 * bounce, 1.0 * bounce, 0.8 * bounce); // only faintly green: the ground is lawn, mulch and paving
      this.dome.visible = true;
      this.scene.background = null;
      this.scene.environmentIntensity = (m.envIntensity ?? 1) * skyLevel;
    } else {
      this._refreshProcedural(dir, skyLevel);
    }
    this._envDirty = true;
  }

  // No panorama installed: use three's analytic sky for both background and lighting.
  _refreshProcedural(dir, skyLevel) {
    if (!this._proceduralSky) {
      const sky = new Sky();
      sky.scale.setScalar(900);
      const u = sky.material.uniforms;
      u.turbidity.value = 3; u.rayleigh.value = 1.2; u.mieCoefficient.value = 0.004; u.mieDirectionalG.value = 0.8;
      this._proceduralSky = sky;
      this.scene.add(sky);
      this._envSky = new Sky();
      this._envSky.scale.setScalar(50);
      Object.assign(this._envSky.material.uniforms.turbidity, { value: 3 });
      this._envSky.material.uniforms.rayleigh.value = 1.2;
      this.envScene.add(this._envSky);
    }
    this.dome.visible = false;
    this.envDome.visible = false;
    this._proceduralSky.material.uniforms.sunPosition.value.copy(dir);
    this._envSky.material.uniforms.sunPosition.value.copy(dir);
    this.scene.environmentIntensity = 0.55 * skyLevel;
  }

  /** Fit the shadow camera tightly around the yard as seen from the sun. */
  _fitShadow() {
    const dir = this.sun.direction;
    const center = this.bounds.getCenter(new THREE.Vector3());
    const light = this.light;
    light.target.position.copy(center);
    light.position.copy(center).addScaledVector(dir, 150);
    light.target.updateMatrixWorld();
    light.updateMatrixWorld();
    const cam = light.shadow.camera;
    const view = new THREE.Matrix4().lookAt(light.position, center, new THREE.Vector3(0, 1, 0));
    const inv = new THREE.Matrix4().makeTranslation(light.position.x, light.position.y, light.position.z).multiply(view).invert();
    const b = this.bounds, p = new THREE.Vector3();
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < 8; i++) {
      p.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).applyMatrix4(inv);
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
      minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
      minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
    }
    cam.left = minX; cam.right = maxX; cam.bottom = minY; cam.top = maxY;
    cam.near = Math.max(1, -maxZ - 5); cam.far = -minZ + 5;
    cam.updateProjectionMatrix();
  }

  /** Call every frame. Keeps the sky centred on the camera and refreshes the lighting capture when needed. */
  update(camera) {
    this.dome.position.copy(camera.position);
    if (this._proceduralSky) this._proceduralSky.position.copy(camera.position);
    if (this._envDirty) {
      const ready = this.activeSky ? !!(this.envDome.material.uniforms.map.value && this.envDome.material.uniforms.map.value.image) : true;
      if (ready) {
        this._envDirty = false;
        const old = this.envTarget;
        this.envTarget = this.pmrem.fromScene(this.envScene, 0, 0.1, 200);
        this.scene.environment = this.envTarget.texture;
        if (old) old.dispose();
      }
    }
  }
}
