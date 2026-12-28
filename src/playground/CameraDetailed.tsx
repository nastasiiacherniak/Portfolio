import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import type { CameraHandle, CameraProps, SlotPoint } from "./Camera3D";
import modelUrl from "@/imports/playground/camera-detailed.glb?url";

/* The Playground's camera. Camera3D is the earlier, simpler one, with the same props and handle.
 *
 * The shape is a pre-built model (scripts/camera-model builds it): the shell is one continuous sculpted
 * surface, so the grip swells out of the body, the viewfinder sits in a scooped pocket, and the grooves,
 * seams and screw are real geometry. Soft contact shading is baked into its vertex colours.
 * Everything about the surface is added here, so the body can change colour live: fine moulded grain on
 * the plastics, coated glass, chrome, tinted acrylic, daylight reflections and a real cast shadow. */

// ---------- textures ----------
// Tileable fine grain: rg = slope of the bumps, b = slow blotches that vary the sheen a little.
function grainTexture() {
  const n = 256;
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  // box blur, wrapping at the edges; a running sum keeps it fast for wide radii
  const blur = (src: Float32Array, r: number) => {
    let a = src;
    for (const [step, line] of [[1, n], [n, 1]]) {
      const b = new Float32Array(n * n);
      for (let l = 0; l < n; l++) {
        const o = l * line;
        let s = 0;
        for (let k = -r; k <= r; k++) s += a[o + ((k + n) % n) * step];
        for (let i = 0; i < n; i++) {
          b[o + i * step] = s / (2 * r + 1);
          s += a[o + ((i + r + 1) % n) * step] - a[o + ((i - r + n) % n) * step];
        }
      }
      a = b;
    }
    return a;
  };
  const noise = () => Float32Array.from({ length: n * n }, () => rnd() - 0.5);
  const fine = blur(noise(), 1), mid = blur(blur(noise(), 3), 2), slow = blur(blur(noise(), 20), 20);
  const slowMax = slow.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  const h = (x: number, y: number) => { const i = ((y + n) % n) * n + ((x + n) % n); return fine[i] + mid[i] * 2.2; };
  const px = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = (y * n + x) * 4;
    px[i] = THREE.MathUtils.clamp(128 + (h(x + 1, y) - h(x - 1, y)) * 210, 0, 255);
    px[i + 1] = THREE.MathUtils.clamp(128 + (h(x, y + 1) - h(x, y - 1)) * 210, 0, 255);
    px[i + 2] = 128 + (slow[y * n + x] / slowMax) * 127;
    px[i + 3] = 255;
  }
  const t = new THREE.DataTexture(px, n, n);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

// The flash window's moulded optics: vertical prisms crossed by a few horizontal steps (normal map).
function flashOpticsTexture() {
  const w = 512, h = 256, px = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const u = (x / w) * 26, v = (y / h) * 7;
    const nx = (u - Math.floor(u) - 0.5) * 1.1, ny = (v - Math.floor(v) - 0.5) * 0.7;
    const l = Math.hypot(nx, ny, 1), i = (y * w + x) * 4;
    px.set([128 + (nx / l) * 127, 128 + (ny / l) * 127, 128 + (1 / l) * 127, 255], i);
  }
  const t = new THREE.DataTexture(px, w, h);
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

