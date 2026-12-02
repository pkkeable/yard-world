// Clematis: climbing vine grown flat against a trellis. Place it with "parent": "<trellis id>".
// The model is a flat panel whose back is at z = 0, so it sits just in front of the lattice.
import { modelSpecies } from '../util.js';
export default modelSpecies({ species: 'clematis', label: 'Clematis (on a trellis)', botanical: 'Clematis × jackmanii', model: 'clematis', height: 6, width: 5.5, keepZ: true });
