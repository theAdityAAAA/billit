// The moving 3D picture beside the login form: a phone showing a QR menu, a glass of cutting chai, a coffee, a cake slice,
// a rupee coin and a paid bill, with confetti. Everything is drawn in code with Three.js, so there are no pictures to load.
// It starts after the form is on screen, never runs while hidden, and stops by itself when the page moves on.
import {
  WebGLRenderer, Scene, PerspectiveCamera, Group, Mesh, InstancedMesh, Object3D, Color, Vector2, Vector3, Raycaster,
  MeshStandardMaterial, MeshPhysicalMaterial, MeshBasicMaterial, LatheGeometry, TorusGeometry, CylinderGeometry, CircleGeometry,
  SphereGeometry, PlaneGeometry, BoxGeometry, ExtrudeGeometry, TubeGeometry, CatmullRomCurve3, Shape, CanvasTexture,
  RepeatWrapping, SRGBColorSpace, NeutralToneMapping, DoubleSide, HemisphereLight, DirectionalLight, PMREMGenerator, RoomEnvironment,
} from './three-lite.js';

const PINK = '#c4155a', GOLD = '#ffc53d', INK = '#211b27';
const FONT = 'system-ui, "Segoe UI", Roboto, sans-serif';

// Worth drawing only if the browser can, and the visitor hasn't asked to save data.
export function canShow() {
  if (navigator.connection?.saveData) return false;
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; }
}

