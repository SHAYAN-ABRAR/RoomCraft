/* ----------------------------------------------------------------------------
   Procedural surfaces. Each one fills in a physical description at a point on
   a seamlessly tiling patch: colour, height, roughness and cavity.
   textures.ts bakes these into two packed maps.
---------------------------------------------------------------------------- */

const NOISE = /* glsl */ `
// One texel per lattice cell: two random numbers and a random direction.
uniform sampler2D uLattice;
// Always larger than any octave count. A bound the compiler cannot see keeps it
// from unrolling the noise loops, which would multiply link time.
uniform int uMany;

vec4 cell(vec2 c, vec2 per, int seed){
  // Half a cell of slack, so rounding never misses the wrap.
  c -= per * floor((c + 0.5) / per);
  return texelFetch(uLattice, (ivec2(c) + seed * ivec2(57, 131)) & 255, 0);
}
vec2 rnd(vec2 c, vec2 per, int seed){ return cell(c, per, seed).xy; }
float gnoise(vec2 p, vec2 per, int seed){
  vec2 i = floor(p), f = p - i;
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  const vec2 X = vec2(1.0, 0.0), Y = vec2(0.0, 1.0);
  float a = dot(cell(i, per, seed).zw, f);
  float b = dot(cell(i + X, per, seed).zw, f - X);
  float c = dot(cell(i + Y, per, seed).zw, f - Y);
  float d = dot(cell(i + 1.0, per, seed).zw, f - 1.0);
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y) * 1.45;
}
float fbm(vec2 p, vec2 per, int oct, int seed){
  float s = 0.0, a = 0.5;
  for (int i = 0; i < min(oct, uMany); i++) {
    s += a * gnoise(p, per, seed + i * 7);
    p *= 2.0; per *= 2.0; a *= 0.5;
  }
  return s;
}
// Distances to the nearest two cell points, plus a random value for the nearest cell.
vec3 cells(vec2 p, vec2 per, int seed){
  vec2 i = floor(p), f = p - i;
  float d1 = 9.0, d2 = 9.0, id = 0.0;
  for (int k = 0; k < min(9, uMany); k++) {
    vec2 o = vec2(k % 3, k / 3) - 1.0;
    vec2 r = rnd(i + o, per, seed);
    vec2 v = o + r - f;
    float d = dot(v, v);
    if (d < d1) { d2 = d1; d1 = d; id = fract(r.x * 91.7 + r.y * 37.3); }
    else if (d < d2) d2 = d;
  }
  return vec3(sqrt(d1), sqrt(d2), id);
}
const vec2 BIG = vec2(8192.0);
`

/** Growth rings the way a saw meets them. A board is a flat slice past the heart of a round log, so its
    rings run straight along the edges and close into arches in the middle. `p` is in metres: x across
    the grain, y along it. `heart` says how far the heart lies to the side of this point, and beneath it. */
const GRAIN = /* glsl */ `
struct Wood { vec3 color; float pore; float fibre; float ring; };
Wood grain(vec2 p, vec2 heart, vec2 perM, vec2 tile, int seed){
  // Frequencies are per tile so the veneer version wraps cleanly.
  vec2 t = p / tile;
  #define F(fx, fy) (t * vec2(fx, fy)), vec2(fx, fy) * perM
  heart.x += gnoise(F(3, 3), seed + 1) * 0.008 + gnoise(F(8, 9), seed + 5) * 0.0015;
  float r = length(heart) * uRings;
  // Good years and lean years.
  r += gnoise(vec2(r * 0.27, 0.5), BIG, seed + 9) * 1.1;
  float year = floor(r), f = r - year;
  float early = smoothstep(0.0, 0.12, f) * (1.0 - smoothstep(0.12, 0.65, f));
  early *= 0.3 + 0.7 * rnd(vec2(year, 2.0), BIG, seed + 13).x;
  // Rings finer than a few texels fade to their mean instead of breaking up.
  early = mix(early, 0.2, smoothstep(0.25, 0.6, fwidth(r)));
  float band = gnoise(vec2(r * 0.11, t.y * 2.0), vec2(8192.0, 2.0 * perM.y), seed + 17);
  float cloud = fbm(F(4, 2), 3, seed + 41);
  float fibre = fbm(F(230, 7), 3, seed + 21);
  float pore = smoothstep(0.16, 0.44, gnoise(F(380, 40), seed + 31)) * (0.2 + 0.8 * early);
  Wood w;
  w.color = mix(uLight, uDark, clamp(0.36 + early * 0.6 + band * 0.55 + cloud * 0.26, 0.0, 1.0));
  w.color *= 1.0 + fibre * 0.3;
  w.color = mix(w.color, uPore, pore * 0.6);
  w.pore = pore; w.fibre = fibre; w.ring = 1.0 - early;
  return w;
}
`