// What the surfaces reflect: a blue sky, a big soft key from the upper left, a strip light on the right
// for the edges, a broad soft light in front, and a faint warm bounce from the meadow.
function daylight() {
  const s = new THREE.Scene();
  s.add(new THREE.Mesh(new THREE.SphereGeometry(50, 48, 32), new THREE.ShaderMaterial({
    side: THREE.BackSide,
    vertexShader: "varying vec3 d; void main(){ d = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: `varying vec3 d;
      void main(){
        float y = normalize(d).y;
        vec3 sky = mix(vec3(0.98, 0.98, 1.0), vec3(0.72, 0.8, 0.94), smoothstep(0.0, 0.8, y));
        vec3 ground = mix(vec3(0.7, 0.7, 0.67), vec3(0.36, 0.38, 0.33), smoothstep(0.0, -0.6, y));
        gl_FragColor = vec4(mix(ground, sky, smoothstep(-0.06, 0.06, y)) * 0.8, 1.0);
      }`,
  })));
  const panel = (w: number, h: number, power: number, tint: number, x: number, y: number, z: number) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(tint).multiplyScalar(power), side: THREE.DoubleSide }));
    m.position.set(x, y, z);
    m.lookAt(0, 0, 0);
    s.add(m);
  };
  panel(17, 13, 7, 0xfff4e4, -19, 17, 17);
  panel(4, 24, 4.5, 0xf3f8ff, 26, 5, 9);
  panel(26, 6, 3, 0xffffff, 3, 28, 2);
  panel(22, 15, 3.4, 0xffffff, 17, 7, 26);
  return s;
}

// ---------- shader additions ----------
const uniformsFor = (grain: THREE.Texture, scale: number, bump: number, sheen: number) => ({
  uGrain: { value: grain }, uScale: { value: scale }, uBump: { value: bump }, uSheen: { value: sheen },
});
// Baked shading (vertex colour) darkens ambient light rather than the paint; grain comes from the
// model-space position, so it needs no unwrapping and never stretches.
function surface(mat: THREE.MeshStandardMaterial, u: ReturnType<typeof uniformsFor> | null) {
  mat.vertexColors = true;
  mat.onBeforeCompile = (sh) => {
    if (u) Object.assign(sh.uniforms, u);
    if (u) sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vObj; varying vec3 vObjN;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvObj = position; vObjN = normal;");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <color_fragment>", "")
      .replace("#include <aomap_fragment>", `
        float bAO = vColor.r;
        vec3 bA = 2.0404 * diffuseColor.rgb - 0.3324, bB = -4.7951 * diffuseColor.rgb + 0.6417, bC = 2.7552 * diffuseColor.rgb + 0.6903;
        reflectedLight.indirectDiffuse *= max(vec3(bAO), ((bAO * bA + bB) * bAO + bC) * bAO); // light bouncing between same-coloured walls
        reflectedLight.indirectSpecular *= computeSpecularOcclusion(saturate(dot(geometryNormal, geometryViewDir)), bAO, material.roughness);
        reflectedLight.directDiffuse *= mix(1.0, bAO, 0.6);`);
    if (u) sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vObj; varying vec3 vObjN; uniform mat3 normalMatrix; uniform sampler2D uGrain; uniform float uScale, uBump, uSheen;")
      .replace("#include <roughnessmap_fragment>", `
        vec3 gW = pow(abs(normalize(vObjN)), vec3(4.0)); gW /= gW.x + gW.y + gW.z;
        vec3 gP = vObj * uScale;
        vec3 gX = texture2D(uGrain, gP.zy).xyz - 0.5, gY = texture2D(uGrain, gP.xz).xyz - 0.5, gZ = texture2D(uGrain, gP.xy).xyz - 0.5;
        float roughnessFactor = roughness + uSheen * (texture2D(uGrain, vObj.xy * 0.045 + vObj.z * 0.03).b - 0.5);`)
      .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
        vec3 gG = gW.x * vec3(0.0, gX.y, gX.x) + gW.y * vec3(gY.x, 0.0, gY.y) + gW.z * vec3(gZ.x, gZ.y, 0.0);
        normal = normalize(normal - normalMatrix * gG * uBump);`);
  };
  mat.customProgramCacheKey = () => (u ? "surface-grain" : "surface");
  return mat;
}
// Clear parts: see-through face on, denser towards the edges, reflections at full strength.
function clear(mat: THREE.MeshPhysicalMaterial, faceOn: number, edgeOn: number) {
  mat.transparent = true;
  mat.depthWrite = false;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uFace: { value: faceOn }, uEdge: { value: edgeOn } });
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform float uFace, uEdge;")
      .replace("#include <opaque_fragment>", `
        float cF = pow(1.0 - saturate(abs(dot(normal, normalize(vViewPosition)))), 1.6);
        float cA = mix(uFace, uEdge, cF);
        vec3 cS = outgoingLight - totalDiffuse;
        float cO = clamp(cA + max(cS.r, max(cS.g, cS.b)), 0.001, 1.0);
        gl_FragColor = vec4((totalDiffuse * cA + cS) / cO, cO);`);
  };
  mat.customProgramCacheKey = () => "clear";
  return mat;
}

const BASE_RZ = -0.055, BASE_RY = 0.46, BASE_RX = 0.2, BASE_X = -0.75, BASE_Y = 0.5;