export function startHero(stage) {
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const canvas = document.createElement('canvas');
  canvas.className = 'scene';
  canvas.setAttribute('aria-hidden', 'true');
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'low-power' });
  renderer.setClearColor(0, 0);
  renderer.toneMapping = NeutralToneMapping;
  stage.prepend(canvas);

  const scene = new Scene(), camera = new PerspectiveCamera(35, 1, 0.1, 50);
  camera.position.set(0, 0, 8);
  const pmrem = new PMREMGenerator(renderer), env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = env;
  scene.environmentIntensity = 0.7;
  pmrem.dispose();
  scene.add(new HemisphereLight('#fff4f8', '#5a0f33', 1.1));
  const key = new DirectionalLight('#ffffff', 2.4); key.position.set(3, 4, 6); scene.add(key);
  const rim = new DirectionalLight('#ff7aa8', 1.6); rim.position.set(-4, -1, -3); scene.add(rim);

  const world = new Group(); scene.add(world);
  // fx, fy: where it sits, as a share of the visible width and height. Two layouts: a tall panel (laptops) and a wide band (phones).
  const items = [
    { obj: phone(), tall: [0, 0.1, 0], wide: [0.48, 0.02, 0], size: 1, wsize: 1.2, tilt: [0.08, -0.38, 0.04] },
    { obj: coin(), tall: [0.64, 0.16, 0.4], wide: [-0.62, 0.06, 0.3], size: 0.9, tilt: [0, 0, 0], spin: 0.9 },
    { obj: cake(), tall: [0.62, 0.58, -0.2], wide: [-0.02, 0.44, -0.2], size: 1, tilt: [0.5, 0.6, 0] },
    { obj: cup(), tall: [-0.58, -0.24, 0.5], wide: [-0.1, -0.36, 0.5], size: 1, tilt: [0.32, 0.3, 0] },
    { obj: chai(), tall: [0.58, -0.36, 0.4], wide: [0.8, -0.52, 0.4], size: 1.05, tilt: [0.25, 0, -0.08] },
    { obj: bill(), tall: [-0.6, 0.3, -1.4], wide: [-0.3, 0.12, -1.6], size: 1, tilt: [-0.1, 0.45, 0.16] },
  ];
  items.forEach((it, i) => { it.phase = i * 1.7; it.kick = 0; world.add(it.obj); });
  const bits = confetti(); world.add(bits.mesh);

  let wide = false, k = 1, hw = 2, hh = 2;
  function layout() {
    const w = stage.clientWidth, h = stage.clientHeight;
    if (!w || !h) return;
    renderer.setPixelRatio(Math.min(devicePixelRatio, w < 700 ? 1.75 : 2));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    hh = Math.tan(camera.fov * Math.PI / 360) * camera.position.z;
    hw = hh * camera.aspect;
    wide = innerWidth < 900;      // phones: a short, wide band above the form, with the logo and headline on its left
    k = wide ? Math.min(1, hh / 2.6) * 0.86 : Math.max(0.78, Math.min(1.12, hw / 2.25));
    for (const it of items) {
      const [fx, fy, z] = wide ? it.wide : it.tall;
      it.base = new Vector3(fx * hw, fy * hh, z);
    }
    bits.spread(hw, hh);
    if (still || !running) draw(0);
  }

  // ---------- motion ----------
  const pointer = new Vector2(), aim = new Vector2();
  const onMove = e => { pointer.set(e.clientX / innerWidth * 2 - 1, e.clientY / innerHeight * 2 - 1); };
  addEventListener('pointermove', onMove, { passive: true });
  // Tap a thing and it does a little spin.
  const ray = new Raycaster();
  canvas.addEventListener('pointerdown', e => {
    const r = canvas.getBoundingClientRect();
    ray.setFromCamera(new Vector2((e.clientX - r.left) / r.width * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
    const hit = ray.intersectObjects(items.map(it => it.obj), true)[0];
    if (!hit) return;
    let o = hit.object;
    while (o.parent && o.parent !== world) o = o.parent;
    const it = items.find(x => x.obj === o);
    if (it) it.kick = 1;
  });

  const ease = x => 1 + 2.2 * (x - 1) ** 3 + 1.2 * (x - 1) ** 2;      // overshoots a little, then settles
  let t = still ? 10 : 0;
  function draw(dt) {
    t += dt;
    if (!still) { aim.lerp(pointer, Math.min(1, dt * 2.5)); world.rotation.set(aim.y * 0.1, aim.x * 0.2, 0); }
    items.forEach((it, i) => {
      if (!it.base) return;
      const grow = Math.min(1, Math.max(0, (t - 0.15 - i * 0.12) / 0.9));
      it.obj.scale.setScalar(Math.max(0.001, (wide && it.wsize || it.size) * k * ease(grow)));
      const float = still ? 0 : Math.sin(t * 0.9 + it.phase) * 0.09;
      it.obj.position.set(it.base.x, it.base.y + float, it.base.z);
      it.kick = Math.max(0, it.kick - dt * 0.9);
      const twirl = it.kick > 0 ? (1 - it.kick ** 3) * Math.PI * 2 : 0;      // one full turn, slowing at the end
      const [rx, ry, rz] = it.tilt;
      it.obj.rotation.set(
        rx + (still ? 0 : Math.sin(t * 0.5 + it.phase) * 0.12),
        (it.spin ? t * it.spin : ry + (still ? 0 : Math.sin(t * 0.4 + it.phase) * 0.3)) + twirl,
        rz + (still ? 0 : Math.cos(t * 0.45 + it.phase) * 0.05));
      it.obj.userData.tick?.(t);
    });
    if (!still) bits.move(dt);
    renderer.render(scene, camera);
  }

  // ---------- run only while it can be seen ----------
  let running = false, raf = 0, last = 0, seen = true, shown = false;
  function frame(now) {
    raf = 0;
    if (!canvas.isConnected) return stop();
    // Never backwards (a frame's time can be earlier than when it was asked for), and at most a quarter second, so a slow
    // device still finishes the opening in about a second.
    draw(last ? Math.max(0, Math.min(0.25, (now - last) / 1000)) : 0);
    last = now;
    if (!shown) { shown = true; stage.classList.add('live'); }
    if (running) raf = requestAnimationFrame(frame);
  }
  function update() {
    if (!canvas.isConnected) return stop();      // the page moved on to the shop's dashboard
    const go = !still && seen && !document.hidden;
    if (go && !running) { running = true; last = 0; raf = requestAnimationFrame(frame); }
    if (!go) { running = false; if (raf) cancelAnimationFrame(raf); raf = 0; }
  }
  const sizer = new ResizeObserver(() => { if (!canvas.isConnected) return stop(); layout(); });
  sizer.observe(stage);
  const watcher = new IntersectionObserver(([e]) => { seen = e.isIntersecting; update(); });
  watcher.observe(stage);
  document.addEventListener('visibilitychange', update);
  layout();
  if (still) { draw(0); stage.classList.add('live'); } else update();

  let stopped = false;
  function stop() {
    if (stopped) return;
    stopped = true;
    running = false;
    if (raf) cancelAnimationFrame(raf);
    sizer.disconnect(); watcher.disconnect();
    document.removeEventListener('visibilitychange', update);
    removeEventListener('pointermove', onMove);
    scene.traverse(o => {
      o.geometry?.dispose();
      for (const m of [].concat(o.material || [])) { m.map?.dispose(); m.bumpMap?.dispose(); m.dispose(); }
    });
    env.dispose();
    renderer.dispose();
    canvas.remove();
  }
  return stop;
}

// ---------- pictures painted on canvases ----------
function paint(w, h, fn) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  fn(g, w, h);
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}
function round(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}
function text(g, s, x, y, size, color, weight = 700, align = 'left') {
  g.font = `${weight} ${size}px ${FONT}`; g.fillStyle = color; g.textAlign = align; g.textBaseline = 'middle'; g.fillText(s, x, y);
}
function seeded(n) { return () => { n = (n * 1664525 + 1013904223) % 4294967296; return n / 4294967296; }; }

