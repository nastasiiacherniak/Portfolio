import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

/* A 3D instant camera modelled closely after the "Misty White" reference photos (without branding),
 * hanging in the air above the meadow and seen from the photos' "main view".
 *
 * Key geometric details matched to the reference photos:
 * - Accurate 1.14:1 body proportions (W=13.6, H=11.9) with soft top corners and flat-sitting bottom corners
 * - Sculpted elliptical-dome left grip (LatheGeometry scaled to an asymmetric oval) extending flush to
 *   the bottom edge and wrapping with vertical grooves around the front, left flank, and rear swell
 * - Circular shutter button tilted (~34°) on the grip's domed upper shoulder
 * - Concave beveled viewfinder pocket molded directly into the front shell
 * - Flush stadium-shaped dark top panel with recessed film slot
 * - Pale-champagne translucent flash housing wrapping a bright chrome reflector
 * - 4-step lens barrel with planar-UV ribbed faceplate and a circular lens window that displays a
 *   miniature preview of the project currently being printed. */

// Film slot in the camera's box, plus how it's turned (degrees): the slot line, and how far prints lean from upright to it.
export type SlotPoint = { x: number; y: number; angle?: number; lean?: number };
export type CameraHandle = {
  shutter: () => void;
  slotPoint: () => SlotPoint | null;
};

export type CameraProps = {
  body: string;
  label: string;
  className?: string;
  /** Thumbnail image URL of the project currently being printed (shown in the lens circle). */
  previewImage?: string;
  /** Called when the camera model is clicked or tapped. */
  onActivate?: () => void;
  /** Cursor tag shown while hovering the model. */
  activateLabel?: string;
  /** When true the render loop is suspended (e.g. a modal dialog covers the camera). */
  paused?: boolean;
};

// Cross-browser rounded-rectangle canvas path helper (avoids crash on browsers without ctx.roundRect).
function canvasRoundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.arcTo(x + w, y, x + w, y + rad, rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.arcTo(x + w, y + h, x + w - rad, y + h, rad);
  ctx.lineTo(x + rad, y + h);
  ctx.arcTo(x, y + h, x, y + h - rad, rad);
  ctx.lineTo(x, y + rad);
  ctx.arcTo(x, y, x + rad, y, rad);
  ctx.closePath();
}

// Helper to scale UVs on non-extruded parts so procedural micro-grain matches the extruded body shell.
function scaleGeometryUVs(geo: THREE.BufferGeometry, sx: number, sy: number) {
  const uv = geo.getAttribute("uv");
  if (!uv) return geo;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * sx, uv.getY(i) * sy);
  }
  uv.needsUpdate = true;
  return geo;
}

// Deterministic pseudo-random PRNG for repeatable tactile plastic micro-grain.
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Fine bead-blasted matte polycarbonate grain (bump + roughness) matching the tactile Instax shell.
function bodySurfaceTextures() {
  const size = 512;
  const bumpCanvas = document.createElement("canvas");
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bg = bumpCanvas.getContext("2d")!;

  const roughCanvas = document.createElement("canvas");
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rg = roughCanvas.getContext("2d")!;

  const bImg = bg.createImageData(size, size);
  const rImg = rg.createImageData(size, size);
  const rand = mulberry32(4219);

  for (let i = 0; i < size * size; i++) {
    const n1 = rand();
    const n2 = rand();
    // Subtle stippled micro-grain centered around mid-grey
    const grain = (n1 + n2) * 0.5 - 0.5;
    const bVal = Math.max(0, Math.min(255, Math.round(128 + grain * 84)));
    // Modulates roughness: 0.58 * (0.91..1.0) => ~0.53..0.58 bead-blasted matte ABS
    const rVal = Math.max(0, Math.min(255, Math.round(242 + grain * 24)));
    const p = i * 4;
    bImg.data[p] = bImg.data[p + 1] = bImg.data[p + 2] = bVal;
    bImg.data[p + 3] = 255;
    rImg.data[p] = rImg.data[p + 1] = rImg.data[p + 2] = rVal;
    rImg.data[p + 3] = 255;
  }
  bg.putImageData(bImg, 0, 0);
  rg.putImageData(rImg, 0, 0);

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(0.55, 0.55);
  bumpMap.anisotropy = 4;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(0.55, 0.55);
  roughnessMap.anisotropy = 4;

  return { bumpMap, roughnessMap };
}

