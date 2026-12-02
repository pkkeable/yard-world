// Helpers for plant species modules.
//
//   modelPlant(ctx, 'juniper', { height: 9, tint: '#cfe0d8' })
// loads public/assets/models/juniper.glb, scales it so it is `height` feet tall, stands it on the
// origin, and returns { parts, cards, height, width } ready for the plant system:
//   parts — the real model (one part per glTF mesh), drawn near the camera
//   cards — a picture of the same plant on one upright sheet that turns to face the camera, plus a flat
//           "lid" (the plant from above) for looking down on it; baked once at load, drawn far away
//           and at low quality (cheap: 4 triangles per plant)
import * as THREE from 'three';

/** Shared clock for plant sway; the plant system advances it every frame. */
export const windTime = { value: 0 };
/** Horizontal direction toward the sun (x, z); plant cards turn to it when their shadow is drawn. */
export const sunXZ = { value: new THREE.Vector2(0.3, 0.9) };

/** Let a plant material sway gently in the wind. Taller parts move more; each plant has its own rhythm. */
export function addSway(material, height, amount = 0.035) {
  const h = { value: height };
  const mapSize = { value: new THREE.Vector2(1024, 1024) };
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = windTime;
    shader.uniforms.uPlantH = h;
    shader.uniforms.uMapSize = mapSize;
    const img = material.map && material.map.image;
    if (img && img.width) mapSize.value.set(img.width, img.height);
    // keep alpha-tested leaves from thinning out in the distance: raise alpha with the texture's mip level
    // leaves are thin: light the underside like the top (three.js flips the normal on back faces, which turns
    // the underside of a canopy nearly black when you look up through it)
    shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n if (!gl_FrontFacing) normal = -normal;');
    if (material.map && material.alphaTest > 0) {
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform vec2 uMapSize;')
        .replace('#include <alphatest_fragment>', `
          {
            vec2 tc = vMapUv * uMapSize;
            vec2 ddx = dFdx(tc), ddy = dFdy(tc);
            float mip = max(0.0, 0.5 * log2(max(dot(ddx, ddx), dot(ddy, ddy))));
            diffuseColor.a *= 1.0 + mip * 0.22;
          }
          #include <alphatest_fragment>`);
    }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uWindTime;\nuniform float uPlantH;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        {
          #ifdef USE_INSTANCING
            vec2 seed = instanceMatrix[3].xz;
          #else
            vec2 seed = vec2(0.0);
          #endif
          float k = clamp(position.y / uPlantH, 0.0, 1.0);
          k = k * k * ${amount.toFixed(3)} * uPlantH;
          float t = uWindTime + seed.x * 0.37 + seed.y * 0.23;
          transformed.x += (sin(t * 1.1) * 0.6 + sin(t * 2.7 + position.y) * 0.25) * k;
          transformed.z += (cos(t * 0.9) * 0.4 + sin(t * 3.1 + position.x) * 0.2) * k;
        }`);
  };
  material.customProgramCacheKey = () => `sway2-${amount}-${material.map && material.alphaTest > 0 ? 1 : 0}`;
}

/**
 * Copy a geometry with every attribute as plain 32-bit floats. Compressed models store positions and
 * normals as small integers (KHR_mesh_quantization); transforming those in place clamps them to ±1.
 */
export function floatGeometry(src) {
  const g = new THREE.BufferGeometry();
  for (const [name, attr] of Object.entries(src.attributes)) {
    const n = attr.count, size = attr.itemSize, out = new Float32Array(n * size);
    const getters = [attr.getX, attr.getY, attr.getZ, attr.getW];
    for (let i = 0; i < n; i++) for (let k = 0; k < size; k++) out[i * size + k] = getters[k].call(attr, i);
    g.setAttribute(name, new THREE.BufferAttribute(out, size));
  }
  if (src.index) g.setIndex(src.index.clone());
  for (const grp of src.groups) g.addGroup(grp.start, grp.count, grp.materialIndex);
  return g;
}

/** Collect every mesh in a glTF scene with its full transform applied. */
function collect(root) {
  root.updateMatrixWorld(true);
  const out = [];
  root.traverse((o) => { if (o.isMesh && o.geometry) out.push(o); });
  return out;
}

/**
 * @param ctx      the toolbox from the world
 * @param name     model file name in public/assets/models (without .glb)
 * @param options  height (feet, required), tint ('#rrggbb' multiplied over the colour),
 *                 brightness (multiplier, e.g. 1.5 for a model whose leaves are too dark),
 *                 keepZ (do not centre front-to-back: for flat climbers whose back is the trellis),
 *                 alphaTest (default 0.45), roughness (override), cards (false to skip),
 *                 cardLid (false: no top-down picture, for trees only ever seen from the side)
 */
export async function modelPlant(ctx, name, { height, tint = null, brightness = 1, keepZ = false, alphaTest = 0.42, roughness = null, cards = true, cardLid = true } = {}) {
  const scene = await ctx.loadModel(name);
  if (!scene) throw new Error(`model ${name}.glb is missing`);
  const meshes = collect(scene);
  if (!meshes.length) throw new Error(`model ${name}.glb has no meshes`);
  // size of the model as authored
  const box = new THREE.Box3();
  for (const m of meshes) { m.geometry.computeBoundingBox(); box.union(m.geometry.boundingBox.clone().applyMatrix4(m.matrixWorld)); }
  // every model is authored standing on its own origin (trunk / clump centre at y = 0); parts below 0 are roots or
  // stems meant to be hidden in the mulch, so the height is measured from the origin, not from the lowest point
  const authoredH = Math.max(1e-4, box.max.y);
  const s = height / authoredH;
  const fit = new THREE.Matrix4().makeScale(s, s, s);
  const parts = [];
  for (const m of meshes) {
    const g = floatGeometry(m.geometry);
    g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(fit, m.matrixWorld));
    for (const key of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'tangent', 'color'].includes(key)) g.deleteAttribute(key);
    g.computeBoundingSphere();
    const src = Array.isArray(m.material) ? m.material[0] : m.material;
    const mat = src.clone();
    mat.vertexColors = !!g.attributes.color;
    mat.userData.owned = true;
    mat.side = THREE.DoubleSide;
    mat.shadowSide = THREE.DoubleSide;
    mat.alphaTest = alphaTest;
    mat.transparent = false;
    mat.depthWrite = true;
    if (mat.map) mat.map.anisotropy = ctx.preset.anisotropy;
    if (tint) mat.color.multiply(new THREE.Color(tint));
    if (brightness !== 1) { mat.color.multiplyScalar(brightness); mat.aoMapIntensity = 0.6; }
    if (roughness != null) mat.roughness = roughness;
    mat.envMapIntensity = 0.85;
    addSway(mat, height, height > 8 ? 0.012 : 0.03);
    parts.push({ geometry: g, material: mat });
  }
  const width = Math.max(2 * Math.max(-box.min.x, box.max.x) * s, keepZ ? 0 : 2 * Math.max(-box.min.z, box.max.z) * s);
  const result = { parts, height, width: width || height, depth: (box.max.z - box.min.z) * s };
  if (cards && ctx.renderer) {
    try { result.cards = bakeCards(ctx, parts, height, Math.max(width, result.depth), { flat: keepZ, lid: cardLid }); }
    catch (err) { console.warn(`Could not bake cards for ${name}`, err); }
  }
  return result;
}

/**
 * Picture the plant from the side (orthographic, unlit colour) and put that picture on one upright
 * sheet, which the shader turns about its vertical axis to face the camera (a billboard). A second
 * picture, the plant from straight above, goes on a flat "lid" that only shows when you look down.
 * flat: one fixed sheet facing +z and no lid (for climbers on a trellis). lid: false leaves the lid out.
 */
export function bakeCards(ctx, parts, height, width, { flat = false, lid: withLid = true, size = 640 } = {}) {
  const renderer = ctx.renderer;
  const half = (width / 2) * 1.04;
  const scene = new THREE.Scene();
  for (const p of parts) {
    const src = p.material;
    const m = new THREE.MeshBasicMaterial({ vertexColors: !!p.geometry.attributes.color, map: src.map || null, color: src.color.clone(), alphaTest: Math.max(0.16, (src.alphaTest || 0.4) * 0.7), side: THREE.DoubleSide });
    if (m.map) { m.map = m.map.clone(); m.map.minFilter = THREE.LinearFilter; m.map.generateMipmaps = false; m.map.needsUpdate = true; m.userData.tmpMap = true; }
    scene.add(new THREE.Mesh(p.geometry, m));
  }
  const prev = { target: renderer.getRenderTarget(), clear: renderer.getClearColor(new THREE.Color()), alpha: renderer.getClearAlpha(), tm: renderer.toneMapping };
  renderer.toneMapping = THREE.NoToneMapping;
  /** Draw the plant through `cam` into a new picture of w x h pixels. */
  const snap = (cam, w, h) => {
    const target = new THREE.WebGLRenderTarget(w, h, { colorSpace: THREE.NoColorSpace, samples: 4 });
    renderer.setRenderTarget(target);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    renderer.render(scene, cam);
    // second pass: clear to the plant's average colour (still fully transparent) so filtering and mipmaps
    // blend leaf edges with leaf colour instead of black
    const px = new Uint8Array(w * h * 4);
    renderer.readRenderTargetPixels(target, 0, 0, w, h, px);
    let r = 0, g = 0, b = 0, n = 0;
    for (let i = 0; i < px.length; i += 4) if (px[i + 3] > 200) { r += px[i]; g += px[i + 1]; b += px[i + 2]; n++; }
    if (n) {
      renderer.setClearColor(new THREE.Color(r / n / 255, g / n / 255, b / n / 255), 0);
      renderer.clear();
      renderer.render(scene, cam);
      renderer.readRenderTargetPixels(target, 0, 0, w, h, px);
    }
    // Keep the picture, not the buffers it was drawn in: a multisampled target holds about nine times the
    // memory of the picture itself, for every species. The copy is sampled exactly as the target's own
    // texture was (same pixels, same row order, plain linear filtering, no mipmaps).
    renderer.setRenderTarget(null);
    target.dispose();
    const tex = new THREE.DataTexture(px, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
    tex.colorSpace = THREE.NoColorSpace;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    tex.userData.owned = true;
    tex.needsUpdate = true;
    return tex;
  };
  const aspect = width / height;
  const w = Math.max(64, Math.min(1024, Math.round(size * Math.max(0.5, aspect))));
  const h = Math.max(64, Math.round(size * Math.min(2, 1 / Math.max(0.5, aspect))));
  const sideCam = new THREE.OrthographicCamera(-half, half, height * 1.02, 0, -100, 100);
  sideCam.position.set(0, 0, 50);
  sideCam.lookAt(0, 0, 0);
  const tex = snap(sideCam, w, h);
  // the same plant seen from straight above, for a flat sheet that fills it in when you look down on it
  let topView = null;
  if (!flat && withLid) {
    const topCam = new THREE.OrthographicCamera(-half, half, half, -half, 1, 200);
    topCam.up.set(0, 0, -1);
    topCam.position.set(0, 100, 0);
    topCam.lookAt(0, 0, 0);
    const n = Math.max(64, Math.min(384, Math.round(size * 0.6)));
    topView = snap(topCam, n, n);
  }
  renderer.setRenderTarget(prev.target);
  renderer.setClearColor(prev.clear, prev.alpha);
  renderer.toneMapping = prev.tm;
  for (const c of scene.children) { if (c.material.userData.tmpMap) c.material.map.dispose(); c.material.dispose(); }
  // The picture goes on one upright sheet per plant. In the shader the sheet turns about its own vertical
  // axis to face the camera (and the sun, when its shadow is drawn), so it is never seen edge-on.
  const mat = new THREE.MeshStandardMaterial({ map: tex, color: 0xb4b4b4, alphaTest: 0.35, side: THREE.DoubleSide, roughness: 0.9, metalness: 0 });
  mat.userData.owned = true;
  const top = height * 1.02;
  const geometry = new THREE.PlaneGeometry(half * 2, top);
  geometry.translate(0, top / 2, flat ? 0.15 : 0);
  if (flat) {
    addSway(mat, height, 0.008);
    return [{ geometry, material: mat }];
  }
  const SPIN = /* glsl */ `
    vec3 bbCenter = (modelMatrix * vec4(instanceMatrix[3].xyz, 1.0)).xyz;
    vec2 bbTo = BB_TARGET;
    vec3 bbRight = vec3(bbTo.y, 0.0, -bbTo.x);
    vec3 bbWorld = bbCenter + bbRight * (transformed.x * length(instanceMatrix[0].xyz)) + vec3(0.0, transformed.y * length(instanceMatrix[1].xyz), 0.0);
    vec4 mvPosition = viewMatrix * vec4(bbWorld, 1.0);
    gl_Position = projectionMatrix * mvPosition;`;
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <project_vertex>', SPIN.replace('BB_TARGET', 'normalize(cameraPosition.xz - bbCenter.xz + vec2(1e-4))'))
      .replace('#include <worldpos_vertex>', 'vec4 worldPosition = vec4(bbWorld, 1.0);')
      // light it like a rounded leafy mass seen from the camera's side
      .replace('#include <defaultnormal_vertex>', `#include <defaultnormal_vertex>
        { vec2 t = normalize(cameraPosition.xz - (modelMatrix * vec4(instanceMatrix[3].xyz, 1.0)).xz + vec2(1e-4));
          transformedNormal = normalize((viewMatrix * vec4(t.x * 0.45, 1.0, t.y * 0.45, 0.0)).xyz); }`);
    shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n if (!gl_FrontFacing) normal = -normal;');
  };
  mat.customProgramCacheKey = () => 'plant-card-v1';
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: tex, alphaTest: 0.35, side: THREE.DoubleSide });
  depth.userData.owned = true;
  depth.onBeforeCompile = (shader) => {
    shader.uniforms.uSunXZ = sunXZ;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform vec2 uSunXZ;')
      .replace('#include <project_vertex>', SPIN.replace('BB_TARGET', 'normalize(uSunXZ + vec2(1e-4))'));
  };
  depth.customProgramCacheKey = () => 'plant-card-depth-v1';
  const out = [{ geometry, material: mat, depthMaterial: depth }];
  if (topView) {
    const lid = new THREE.PlaneGeometry(half * 2, half * 2);
    lid.rotateX(-Math.PI / 2);
    lid.translate(0, height * 0.6, 0);
    const lidMat = new THREE.MeshStandardMaterial({ map: topView, color: 0xb4b4b4, alphaTest: 0.35, side: THREE.DoubleSide, roughness: 0.9, metalness: 0 });
    lidMat.userData.owned = true;
    // the flat top-down picture is only for looking down on the plant: hide it when seen from the side
    lidMat.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying float vLid;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          #ifdef USE_INSTANCING
            vec4 lidWorld = modelMatrix * instanceMatrix * vec4(position, 1.0);
          #else
            vec4 lidWorld = modelMatrix * vec4(position, 1.0);
          #endif
          vLid = abs(normalize(cameraPosition - lidWorld.xyz).y);`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vLid;')
        .replace('#include <alphatest_fragment>', 'if (vLid < 0.34) discard;\n#include <alphatest_fragment>');
    };
    lidMat.customProgramCacheKey = () => 'plant-lid-v1';
    const lidDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: topView, alphaTest: 0.35, side: THREE.DoubleSide });
    lidDepth.userData.owned = true;
    out.push({ geometry: lid, material: lidMat, depthMaterial: lidDepth, castShadow: false });
  }
  return out;
}

/**
 * Short way to write a species module that uses one model:
 *   export default modelSpecies({ species, label, botanical, model, height, width, tint, notes })
 */
export function modelSpecies({ species, label, botanical, model, height, width, tint = null, brightness = 1, keepZ = false, alphaTest, notes = '' }) {
  return {
    species, label, botanical, notes,
    model,
    defaults: { height, width },
    async create(ctx) {
      return modelPlant(ctx, model, { height, tint, brightness, keepZ, alphaTest });
    },
  };
}