// A QR code's look: three corner squares, the dotted timing lines and a fixed pattern. It isn't meant to be scanned.
function qr(g, x, y, size) {
  const n = 25, m = size / n, rnd = seeded(7);
  const corner = (cx, cy) => cx < 8 && cy < 8 || cx > n - 9 && cy < 8 || cx < 8 && cy > n - 9;
  g.fillStyle = INK;
  for (let cy = 0; cy < n; cy++) for (let cx = 0; cx < n; cx++) {
    if (corner(cx, cy)) continue;
    const on = cx === 6 || cy === 6 ? (cx + cy) % 2 === 0 : rnd() < 0.5;
    if (on) g.fillRect(x + cx * m, y + cy * m, m + 0.5, m + 0.5);
  }
  for (const [cx, cy] of [[0, 0], [n - 7, 0], [0, n - 7]]) {
    g.fillRect(x + cx * m, y + cy * m, 7 * m, 7 * m);
    g.fillStyle = '#fff'; g.fillRect(x + (cx + 1) * m, y + (cy + 1) * m, 5 * m, 5 * m);
    g.fillStyle = PINK; round(g, x + (cx + 2) * m, y + (cy + 2) * m, 3 * m, 3 * m, m * 0.6); g.fill();
    g.fillStyle = INK;
  }
}

function awning(g, w, h) {
  for (let i = 0, x = 0; x < w; i++, x += h * 2) {
    g.fillStyle = i % 2 ? '#fff' : GOLD;
    g.fillRect(x, 0, h * 2, h * 0.5);
    g.beginPath(); g.arc(x + h, h * 0.5, h, 0, Math.PI); g.fill();
  }
}

// ---------- the things ----------
function phone() {
  const w = 1, h = 2.08, r = 0.15, s = new Shape();
  s.moveTo(-w / 2 + r, -h / 2); s.lineTo(w / 2 - r, -h / 2); s.quadraticCurveTo(w / 2, -h / 2, w / 2, -h / 2 + r);
  s.lineTo(w / 2, h / 2 - r); s.quadraticCurveTo(w / 2, h / 2, w / 2 - r, h / 2); s.lineTo(-w / 2 + r, h / 2);
  s.quadraticCurveTo(-w / 2, h / 2, -w / 2, h / 2 - r); s.lineTo(-w / 2, -h / 2 + r); s.quadraticCurveTo(-w / 2, -h / 2, -w / 2 + r, -h / 2);
  const body = new ExtrudeGeometry(s, { depth: 0.07, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.03, bevelSegments: 4, curveSegments: 10 });
  body.center();
  const g = new Group();
  g.add(new Mesh(body, new MeshPhysicalMaterial({ color: '#2b2331', metalness: 0.55, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.15 })));
  const screen = paint(480, 1000, (c, W, H) => {
    round(c, 0, 0, W, H, 60); c.clip();
    c.fillStyle = '#fbf7f2'; c.fillRect(0, 0, W, H);
    c.fillStyle = PINK; c.fillRect(0, 0, W, 176);
    awning(c, W, 18);
    c.fillStyle = '#120d16'; round(c, W / 2 - 62, 40, 124, 30, 15); c.fill();
    text(c, 'Scan to order', W / 2, 128, 44, '#fff', 800, 'center');
    c.save(); c.shadowColor = 'rgba(58,15,34,.18)'; c.shadowBlur = 24; c.shadowOffsetY = 8;
    c.fillStyle = '#fff'; round(c, 80, 216, 320, 320, 26); c.fill(); c.restore();
    qr(c, 100, 236, 280);
    text(c, 'Table 4', W / 2, 584, 36, INK, 800, 'center');
    [['Masala chai', '₹20'], ['Cold coffee', '₹90'], ['Choco cake', '₹120']].forEach(([name, price], i) => {
      const y = 660 + i * 78;
      text(c, name, 40, y, 30, INK, 600);
      text(c, price, 280, y, 28, '#6a6272', 600);
      c.strokeStyle = PINK; c.lineWidth = 3; round(c, 352, y - 22, 92, 44, 22); c.stroke();
      text(c, 'Add', 398, y + 1, 24, PINK, 700, 'center');
    });
    c.fillStyle = PINK; round(c, 36, 898, W - 72, 76, 18); c.fill();
    text(c, 'Send order', W / 2, 937, 32, '#fff', 800, 'center');
  });
  const glass = new Mesh(new PlaneGeometry(0.94, 1.96), new MeshBasicMaterial({ map: screen, transparent: true, alphaTest: 0.5, toneMapped: false }));
  glass.position.z = 0.066;
  g.add(glass);
  return g;
}

