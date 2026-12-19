/* The helmet: a shell sculpted from one sphere, a visor that is also the
   screen, and the red button on its side. */
import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

const { sin, cos, abs, pow, PI, min, max } = Math;
const ease = (a, b, v) => { const t = min(1, max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

// Distance from the centre to the shell, for an angle around (az, 0 = face) and up (el).
function radius(az, el) {
  const x = sin(az) * cos(el), y = sin(el), z = cos(az) * cos(el);
  let r = 1 / Math.hypot(x / 0.95, y / (y > 0 ? 1.03 : 1.08), z / 1.14);
  const front = ease(0.15, 0.95, z);
  r += 0.2 * front * ease(-0.12, -0.42, y);                    // chin bar
  r += 0.05 * front * ease(0.32, 0.5, y) * ease(0.85, 0.6, y);  // brow
  r -= 0.05 * ease(0.2, 0.9, -z) * ease(0.1, -0.5, y);          // tuck under at the back
  return r;
}
const at = (az, el, k = 1) => {
  const r = radius(az, el) * k;
  return new THREE.Vector3(sin(az) * cos(el) * r, sin(el) * r, cos(az) * cos(el) * r);
};

// The eye opening, as a rounded box in (az, el).
const EYE = { az: 1.2, el: 0.35, mid: 0.06, n: 3.4 };
const inEye = (az, el, grow = 0) => pow(abs(az) / (EYE.az + grow), EYE.n) + pow(abs(el - EYE.mid) / (EYE.el + grow), EYE.n) < 1;
const eyeEdge = (a) => {
  const c = cos(a), s = sin(a), k = 2 / EYE.n;
  return [EYE.az * Math.sign(c) * pow(abs(c), k), EYE.mid + EYE.el * Math.sign(s) * pow(abs(s), k)];
};

function patch(nu, nv, fn) {
  const pos = [], uv = [], idx = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    const [p, u, v] = fn(i / nu, j / nv);
    pos.push(p.x, p.y, p.z); uv.push(u, v);
  }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1;
    idx.push(a, b, d, a, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// The wrap-around seam at the back would show as a crease: share its normals.
function weld(g, nu, nv) {
  const n = g.attributes.normal, v = new THREE.Vector3(), w = new THREE.Vector3();
  for (let j = 0; j <= nv; j++) {
    const a = j * (nu + 1), b = a + nu;
    v.fromBufferAttribute(n, a).add(w.fromBufferAttribute(n, b)).normalize();
    n.setXYZ(a, v.x, v.y, v.z); n.setXYZ(b, v.x, v.y, v.z);
  }
}

const LOW = -0.86; // the neck opening, in el

function paint() {
  const W = 2048, H = 1024, c = document.createElement("canvas"), m = document.createElement("canvas");
  c.width = m.width = W; c.height = m.height = H;
  const x = c.getContext("2d"), X = (az) => (az / (2 * PI) + 0.5) * W, Y = (el) => (0.5 - el / PI) * H;
  x.fillStyle = "#ff5314"; x.fillRect(0, 0, W, H);
  // a band of constant width from brow to nape
  const band = (half, col) => {
    x.fillStyle = col;
    for (const mid of [0, -PI, PI]) {
      const pts = [];
      for (let e = -PI / 2; e <= PI / 2 + 0.001; e += 0.03) pts.push([e, Math.asin(min(1, half / max(half, cos(e))))]);
      x.beginPath();
      pts.forEach(([e, w], i) => x[i ? "lineTo" : "moveTo"](X(mid + w), Y(e)));
      pts.reverse().forEach(([e, w]) => x.lineTo(X(mid - w), Y(e)));
      x.closePath(); x.fill();
    }
  };
  band(0.31, "#201d29"); band(0.275, "#ff5314"); band(0.235, "#ffffff");
  for (const s of [-1, 1]) { // side flashes
    const q = (pts, col) => {
      x.fillStyle = col; x.beginPath();
      pts.forEach(([a, e], i) => x[i ? "lineTo" : "moveTo"](X(s * a), Y(e)));
      x.closePath(); x.fill();
    };
    q([[0.5, -0.36], [1.5, -0.36], [2.75, 0.14], [2.75, 0.3], [1.45, -0.24], [0.5, -0.27]], "#d9f536");
    q([[0.42, -0.47], [1.55, -0.47], [2.75, 0.0], [2.75, 0.08], [1.5, -0.4], [0.42, -0.4]], "#201d29");
  }
  x.fillStyle = "#201d29"; // chin vents
  for (const a of [-0.16, -0.055, 0.055, 0.16]) { x.beginPath(); x.roundRect(X(a) - 11, Y(-0.43), 22, 62, 11); x.fill(); }

  const y = m.getContext("2d");
  y.fillStyle = "#fff"; y.fillRect(0, 0, W, H); y.fillStyle = "#000"; y.beginPath();
  for (let a = 0; a < 2 * PI; a += 0.02) { const [u, v] = eyeEdge(a); y.lineTo(X(u), Y(v)); }
  y.fill();
  const map = new THREE.CanvasTexture(c), mask = new THREE.CanvasTexture(m);
  map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8;
  return [map, mask];
}

export function createHelmet(box, screen) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(min(devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  box.append(renderer.domElement);
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(26, 1, 0.1, 30);
  const pm = new THREE.PMREMGenerator(renderer);
  scene.environment = pm.fromScene(new RoomEnvironment(renderer), 0.03).texture;

  const key = new THREE.DirectionalLight("#fff", 2.2); key.position.set(-2.5, 4, 5);
  const rim = new THREE.DirectionalLight("#fff", 1.4); rim.position.set(4, 1, -3);
  scene.add(key, rim);

  const body = new THREE.Group(); scene.add(body);
  const [map, mask] = paint();
  const NU = 180, NV = 110;
  const shellG = patch(NU, NV, (u, v) => {
    const el = LOW + v * (PI / 2 - LOW);
    return [at((u - 0.5) * 2 * PI, el), u, el / PI + 0.5];
  });
  weld(shellG, NU, NV);
  const shell = new THREE.Mesh(shellG, new THREE.MeshPhysicalMaterial({ map, alphaMap: mask, alphaTest: 0.5, roughness: 0.34, clearcoat: 1, clearcoatRoughness: 0.06, envMapIntensity: 0.7 }));
  const liner = new THREE.Mesh(
    patch(60, 40, (u, v) => [at((u - 0.5) * 2 * PI, LOW + v * (PI / 2 - LOW), 0.93), u, v]),
    new THREE.MeshStandardMaterial({ color: "#191620", roughness: 0.9, side: THREE.DoubleSide }));
  body.add(shell, liner);

  // rubber around the eye opening and the neck
  const rubber = new THREE.MeshStandardMaterial({ color: "#201d29", roughness: 0.55 });
  const tube = (pts, r, seg) => new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, true), seg, r, 10, true), rubber);
  const ring = [], neck = [];
  for (let i = 0; i < 90; i++) ring.push(at(...eyeEdge(i / 90 * 2 * PI), 1.003));
  for (let i = 0; i < 60; i++) neck.push(at(i / 60 * 2 * PI, LOW, 0.975));
  body.add(tube(ring, 0.032, 240), tube(neck, 0.05, 160));

  // the visor, which is also the screen
  const tex = new THREE.CanvasTexture(screen);
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  body.add(new THREE.Mesh(
    patch(90, 30, (u, v) => {
      const az = (u * 2 - 1) * 1.22, el = EYE.mid + (v * 2 - 1) * 0.37;
      return [at(az, el, inEye(az, el, 0.03) ? 0.985 : 0.95), u, v];
    }),
    new THREE.MeshPhysicalMaterial({
      color: "#0c0a12", roughness: 0.12, metalness: 0.2, clearcoat: 1, clearcoatRoughness: 0.02, envMapIntensity: 0.8,
      iridescence: 0.9, iridescenceIOR: 1.7, iridescenceThicknessRange: [260, 420],
      emissive: "#fff", emissiveMap: tex, emissiveIntensity: 1.6,
    })));

  // the red button, and the warning light on the brow
  const spot = (az, el) => {
    const g = new THREE.Group();
    g.position.copy(at(az, el)); g.lookAt(at(az, el, 1.4));
    body.add(g); return g;
  };
  const disc = (r, h, mat) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.94, r, h, 48), mat); m.rotation.x = PI / 2; return m; };
  const red = new THREE.MeshPhysicalMaterial({ color: "#e4002b", roughness: 0.25, clearcoat: 1, emissive: "#ff1030", emissiveIntensity: 0 });
  const pod = spot(1.55, 0.04), cap = disc(0.125, 0.14, red);
  pod.add(disc(0.19, 0.09, rubber), cap);
  spot(-1.55, 0.04).add(disc(0.19, 0.09, rubber));
  const ledMat = new THREE.MeshStandardMaterial({ color: "#5c1a1a", emissive: "#ff2a1a", emissiveIntensity: 0 });
  const led = new THREE.Mesh(new THREE.SphereGeometry(0.06, 24, 16), ledMat);
  led.scale.z = 0.6; spot(0, 0.62).add(led);

  const look = { x: 0, y: 0 }, ang = new THREE.Vector3(), vel = new THREE.Vector3(), off = new THREE.Vector3(), slow = new THREE.Vector3(), a = new THREE.Vector3();
  let press = 0, alarm = false;
  const size = () => {
    const w = box.clientWidth, h = box.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.position.set(0, 0.12, 6.3 * max(1, 0.98 / camera.aspect));
    camera.lookAt(0, -0.02, 0);
    camera.updateProjectionMatrix();
  };
  new ResizeObserver(size).observe(box); size();
  const soft = (v, m) => m * Math.tanh(v / m);

  return {
    look(x, y) { look.x = x; look.y = y; },
    press() { press = 1; },
    setAlarm(v) { alarm = v; },
    setNight(n) {
      key.intensity = n ? 1.1 : 2.2; rim.intensity = n ? 5 : 1.4; rim.color.set(n ? "#ffa24a" : "#fff");
      renderer.toneMappingExposure = n ? 0.85 : 1.05;
    },
    // one 20 ms sensor sample: acceleration (half units of g), then degrees a second
    feel(s) {
      const d = 0.02 * PI / 180 * 0.9;
      ang.x += s[4] * d; ang.y += s[5] * d; ang.z += s[3] * d;
      ang.multiplyScalar(0.965);
      a.set(s[0], s[1], s[2]).multiplyScalar(2);
      slow.lerp(a, 0.02);
      vel.add(a.sub(slow).multiplyScalar(0.012)).multiplyScalar(0.8);
      off.add(vel).multiplyScalar(0.86);
    },
    render(t, changed) {
      if (changed) tex.needsUpdate = true;
      body.rotation.set(soft(ang.x, 0.5) - look.y * 0.18, -0.34 + soft(ang.y, 0.75) + look.x * 0.3, soft(ang.z, 0.45) + 0.02 * sin(t * 1.1));
      body.position.set(soft(off.x, 0.32), 0.02 + soft(off.y, 0.26) + 0.025 * sin(t * 1.6), 0);
      press *= 0.86; cap.position.z = 0.04 - 0.05 * press;
      ledMat.emissiveIntensity = alarm ? (sin(t * 11) > 0 ? 6 : 1) : 0;
      red.emissiveIntensity = alarm ? 0.35 + 0.35 * sin(t * 6) : 0;
      renderer.render(scene, camera);
    },
  };
}