/** Each fills in: vec3 albedo; float height (metres), rough, ao. */
export const SURFACES: Record<string, string> = {
  // Leaves side by side, each sliced from its own part of the log: arches, then straight grain.
  veneer: /* glsl */ `
    const float LEAVES = 4.0;
    float leaf = floor(uv.x * LEAVES);
    vec2 cut = rnd(vec2(leaf, 0.0), BIG, 3);
    vec2 drift = vec2(gnoise(vec2(leaf + 0.5, uv.y), vec2(LEAVES, 1.0), 5), gnoise(vec2(leaf + 0.5, uv.y * 2.0), vec2(LEAVES, 2.0), 7));
    vec2 heart = vec2((fract(uv.x * LEAVES) - 0.5) * uTile.x / LEAVES + (mod(leaf, 2.0) > 0.5 ? 0.14 + 0.1 * cut.x : (cut.x - 0.5) * 0.06),
                      0.025 + 0.05 * cut.y) + drift * uBend;
    Wood w = grain(uv * uTile, heart, vec2(1), uTile, 0);
    albedo = w.color;
    height = (-w.pore * 0.7 + w.fibre * 0.25) * 0.00016;
    rough = uRough + w.fibre * 0.10 + w.pore * 0.22 - w.ring * 0.05;
    ao = 1.0 - w.pore * 0.3;
  `,

  // Floorboards: two boards per row, joints staggered, each cut from a different part of the log.
  planks: /* glsl */ `
    const float ROWS = 20.0;
    float row = floor(uv.x * ROWS);
    vec2 r0 = rnd(vec2(row, 0.0), BIG, 3);
    float along = fract(uv.y + r0.x);
    float cut = 0.36 + 0.28 * r0.y;
    float board = step(cut, along);
    vec2 id = rnd(vec2(row, board + 11.0), BIG, 9);
    vec2 id2 = rnd(vec2(row, board + 23.0), BIG, 13);
    float across = (fract(uv.x * ROWS) - 0.5) * uTile.x / ROWS;
    float halfW = 0.5 * uTile.x / ROWS;
    float a0 = board < 0.5 ? along : along - cut;
    float a1 = board < 0.5 ? cut - along : 1.0 - along;
    vec2 p = vec2(across * (id.x > 0.5 ? 1.0 : -1.0), along * uTile.y) + id * vec2(37.0, 53.0);
    // Half the boards pass close to the heart and show arches. The rest run straight.
    vec2 id3 = rnd(vec2(row, board + 37.0), BIG, 17);
    vec2 heart = vec2(across + (id3.x - 0.5) * (id3.y > 0.5 ? 0.08 : 0.6),
                      0.02 + 0.05 * id.x + 0.014 * along * uTile.y + uBend * gnoise(vec2(row + board * 0.5, p.y * 1.7), BIG, 7));
    Wood w = grain(p, heart, BIG, vec2(1.15), 0);
    float tone = (id2.x - 0.5) * 0.42;
    albedo = w.color * (1.0 + tone);
    albedo = mix(albedo, albedo * vec3(1.07, 0.98, 0.88), id2.y * 0.8);
    float edge = min(halfW - abs(across), min(a0, a1) * uTile.y);
    float gap = 1.0 - smoothstep(0.0004, 0.0026, edge);
    float bevel = 1.0 - smoothstep(0.0, 0.0065, edge);
    albedo *= mix(1.0, 0.24, gap);
    height = -bevel * bevel * 0.0016 + (-w.pore * 0.7 + w.fibre * 0.3) * 0.00014
           + (id2.x - 0.5) * 0.0002 + gnoise(uv * vec2(20.0, 3.0), vec2(20, 3), 77) * 0.0003;
    rough = uRough + w.fibre * 0.10 + w.pore * 0.18 + (id.y - 0.5) * 0.08 + gap * 0.3
          + fbm(uv * 5.0, vec2(5), 4, 71) * 0.14;
    ao = 1.0 - gap * 0.75 - bevel * 0.12;
  `,

  marble: /* glsl */ `
    vec2 q = uv;
    float edge = 1.0;
    if (uSlabs > 0.0) {
      vec2 slab = floor(uv * uSlabs);
      vec2 f = fract(uv * uSlabs);
      vec2 e = min(f, 1.0 - f) * uTile / uSlabs;
      edge = min(e.x, e.y);
      vec2 r = rnd(slab, vec2(uSlabs), 5);
      q = (r.x > 0.5 ? f : 1.0 - f) / uSlabs + floor(r * 7.0) * 0.31;
    }
    vec2 per = uSlabs > 0.0 ? BIG : vec2(1.0);
    vec2 warp = vec2(fbm(q * 3.0, 3.0 * per, 5, 1), fbm(q * 3.0, 3.0 * per, 5, 2));
    vec2 v = q + warp * 0.55;
    float a = 1.0 - abs(fbm(v * 2.0, 2.0 * per, 5, 11)) * 2.0;
    float b = 1.0 - abs(fbm(v * 5.0 + 0.3, 5.0 * per, 4, 17)) * 2.0;
    float vein = pow(clamp(a, 0.0, 1.0), 16.0) * (0.45 + 0.55 * smoothstep(-0.2, 0.3, fbm(q * 4.0, 4.0 * per, 3, 23)));
    float hair = pow(clamp(b, 0.0, 1.0), 26.0) * 0.45;
    float cloud = fbm(q * 3.0 + warp, 3.0 * per, 5, 29) * 0.5 + 0.5;
    albedo = mix(uLight, uDark, clamp(vein * 0.85 + hair + (1.0 - cloud) * 0.16, 0.0, 1.0));
    albedo = mix(albedo, albedo * vec3(1.05, 0.99, 0.9), smoothstep(0.55, 0.9, cloud) * 0.7);
    float grout = 1.0 - smoothstep(0.0007, 0.0019, edge);
    albedo = mix(albedo, uPore, grout);
    height = -grout * 0.0009 - (1.0 - smoothstep(0.0, 0.0035, edge)) * 0.0003;
    rough = mix(uRough + vein * 0.08 + (cloud - 0.5) * 0.08, 0.85, grout);
    ao = 1.0 - grout * 0.6;
  `,

  // Power-floated concrete: trowel sweeps, pinholes and a few hairline cracks.
  concrete: /* glsl */ `
    vec2 warp = vec2(fbm(uv * 3.0, vec2(3), 4, 1), fbm(uv * 3.0, vec2(3), 4, 2));
    float cloud = fbm(uv * 4.0 + warp * 1.4, vec2(4), 6, 11);
    float sweep = fbm(vec2(uv.x * 9.0 + warp.x * 2.0, uv.y * 26.0 + warp.y * 4.0), vec2(9, 26), 3, 19);
    float grit = gnoise(uv * 420.0, vec2(420), 27);
    vec3 c = cells(uv * 90.0, vec2(90), 31);
    float pit = (1.0 - smoothstep(0.03, 0.10, c.x)) * step(0.82, c.z);
    vec3 k = cells((uv + warp * 0.12) * 3.0, vec2(3), 41);
    float crack = (1.0 - smoothstep(0.0, 0.006, k.y - k.x)) * smoothstep(0.05, 0.3, fbm(uv * 5.0, vec2(5), 3, 47));
    albedo = mix(uDark, uLight, clamp(0.5 + cloud * 0.95 + sweep * 0.22 + grit * 0.06, 0.0, 1.0));
    albedo *= 1.0 - pit * 0.5 - crack * 0.45;
    height = cloud * 0.0004 + grit * 0.00006 - pit * 0.0007 - crack * 0.0006;
    rough = uRough + cloud * 0.24 + sweep * 0.12 + pit * 0.3 + crack * 0.2;
    ao = 1.0 - pit * 0.6 - crack * 0.4;
  `,

  // Emulsion over plaster, with the stipple a roller leaves.
  plaster: /* glsl */ `
    float stipple = fbm(uv * 150.0, vec2(150), 3, 3);
    float skim = fbm(uv * 5.0, vec2(5), 5, 9);
    albedo = vec3(1.0) * (1.0 + skim * 0.035 + stipple * 0.02);
    height = stipple * 0.00034 + skim * 0.0011;
    rough = 0.9 + stipple * 0.08 + skim * 0.05;
    ao = 1.0 + min(stipple, 0.0) * 0.18;
  `,

  // Melange wool in a basket weave.
  weave: /* glsl */ `
    const float N = 84.0;
    vec2 wob = vec2(fbm(uv * 7.0, vec2(7), 3, 3), fbm(uv * 7.0, vec2(7), 3, 5)) * 0.35;
    vec2 g = uv * N + wob;
    vec2 c = floor(g);
    vec2 f = fract(g) - 0.5;
    bool over = mod(c.x + c.y, 2.0) < 0.5;
    float slub = 0.85 + 0.3 * rnd(over ? vec2(c.x, floor(c.y / 6.0)) : vec2(floor(c.x / 6.0), c.y), over ? vec2(N, N / 6.0) : vec2(N / 6.0, N), over ? 7 : 8).x;
    float s = over ? f.x : f.y, l = over ? f.y : f.x;
    float yarn = sqrt(max(0.0, 1.0 - pow(abs(s) * 2.0 / slub, 2.0))) * (0.55 + 0.45 * cos(3.14159 * l));
    float hairs = gnoise(uv * vec2(700.0, 500.0), vec2(700, 500), 13);
    float mel = rnd(over ? vec2(c.x, floor(c.y / 3.0)) : vec2(floor(c.x / 3.0), c.y), over ? vec2(N, N / 3.0) : vec2(N / 3.0, N), over ? 17 : 18).y;
    float worn = fbm(uv * 4.0, vec2(4), 5, 23);
    albedo = vec3(0.70 + 0.34 * mel) * (0.62 + 0.42 * yarn) * (1.0 + hairs * 0.12 + worn * 0.16);
    height = yarn * 0.0011 + hairs * 0.00016 + worn * 0.0022;
    rough = 0.93 - yarn * 0.06;
    ao = 0.45 + 0.55 * yarn;
  `,

  // Looped boucle: soft knots of varying size.
  boucle: /* glsl */ `
    vec2 wob = vec2(fbm(uv * 9.0, vec2(9), 3, 3), fbm(uv * 9.0, vec2(9), 3, 5)) * 0.9;
    vec3 a = cells(uv * 52.0 + wob, vec2(52), 1);
    vec3 b = cells(uv * 96.0 + wob, vec2(96), 2);
    float knot = max(1.0 - a.x * 1.25, (1.0 - b.x * 1.3) * 0.72);
    knot = clamp(knot, 0.0, 1.0);
    float fuzz = gnoise(uv * 520.0, vec2(520), 9);
    float worn = fbm(uv * 4.0, vec2(4), 5, 23);
    albedo = vec3(0.74 + 0.30 * knot) * (1.0 + fuzz * 0.10 + worn * 0.10 + (a.z - 0.5) * 0.10);
    height = knot * 0.0026 + fuzz * 0.0002 + worn * 0.002;
    rough = 0.96;
    ao = 0.4 + 0.6 * smoothstep(0.0, 0.75, knot);
  `,

  leather: /* glsl */ `
    vec2 wob = vec2(fbm(uv * 6.0, vec2(6), 4, 3), fbm(uv * 6.0, vec2(6), 4, 5));
    vec3 g = cells(uv * 92.0 + wob * 2.0, vec2(92), 1);
    vec3 h = cells(uv * 40.0 + wob * 1.4, vec2(40), 2);
    float pebble = smoothstep(0.0, 0.34, g.y - g.x) * 0.75 + smoothstep(0.0, 0.3, h.y - h.x) * 0.25;
    float fold = pow(clamp(1.0 - abs(fbm(uv * 5.0 + wob * 0.8, vec2(5), 4, 11)) * 3.2, 0.0, 1.0), 5.0);
    float patina = fbm(uv * 3.0 + wob * 0.6, vec2(3), 5, 17);
    albedo = vec3(0.96 + patina * 0.42) * mix(0.62, 1.0, pebble) * (1.0 - fold * 0.22);
    albedo = mix(albedo, albedo * vec3(1.12, 0.98, 0.84), clamp(patina + 0.3, 0.0, 1.0) * 0.6);
    height = pebble * 0.00042 - fold * 0.0011 + patina * 0.0012;
    rough = uRough - patina * 0.16 + (1.0 - pebble) * 0.24 + fold * 0.08;
    ao = mix(0.62, 1.0, pebble) * (1.0 - fold * 0.25);
  `,

  brushed: /* glsl */ `
    float line = gnoise(uv * vec2(900.0, 5.0), vec2(900, 5), 3) * 0.6 + gnoise(uv * vec2(420.0, 3.0), vec2(420, 3), 4) * 0.4;
    float haze = fbm(uv * 4.0, vec2(4), 4, 9);
    albedo = vec3(0.97 + line * 0.06);
    height = line * 0.000018;
    rough = uRough + line * 0.13 + haze * 0.14;
  `,

  // Sprayed lacquer: faint orange peel, plus the smudges hands leave on gloss.
  lacquer: /* glsl */ `
    float peel = fbm(uv * 130.0, vec2(130), 2, 3);
    float smudge = fbm(uv * 5.0, vec2(5), 5, 9);
    float dust = smoothstep(0.52, 0.75, gnoise(uv * 300.0, vec2(300), 15));
    albedo = vec3(1.0 + smudge * 0.02);
    height = peel * 0.00005 + smudge * 0.0002;
    rough = uRough + smudge * uBend + dust * 0.12;
  `,

  // Rib runs along V, veins sweep towards the tip. One leaf fills the tile.
  leaf: /* glsl */ `
    float x = abs(uv.x - 0.5) * 2.0;
    float rib = 1.0 - smoothstep(0.012, 0.05, x);
    float v = fract((uv.y - x * 0.24) * 11.0);
    float vein = (1.0 - smoothstep(0.03, 0.13, min(v, 1.0 - v))) * (1.0 - x * 0.5);
    float mottle = fbm(uv * 7.0, vec2(7), 5, 3);
    float blister = 1.0 - vein;
    albedo = mix(uDark, uLight, clamp(0.42 + mottle * 0.55, 0.0, 1.0));
    albedo = mix(albedo, uPore, clamp(rib * 0.75 + vein * 0.28, 0.0, 1.0));
    height = blister * 0.0009 - rib * 0.0016 + mottle * 0.0004;
    rough = uRough + mottle * 0.18 + vein * 0.1;
    ao = 1.0 - vein * 0.2;
  `,
}