function coin() {
  const face = paint(256, 256, (c, W) => {
    const grad = c.createRadialGradient(W * 0.38, W * 0.34, 10, W / 2, W / 2, W / 2);
    grad.addColorStop(0, '#ffe7a3'); grad.addColorStop(0.55, '#f0b93a'); grad.addColorStop(1, '#b97f12');
    c.fillStyle = grad; c.fillRect(0, 0, W, W);
    c.strokeStyle = 'rgba(122,78,6,.55)'; c.lineWidth = 7; c.beginPath(); c.arc(W / 2, W / 2, W * 0.4, 0, Math.PI * 2); c.stroke();
    text(c, '₹', W / 2 + 3, W / 2 + 7, 150, 'rgba(255,240,200,.75)', 800, 'center');
    text(c, '₹', W / 2, W / 2 + 4, 150, '#8a5a07', 800, 'center');
  });
  face.center.set(0.5, 0.5); face.rotation = Math.PI / 2;      // the coin is turned to face the camera, so turn its picture back
  const faceMat = new MeshStandardMaterial({ map: face, metalness: 0.75, roughness: 0.32 });
  const mesh = new Mesh(new CylinderGeometry(0.42, 0.42, 0.08, 64), [new MeshStandardMaterial({ color: '#d99a1e', metalness: 1, roughness: 0.3 }), faceMat, faceMat]);
  mesh.rotation.x = Math.PI / 2;
  const g = new Group(); g.add(mesh);
  return g;
}

function crumb() {
  const tex = paint(128, 128, (c, W) => {
    c.fillStyle = '#f1d39b'; c.fillRect(0, 0, W, W);
    const rnd = seeded(3);
    for (let i = 0; i < 420; i++) { c.fillStyle = rnd() < 0.5 ? 'rgba(160,104,40,.28)' : 'rgba(255,246,220,.55)'; c.beginPath(); c.arc(rnd() * W, rnd() * W, 1 + rnd() * 2.4, 0, Math.PI * 2); c.fill(); }
  });
  tex.wrapS = tex.wrapT = RepeatWrapping;
  tex.repeat.set(3, 3);
  return tex;
}

function cake() {
  const R = 0.78, a = 0.7, s = new Shape();
  s.moveTo(0, 0); s.lineTo(R, 0); s.absarc(0, 0, R, 0, a, false); s.lineTo(0, 0);
  const g = new Group(), sponge = new MeshStandardMaterial({ map: crumb(), roughness: 0.95 });
  let y = 0;
  const layer = (h, mat, bevel = 0) => {
    const geo = new ExtrudeGeometry(s, { depth: h, curveSegments: 18, bevelEnabled: !!bevel, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3 });
    geo.rotateX(-Math.PI / 2);
    const m = new Mesh(geo, mat); m.position.y = y; g.add(m); y += h + bevel;
  };
  layer(0.17, sponge);
  layer(0.05, new MeshStandardMaterial({ color: '#e94f86', roughness: 0.45 }));
  layer(0.17, sponge);
  layer(0.06, new MeshPhysicalMaterial({ color: '#fff3f7', roughness: 0.5, clearcoat: 0.4 }), 0.02);
  const mid = a / 2, at = (r, h) => new Vector3(Math.cos(mid) * r, h, -Math.sin(mid) * r);
  const dollop = new Mesh(new SphereGeometry(0.11, 24, 16), new MeshPhysicalMaterial({ color: '#fffafc', roughness: 0.55 }));
  dollop.scale.y = 0.7; dollop.position.copy(at(0.56, y + 0.05)); g.add(dollop);
  const cherry = new Mesh(new SphereGeometry(0.075, 24, 16), new MeshPhysicalMaterial({ color: '#c8102e', roughness: 0.2, clearcoat: 1 }));
  cherry.position.copy(at(0.56, y + 0.15)); g.add(cherry);
  for (const c of g.children) c.position.add(new Vector3(-0.42, -0.25, 0.22));
  return g;
}

