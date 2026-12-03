// What the page is running on, as far as the controls are concerned.
//
// "Touch-first" means the main pointer is a finger and nothing hovers: phones and tablets. A laptop with a
// touch screen is not touch-first (its main pointer is the trackpad or mouse), so it keeps the mouse words.

/** A phone or tablet: a coarse main pointer that cannot hover. */
export const touchFirst = () => typeof matchMedia === 'function' && matchMedia('(hover: none) and (pointer: coarse)').matches;

/** A touch-first screen too small for the plan editor, whose two side panels need about 900 x 500 px. */
export const tooSmallToEdit = () => touchFirst() && (innerWidth < 900 || innerHeight < 500);