/**
 * Drawn twice: once for colour with roughness in alpha, once for height (mm) with
 * occlusion beside it.
 */
export const surfaceFragment = (name: string) => /* glsl */ `
precision highp float;
precision highp int;
in vec2 vUv;
layout(location = 0) out vec4 o;
uniform bool uRelief;
uniform vec2 uTile;
uniform vec3 uLight, uDark, uPore;
uniform float uRough, uRings, uBend, uSlabs;
${NOISE}
${name === 'veneer' || name === 'planks' ? GRAIN : ''}
void main(){
  vec2 uv = vUv;
  vec3 albedo = vec3(1.0);
  float height = 0.0, rough = 0.5, ao = 1.0;
  ${SURFACES[name]}
  o = uRelief ? vec4(height * 1000.0, clamp(ao, 0.0, 1.0), 0.0, 1.0) : vec4(clamp(albedo, 0.0, 1.0), clamp(rough, 0.04, 1.0));
}`

/** Slope of the baked height, in real units, so relief is physically scaled. Occlusion rides along in blue. */
export const NORMAL_FRAGMENT = /* glsl */ `
precision highp float;
in vec2 vUv;
layout(location = 0) out vec4 o;
uniform sampler2D uHeight;
uniform vec2 uTexel, uTile;
void main(){
  float l = texture(uHeight, vUv - vec2(uTexel.x, 0.0)).r;
  float r = texture(uHeight, vUv + vec2(uTexel.x, 0.0)).r;
  float d = texture(uHeight, vUv - vec2(0.0, uTexel.y)).r;
  float u = texture(uHeight, vUv + vec2(0.0, uTexel.y)).r;
  vec2 slope = vec2(r - l, u - d) * 0.001 / (2.0 * uTexel * uTile);
  o = vec4(normalize(vec3(-slope, 1.0)).xy * 0.5 + 0.5, texture(uHeight, vUv).g, 1.0);
}`

export const FULLSCREEN_VERTEX = /* glsl */ `
out vec2 vUv;
void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`