function steam(g, top, radius) {
  const puffs = [0, 1, 2].map(i => {
    const curve = new CatmullRomCurve3([new Vector3(0, 0, 0), new Vector3(0.05, 0.14, 0), new Vector3(-0.04, 0.28, 0), new Vector3(0.03, 0.42, 0)]);
    const m = new Mesh(new TubeGeometry(curve, 24, 0.02, 8), new MeshBasicMaterial({ color: '#fff', transparent: true, opacity: 0, depthWrite: false }));
    m.position.x = (i - 1) * radius * 0.45; m.rotation.y = i * 1.1; g.add(m);
    return m;
  });
  g.userData.tick = t => puffs.forEach((m, i) => {
    const p = (t * 0.32 + i / 3) % 1;
    m.position.y = top + p * 0.32;
    m.scale.setScalar(0.8 + p * 0.6);
    m.material.opacity = Math.sin(p * Math.PI) * 0.22;
  });
}

function cup() {
  const ceramic = new MeshPhysicalMaterial({ color: '#fffaf5', roughness: 0.22, clearcoat: 0.7, side: DoubleSide });
  const lathe = pts => new LatheGeometry(pts.map(([x, y]) => new Vector2(x, y)), 56);
  const g = new Group();
  g.add(new Mesh(lathe([[0, 0], [0.26, 0], [0.29, 0.02], [0.3, 0.05], [0.36, 0.36], [0.4, 0.52], [0.405, 0.54], [0.39, 0.545], [0.375, 0.52], [0.335, 0.36], [0.275, 0.08], [0, 0.08]]), ceramic));
  const saucer = new Mesh(lathe([[0, 0], [0.5, 0], [0.6, 0.05], [0.66, 0.1], [0.64, 0.105], [0.56, 0.065], [0.45, 0.035], [0, 0.035]]), ceramic);
  saucer.position.y = -0.035; g.add(saucer);
  const handle = new Mesh(new TorusGeometry(0.13, 0.034, 12, 28, Math.PI), ceramic);
  handle.rotation.z = -Math.PI / 2; handle.position.set(0.335, 0.28, 0); g.add(handle);
  const band = new Mesh(new TorusGeometry(0.381, 0.013, 8, 64), new MeshStandardMaterial({ color: PINK, roughness: 0.4 }));
  band.rotation.x = Math.PI / 2; band.position.y = 0.44; g.add(band);
  const latte = paint(256, 256, (c, W) => {
    const grad = c.createRadialGradient(W / 2, W / 2, 10, W / 2, W / 2, W / 2);
    grad.addColorStop(0, '#c99566'); grad.addColorStop(0.7, '#8a5130'); grad.addColorStop(1, '#4e2812');
    c.fillStyle = grad; c.fillRect(0, 0, W, W);
    c.fillStyle = '#f4e4cc'; c.beginPath();
    c.moveTo(128, 184); c.bezierCurveTo(60, 140, 66, 74, 106, 78); c.bezierCurveTo(120, 80, 126, 92, 128, 102);
    c.bezierCurveTo(130, 92, 136, 80, 150, 78); c.bezierCurveTo(190, 74, 196, 140, 128, 184); c.fill();
  });
  const top = new Mesh(new CircleGeometry(0.36, 48), new MeshStandardMaterial({ map: latte, roughness: 0.35 }));
  top.rotation.x = -Math.PI / 2; top.position.y = 0.47; g.add(top);
  for (const c of g.children) c.position.y -= 0.26;
  steam(g, 0.32, 0.3);
  return g;
}

