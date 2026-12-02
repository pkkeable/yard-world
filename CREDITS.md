# Credits

The code in this repository is MIT licensed (see `LICENSE`). Every third-party asset is **CC0 1.0** (public domain
dedication): free to use, change and redistribute without attribution. They are credited here anyway, with their source.

Licence statements at the sources, checked on 2026-11-28:
[Poly Haven](https://polyhaven.com/license), [ambientCG](https://docs.ambientcg.com/license/),
[TextureCan](https://www.texturecan.com/terms/). All three license everything they publish as CC0; none has a separate
licence line per asset.

The scripts in `scripts/assets/` record how each asset was fetched and processed. Several are stand-ins that were
re-shaped or re-coloured; the "Used for" column says so.

## Software

Code from these packages is inside the built site (`npm run build`). The build writes their licence texts, copied
from the packages, to `THIRD-PARTY-NOTICES.txt` in the output, and stops if a bundled package has no licence file.

- [three.js](https://threejs.org) 0.187.0: MIT (`package.json` and `LICENSE` agree). It contains a copy of the
  [meshoptimizer](https://meshoptimizer.org) decoder, whose own notice says MIT; that notice ships too.
- [N8AO](https://github.com/N8python/n8ao) 2.1.0: **the package states two different licences.** Its `package.json` says
  `"license": "ISC"`. Its `LICENSE` file is the text headed "Creative Commons Legal Code" / "CC0 1.0 Universal", and its README says
  "A CC0 license is used for this project." The package contains no ISC text. The built site ships the `LICENSE` file as it
  is (the CC0 text) together with this remark. Which of the two the author intends has not been asked.

Installed but not in the built site: [postprocessing](https://github.com/pmndrs/postprocessing) 6.39.6 (Zlib), which N8AO names as a peer dependency;
the bundler leaves all of it out, and a test checks which packages the notices file lists.

Build and test only: [Vite](https://vite.dev) (MIT), [Playwright](https://playwright.dev) (Apache-2.0), [sharp](https://sharp.pixelplumbing.com) (Apache-2.0),
[glTF Transform](https://gltf-transform.dev) (MIT), [meshoptimizer](https://meshoptimizer.org) (MIT), [Ajv](https://ajv.js.org) (MIT).

## building

| Asset | Used for | Source | Author | Licence |
|---|---|---|---|---|
| wood_cedar<br><sub>assets/textures/wood_cedar/arm_1k.webp, assets/textures/wood_cedar/arm_2k.webp, assets/textures/wood_cedar/color_1k.webp, …</sub> | Gazebo posts, beams and braces, bench, planter boxes and trellis: smooth sawn cedar | [ambientCG](https://ambientcg.com/a/Wood092) | ambientCG (Lennart Demes) | CC0 1.0 |
| wood_weathered<br><sub>assets/textures/wood_weathered/arm_1k.webp, assets/textures/wood_weathered/color_1k.webp, assets/textures/wood_weathered/normal_1k.webp</sub> | Weathered grey-brown wood of the Adirondack chairs | [ambientCG](https://ambientcg.com/a/Wood062) | ambientCG (Lennart Demes) | CC0 1.0 |
| shingles<br><sub>assets/textures/shingles/arm_1k.webp, assets/textures/shingles/arm_2k.webp, assets/textures/shingles/color_1k.webp, …</sub> | Grey asphalt shingle roof of the house | [TextureCan](https://www.texturecan.com/details/560/) | TextureCan | CC0 1.0 |
| siding<br><sub>assets/textures/siding/arm_1k.webp, assets/textures/siding/color_1k.webp, assets/textures/siding/normal_1k.webp</sub> | Painted lap siding of the house (courses are geometry; code tints it grey) | [ambientCG](https://ambientcg.com/a/Wood048) | ambientCG (Lennart Demes) | CC0 1.0 |
| concrete_precast<br><sub>assets/textures/concrete_precast/arm_1k.webp, assets/textures/concrete_precast/color_1k.webp, assets/textures/concrete_precast/normal_1k.webp</sub> | Smooth precast concrete wall panels and posts | [ambientCG](https://ambientcg.com/a/Concrete015) | ambientCG (Lennart Demes) | CC0 1.0 |
| painted_wall<br><sub>assets/textures/painted_wall/arm_1k.webp, assets/textures/painted_wall/color_1k.webp, assets/textures/painted_wall/normal_1k.webp</sub> | Smoothly painted face of the precast wall (normal + roughness under the mural painted in code) | [Poly Haven](https://polyhaven.com/a/beige_wall_001) | Dimitrios Savva, Rico Cilliers | CC0 1.0 |
| steel_rust<br><sub>assets/textures/steel_rust/arm_1k.webp, assets/textures/steel_rust/color_1k.webp, assets/textures/steel_rust/normal_1k.webp</sub> | Weathered corten steel fire bowl | [ambientCG](https://ambientcg.com/a/Rust010) | ambientCG (Lennart Demes) | CC0 1.0 |
| metal_dark<br><sub>assets/textures/metal_dark/arm_1k.webp, assets/textures/metal_dark/color_1k.webp, assets/textures/metal_dark/normal_1k.webp</sub> | Dark powder-coated sheet metal of the gazebo roof (standing seams are geometry) | [ambientCG](https://ambientcg.com/a/Metal027) | ambientCG (Lennart Demes) | CC0 1.0 |
| composite_gray<br><sub>assets/textures/composite_gray/arm_1k.webp, assets/textures/composite_gray/color_1k.webp, assets/textures/composite_gray/normal_1k.webp</sub> | Grey composite decking boards of the steps / landing (board gaps are geometry) | [ambientCG](https://ambientcg.com/a/Wood049) | ambientCG (Lennart Demes) | CC0 1.0 |

## ground

| Asset | Used for | Source | Author | Licence |
|---|---|---|---|---|
| flagstone<br><sub>assets/textures/flagstone/arm_1k.webp, assets/textures/flagstone/arm_2k.webp, assets/textures/flagstone/color_1k.webp, …</sub> | Natural face of the buff sandstone flagstones (patio and stepping stones); stone outlines are cut in code | [Poly Haven](https://polyhaven.com/a/worn_rock_natural_01) | Rob Tuytel, Dimitrios Savva | CC0 1.0 |
| pea_gravel<br><sub>assets/textures/pea_gravel/arm_1k.webp, assets/textures/pea_gravel/arm_2k.webp, assets/textures/pea_gravel/color_1k.webp, …</sub> | Pea gravel between and around the flagstones of the fire-bowl patio | [ambientCG](https://ambientcg.com/a/Rocks022) | ambientCG (Lennart Demes) | CC0 1.0 |
| mulch_black<br><sub>assets/textures/mulch_black/arm_1k.webp, assets/textures/mulch_black/arm_2k.webp, assets/textures/mulch_black/color_1k.webp, …</sub> | Continuous black dyed mulch in every planting bed | [ambientCG](https://ambientcg.com/a/WoodChips003) | ambientCG (Lennart Demes) | CC0 1.0 |
| concrete<br><sub>assets/textures/concrete/arm_1k.webp, assets/textures/concrete/arm_2k.webp, assets/textures/concrete/color_1k.webp, …</sub> | Broom-finished concrete of patio slabs and the pool deck | [Poly Haven](https://polyhaven.com/a/brushed_concrete_03) | Amal Kumar | CC0 1.0 |
| lawn<br><sub>assets/textures/lawn/arm_1k.webp, assets/textures/lawn/arm_2k.webp, assets/textures/lawn/color_1k.webp, …</sub> | Mown lawn | [ambientCG](https://ambientcg.com/a/Grass005) | ambientCG (Lennart Demes) | CC0 1.0 |
| soil<br><sub>assets/textures/soil/arm_1k.webp, assets/textures/soil/color_1k.webp, assets/textures/soil/normal_1k.webp</sub> | Dark planting soil inside the planter boxes | [ambientCG](https://ambientcg.com/a/Ground048) | ambientCG (Lennart Demes) | CC0 1.0 |

## plants-perennial

| Asset | Used for | Source | Author | Licence |
|---|---|---|---|---|
| karl_foerster.glb<br><sub>assets/models/karl_foerster.glb</sub> | Karl Foerster feather reed grass — stand-in: grass_medium_01: 24 seed stalks (tall a/b/c) scaled about 4.3x in height over 5 leafy tufts (mid b/c); plumes take the tan "dry" colour map. | [Poly Haven](https://polyhaven.com/a/grass_medium_01) | Rob Tuytel, Rico Cilliers | CC0 1.0 |
| echinacea.glb<br><sub>assets/models/echinacea.glb</sub> | purple coneflower — stand-in: flower_gazania (plants g, h): its daisy heads re-shaped (domed centre, drooping rays) and re-coloured pink-purple / orange-brown, set on 15 code-built stems with gazania leaves. | [Poly Haven](https://polyhaven.com/a/flower_gazania) | James Ray Cock, Jenelle van Heerden | CC0 1.0 |
| hosta.glb<br><sub>assets/models/hosta.glb</sub> | hosta — stand-in: Calathea orbifolia (variants a, b, c): 1 + 5 plants arranged as a mound, lightened. | [Poly Haven](https://polyhaven.com/a/calathea_orbifolia_01) | Rob Tuytel, Rico Cilliers | CC0 1.0 |
| coral_bells.glb<br><sub>assets/models/coral_bells.glb</sub> | coral bells (heuchera) — stand-in: Lesser celandine (rosettes a, b, e): 18 rosettes as a mound, atlas re-coloured from green to burgundy. | [Poly Haven](https://polyhaven.com/a/celandine_01) | Rob Tuytel, Rico Cilliers | CC0 1.0 |
| clematis.glb<br><sub>assets/models/clematis.glb</sub> | clematis on the trellises — stand-in: periwinkle_plant (sprigs 01-04): 15 leafy sprigs squashed to 26 % depth against the plane z = 0, 4 code-built twining stems, 26 periwinkle flowers turned to face +Z and re-coloured purple. | [Poly Haven](https://polyhaven.com/a/periwinkle_plant) | Amal Kumar | CC0 1.0 |
| lavender.glb<br><sub>assets/models/lavender.glb</sub> | lavender / catmint / salvia — stand-in: grass_medium_01: 10 fine-bladed tufts (mid b/c) tinted grey-green as the mound, 42 leafless seed stalks (tall a/b/c) as spikes with the plumes re-coloured violet. | [Poly Haven](https://polyhaven.com/a/grass_medium_01) | Rob Tuytel, Rico Cilliers | CC0 1.0 |
| shrub_green.glb<br><sub>assets/models/shrub_green.glb</sub> | filler: small leafy shrub | [Poly Haven](https://polyhaven.com/a/searsia_lucida) | James Ray Cock, Jenelle van Heerden | CC0 1.0 |
| shrub_flower.glb<br><sub>assets/models/shrub_flower.glb</sub> | filler: flowering shrub — stand-in: periwinkle_plant (Madagascar periwinkle, sprigs 01-04): 11 sprigs arranged as a rounded bush; yellowed leaves re-coloured green, flowers left pink. | [Poly Haven](https://polyhaven.com/a/periwinkle_plant) | Amal Kumar | CC0 1.0 |

## plants-woody

| Asset | Used for | Source | Author | Licence |
|---|---|---|---|---|
| serviceberry<br><sub>assets/models/serviceberry.glb</sub> | Autumn Brilliance serviceberry (small deciduous tree, 15 ft) | [Poly Haven](https://polyhaven.com/a/tree_small_02) | Rico Cilliers | CC0 1.0 |
| juniper<br><sub>assets/models/juniper.glb</sub> | Taylor juniper (columnar conifer, 9 ft x 2.75 ft) | [Poly Haven](https://polyhaven.com/a/moss_01) | Rob Tuytel | CC0 1.0 |
| mugo_pine<br><sub>assets/models/mugo_pine.glb</sub> | Dwarf mugo pine (needle mound, 2.2 ft x 3.4 ft) | [Poly Haven](https://polyhaven.com/a/wild_rooibos_bush) | James Ray Cock, Jenelle van Heerden | CC0 1.0 |

## rocks

| Asset | Used for | Source | Author | Licence |
|---|---|---|---|---|
| boulder_a<br><sub>assets/models/boulder_a.glb</sub> | Natural landscape boulder in the mulch beds (buff / pale tan, long low rounded boulder with a pitted weathered face) | [Poly Haven](https://polyhaven.com/a/namaqualand_boulder_05) | Jenelle van Heerden, Dario Barresi | CC0 1.0 |
| boulder_b<br><sub>assets/models/boulder_b.glb</sub> | Natural landscape boulder in the mulch beds (warm tan-brown, smooth water-rounded egg-shaped fieldstone) | [Poly Haven](https://polyhaven.com/a/namaqualand_boulders_01) | Greg Zaal, Jenelle van Heerden | CC0 1.0 |
| boulder_c<br><sub>assets/models/boulder_c.glb</sub> | Natural landscape boulder in the mulch beds (light warm grey, tall chunky boulder with rounded-off facets) | [Poly Haven](https://polyhaven.com/a/moon_rock_02) | Rico Cilliers, Greg Zaal, Jenelle van Heerden | CC0 1.0 |

## sky

| Asset | Used for | Source | Author | Licence |
|---|---|---|---|---|
| kloofendal_48d_partly_cloudy_puresky<br><sub>assets/hdri/day_1k.hdr, assets/hdri/day_sky.webp</sub> | Daytime image-based lighting and sky background | [Poly Haven](https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky) | Greg Zaal (original), Jarod Guest (sky edits) | CC0 1.0 |
| hilly_terrain_01_puresky<br><sub>assets/hdri/golden_1k.hdr, assets/hdri/golden_sky.webp</sub> | Golden-hour image-based lighting and sky background | [Poly Haven](https://polyhaven.com/a/hilly_terrain_01_puresky) | Sergej Majboroda (original), Jarod Guest (sky edits) | CC0 1.0 |
