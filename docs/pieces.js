// Turned-wood silhouettes. `line` paths are the inlaid details drawn over the body.
const BASE = '<path d="M13.200 32.600h18.600c.9 0 1.600.7 1.600 1.600v1.900H11.600v-1.900c0-.9.700-1.600 1.600-1.600z"/>' +
  '<path d="M11 36.100h23c1 0 1.800.8 1.800 1.800v1.900H9.200v-1.900c0-1 .8-1.800 1.800-1.800z"/>';
const SHAPES = {
  p: '<path d="M19.200 22h6.600c.3 4.600 2 7.800 4.600 10.600H14.600c2.600-2.800 4.300-6 4.600-10.600z"/>' +
    '<path d="M16.600 19.400h11.800c1.300 0 1.300 2.700 0 2.700H16.600c-1.300 0-1.300-2.700 0-2.700z"/><circle cx="22.500" cy="13.600" r="6"/>',
  r: '<path d="M12 7.500h5.200v3.200h2.900V7.500h4.800v3.200h2.900V7.500H33v8.200l-3.300 3.100.9 13.800H14.400l.9-13.800-3.300-3.100z"/>' +
    '<path class="line" d="M15.300 18.800h14.400M13 15h19"/>',
  n: '<path d="M20 9.500l.9-4.300 4.100 4.100c7.200 2.200 9.800 9.500 8.700 23.300H14.300c0-6.200 6.300-8 7.500-13-3 .8-5 2-6.600 4.500-1.500 2.200-4.900 1.700-5.300-1-.3-3 3.400-6 4.500-9.100.9-2.600 3.100-4.100 5.600-4.500z"/>' +
    '<path class="line" d="M26 12.800c4 2.600 5.400 8.200 5 16.600"/><circle class="eye" cx="19.300" cy="14.300" r="1.300"/>',
  b: '<path d="M18.800 27.300h7.400l2.700 5.300H16.100z"/><path d="M22.500 9.600c5.200 3.600 8.200 7.700 8.200 11.800 0 2.700-1.700 4.700-3.900 5.900h-8.600c-2.200-1.200-3.900-3.200-3.900-5.900 0-4.100 3-8.200 8.200-11.800z"/>' +
    '<circle cx="22.500" cy="7.200" r="2.600"/><path class="line" d="M22.500 15.200v7.600M18.700 18.800h7.600"/>',
  q: '<path d="M8.900 13.200l6.200 8.600 2.400-12.600 5 11.600 5-11.600 2.400 12.600 6.200-8.600-3.800 19.400H12.700z"/>' +
    '<circle cx="8.700" cy="11.500" r="2.300"/><circle cx="17.500" cy="7.500" r="2.300"/><circle cx="27.500" cy="7.500" r="2.300"/><circle cx="36.300" cy="11.500" r="2.300"/>' +
    '<path class="line" d="M13.600 28.400c5.600-1.500 12.200-1.500 17.800 0"/>',
  k: '<path d="M21.200 2.600h2.600v3.200h3.400v2.600h-3.400v5h-2.600v-5h-3.400V5.800h3.400z"/>' +
    '<path d="M22.500 12c3.600 0 4.200 3.600 2.800 6.800 3-4.200 11.300-3.700 11.300 2 0 4.200-4 7-4.900 11.800H13.300c-.9-4.800-4.900-7.600-4.900-11.800 0-5.700 8.300-6.200 11.300-2-1.400-3.200-.8-6.800 2.800-6.800z"/>' +
    '<path class="line" d="M13.600 28.400c5.600-1.500 12.200-1.500 17.800 0"/>',
};

// Thai set: stupa shapes for khun, khon and met, a low drum for the ruea, a shell for the bia.
Object.assign(SHAPES, {
  tk: '<path d="M22.500 1.800l2.100 9h-4.200z"/><rect x="18.700" y="10.200" width="7.600" height="2.700" rx="1.300"/><rect x="17.200" y="12.900" width="10.600" height="2.900" rx="1.400"/>' +
    '<path d="M17.600 15.800h9.800c.6 6.600 3 11.500 6.600 14.400v2.400H11v-2.400c3.600-2.900 6-7.800 6.600-14.400z"/><path class="line" d="M13.400 29.200h18.200M16.800 21.800h11.400"/>',
  ts: '<circle cx="22.500" cy="11.400" r="3"/><rect x="17.800" y="14" width="9.400" height="2.900" rx="1.400"/>' +
    '<path d="M18.400 16.900h8.200c.5 6 2.500 10.600 5.900 13.300v2.400h-20v-2.400c3.400-2.700 5.400-7.300 5.900-13.300z"/><path class="line" d="M14.600 29.200h15.800"/>',
  tm: '<circle cx="22.500" cy="18.900" r="2.700"/><path d="M19.400 21.300h6.200c.4 4.600 1.900 7.900 4.700 9.700v1.600H14.700V31c2.800-1.800 4.300-5.100 4.700-9.700z"/>',
  tn: SHAPES.n,
  tr: '<path d="M19.500 16.400h6l1.300 3.300h-8.600z"/><path d="M13.400 19.700h18.200c1.700 0 2.900 1.500 2.900 3.400h-24c0-1.900 1.200-3.400 2.900-3.400z"/>' +
    '<path d="M9.200 23.100h26.600c1.100 3.400.2 6.900-2.300 9.500h-22c-2.500-2.600-3.400-6.100-2.300-9.500z"/><path class="line" d="M11.400 27.600h22.200"/>',
  tp: '<path d="M9.600 35.400c0-7.700 5.700-12.900 12.900-12.900s12.900 5.200 12.900 12.900c0 2.600-1.500 4.400-3.900 4.400h-18c-2.400 0-3.900-1.800-3.900-4.400z"/>' +
    '<path class="line" d="M13.800 33.600c1.300-4.500 4.600-7 8.700-7"/>',
  // A promoted pawn lies face up.
  tf: '<circle cx="22.500" cy="27" r="13"/><circle class="line" cx="22.500" cy="27" r="9.600"/>' +
    `<g class="line">${[0, 45, 90, 135].map((a) => `<ellipse cx="22.500" cy="27" rx="7" ry="2.300" transform="rotate(${a} 22.500 27)"/>`).join('')}</g>`,
});
const NO_FOOT = ['tp', 'tf'];

// One shared pair of gradients, in piece coordinates so every part is lit the same way.
document.body.insertAdjacentHTML('beforeend', `
<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>
  <linearGradient id="ivory" gradientUnits="userSpaceOnUse" x1="10" y1="4" x2="35" y2="40">
    <stop offset="0" stop-color="#fffefa"/><stop offset=".55" stop-color="#f7ecdc"/><stop offset="1" stop-color="#d8bf9f"/>
  </linearGradient>
  <linearGradient id="ebony" gradientUnits="userSpaceOnUse" x1="10" y1="4" x2="35" y2="40">
    <stop offset="0" stop-color="#5a4145"/><stop offset=".5" stop-color="#2c1c20"/><stop offset="1" stop-color="#120a0d"/>
  </linearGradient>
</defs></svg>`);

export const pieceSvg = (color, type) =>
  `<svg class="piece ${color}" fill="url(#${color === 'w' ? 'ivory' : 'ebony'})" viewBox="0 0 45 45" aria-hidden="true">${SHAPES[type]}${NO_FOOT.includes(type) ? '' : BASE}</svg>`;