const CameraDetailed = forwardRef<CameraHandle, CameraProps>(function CameraDetailed(
  { body, label, className, previewImage, onActivate, activateLabel = "Snap", paused },
  ref
) {
  const hostRef = useRef<HTMLDivElement>(null);
  const activateRef = useRef(onActivate);
  activateRef.current = onActivate;
  const pausedRef = useRef(!!paused);
  pausedRef.current = !!paused;
  const api = useRef({
    shutter: () => {},
    slotPoint: () => null as SlotPoint | null,
    setColor: (_: string) => {},
    setPreview: (_?: string) => {},
    wake: () => {},
  });

  useImperativeHandle(ref, () => ({ shutter: () => api.current.shutter(), slotPoint: () => api.current.slotPoint() }), []);
  useEffect(() => { api.current.setColor(body); }, [body]);
  useEffect(() => { api.current.setPreview(previewImage); }, [previewImage]);
  useEffect(() => { if (!paused) api.current.wake(); }, [paused]);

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
    renderer.toneMapping = THREE.NeutralToneMapping; // keeps the finish colours true
    renderer.toneMappingExposure = 1;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    const canvas = renderer.domElement;
    Object.assign(canvas.style, { width: "100%", height: "100%", display: "block", pointerEvents: "inherit", opacity: "0", transition: "opacity 0.5s ease-out" });
    host.appendChild(canvas);

    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    const sky = daylight();
    const envTarget = pmrem.fromScene(sky, 0.012);
    scene.environment = envTarget.texture;
    scene.environmentIntensity = 0.8;
    const view = new THREE.PerspectiveCamera(26, 1, 1, 120);
    view.position.set(0, 5.6, 47.5);
    view.lookAt(0, -0.5, 0);

    const sun = new THREE.DirectionalLight(0xfffaf3, 1.35);
    sun.position.set(-9, 20, 30);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -10.5, right: 10.5, top: 10.5, bottom: -10.5, near: 15, far: 55 });
    sun.shadow.normalBias = 0.035;
    sun.shadow.bias = -0.0004;
    sun.shadow.radius = 5;
    // It's fixed to the camera model, which only leans a little, so its shadow is drawn once and reused.
    sun.shadow.autoUpdate = false;
    sun.shadow.needsUpdate = true;
    const flashLight = new THREE.PointLight(0xfff6dc, 0, 60, 1.6);

    // ---- materials ----
    const grain = grainTexture();
    const optics = flashOpticsTexture();
    const previewCanvas = document.createElement("canvas");
    previewCanvas.width = previewCanvas.height = 256;
    const pg = previewCanvas.getContext("2d")!;
    pg.fillStyle = "#c9cdcc";
    pg.fillRect(0, 0, 256, 256);
    const previewTex = new THREE.CanvasTexture(previewCanvas);
    previewTex.colorSpace = THREE.SRGBColorSpace;
    previewTex.anisotropy = 8;

    const P = THREE.MeshPhysicalMaterial, S = THREE.MeshStandardMaterial;
    const bodyMat = surface(new P({ color: body, roughness: 0.58, specularIntensity: 0.9 }), uniformsFor(grain, 0.7, 0.58, 0.16));
    const chrome = surface(new S({ color: 0xf4f5f1, metalness: 1, roughness: 0.14, envMapIntensity: 1.7, emissive: 0xfff4da, emissiveIntensity: 0 }), null);
    const amber = surface(new P({ color: 0xff7a1a, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.06, emissive: 0xff5200, emissiveIntensity: 0.5 }), null);
    const mats: Record<string, THREE.Material> = {
      Body: bodyMat,
      Black: surface(new P({ color: 0x2c2c2f, roughness: 0.4, specularIntensity: 1, envMapIntensity: 1.5 }), uniformsFor(grain, 0.95, 0.3, 0.16)),
      LensFace: surface(new P({ color: 0x353538, roughness: 0.4, specularIntensity: 1, envMapIntensity: 2.1 }), uniformsFor(grain, 0.95, 0.3, 0.16)),
      BlackSatin: surface(new P({ color: 0x141417, roughness: 0.4 }), uniformsFor(grain, 1.1, 0.2, 0.14)),
      BlackGloss: surface(new P({ color: 0x08080a, roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.04 }), null),
      Felt: surface(new S({ color: 0x040405, roughness: 1 }), uniformsFor(grain, 2.2, 0.8, 0)),
      Chrome: chrome,
      Steel: surface(new S({ color: 0xb4b8b8, metalness: 1, roughness: 0.32 }), null),
      Mirror: surface(new P({ color: 0xffffff, map: previewTex, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.02, envMapIntensity: 1.2 }), null),
      LensGlass: new P({ color: 0x04060b, roughness: 0.02, clearcoat: 1, clearcoatRoughness: 0.01, ior: 1.7, iridescence: 0.85, iridescenceIOR: 1.9, iridescenceThicknessMinimum: 260, iridescenceThicknessMaximum: 260, envMapIntensity: 2 }),
      Amber: amber,
      Acrylic: clear(new P({ color: 0xd3dca6, roughness: 0.05, ior: 1.49, envMapIntensity: 1.3 }), 0.22, 0.96),
      Fresnel: clear(new P({ color: 0xf6f8ee, roughness: 0.12, normalMap: optics, normalScale: new THREE.Vector2(0.9, 0.9), envMapIntensity: 1.1 }), 0.12, 0.4),
      WindowGlass: clear(new P({ color: 0x0c1016, roughness: 0.02, envMapIntensity: 1.6 }), 0.18, 0.6),
      TubeGlass: clear(new P({ color: 0xffffff, roughness: 0.03, envMapIntensity: 1.6 }), 0.12, 0.8),
    };

    const shadowMat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });

    // ---- model ----
    const model = new THREE.Group();
    model.rotation.set(BASE_RX, BASE_RY, BASE_RZ);
    model.position.set(BASE_X, BASE_Y, 0);
    scene.add(model);
    sun.position.applyQuaternion(model.quaternion.clone().invert());
    model.add(sun, sun.target);
    // Pointer hits are tested against simple stand-ins, not the full mesh.
    const hits = new THREE.Group();
    hits.visible = false;
    const hit = (g: THREE.BufferGeometry, x: number, y: number, z: number) => { const m = new THREE.Mesh(g); m.position.set(x, y, z); hits.add(m); };
    hit(new THREE.BoxGeometry(13.6, 11.74, 3.6), 0, 0, 0);
    hit(new THREE.CapsuleGeometry(1.8, 4.9, 4, 20), -5, -1.6, 2);
    hit(new THREE.CylinderGeometry(4.17, 4.17, 2.7, 40).rotateX(Math.PI / 2), 1.1, -1.05, 3.2);
    hit(new THREE.CylinderGeometry(3.4, 3.4, 2.1, 40).rotateX(Math.PI / 2), 1.1, -1.05, 5.5);
    model.add(hits);
    const slotLocal = new THREE.Vector3(1.0, 5.87, -0.24);
    model.add(flashLight);
    flashLight.position.set(5.12, 4.86, 4.2);

    let button: THREE.Object3D | null = null;
    const buttonDir = new THREE.Vector3();
    let gone = false;
    let ready = false;
    new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).load(modelUrl, (gltf) => {
      if (gone) return;
      gltf.scene.updateMatrixWorld(true);
      const parts: THREE.Mesh[] = [];
      gltf.scene.traverse((o) => { if ((o as THREE.Mesh).isMesh) parts.push(o as THREE.Mesh); });
      for (const src of parts) {
        const g = src.geometry;
        const isShadow = (src.material as THREE.Material).name === "Shadow";
        // stored compactly as integers in a scaled box; unpack to real units, which the grain relies on
        const q = g.getAttribute("position"), f = new Float32Array(q.count * 3), v = new THREE.Vector3();
        for (let i = 0; i < q.count; i++) v.fromBufferAttribute(q, i).applyMatrix4(src.matrixWorld).toArray(f, i * 3);
        g.setAttribute("position", new THREE.BufferAttribute(f, 3));
        g.computeBoundingSphere();
        const old = src.material as THREE.Material;
        const name = src.name || src.parent?.name || "";
        // the ribbed front faces away from the sun, so it gets a slightly lighter finish than the sides
        const mat = isShadow ? shadowMat : name === "face" ? mats.LensFace : mats[old.name] ?? mats.Black;
        const m = new THREE.Mesh(g, mat);
        old.dispose();
        // The visible parts have no back faces and far more detail than a shadow needs, so a light stand-in casts it.
        m.castShadow = isShadow;
        m.receiveShadow = !isShadow && !mat.transparent;
        m.name = name;
        m.renderOrder = { TubeGlass: 1, Fresnel: 2, WindowGlass: 2, Acrylic: 3 }[old.name] ?? 0;
        if (name === "button") button = m;
        model.add(m);
      }
      buttonDir.set(0, 0.196, 0.981);
      // Prepare every material and draw once while still hidden, so the first visible frames don't stutter.
      const show = () => {
        if (gone) return;
        renderer.render(scene, view);
        ready = true;
        canvas.style.opacity = "1";
        kick();
      };
      renderer.compileAsync(scene, view).then(show, show);
    }, undefined, (e) => console.error("Camera model failed to load", e));

    // ---- interaction ----
    let pointerX = 0, pointerY = 0, rawX = -1, rawY = -1, rawType = "";
    let visible = true, raf = 0, hovered = false, shutterAt = -1, previewSeq = 0, idle = 0;
    const targetBody = new THREE.Color(body);
    const raycaster = new THREE.Raycaster(), ndc = new THREE.Vector2();
    const hitTest = (x: number, y: number) => {
      const r = canvas.getBoundingClientRect();
      if (!ready || x < r.left || x > r.right || y < r.top || y > r.bottom) return false;
      ndc.set(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
      raycaster.setFromCamera(ndc, view);
      return raycaster.intersectObject(hits, true).length > 0;
    };
    const setHovered = (h: boolean) => {
      if (h === hovered) return;
      hovered = h;
      if (h) host.dataset.cursorLabel = activateLabel;
      else delete host.dataset.cursorLabel;
      // Only the camera itself catches the pointer; the empty canvas lets it through to photos below.
      host.style.pointerEvents = h ? "auto" : "none";
      kick();
    };
    const onPointer = (e: PointerEvent) => {
      if (pausedRef.current) return;
      pointerX = (e.clientX / window.innerWidth) * 2 - 1;
      pointerY = (e.clientY / window.innerHeight) * 2 - 1;
      rawX = e.clientX; rawY = e.clientY; rawType = e.pointerType;
      kick();
    };
    const onLeave = () => setHovered(false);
    // On touch nothing hovers, so the canvas stays click-through: catch taps on the camera here.
    const onClick = (e: MouseEvent) => {
      if (pausedRef.current || !activateRef.current) return;
      const t = e.target as Element | null;
      const own = !!t && host.contains(t);
      if (!(own || t?.tagName === "MAIN" || t?.closest?.("[data-below-camera]")) || !hitTest(e.clientX, e.clientY)) return;
      if (!own) { e.preventDefault(); e.stopPropagation(); }
      activateRef.current();
    };
    host.style.pointerEvents = "none";
    window.addEventListener("pointermove", onPointer, { passive: true });
    document.documentElement.addEventListener("pointerleave", onLeave);
    window.addEventListener("click", onClick, true);

    const started = performance.now();
    let last = started;
    const frame = (now: number) => {
      raf = 0;
      if (pausedRef.current) return;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const k = 1 - Math.pow(0.0015, dt);
      let busy = !reduced;
      const ry = BASE_RY + pointerX * 0.16, rx = BASE_RX + pointerY * 0.06;
      model.rotation.y += (ry - model.rotation.y) * k;
      model.rotation.x += (rx - model.rotation.x) * k;
      if (Math.abs(ry - model.rotation.y) + Math.abs(rx - model.rotation.x) > 1e-4) busy = true;
      const t = (now - started) / 1000;
      model.rotation.z = BASE_RZ + (reduced ? 0 : Math.sin(t * 0.7) * 0.015);
      const c = bodyMat.color;
      if (Math.abs(c.r - targetBody.r) + Math.abs(c.g - targetBody.g) + Math.abs(c.b - targetBody.b) > 0.002) { c.lerp(targetBody, k * 0.9); busy = true; }
      let recoil = 0;
      if (shutterAt >= 0) {
        const st = (now - shutterAt) / 1000;
        const press = st < 0.08 ? Math.max(0, st) / 0.08 : Math.max(0, 1 - (st - 0.08) / 0.14);
        const f = st < 0.06 ? 0 : Math.max(0, 1 - (st - 0.06) / 0.35);
        button?.position.copy(buttonDir).multiplyScalar(-0.09 * press);
        chrome.emissiveIntensity = 5 * f;
        flashLight.intensity = 700 * f;
        recoil = reduced ? 0 : Math.sin(Math.min(1, Math.max(0, st) / 0.4) * Math.PI) * 0.15;
        if (st > 0.6) shutterAt = -1;
        busy = true;
      }
      model.position.y = BASE_Y + (reduced ? 0 : Math.sin(t * 1.1) * 0.28 + Math.sin(t * 0.43) * 0.1) - recoil;
      model.updateMatrixWorld();
      sun.shadow.updateMatrices(sun); // keep the reused shadow lined up with the moving model
      setHovered(rawType !== "touch" && hitTest(rawX, rawY));
      if (ready) renderer.render(scene, view);
      idle = busy ? 0 : idle + 1;
      if (visible && idle < 3 && !raf) raf = requestAnimationFrame(frame);
    };
    function kick() {
      idle = 0;
      if (raf || !visible || pausedRef.current) return;
      last = performance.now();
      raf = requestAnimationFrame(frame);
    }
    const ro = new ResizeObserver(() => {
      const w = host.clientWidth || 1, h = host.clientHeight || 1;
      renderer.setSize(w, h, false);
      view.aspect = w / h;
      view.updateProjectionMatrix();
      kick();
    });
    ro.observe(host);
    let onScreen = true;
    const updateVisible = () => { visible = onScreen && !document.hidden; if (visible) kick(); };
    const io = new IntersectionObserver(([e]) => { onScreen = e.isIntersecting; updateVisible(); });
    io.observe(host);
    document.addEventListener("visibilitychange", updateVisible);

    api.current = {
      shutter: () => { shutterAt = performance.now(); kick(); },
      slotPoint: () => {
        model.updateMatrixWorld();
        const p = slotLocal.clone().applyMatrix4(model.matrixWorld).project(view);
        const at = (dx: number, dy: number) => {
          const q = slotLocal.clone().add(new THREE.Vector3(dx, dy, 0)).applyMatrix4(model.matrixWorld).project(view);
          return { x: (q.x - p.x) * host.clientWidth, y: (p.y - q.y) * host.clientHeight };
        };
        const along = at(1, 0), up = at(0, 1);
        const angle = Math.atan2(along.y, along.x);
        return {
          x: (p.x * 0.5 + 0.5) * host.clientWidth,
          y: (-p.y * 0.5 + 0.5) * host.clientHeight,
          angle: THREE.MathUtils.radToDeg(angle),
          lean: THREE.MathUtils.radToDeg(Math.atan2(up.x, -up.y) - angle),
        };
      },
      setColor: (b) => { targetBody.set(b); kick(); },
      // The round selfie mirror shows the project that prints next.
      setPreview: (url) => {
        const seq = ++previewSeq;
        if (!url) return;
        const img = new Image();
        img.onload = () => {
          if (gone || seq !== previewSeq) return;
          const s = Math.min(img.naturalWidth, img.naturalHeight);
          pg.drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, 256, 256);
          previewTex.needsUpdate = true;
          kick();
        };
        img.src = url;
      },
      wake: kick,
    };
    api.current.setPreview(previewImage);
    kick();

    return () => {
      gone = true;
      cancelAnimationFrame(raf);
      io.disconnect();
      ro.disconnect();
      window.removeEventListener("pointermove", onPointer);
      document.documentElement.removeEventListener("pointerleave", onLeave);
      window.removeEventListener("click", onClick, true);
      document.removeEventListener("visibilitychange", updateVisible);
      delete host.dataset.cursorLabel;
      for (const root of [scene, sky]) root.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose();
        if (root === sky) (m.material as THREE.Material | undefined)?.dispose();
      });
      [...Object.values(mats), shadowMat].forEach((m) => m.dispose());
      [grain, optics, previewTex].forEach((t) => t.dispose());
      sun.shadow.map?.dispose();
      envTarget.dispose();
      pmrem.dispose();
      renderer.dispose();
      canvas.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return <div ref={hostRef} role="img" aria-label={label} className={className} />;
});

export default CameraDetailed;
