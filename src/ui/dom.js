// Tiny helper for building the interface without a framework.
//   el('button.btn', { text: 'Walk', onclick: fn }, child, child)
export function el(spec, props = {}, ...children) {
  const [tag, ...classes] = spec.split('.');
  const node = document.createElement(tag || 'div');
  if (classes.length) node.className = classes.join(' ');
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null) continue;
    if (k === 'text') node.textContent = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k === 'style') Object.assign(node.style, v);
    else if (k in node && k !== 'list') node[k] = v;
    else node.setAttribute(k, v);
  }
  for (const c of children.flat()) if (c != null && c !== false) node.append(c);
  return node;
}

/** 14.5 -> "2:30 pm" */
export function clockLabel(hours) {
  // round to whole minutes first, so 11.999 is 12:00 pm and never "11:60 am"
  const total = ((Math.round(hours * 60) % 1440) + 1440) % 1440;
  const h = Math.floor(total / 60), m = total % 60;
  const hh = ((h + 11) % 12) + 1;
  return `${hh}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
}
