// Registry of plant species. Every file in ./species is one species and registers itself here
// just by existing: add src/plants/species/<species>.js and "species": "<species>" works in a layout.
// See AGENTS.md ("Add a new plant") for the module contract.
const loaders = import.meta.glob('./species/*.js');

/** species id -> module */
export const speciesTypes = new Map();
export const speciesErrors = new Map();

export async function loadSpecies() {
  await Promise.all(Object.entries(loaders).map(async ([path, load]) => {
    const name = path.replace(/^.*\/|\.js$/g, '');
    try {
      const mod = (await load()).default;
      if (!mod || !mod.species) throw new Error('module has no default export with a "species"');
      speciesTypes.set(mod.species, mod);
    } catch (err) {
      speciesErrors.set(name, String(err && err.message ? err.message : err));
      console.error(`Plant species "${name}" failed to load:`, err);
    }
  }));
  return speciesTypes;
}

/** The plant with the species' default size filled in. */
export function plantWithDefaults(plant) {
  const mod = speciesTypes.get(plant.species);
  return mod && mod.defaults ? { ...mod.defaults, ...plant } : { height: 2, width: 2, ...plant };
}

/** Ground outline of a plant (a circle of its spread). */
export function plantFootprint(plant) {
  const p = plantWithDefaults(plant);
  const mod = speciesTypes.get(plant.species);
  if (mod && mod.footprint) return mod.footprint(p);
  const native = mod?.defaults ?? { height: 2, width: 2 };
  const width = plant.width ?? (native.width * (p.height / native.height));
  return { kind: 'circle', radius: Math.max(0.4, width / 2) };
}