function chai() {
  const pts = [[0, 0], [0.19, 0], [0.2, 0.012], [0.27, 0.62], [0.256, 0.62], [0.19, 0.055], [0, 0.055]].map(([x, y]) => new Vector2(x, y));
  const geo = new LatheGeometry(pts, 64), p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {      // the ridges of a cutting-chai glass
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    if (y < 0.07 || y > 0.58) continue;
    const f = 1 + 0.04 * Math.abs(Math.cos(Math.atan2(z, x) * 7));
    p.setX(i, x * f); p.setZ(i, z * f);
  }
  geo.computeVertexNormals();
  const g = new Group();
  const tea = new Mesh(new CylinderGeometry(0.243, 0.192, 0.42, 40), [
    new MeshStandardMaterial({ color: '#b86a2c', roughness: 0.4 }), new MeshStandardMaterial({ color: '#d8a06a', roughness: 0.25 }), new MeshStandardMaterial({ color: '#b86a2c' })]);
  tea.position.y = 0.265; g.add(tea);
  const glass = new Mesh(geo, new MeshPhysicalMaterial({ color: '#ffffff', roughness: 0.06, metalness: 0, clearcoat: 1, transparent: true, opacity: 0.3, side: DoubleSide, depthWrite: false }));
  glass.renderOrder = 2; g.add(glass);
  for (const c of g.children) c.position.y -= 0.3;
  steam(g, 0.3, 0.22);
  return g;
}

function bill() {
  const tex = paint(400, 680, (c, W, H) => {
    const z = 16;
    c.beginPath(); c.moveTo(0, z);
    for (let x = 0; x <= W; x += z) c.lineTo(x, (x / z) % 2 ? 0 : z);
    c.lineTo(W, H - z);
    for (let x = W; x >= 0; x -= z) c.lineTo(x, (x / z) % 2 ? H : H - z);
    c.closePath(); c.fillStyle = '#fffdf8'; c.fill();
    text(c, 'Billit', W / 2, 70, 40, PINK, 800, 'center');
    text(c, 'Table 4 · Bill 112', W / 2, 118, 24, '#6a6272', 500, 'center');
    const dash = y => { c.setLineDash([10, 8]); c.strokeStyle = '#cfc8d4'; c.lineWidth = 3; c.beginPath(); c.moveTo(30, y); c.lineTo(W - 30, y); c.stroke(); c.setLineDash([]); };
    dash(156);
    [['Masala chai × 2', '₹40'], ['Cold coffee', '₹90'], ['Choco cake', '₹120'], ['Veg sandwich', '₹80']].forEach(([a, b], i) => {
      text(c, a, 34, 200 + i * 54, 25, INK, 500); text(c, b, W - 34, 200 + i * 54, 25, INK, 600, 'right');
    });
    dash(420);
    text(c, 'Total', 34, 466, 32, INK, 800); text(c, '₹330', W - 34, 466, 32, INK, 800, 'right');
    c.save(); c.translate(W / 2, 568); c.rotate(-0.16);
    c.strokeStyle = '#166b3a'; c.lineWidth = 6; round(c, -96, -40, 192, 80, 14); c.stroke();
    text(c, 'PAID', 0, 3, 52, '#166b3a', 900, 'center'); c.restore();
  });
  const geo = new PlaneGeometry(0.88, 1.5, 1, 18), p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) p.setZ(i, 0.07 * Math.sin(p.getY(i) * 2.6));      // paper isn't flat
  geo.computeVertexNormals();
  const g = new Group();
  g.add(new Mesh(geo, new MeshStandardMaterial({ map: tex, roughness: 0.9, side: DoubleSide, alphaTest: 0.5 })));
  return g;
}

function confetti() {
  const n = 34, mesh = new InstancedMesh(new BoxGeometry(0.075, 0.012, 0.13), new MeshStandardMaterial({ roughness: 0.5 }), n);
  const rnd = seeded(11), dot = new Object3D(), colors = [GOLD, '#ffffff', '#ff8fb5', '#ffd98a'];
  const all = Array.from({ length: n }, (_, i) => {
    mesh.setColorAt(i, new Color(colors[i % colors.length]));
    return { u: rnd(), v: rnd(), z: -2.2 + rnd() * 2.6, r: [rnd() * 6, rnd() * 6, rnd() * 6], fall: 0.12 + rnd() * 0.2, turn: 0.6 + rnd() };
  });
  let W = 2, H = 2;
  const place = () => {
    all.forEach((b, i) => {
      dot.position.set((b.u * 2 - 1) * W * 1.1, (b.v * 2 - 1) * H * 1.1, b.z);
      dot.rotation.set(...b.r);
      dot.updateMatrix(); mesh.setMatrixAt(i, dot.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
  };
  return {
    mesh,
    spread(w, h) { W = w; H = h; place(); },
    move(dt) {
      for (const b of all) {
        b.v -= b.fall * dt / H;
        if (b.v < -1.05) b.v += 2.1;
        b.r[0] += b.turn * dt; b.r[2] += b.turn * dt * 0.7;
      }
      place();
    },
  };
}