// Sculpted ergonomic left grip BufferGeometry with UV mapping compatible with gripTextures().
// Lathe UV convention: u=0/1 is +Z (front), u=0.25 is +X (inner valley), u=0.5 is -Z (back), u=0.75 is -X (left flank).
function buildGripGeometry(H: number) {
  const uSegs = 128;
  const vColSegs = 34;
  const vDomeSegs = 22;
  const vSegs = vColSegs + vDomeSegs; // 56 vertical rings
  const yBot = -H / 2;
  const yColTop = 0.62;
  const domeRise = 2.15; // rises cleanly to y = 2.77 below viewfinder pocket

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let iv = 0; iv <= vSegs; iv++) {
    const v = iv / vSegs;
    let y: number;
    let sFront = 1;
    let sBack = 1;
    let sInner = 1;
    let sOuter = 1;
    let zShift = 0;

    if (iv <= vColSegs) {
      const t = iv / vColSegs;
      y = yBot + t * (yColTop - yBot);
      const chamf = iv === 0 ? 0.90 : iv === 1 ? 0.97 : iv === 2 ? 0.995 : 1.0;
      sFront = sBack = sInner = sOuter = chamf;
    } else {
      const a = ((iv - vColSegs) / vDomeSegs) * (Math.PI / 2);
      y = yColTop + Math.sin(a) * domeRise;
      const c = Math.cos(a);
      // Smooth ~39 deg shoulder landing pad for the shutter button, merging flush into the body
      sFront = Math.pow(c, 1.35);
      sBack = Math.pow(c, 0.9);
      zShift = -0.45 * (1 - c);
      sInner = Math.pow(c, 0.65);
      sOuter = 0.988 + 0.012 * c;
    }

    for (let iu = 0; iu <= uSegs; iu++) {
      const u = iu / uSegs;
      const theta = u * Math.PI * 2;
      const sinT = Math.sin(theta);
      const cosT = Math.cos(theta);

      const xScale = sinT >= 0 ? sInner : sOuter;
      const zScale = cosT >= 0 ? sFront : sBack;

      const x = sinT * 1.75 * xScale;
      const z = zShift + cosT * (cosT >= 0 ? 3.12 : 3.04) * zScale;

      positions.push(x, y, z);
      uvs.push(u, v);
    }
  }

  const row = uSegs + 1;
  for (let iv = 0; iv < vSegs; iv++) {
    for (let iu = 0; iu < uSegs; iu++) {
      const a = iv * row + iu;
      const b = a + 1;
      const c = (iv + 1) * row + iu;
      const d = c + 1;
      indices.push(a, b, d, a, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  // Weld seam normals across u=0 and u=1 so the front center of the grip shades seamlessly
  const norm = geo.getAttribute("normal");
  for (let iv = 0; iv <= vSegs; iv++) {
    const i0 = iv * row;
    const i1 = iv * row + uSegs;
    const nx = norm.getX(i0) + norm.getX(i1);
    const ny = norm.getY(i0) + norm.getY(i1);
    const nz = norm.getZ(i0) + norm.getZ(i1);
    const len = Math.hypot(nx, ny, nz) || 1;
    norm.setXYZ(i0, nx / len, ny / len, nz / len);
    norm.setXYZ(i1, nx / len, ny / len, nz / len);
  }
  norm.needsUpdate = true;
  return geo;
}

// High-res procedural vertical grip grooves, circular shutter clearance, battery-door seam,
// downward arrow detent, rear 'S' counter window, and matching micro-grain for the grip.
function gripTextures() {
  const w = 2048;
  const h = 1024;

  const colorCanvas = document.createElement("canvas");
  colorCanvas.width = w;
  colorCanvas.height = h;
  const cg = colorCanvas.getContext("2d")!;

  const bumpCanvas = document.createElement("canvas");
  bumpCanvas.width = w;
  bumpCanvas.height = h;
  const bg = bumpCanvas.getContext("2d")!;

  const roughCanvas = document.createElement("canvas");
  roughCanvas.width = w;
  roughCanvas.height = h;
  const rg = roughCanvas.getContext("2d")!;

  // Smooth base with subtle micro-grain baked into bump & roughness
  cg.fillStyle = "#ffffff";
  cg.fillRect(0, 0, w, h);

  const bImg = bg.createImageData(w, h);
  const rImg = rg.createImageData(w, h);
  const rand = mulberry32(9107);
  for (let i = 0; i < w * h; i++) {
    const grain = (rand() + rand()) * 0.5 - 0.5;
    const bVal = Math.max(0, Math.min(255, Math.round(212 + grain * 26)));
    const rVal = Math.max(0, Math.min(255, Math.round(242 + grain * 24)));
    const p = i * 4;
    bImg.data[p] = bImg.data[p + 1] = bImg.data[p + 2] = bVal;
    bImg.data[p + 3] = 255;
    rImg.data[p] = rImg.data[p + 1] = rImg.data[p + 2] = rVal;
    rImg.data[p + 3] = 255;
  }
  bg.putImageData(bImg, 0, 0);
  rg.putImageData(rImg, 0, 0);

  const ribTopV = 0.6575; // y = 1.05 on the shoulder
  const ribTopPy = Math.round((1 - ribTopV) * h);
  const ribBotPy = Math.round(h * 0.968);

  // World-to-pixel conversion matched to buildGripGeometry:
  // v = 0.6575 corresponds to y = 1.05; v = 0.6972 corresponds to button center y = 1.38.
  const pxPerUnitY = (ribBotPy - ribTopPy) / 6.85;
  const btnCenterPy = Math.round((1 - 0.6972) * h);
  const haloR = 1.02; // clean circular margin framing the shutter collar

  // Crisp horizontal trim crease where the ribs start (skipping the front button shoulder & inner valley)
  for (let px = 0; px < w; px++) {
    const u = px / w;
    if (u > 0.142 && u < 0.405) continue;
    const dxUnits = Math.min(u, 1 - u) * 15.6;
    if (dxUnits < haloR * 0.98) continue; // no line cutting across the shutter button shoulder
    cg.fillStyle = "rgba(0,0,0,0.095)";
    cg.fillRect(px, ribTopPy - 2, 1, 3);
    bg.fillStyle = "#626262";
    bg.fillRect(px, ribTopPy - 2, 1, 3);
  }

  // Fine rounded vertical grooves (~68 around full perimeter, matching front.jpg & side photos)
  const numGrooves = 68;
  for (let i = 0; i < numGrooves; i++) {
    const u = (i + 0.5) / numGrooves;
    if (u > 0.142 && u < 0.405) continue; // unribbed inner valley hidden in body

    const dxUnits = Math.min(u, 1 - u) * 15.6;
    let startPy = ribTopPy + 8;
    if (dxUnits < haloR) {
      // Smooth circular arc tracing the lower rim of the shutter collar
      const dropUnits = Math.sqrt(haloR * haloR - dxUnits * dxUnits);
      startPy = Math.max(startPy, Math.round(btnCenterPy + dropUnits * pxPerUnitY));
    }
    const len = ribBotPy - startPy;
    if (len <= 6) continue;

    const gx = u * w;
    const gw = 11.5;

    // Soft shaded groove AO + specular edge highlight
    const cGrad = cg.createLinearGradient(gx - gw * 0.65, 0, gx + gw * 0.65, 0);
    cGrad.addColorStop(0, "rgba(255,255,255,0.18)");
    cGrad.addColorStop(0.28, "rgba(0,0,0,0.075)");
    cGrad.addColorStop(0.5, "rgba(0,0,0,0.115)");
    cGrad.addColorStop(0.72, "rgba(0,0,0,0.07)");
    cGrad.addColorStop(1, "rgba(255,255,255,0.22)");
    cg.fillStyle = cGrad;
    cg.beginPath();
    canvasRoundRect(cg, gx - gw * 0.5, startPy, gw, len, gw * 0.5);
    cg.fill();

    // Rounded U/V groove profile in bump map for realistic grazing specular highlights
    const bGrad = bg.createLinearGradient(gx - gw * 0.55, 0, gx + gw * 0.55, 0);
    bGrad.addColorStop(0, "rgba(232,232,232,0)");
    bGrad.addColorStop(0.22, "rgba(120,120,120,0.75)");
    bGrad.addColorStop(0.5, "rgba(38,38,38,0.95)");
    bGrad.addColorStop(0.78, "rgba(120,120,120,0.75)");
    bGrad.addColorStop(1, "rgba(232,232,232,0)");
    bg.fillStyle = bGrad;
    bg.beginPath();
    canvasRoundRect(bg, gx - gw * 0.55, startPy, gw * 1.1, len, gw * 0.5);
    bg.fill();
  }

  // Crisp vertical battery-door seam near the front-left shoulder (u ~ 0.865) and rear edge (u ~ 0.625)
  for (const seamU of [0.866, 0.625]) {
    const sx = seamU * w;
    cg.fillStyle = "rgba(0,0,0,0.15)";
    cg.fillRect(sx - 1.5, ribTopPy - 2, 3, ribBotPy - ribTopPy + 2);
    bg.fillStyle = "#1e1e1e";
    bg.fillRect(sx - 1.5, ribTopPy - 2, 3, ribBotPy - ribTopPy + 2);
  }

  // Molded downward triangle '▽' indicator centered on the outer left flank just below the seam
  const triX = 0.748 * w;
  const triY = ribTopPy + 20;
  for (const [ctx, stroke] of [
    [cg, "rgba(0,0,0,0.16)"],
    [bg, "#383838"],
  ] as const) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 3.2;
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(triX - 13, triY);
    ctx.lineTo(triX + 13, triY);
    ctx.lineTo(triX, triY + 20);
    ctx.closePath();
    ctx.stroke();
  }

  // Rear grip film-counter window ('S') around u ~ 0.515, lower half of grip
  const cntX = 0.515 * w;
  const cntY = ribTopPy + (ribBotPy - ribTopPy) * 0.74;
  cg.fillStyle = "#18181b";
  cg.beginPath();
  canvasRoundRect(cg, cntX - 18, cntY - 28, 36, 56, 18);
  cg.fill();
  cg.fillStyle = "#c9cbc5";
  cg.font = "bold 28px sans-serif";
  cg.textAlign = "center";
  cg.textBaseline = "middle";
  cg.fillText("S", cntX, cntY + 1);
  bg.fillStyle = "#222222";
  bg.beginPath();
  canvasRoundRect(bg, cntX - 20, cntY - 30, 40, 60, 20);
  bg.fill();

  const map = new THREE.CanvasTexture(colorCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.anisotropy = 4;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.anisotropy = 4;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.anisotropy = 4;

  return { map, bumpMap, roughnessMap };
}

// High-res planar-mapped ribbed lens faceplate (color + bump), matching warm filter.jpg:
// crisp outer bevel ring and clean rounded-cap vertical grooves around every cutout.
function lensFaceTextures() {
  const size = 1024;
  const cx = size / 2;
  const cy = size / 2;
  const R = size * 0.49;
  const scale = R / 3.55;

  const colorCanvas = document.createElement("canvas");
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cg = colorCanvas.getContext("2d")!;

  const bumpCanvas = document.createElement("canvas");
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bg = bumpCanvas.getContext("2d")!;

  cg.fillStyle = "#1b1b1f";
  cg.fillRect(0, 0, size, size);
  bg.fillStyle = "#c8c8c8";
  bg.fillRect(0, 0, size, size);

  const grooves = 48;
  const step = (R * 2) / grooves;
  const grooveW = Math.max(4, step * 0.30);
  for (let i = 0; i <= grooves; i++) {
    const gx = cx - R + i * step;
    const dx = gx - cx;
    // Clip groove lengths cleanly inside the inner circular perimeter (smooth outer rim)
    const rimR = R - 0.14 * scale;
    if (Math.abs(dx) >= rimR) continue;
    const halfSpan = Math.sqrt(rimR * rimR - dx * dx);

    cg.fillStyle = "#0b0b0e";
    cg.beginPath();
    canvasRoundRect(cg, gx - grooveW / 2, cy - halfSpan, grooveW, halfSpan * 2, grooveW / 2);
    cg.fill();

    cg.fillStyle = "rgba(255,255,255,0.032)";
    cg.fillRect(gx + grooveW / 2, cy - halfSpan + 6, 1.5, Math.max(0, halfSpan * 2 - 12));

    bg.fillStyle = "#262626";
    bg.beginPath();
    canvasRoundRect(bg, gx - grooveW / 2, cy - halfSpan, grooveW, halfSpan * 2, grooveW / 2);
    bg.fill();
  }

  // Smooth un-ribbed zones around cutouts (normalized to faceplate radius = 3.55 in 3D)
  const maskCircle = (x: number, y: number, r: number) => {
    const px = cx + x * scale;
    const py = cy - y * scale;
    const pr = r * scale;
    cg.fillStyle = "#1b1b1f";
    cg.beginPath();
    cg.arc(px, py, pr, 0, Math.PI * 2);
    cg.fill();
    bg.fillStyle = "#bcbcbc";
    bg.beginPath();
    bg.arc(px, py, pr, 0, Math.PI * 2);
    bg.fill();
  };

  maskCircle(0, 0, 1.46);
  maskCircle(2.04, 0.02, 0.70);

  const maskPill = (x: number, y: number, w: number, h: number) => {
    const px = cx + x * scale;
    const py = cy - y * scale;
    const pw = w * scale;
    const ph = h * scale;
    for (const [ctx, fill] of [
      [cg, "#1b1b1f"],
      [bg, "#bcbcbc"],
    ] as const) {
      ctx.fillStyle = fill;
      ctx.beginPath();
      canvasRoundRect(ctx, px - pw / 2, py - ph / 2, pw, ph, pw / 2);
      ctx.fill();
    }
  };
  maskPill(-2.1, 0, 0.84, 1.40);

  // Smooth un-ribbed track around the bottom-right arc switch
  for (const [ctx, fill] of [
    [cg, "#1b1b1f"],
    [bg, "#bcbcbc"],
  ] as const) {
    ctx.strokeStyle = fill;
    ctx.lineWidth = 0.64 * scale;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.arc(cx, cy, 2.48 * scale, (25 * Math.PI) / 180, (65 * Math.PI) / 180);
    ctx.stroke();
  }

  // Smooth outer black rim around the perimeter of the faceplate
  for (const [ctx, fill] of [
    [cg, "#1b1b1f"],
    [bg, "#c4c4c4"],
  ] as const) {
    ctx.strokeStyle = fill;
    ctx.lineWidth = 0.28 * scale;
    ctx.beginPath();
    ctx.arc(cx, cy, R - 0.1 * scale, 0, Math.PI * 2);
    ctx.stroke();
  }

  const map = new THREE.CanvasTexture(colorCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.anisotropy = 4;
  return { map, bumpMap };
}

// High-res Fresnel optical lenslet texture (alpha map + bump) for the interior of the flash window,
// letting the faceted chrome reflector and xenon tube shine cleanly behind crisp micro-lens ribs.
function flashTextures() {
  const w = 512;
  const h = 192;
  const colorCanvas = document.createElement("canvas");
  colorCanvas.width = w;
  colorCanvas.height = h;
  const g = colorCanvas.getContext("2d")!;

  const bumpCanvas = document.createElement("canvas");
  bumpCanvas.width = w;
  bumpCanvas.height = h;
  const bg = bumpCanvas.getContext("2d")!;

  g.clearRect(0, 0, w, h);
  bg.fillStyle = "#808080";
  bg.fillRect(0, 0, w, h);

  g.save();
  bg.save();
  for (const ctx of [g, bg]) {
    ctx.beginPath();
    canvasRoundRect(ctx, 14, 14, w - 28, h - 28, (h - 28) / 2);
    ctx.clip();
  }

  // Central horizontal cylindrical magnification band over the xenon tube
  const tubeBand = g.createLinearGradient(0, 42, 0, h - 42);
  tubeBand.addColorStop(0, "rgba(255,255,255,0)");
  tubeBand.addColorStop(0.32, "rgba(255,255,252,0.20)");
  tubeBand.addColorStop(0.5, "rgba(255,255,255,0.36)");
  tubeBand.addColorStop(0.68, "rgba(255,255,252,0.20)");
  tubeBand.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = tubeBand;
  g.fillRect(88, 36, w - 176, h - 72);

  // Fine vertical Fresnel lenslet ribs across central optical grid (x: 84 .. w - 84)
  for (let x = 84; x <= w - 84; x += 8) {
    g.fillStyle = "rgba(255,255,255,0.28)";
    g.fillRect(x, 14, 2, h - 28);
    g.fillStyle = "rgba(35,40,35,0.16)";
    g.fillRect(x + 2, 14, 1.5, h - 28);

    const rb = bg.createLinearGradient(x - 3, 0, x + 5, 0);
    rb.addColorStop(0, "#484848");
    rb.addColorStop(0.5, "#f0f0f0");
    rb.addColorStop(1, "#484848");
    bg.fillStyle = rb;
    bg.fillRect(x - 3, 14, 8, h - 28);
  }

  // Fine horizontal Fresnel ridges across central optical grid
  for (let y = 26; y <= h - 26; y += 12) {
    g.fillStyle = "rgba(255,255,255,0.22)";
    g.fillRect(84, y, w - 168, 2);
    g.fillStyle = "rgba(35,40,35,0.14)";
    g.fillRect(84, y + 2, w - 168, 1.5);

    bg.fillStyle = "rgba(235,235,235,0.5)";
    bg.fillRect(84, y, w - 168, 2.5);
  }

  // Subtle curved outer Fresnel steps in left & right side reflector zones
  for (const side of [-1, 1]) {
    for (let k = 0; k < 4; k++) {
      const rx = side < 0 ? 78 - k * 14 : w - 78 + k * 14;
      g.strokeStyle = "rgba(255,255,255,0.22)";
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(rx, 16);
      g.lineTo(rx, h - 16);
      g.stroke();

      bg.strokeStyle = "#d8d8d8";
      bg.lineWidth = 3;
      bg.beginPath();
      bg.moveTo(rx, 16);
      bg.lineTo(rx, h - 16);
      bg.stroke();
    }
  }

  // Crisp subtle inner edge border highlight
  g.strokeStyle = "rgba(255,255,248,0.25)";
  g.lineWidth = 2.5;
  g.beginPath();
  canvasRoundRect(g, 16, 16, w - 32, h - 32, (h - 32) / 2);
  g.stroke();

  g.restore();
  bg.restore();

  const map = new THREE.CanvasTexture(colorCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.anisotropy = 4;
  return { map, bumpMap };
}

// Paint a square cover-cropped project thumbnail onto a circular canvas texture.
function drawPreviewToCanvas(img: HTMLImageElement, canvas: HTMLCanvasElement) {
  const s = canvas.width;
  const g = canvas.getContext("2d")!;
  g.clearRect(0, 0, s, s);
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  const side = Math.min(iw, ih);
  const sx = (iw - side) / 2;
  const sy = (ih - side) / 2;
  g.drawImage(img, sx, sy, side, side, 0, 0, s, s);
  // Subtle inner optical vignette so it sits naturally inside the dark circular bezel
  const vig = g.createRadialGradient(s / 2, s / 2, s * 0.25, s / 2, s / 2, s * 0.52);
  vig.addColorStop(0, "rgba(0,0,0,0)");
  vig.addColorStop(1, "rgba(0,0,0,0.32)");
  g.fillStyle = vig;
  g.fillRect(0, 0, s, s);
}

// CCW rounded rectangle with independent top/bottom corner radii (flat bottom corners, softer top).
function asymmetricRoundedRect(w: number, h: number, rTL: number, rTR: number, rBR: number, rBL: number) {
  const s = new THREE.Shape();
  const hw = w / 2;
  const hh = h / 2;
  s.moveTo(-hw + rBL, -hh);
  s.lineTo(hw - rBR, -hh);
  s.absarc(hw - rBR, -hh + rBR, rBR, -Math.PI / 2, 0, false);
  s.lineTo(hw, hh - rTR);
  s.absarc(hw - rTR, hh - rTR, rTR, 0, Math.PI / 2, false);
  s.lineTo(-hw + rTL, hh);
  s.absarc(-hw + rTL, hh - rTL, rTL, Math.PI / 2, Math.PI, false);
  s.lineTo(-hw, -hh + rBL);
  s.absarc(-hw + rBL, -hh + rBL, rBL, Math.PI, Math.PI * 1.5, false);
  return s;
}

// CW rounded rectangle Path (used as a cutout hole in an outer CCW Shape).
function cwRoundedHole(cx: number, cy: number, w: number, h: number, r: number) {
  const p = new THREE.Path();
  const x0 = cx - w / 2;
  const x1 = cx + w / 2;
  const y0 = cy - h / 2;
  const y1 = cy + h / 2;
  p.moveTo(x0 + r, y0);
  p.absarc(x0 + r, y0 + r, r, -Math.PI / 2, -Math.PI, true);
  p.lineTo(x0, y1 - r);
  p.absarc(x0 + r, y1 - r, r, Math.PI, Math.PI / 2, true);
  p.lineTo(x1 - r, y1);
  p.absarc(x1 - r, y1 - r, r, Math.PI / 2, 0, true);
  p.lineTo(x1, y0 + r);
  p.absarc(x1 - r, y0 + r, r, 0, -Math.PI / 2, true);
  return p;
}

function stadiumShape(w: number, h: number) {
  const r = Math.min(w, h) / 2;
  return asymmetricRoundedRect(w, h, r, r, r, r);
}

function arcTrackShape(radius: number, halfWidth: number, startAngle: number, endAngle: number) {
  const s = new THREE.Shape();
  const rOut = radius + halfWidth;
  const rIn = radius - halfWidth;
  s.absarc(0, 0, rOut, startAngle, endAngle, false);
  s.absarc(
    Math.cos(endAngle) * radius,
    Math.sin(endAngle) * radius,
    halfWidth,
    endAngle,
    endAngle + Math.PI,
    false
  );
  s.absarc(0, 0, rIn, endAngle, startAngle, true);
  s.absarc(
    Math.cos(startAngle) * radius,
    Math.sin(startAngle) * radius,
    halfWidth,
    startAngle + Math.PI,
    startAngle + Math.PI * 2,
    false
  );
  return s;
}

const Camera3D = forwardRef<CameraHandle, CameraProps>(function Camera3D(
  { body, label, className, previewImage, onActivate, activateLabel = "Snap", paused },
  ref
) {
  const hostRef = useRef<HTMLDivElement>(null);
  const activateRef = useRef(onActivate);
  activateRef.current = onActivate;
  const pausedRef = useRef(!!paused);
  pausedRef.current = !!paused;
  const api = useRef<CameraHandle & { setColor: (b: string) => void; setPreview: (url?: string) => void; wake: () => void }>({
    shutter: () => {},
    slotPoint: () => null,
    setColor: () => {},
    setPreview: () => {},
    wake: () => {},
  });

  useImperativeHandle(
    ref,
    () => ({
      shutter: () => api.current.shutter(),
      slotPoint: () => api.current.slotPoint(),
    }),
    []
  );

  useEffect(() => {
    api.current.setColor(body);
  }, [body]);

  useEffect(() => {
    api.current.setPreview(previewImage);
  }, [previewImage]);

  // When unpaused, restart the render loop so the camera comes back to life.
  useEffect(() => {
    if (!paused) api.current.wake();
  }, [paused]);

  useEffect(() => {
    const host = hostRef.current!;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
    } catch {
      return;
    }
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.92;
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.style.display = "block";
    renderer.domElement.style.pointerEvents = "inherit"; // the host decides (model hit only)
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;

    const view = new THREE.PerspectiveCamera(26, 1, 0.1, 200);
    view.position.set(0, 5.6, 47.5);
    view.lookAt(0, -0.5, 0);

    // Soft daylight matching the outdoor meadow backdrop
    scene.add(new THREE.HemisphereLight(0xe8f1ff, 0xbbc9a0, 0.65));
    const sun = new THREE.DirectionalLight(0xfff2e2, 2.0);
    sun.position.set(-12, 20, 24);
    scene.add(sun);
    const fill = new THREE.DirectionalLight(0xe6f0ff, 0.6);
    fill.position.set(20, 4, 12);
    scene.add(fill);
    const rim = new THREE.DirectionalLight(0xffffff, 0.4);
    rim.position.set(6, 10, -20);
    scene.add(rim);
    const flashLight = new THREE.PointLight(0xfff6dc, 0, 60, 1.6);
    scene.add(flashLight);

    // ---- materials ----
    const bodyColor = new THREE.Color(body);
    const { bumpMap: bodyBump, roughnessMap: bodyRough } = bodySurfaceTextures();
    const bodyMat = new THREE.MeshPhysicalMaterial({
      color: bodyColor.clone(),
      bumpMap: bodyBump,
      bumpScale: 0.0015,
      roughnessMap: bodyRough,
      roughness: 0.58,
      metalness: 0.02,
      clearcoat: 0.08,
      clearcoatRoughness: 0.65,
      envMapIntensity: 0.36,
    });
    const { map: gripMap, bumpMap: gripBump, roughnessMap: gripRough } = gripTextures();
    const gripMat = new THREE.MeshPhysicalMaterial({
      color: bodyColor.clone(),
      map: gripMap,
      bumpMap: gripBump,
      bumpScale: 0.085,
      roughnessMap: gripRough,
      roughness: 0.58,
      metalness: 0.02,
      clearcoat: 0.08,
      clearcoatRoughness: 0.65,
      envMapIntensity: 0.36,
    });
    const dark = new THREE.MeshStandardMaterial({ color: 0x18181c, roughness: 0.44, envMapIntensity: 0.55 });
    const darkRecess = new THREE.MeshStandardMaterial({ color: 0x0d0d10, roughness: 0.64, envMapIntensity: 0.28 });
    const brushedMetal = new THREE.MeshStandardMaterial({ color: 0xbac0be, metalness: 0.85, roughness: 0.28, envMapIntensity: 1.1 });
    const { map: faceMap, bumpMap: faceBump } = lensFaceTextures();
    const lensFace = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: faceMap,
      bumpMap: faceBump,
      bumpScale: 0.048,
      roughness: 0.5,
      envMapIntensity: 0.48,
    });
    const gloss = new THREE.MeshPhysicalMaterial({ color: 0x0a0a0c, roughness: 0.08, clearcoat: 1, envMapIntensity: 1.05 });
    const glass = new THREE.MeshPhysicalMaterial({ color: 0x1a2634, roughness: 0.03, metalness: 0.55, clearcoat: 1, envMapIntensity: 1.75 });
    const lensGlass = new THREE.MeshPhysicalMaterial({ color: 0x13202e, roughness: 0.02, metalness: 0.6, clearcoat: 1, envMapIntensity: 2.1 });
    const mirror = new THREE.MeshStandardMaterial({ color: 0xf7f7f7, metalness: 0.96, roughness: 0.05, envMapIntensity: 1.5 });
    // Project preview texture inside the lens circle
    const previewCanvas = document.createElement("canvas");
    previewCanvas.width = 256;
    previewCanvas.height = 256;
    const pg = previewCanvas.getContext("2d")!;
    pg.fillStyle = "#181a1c";
    pg.fillRect(0, 0, 256, 256);
    const previewTex = new THREE.CanvasTexture(previewCanvas);
    previewTex.colorSpace = THREE.SRGBColorSpace;
    const previewMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: previewTex,
      roughness: 0.25,
      metalness: 0.05,
      envMapIntensity: 0.55,
    });
    const previewGlass = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.04,
      clearcoat: 1,
      transparent: true,
      opacity: 0.18,
      envMapIntensity: 1.6,
    });

    const led = new THREE.MeshPhysicalMaterial({
      color: 0xff7b18,
      emissive: 0xff5a00,
      emissiveIntensity: 0.85,
      roughness: 0.1,
      clearcoat: 1,
      transparent: true,
      opacity: 0.9,
    });
    const ledCore = new THREE.MeshBasicMaterial({ color: 0xffb84d });
    const flashCoverMat = new THREE.MeshPhysicalMaterial({
      color: 0xeaf0da,
      roughness: 0.04,
      metalness: 0.02,
      clearcoat: 1.0,
      clearcoatRoughness: 0.03,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
      envMapIntensity: 2.0,
    });
    const flashRimMat = new THREE.MeshPhysicalMaterial({
      color: 0xd5ddb8,
      roughness: 0.12,
      clearcoat: 1.0,
      transparent: true,
      opacity: 0.58,
      envMapIntensity: 1.6,
    });
    const flashReflectorMat = new THREE.MeshStandardMaterial({
      color: 0xeff1ec,
      metalness: 0.94,
      roughness: 0.08,
      emissive: 0xfff6dc,
      emissiveIntensity: 0,
      envMapIntensity: 1.5,
    });
    const flashFacetMat = new THREE.MeshStandardMaterial({
      color: 0xd8dcd6,
      metalness: 0.92,
      roughness: 0.14,
      emissive: 0xfff6dc,
      emissiveIntensity: 0,
      envMapIntensity: 1.35,
    });
    const { map: flashOpticMap, bumpMap: flashOpticBump } = flashTextures();
    const flashLines = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: flashOpticMap,
      bumpMap: flashOpticBump,
      bumpScale: 0.025,
      roughness: 0.12,
      metalness: 0.1,
      transparent: true,
      depthWrite: false,
      envMapIntensity: 1.5,
    });
    const seam = new THREE.MeshBasicMaterial({
      color: 0x000000,
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    const seamLine = new THREE.MeshStandardMaterial({ color: 0x1d1d20, roughness: 0.7, transparent: true, opacity: 0.42 });
    const highlight = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    const filterDot = new THREE.MeshBasicMaterial({ color: 0x6baee0 });

    const model = new THREE.Group();
    scene.add(model);
    const add = (
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      x: number,
      y: number,
      z: number,
      parent: THREE.Object3D = model
    ) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      parent.add(m);
      return m;
    };
    const cyl = (r1: number, r2: number, h: number, seg = 96) => {
      const g = new THREE.CylinderGeometry(r1, r2, h, seg);
      g.rotateX(Math.PI / 2); // axis along +z
      return g;
    };
    const overlay = (m: THREE.Mesh) => {
      m.renderOrder = 2;
      return m;
    };

    // Proportions from front.jpg (1503x1317 => 1.141:1) & back view.jpg (1.148:1)
    const W = 13.6;
    const H = 11.9;
    const D = 4.4;
    const FRONT = D / 2; // 2.20
    const BACK = -D / 2; // -2.20
    const BEVEL = 0.42;

    // ---- main shell (asymmetric corners: soft top, tighter flat-sitting bottom) ----
    const coreShape = asymmetricRoundedRect(
      W - BEVEL * 2,
      H - BEVEL * 2,
      1.68 - BEVEL,
      1.58 - BEVEL,
      0.5 - BEVEL,
      0.5 - BEVEL
    );
    const coreGeo = new THREE.ExtrudeGeometry(coreShape, {
      depth: D - BEVEL * 2 - 0.55,
      bevelEnabled: true,
      bevelThickness: BEVEL,
      bevelSize: BEVEL,
      bevelSegments: 8,
      curveSegments: 24,
    });
    add(coreGeo, bodyMat, 0, 0, BACK + BEVEL);

    // Front face skin with a real beveled concave cutout hole for the viewfinder pocket
    const vfX = -4.9;
    const vfY = 4.02;
    const frontSkinShape = asymmetricRoundedRect(
      W - BEVEL * 2,
      H - BEVEL * 2,
      1.68 - BEVEL,
      1.58 - BEVEL,
      0.5 - BEVEL,
      0.5 - BEVEL
    );
    frontSkinShape.holes.push(cwRoundedHole(vfX, vfY, 2.26, 2.0, 0.45));
    const frontSkinGeo = new THREE.ExtrudeGeometry(frontSkinShape, {
      depth: 0.48,
      bevelEnabled: true,
      bevelThickness: BEVEL,
      bevelSize: BEVEL,
      bevelSegments: 8,
      curveSegments: 24,
    });
    add(frontSkinGeo, bodyMat, 0, 0, FRONT - 0.48 - BEVEL);

    // Perimeter parting seam between front and rear halves
    const seamOuter = asymmetricRoundedRect(W + 0.02, H + 0.02, 1.69, 1.59, 0.51, 0.51);
    seamOuter.holes.push(cwRoundedHole(0, 0, W - 0.5, H - 0.5, 0.35));
    const seamGeo = new THREE.ExtrudeGeometry(seamOuter, { depth: 0.045, bevelEnabled: false, curveSegments: 20 });
    add(seamGeo, seamLine, 0, 0, -0.35);

    // ---- viewfinder optics inside the recessed pocket ----
    add(new RoundedBoxGeometry(1.06, 1.02, 0.2, 2, 0.14), gloss, vfX - 0.04, vfY + 0.04, FRONT - 0.44);
    add(new THREE.PlaneGeometry(0.76, 0.72), darkRecess, vfX - 0.04, vfY + 0.04, FRONT - 0.35);
    add(cyl(0.28, 0.28, 0.03, 32), mirror, vfX - 0.04, vfY + 0.04, FRONT - 0.34);
    add(cyl(0.25, 0.25, 0.04, 32), lensGlass, vfX - 0.04, vfY + 0.04, FRONT - 0.325);
    add(new THREE.PlaneGeometry(0.76, 0.72), glass, vfX - 0.04, vfY + 0.04, FRONT - 0.305);
    const vfGlint = overlay(add(new THREE.PlaneGeometry(0.14, 0.16), highlight, vfX + 0.07, vfY + 0.11, FRONT - 0.295));
    vfGlint.renderOrder = 3;

    // ---- status light (flush vertical amber pill with bright inner LED core) ----
    add(new RoundedBoxGeometry(0.32, 0.84, 0.14, 3, 0.15), darkRecess, -3.05, 4.02, FRONT - 0.03);
    add(new RoundedBoxGeometry(0.14, 0.42, 0.08, 3, 0.07), ledCore, -3.05, 4.02, FRONT - 0.005);
    add(new RoundedBoxGeometry(0.26, 0.76, 0.14, 3, 0.13), led, -3.05, 4.02, FRONT - 0.002);

    // ---- top panel: flush stadium-shaped dark inlay and recessed film slot ----
    const topPlateGeo = new THREE.ExtrudeGeometry(stadiumShape(9.8, 2.02), {
      depth: 0.14,
      bevelEnabled: true,
      bevelThickness: 0.04,
      bevelSize: 0.04,
      bevelSegments: 3,
      curveSegments: 20,
    });
    topPlateGeo.rotateX(-Math.PI / 2);
    add(topPlateGeo, dark, -0.2, H / 2 - 0.13, -0.25);
    // Thin chamfered slot frame + deep dark ejection slot
    add(new RoundedBoxGeometry(7.92, 0.06, 0.44, 2, 0.08), darkRecess, 0.05, H / 2 + 0.025, -0.25);
    add(new RoundedBoxGeometry(7.68, 0.14, 0.28, 2, 0.05), gloss, 0.05, H / 2 + 0.005, -0.25);

    // ---- flash: multi-layer optical assembly (dark housing, faceted chrome reflector wings,
    // xenon tube with end electrodes, Fresnel lenslet grid, pale-champagne acrylic rim & cover) ----
    const flashX = 4.92;
    const flashY = 4.92;
    const flashZ = FRONT - 0.04;
    const flashRecessGeo = new THREE.ExtrudeGeometry(stadiumShape(2.86, 1.14), {
      depth: 0.14,
      bevelEnabled: true,
      bevelThickness: 0.04,
      bevelSize: 0.04,
      bevelSegments: 3,
      curveSegments: 24,
    });
    add(flashRecessGeo, darkRecess, flashX, flashY, flashZ - 0.02);

    // Faceted chrome back & angled reflector cavity
    const flashReflectorGeo = new THREE.ExtrudeGeometry(stadiumShape(2.54, 0.88), {
      depth: 0.08,
      bevelEnabled: true,
      bevelThickness: 0.02,
      bevelSize: 0.02,
      bevelSegments: 2,
      curveSegments: 20,
    });
    add(flashReflectorGeo, flashReflectorMat, flashX, flashY, flashZ + 0.07);

    // Left & right angled reflector facets + top/bottom sloped chrome strips (catch bright/dark reflections)
    for (const side of [-1, 1]) {
      const wing = add(new THREE.PlaneGeometry(0.42, 0.72), flashFacetMat, flashX + side * 0.98, flashY, flashZ + 0.18);
      wing.rotation.y = -side * 0.44;
      const capWall = add(new THREE.BoxGeometry(0.18, 0.72, 0.14), flashReflectorMat, flashX + side * 1.18, flashY, flashZ + 0.16);
      capWall.rotation.y = -side * 0.25;
    }
    for (const vSide of [-1, 1]) {
      const horizFacet = add(new THREE.PlaneGeometry(1.75, 0.22), flashFacetMat, flashX, flashY + vSide * 0.34, flashZ + 0.16);
      horizFacet.rotation.x = vSide * 0.48;
    }

    // Horizontal glass/silver Xenon flash tube & dark electrode end collars
    const tube = add(cyl(0.115, 0.115, 1.62, 20), mirror, flashX, flashY, flashZ + 0.185);
    tube.rotation.set(0, Math.PI / 2, 0);
    for (const ex of [-0.82, 0.82]) {
      const collar = add(cyl(0.135, 0.135, 0.1, 16), brushedMetal, flashX + ex, flashY, flashZ + 0.185);
      collar.rotation.set(0, Math.PI / 2, 0);
    }

    // Inner optical Fresnel lenslet plate (catches light glints over the reflector & tube)
    overlay(add(new THREE.PlaneGeometry(2.62, 0.94), flashLines, flashX, flashY, flashZ + 0.275));

    // Thick hollow pale-champagne acrylic perimeter wall (gives the distinctive edge glow in top/front views)
    const flashRimWallShape = stadiumShape(3.04, 1.28);
    flashRimWallShape.holes.push(cwRoundedHole(0, 0, 2.66, 0.94, 0.47));
    const flashRimWallGeo = new THREE.ExtrudeGeometry(flashRimWallShape, {
      depth: 0.28,
      bevelEnabled: true,
      bevelThickness: 0.08,
      bevelSize: 0.08,
      bevelSegments: 4,
      curveSegments: 24,
    });
    add(flashRimWallGeo, flashRimMat, flashX, flashY, flashZ - 0.02);

    // Clear domed outer polycarbonate cover sealing the flash lens
    const flashCoverGeo = new THREE.ExtrudeGeometry(stadiumShape(3.02, 1.26), {
      depth: 0.22,
      bevelEnabled: true,
      bevelThickness: 0.14,
      bevelSize: 0.14,
      bevelSegments: 6,
      curveSegments: 24,
    });
    const flashCover = overlay(add(flashCoverGeo, flashCoverMat, flashX, flashY, flashZ - 0.01));
    flashCover.renderOrder = 3;

    // ---- sculpted ergonomic left grip (blended outer wall + smooth shoulder + bottom bevel) ----
    const gripX = -5.05; // left edge flush at -6.80 (-W/2)
    const gripZ = 0.41;
    const gripGeo = buildGripGeometry(H);
    add(gripGeo, gripMat, gripX, 0, gripZ);

    // ---- shutter button (nearly flush with the grip's angled cap + thin recessed shadow gap) ----
    const btnGroup = new THREE.Group();
    btnGroup.position.set(gripX, 1.38, gripZ + 2.824);
    btnGroup.rotation.x = -0.674;
    model.add(btnGroup);

    // Molded body-colored shoulder collar framing a thin ~0.3mm recessed gap
    const collarPts = [
      new THREE.Vector2(1.04, -0.09),
      new THREE.Vector2(0.99, -0.015),
      new THREE.Vector2(0.90, 0.012),
      new THREE.Vector2(0.84, 0.010),
      new THREE.Vector2(0.835, -0.028),
    ];
    const collarGeo = scaleGeometryUVs(new THREE.LatheGeometry(collarPts, 64), 1.8, 1.8);
    collarGeo.rotateX(Math.PI / 2);
    add(collarGeo, bodyMat, 0, 0, 0, btnGroup);

    // Subtle shadowed recess backing inside the hairline gap (replaces thick black ring)
    add(cyl(0.835, 0.835, 0.02, 48), darkRecess, 0, 0, -0.022, btnGroup);

    // Nearly flush shutter button cap (~0.5mm subtle rise with soft edge bevel)
    const btnCapPts = [
      new THREE.Vector2(0.802, -0.024),
      new THREE.Vector2(0.802, 0.008),
      new THREE.Vector2(0.77, 0.018),
      new THREE.Vector2(0.66, 0.025),
      new THREE.Vector2(0.36, 0.029),
      new THREE.Vector2(0.0, 0.031),
    ];
    const btnCapGeo = scaleGeometryUVs(new THREE.LatheGeometry(btnCapPts, 64), 1.4, 1.4);
    btnCapGeo.rotateX(Math.PI / 2);
    const button = add(btnCapGeo, bodyMat, 0, 0, 0, btnGroup);

    // ---- stepped 4-part lens barrel ----
    const lens = new THREE.Group();
    lens.position.set(1.42, -1.15, FRONT - 0.08);
    model.add(lens);

    // 1. Thick outer body-colored barrel with smoothly rounded front shoulder & crisp focus-ring groove
    const lathePts = [
      new THREE.Vector2(3.98, 0.0),
      new THREE.Vector2(4.52, 0.0),
      new THREE.Vector2(4.52, 0.36),
      new THREE.Vector2(4.49, 0.38),
      new THREE.Vector2(4.52, 0.41),
      new THREE.Vector2(4.52, 1.12),
      new THREE.Vector2(4.48, 1.28),
      new THREE.Vector2(4.36, 1.4),
      new THREE.Vector2(4.16, 1.44),
      new THREE.Vector2(4.02, 1.38),
      new THREE.Vector2(3.98, 1.24),
    ];
    const outerBarrelGeo = scaleGeometryUVs(new THREE.LatheGeometry(lathePts, 96), 12, 1.6);
    outerBarrelGeo.rotateX(Math.PI / 2);
    add(outerBarrelGeo, bodyMat, 0, 0, 0, lens);
    add(new RoundedBoxGeometry(0.06, 0.16, 0.05, 2, 0.015), seamLine, 0, 4.32, 1.42, lens);

    // 2. Middle black cylindrical step
    add(cyl(3.95, 3.97, 0.78), dark, 0, 0, 1.62, lens);

    // 3. Thin body-colored trim collar ring between the two black barrel steps
    const trimCollarGeo = scaleGeometryUVs(cyl(4.0, 4.02, 0.24), 12, 0.3);
    add(trimCollarGeo, bodyMat, 0, 0, 2.1, lens);
    overlay(add(new THREE.RingGeometry(3.59, 4.01, 96), seam, 0, 0, 2.225, lens));

    // 4. Front black lens barrel (hollowed for the deep center tunnel & left sensor pill) + ribbed faceplate
    const barrelOuterShape = new THREE.Shape();
    barrelOuterShape.absarc(0, 0, 3.59, 0, Math.PI * 2, false);
    barrelOuterShape.holes.push(cwRoundedHole(0, 0.02, 1.44, 1.30, 0.22));
    barrelOuterShape.holes.push(cwRoundedHole(-2.1, 0, 0.64, 1.18, 0.32));
    const frontBarrelGeo = new THREE.ExtrudeGeometry(barrelOuterShape, {
      depth: 0.74,
      bevelEnabled: false,
      curveSegments: 64,
    });
    add(frontBarrelGeo, dark, 0, 0, 2.21, lens);

    const facePlateShape = new THREE.Shape();
    facePlateShape.absarc(0, 0, 3.55, 0, Math.PI * 2, false);
    facePlateShape.holes.push(cwRoundedHole(0, 0.02, 1.44, 1.30, 0.22));
    facePlateShape.holes.push(cwRoundedHole(-2.1, 0, 0.64, 1.18, 0.32));
    const facePlateGeo = new THREE.ShapeGeometry(facePlateShape, 64);
    // Planar UVs matching lensFaceTextures()
    const fpPos = facePlateGeo.getAttribute("position");
    const fpUv = facePlateGeo.getAttribute("uv");
    for (let i = 0; i < fpPos.count; i++) {
      fpUv.setXY(i, 0.5 + (fpPos.getX(i) / 3.55) * 0.49, 0.5 + (fpPos.getY(i) / 3.55) * 0.49);
    }
    fpUv.needsUpdate = true;
    add(facePlateGeo, lensFace, 0, 0, 2.955, lens);
    overlay(add(new THREE.RingGeometry(3.5, 3.57, 96), seam, 0, 0, 2.96, lens));

    // Deep multi-stepped squircle lens tunnel receding inward into the barrel + glossy inner glass
    const makeSteppedFrame = (
      outerW: number,
      outerH: number,
      outerR: number,
      innerW: number,
      innerH: number,
      innerR: number,
      depth: number,
      bevel: number
    ) => {
      const s = asymmetricRoundedRect(outerW, outerH, outerR, outerR, outerR, outerR);
      s.holes.push(cwRoundedHole(0, 0, innerW, innerH, innerR));
      return new THREE.ExtrudeGeometry(s, {
        depth,
        bevelEnabled: bevel > 0,
        bevelThickness: bevel,
        bevelSize: bevel,
        bevelSegments: bevel > 0 ? 3 : 1,
        curveSegments: 16,
      });
    };

    // Step 1: outer beveled mouth rim flush with ribbed faceplate
    add(makeSteppedFrame(1.64, 1.48, 0.24, 1.34, 1.20, 0.18, 0.14, 0.025), dark, 0, 0.02, 2.86, lens);
    // Step 2: mid inner matte stepped frame
    add(makeSteppedFrame(1.44, 1.30, 0.20, 1.12, 1.00, 0.15, 0.22, 0.015), darkRecess, 0, 0.02, 2.64, lens);
    // Step 3: deep inner matte stepped frame
    add(makeSteppedFrame(1.20, 1.08, 0.16, 0.88, 0.80, 0.12, 0.22, 0.012), darkRecess, 0, 0.02, 2.42, lens);
    // Deep matte shaft floor + inner circular lens baffle collar
    add(new RoundedBoxGeometry(1.16, 1.04, 0.06, 2, 0.12), darkRecess, 0, 0.02, 2.30, lens);
    add(cyl(0.47, 0.49, 0.08, 40), dark, 0, 0.02, 2.36, lens);

    // Convex high-gloss dark glass lens at the bottom of the deep recessed shaft
    const innerLensGlass = new THREE.MeshPhysicalMaterial({
      color: 0x070d16,
      roughness: 0.05,
      metalness: 0.1,
      ior: 1.52,
      clearcoat: 1.0,
      clearcoatRoughness: 0.03,
      envMapIntensity: 2.3,
    });
    const opticDome = add(
      new THREE.SphereGeometry(0.44, 36, 24, 0, Math.PI * 2, 0, Math.PI * 0.44),
      innerLensGlass,
      0,
      0.02,
      2.22,
      lens
    );
    opticDome.rotation.x = Math.PI / 2;
    const glint = overlay(add(new THREE.PlaneGeometry(0.06, 0.34), highlight, -0.14, 0.10, 2.66, lens));
    glint.rotation.z = -0.52;
    overlay(add(new THREE.CircleGeometry(0.04, 16), highlight, 0.11, 0.11, 2.66, lens));

    // Circular window on the lens displaying the project being printed (with glossy glass cover)
    add(cyl(0.61, 0.61, 0.06, 48), darkRecess, 2.04, 0.02, 2.95, lens);
    add(new THREE.CircleGeometry(0.54, 48), previewMat, 2.04, 0.02, 2.985, lens);
    overlay(add(new THREE.CircleGeometry(0.54, 48), previewGlass, 2.04, 0.02, 2.995, lens));

    // Vertical pill-shaped sensor recess housing two dark glossy sensor lenses (left side)
    const sensorWallShape = stadiumShape(0.70, 1.24);
    sensorWallShape.holes.push(cwRoundedHole(0, 0, 0.56, 1.10, 0.28));
    const sensorWallGeo = new THREE.ExtrudeGeometry(sensorWallShape, {
      depth: 0.14,
      bevelEnabled: true,
      bevelThickness: 0.015,
      bevelSize: 0.015,
      bevelSegments: 2,
      curveSegments: 16,
    });
    add(sensorWallGeo, darkRecess, -2.1, 0, 2.82, lens);
    add(new THREE.ExtrudeGeometry(stadiumShape(0.64, 1.18), { depth: 0.04, bevelEnabled: false, curveSegments: 16 }), darkRecess, -2.1, 0, 2.79, lens);
    for (const sy of [0.25, -0.25]) {
      add(cyl(0.21, 0.22, 0.05, 32), dark, -2.1, sy, 2.85, lens);
      const sensorDome = add(
        new THREE.SphereGeometry(0.16, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.42),
        innerLensGlass,
        -2.1,
        sy,
        2.77,
        lens
      );
      sensorDome.rotation.x = Math.PI / 2;
      overlay(add(new THREE.CircleGeometry(0.032, 12), highlight, -2.06, sy + 0.04, 2.935, lens));
    }

    // Curved arc mode/filter switch mount in the lower-right quadrant
    const arcStart = (-62 * Math.PI) / 180;
    const arcEnd = (-28 * Math.PI) / 180;
    const arcR = 2.48;
    const arcGeo = new THREE.ExtrudeGeometry(arcTrackShape(arcR, 0.2, arcStart, arcEnd), {
      depth: 0.026,
      bevelEnabled: false,
      curveSegments: 24,
    });
    add(arcGeo, darkRecess, 0, 0, 2.934, lens);
    // Keep the small blue dot always blue with zero light reflection
    add(cyl(0.105, 0.105, 0.032, 28), filterDot, Math.cos(arcEnd) * arcR, Math.sin(arcEnd) * arcR, 2.952, lens);
    const arcBtnX = Math.cos(arcStart) * arcR;
    const arcBtnY = Math.sin(arcStart) * arcR;
    add(cyl(0.175, 0.185, 0.11, 32), dark, arcBtnX, arcBtnY, 2.99, lens);
    add(cyl(0.155, 0.175, 0.03, 32), dark, arcBtnX, arcBtnY, 3.06, lens);

    // ---- side & rear hardware details ----
    // Dual circular strap eyelets side-by-side on the upper left grip flank (per side reference photo)
    for (const holeZ of [-0.36, 0.06]) {
      const eyelet = add(cyl(0.11, 0.11, 0.08, 24), darkRecess, -W / 2 + 0.02, 1.98, holeZ);
      eyelet.rotation.y = Math.PI / 2;
    }
    // Small recessed metallic screw on right flank (per main_5150df8a.jpg)
    const screwRing = add(cyl(0.12, 0.12, 0.04, 20), darkRecess, W / 2 - 0.01, 0.95, -0.22);
    screwRing.rotation.y = Math.PI / 2;
    const screwHead = add(cyl(0.085, 0.085, 0.045, 20), brushedMetal, W / 2 - 0.005, 0.95, -0.22);
    screwHead.rotation.y = Math.PI / 2;

    // Rear film door panel + unbranded latch pill + circular film window + conical viewfinder eyepiece
    const backDoorGeo = scaleGeometryUVs(new RoundedBoxGeometry(8.3, 10.1, 0.14, 3, 0.16), 3.6, 4.4);
    add(backDoorGeo, bodyMat, 1.35, -0.15, BACK - 0.04);
    add(new RoundedBoxGeometry(1.18, 0.44, 0.08, 2, 0.14), seamLine, 0.55, 3.85, BACK - 0.11);
    const latchGeo = scaleGeometryUVs(new RoundedBoxGeometry(1.06, 0.34, 0.09, 2, 0.12), 0.5, 0.2);
    add(latchGeo, bodyMat, 0.55, 3.85, BACK - 0.125);
    add(cyl(0.32, 0.32, 0.08, 28), darkRecess, 2.95, 3.85, BACK - 0.09);
    const rearRimGeo = scaleGeometryUVs(cyl(0.95, 1.05, 0.16, 40), 2.2, 0.3);
    add(rearRimGeo, bodyMat, vfX, vfY, BACK - 0.06);
    add(cyl(0.68, 0.52, 0.18, 36), darkRecess, vfX, vfY, BACK - 0.09);
    add(new THREE.PlaneGeometry(0.42, 0.38), glass, vfX, vfY, BACK - 0.16);

    const BASE_RY = 0.42;
    const BASE_RX = 0.05;
    const BASE_Y = 0.38;
    model.rotation.set(BASE_RX, BASE_RY, 0);
    model.position.set(0, BASE_Y, 0);
    const slotLocal = new THREE.Vector3(0.05, H / 2 + 0.08, -0.25);

    // ---- interaction state ----
    let pointerX = 0;
    let pointerY = 0;
    let visible = true;
    let raf = 0;
    let hovered = false;
    let shutterAt = -1;
    let previewSeq = 0;
    const targetBody = bodyColor.clone();
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();

    const loadPreview = (url?: string) => {
      const seq = ++previewSeq;
      if (!url) return;
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        if (seq !== previewSeq) return;
        drawPreviewToCanvas(img, previewCanvas);
        previewTex.needsUpdate = true;
        kick();
      };
      img.src = url;
    };

    const hitTest = (clientX: number, clientY: number) => {
      const r = renderer.domElement.getBoundingClientRect();
      if (clientX < r.left || clientX > r.right || clientY < r.top || clientY > r.bottom) return false;
      ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
      raycaster.setFromCamera(ndc, view);
      return raycaster.intersectObject(model, true).length > 0;
    };
    const setHovered = (h: boolean) => {
      if (h === hovered) return;
      hovered = h;
      if (h) host.dataset.cursorLabel = activateLabel;
      else delete host.dataset.cursorLabel;
      host.style.cursor = h ? "pointer" : "";
      // Only the model itself catches the pointer; the transparent rest of the canvas lets it through
      // to photos lying underneath.
      host.style.pointerEvents = h ? "auto" : "none";
      softKick();
    };
    // Store raw pointer position; the expensive raycaster hit-test runs once per
    // rendered frame inside the frame() callback instead of on every pointermove
    // event, eliminating the main-thread stall that caused cursor lag.
    let rawClientX = 0;
    let rawClientY = 0;
    let rawPointerType = "";
    const onPointer = (e: PointerEvent) => {
      if (pausedRef.current) return;
      pointerX = (e.clientX / window.innerWidth) * 2 - 1;
      pointerY = (e.clientY / window.innerHeight) * 2 - 1;
      rawClientX = e.clientX;
      rawClientY = e.clientY;
      rawPointerType = e.pointerType;
      softKick();
    };
    window.addEventListener("pointermove", onPointer, { passive: true });
    const onLeave = () => setHovered(false);
    document.documentElement.addEventListener("pointerleave", onLeave);
    // Click (or tap: touch never hovers, so the canvas stays click-through) on the model: snap. A photo
    // lying under the camera doesn't get the click; controls drawn above the camera keep theirs.
    const onClick = (e: MouseEvent) => {
      if (pausedRef.current || !activateRef.current) return;
      const t = e.target as Element | null;
      const below = (!!t && host.contains(t)) || t?.tagName === "MAIN" || !!t?.closest?.("[data-below-camera]");
      if (!below || !hitTest(e.clientX, e.clientY)) return;
      if (!t || !host.contains(t)) { e.preventDefault(); e.stopPropagation(); }
      activateRef.current();
    };
    host.style.pointerEvents = "none";
    window.addEventListener("click", onClick, true);

    const resize = () => {
      const w = host.clientWidth || 1;
      const h = host.clientHeight || 1;
      renderer.setSize(w, h, false);
      view.aspect = w / h;
      view.updateProjectionMatrix();
      kick();
    };

    let last = performance.now();
    const clock = {
      getDelta: () => {
        const n = performance.now();
        const d = (n - last) / 1000;
        last = n;
        return d;
      },
    };
    const start = performance.now();
    let idleFrames = 0;
    // Reusable vector — avoids per-frame allocation & GC pressure
    const _flashWorld = new THREE.Vector3();
    const frame = () => {
      raf = 0;
      if (pausedRef.current) return; // dialog is open — stop rendering
      const now = performance.now();
      const dt = Math.min(0.05, clock.getDelta());
      const k = 1 - Math.pow(0.0015, dt);
      let busy = !reduced;

      const ry = BASE_RY + pointerX * 0.16;
      const rx = BASE_RX + pointerY * 0.06;
      model.rotation.y += (ry - model.rotation.y) * k;
      model.rotation.x += (rx - model.rotation.x) * k;
      if (Math.abs(ry - model.rotation.y) > 1e-4 || Math.abs(rx - model.rotation.x) > 1e-4) busy = true;

      const t = (now - start) / 1000;
      const floatY = reduced ? 0 : Math.sin(t * 1.1) * 0.28 + Math.sin(t * 0.43) * 0.1;
      model.rotation.z = reduced ? 0 : Math.sin(t * 0.7) * 0.015;

      for (const mat of [bodyMat, gripMat]) {
        const c = mat.color;
        if (Math.abs(c.r - targetBody.r) + Math.abs(c.g - targetBody.g) + Math.abs(c.b - targetBody.b) > 0.002) {
          c.lerp(targetBody, Math.min(1, k * 0.9));
          busy = true;
        }
      }

      let recoil = 0;
      if (shutterAt >= 0) {
        const st = (now - shutterAt) / 1000;
        const press = st < 0.08 ? st / 0.08 : st < 0.22 ? 1 - (st - 0.08) / 0.14 : 0;
        button.position.z = -0.035 * Math.max(0, press);
        const f = st < 0.06 ? 0 : Math.max(0, 1 - (st - 0.06) / 0.35);
        flashReflectorMat.emissiveIntensity = 3.2 * f;
        flashFacetMat.emissiveIntensity = 2.6 * f;
        flashLight.intensity = 900 * f;
        recoil = reduced ? 0 : Math.sin(Math.min(1, st / 0.4) * Math.PI) * 0.15;
        if (st > 0.6) {
          shutterAt = -1;
          button.position.z = 0;
          flashReflectorMat.emissiveIntensity = 0;
          flashFacetMat.emissiveIntensity = 0;
          flashLight.intensity = 0;
        }
        busy = true;
      }
      model.position.y = BASE_Y + floatY - recoil;
      model.updateMatrixWorld();
      flashLight.position.copy(_flashWorld.set(flashX, flashY, flashZ + 2).applyMatrix4(model.matrixWorld));

      // Hit-test once per rendered frame (not per pointermove) to keep cursor feedback
      setHovered(rawPointerType !== "touch" && hitTest(rawClientX, rawClientY));

      renderer.render(scene, view);
      idleFrames = busy ? 0 : idleFrames + 1;
      if (visible && idleFrames < 3) raf = requestAnimationFrame(frame);
    };
    // softKick: lightweight wake-up for pointer tracking.
    const softKick = () => {
      if (!raf && visible && !pausedRef.current) {
        clock.getDelta();
        idleFrames = 0;
        raf = requestAnimationFrame(frame);
      }
    };
    const kick = () => {
      softKick();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(host);
    resize();

    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting && !document.hidden;
      if (visible) kick();
    });
    io.observe(host);
    const onVis = () => {
      visible = !document.hidden;
      if (visible) kick();
    };
    document.addEventListener("visibilitychange", onVis);

    api.current = {
      shutter: () => {
        shutterAt = performance.now();
        kick();
      },
      slotPoint: () => {
        model.updateMatrixWorld();
        const p = slotLocal.clone().applyMatrix4(model.matrixWorld).project(view);
        return { x: (p.x * 0.5 + 0.5) * host.clientWidth, y: (-p.y * 0.5 + 0.5) * host.clientHeight };
      },
      setColor: (b) => {
        targetBody.set(b);
        kick();
      },
      setPreview: loadPreview,
      wake: kick,
    };
    loadPreview(previewImage);
    kick();

    return () => {
      cancelAnimationFrame(raf);
      io.disconnect();
      ro.disconnect();
      window.removeEventListener("pointermove", onPointer);
      document.documentElement.removeEventListener("pointerleave", onLeave);
      window.removeEventListener("click", onClick, true);
      document.removeEventListener("visibilitychange", onVis);
      delete host.dataset.cursorLabel;
      const geos = new Set<THREE.BufferGeometry>();
      const mats = new Set<THREE.Material>();
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.geometry) geos.add(m.geometry);
        if (m.material) (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => mats.add(x));
      });
      geos.forEach((g) => g.dispose());
      mats.forEach((mat) => {
        const s = mat as THREE.MeshStandardMaterial;
        s.map?.dispose();
        s.bumpMap?.dispose();
        s.roughnessMap?.dispose();
        mat.dispose();
      });
      envTex.dispose();
      pmrem.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return <div ref={hostRef} role="img" aria-label={label} className={className} />;
});

export default Camera3D;
