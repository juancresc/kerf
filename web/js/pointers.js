// Pointers in the 3D view: flags with a text (and optional see-through boxes) that Claude sets with
// point_at_3d to show the user where something is. View state of the tab: never in the file, the
// drawing, the prints or the exports. Drawn as sprites, so they are in the screenshots too.
// data: {items: [{at, label, color, box?, part?}], view: {from?, target?, distance?, explode, see_through}|null, seq}

const FONT = '600 26px -apple-system, system-ui, "Segoe UI", sans-serif';
const K = 2;                    // canvas px per screen px (sharp on retina)
const MAX_W = 250 * K, LINE = 32, PAD = 14;

function wrap(ctx, text) {
  const lines = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(' ')) {
      const next = line ? `${line} ${word}` : word;
      if (line && ctx.measureText(next).width > MAX_W) { lines.push(line); line = word; } else line = next;
    }
    lines.push(line);
  }
  return lines;
}

function canvasSprite(THREE, w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'));
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map, depthTest: false, depthWrite: false, transparent: true,
                                                        sizeAttenuation: false, toneMapped: false }));
  s.userData.px = [w / K, h / K];
  return s;
}

function flag(THREE, text, color) {
  const ctx = document.createElement('canvas').getContext('2d');
  ctx.font = FONT;
  const lines = wrap(ctx, text);
  const w = Math.ceil(Math.max(...lines.map(l => ctx.measureText(l).width))) + PAD * 2, h = lines.length * LINE + PAD * 2 - 4;
  return canvasSprite(THREE, w, h, (g) => {
    g.fillStyle = color;
    g.beginPath(); g.roundRect(0, 0, w, h, 12); g.fill();
    g.font = FONT; g.fillStyle = '#fff'; g.textBaseline = 'middle';
    lines.forEach((l, i) => g.fillText(l, PAD, PAD - 2 + LINE * (i + 0.5)));
  });
}

const dot = (THREE, color) => canvasSprite(THREE, 32, 32, (g) => {
  g.fillStyle = '#fff'; g.beginPath(); g.arc(16, 16, 15, 0, 7); g.fill();
  g.fillStyle = color; g.beginPath(); g.arc(16, 16, 10, 0, 7); g.fill();
});
const stem = (THREE, color) => canvasSprite(THREE, 4, 4, (g) => { g.fillStyle = color; g.fillRect(0, 0, 4, 4); });

export class Pointers {
  constructor(THREE) {
    this.THREE = THREE;
    this.root = new THREE.Group();
    this.items = [];
  }

  /** parts: the preview's parts; a pointer with a `part` moves with it (sliders, explode). */
  build(data, parts) {
    const { THREE, root } = this;
    root.traverse(o => { o.material?.map?.dispose(); o.material?.dispose(); if (!o.isSprite) o.geometry?.dispose(); });
    root.clear();
    this.items = (data?.items || []).map((d, i) => {
      const part = d.part && parts.find(p => p.mesh.userData.gid === d.part);
      const home = part && new THREE.Matrix4().compose(part.base, part.baseQuat, new THREE.Vector3(1, 1, 1)).invert();
      const group = new THREE.Group();
      const it = { at: new THREE.Vector3(...d.at), part, home, group };
      if (d.box) {
        const a = new THREE.Vector3(...d.box.slice(0, 3)), b = new THREE.Vector3(...d.box.slice(3));
        const geo = new THREE.BoxGeometry(...b.clone().sub(a).toArray());
        const mat = { color: d.color, transparent: true, depthTest: false, depthWrite: false, toneMapped: false };
        const fill = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ ...mat, opacity: 0.35 }));
        const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial(mat));
        fill.position.copy(a).add(b).multiplyScalar(0.5);
        edges.position.copy(fill.position);
        fill.renderOrder = 1100; edges.renderOrder = 1101;
        group.add(fill, edges);
      }
      if (d.label) {
        Object.assign(it, { stem: stem(THREE, d.color), dot: dot(THREE, d.color), flag: flag(THREE, d.label, d.color) });
        it.stem.renderOrder = 1110; it.dot.renderOrder = 1111; it.flag.renderOrder = 1112 + i;
        root.add(it.stem, it.dot, it.flag);
      }
      root.add(group);
      return it;
    });
  }

  /** Before each render: follow the parts, keep the flags' size on screen and stack the ones that would overlap. */
  update(camera, w, h) {
    if (!this.items.length || !this.root.visible) return;
    const unit = 2 * Math.tan(camera.fov * Math.PI / 360) / h;       // sprite scale of one screen px
    const size = (s, pw, ph) => s.scale.set(pw * unit, ph * unit, 1);
    const placed = [], tips = [];
    camera.updateMatrixWorld();
    for (const it of this.items) {
      const tip = it.at.clone();
      if (it.part) {
        const m = it.part.mesh;
        m.updateMatrix();
        const move = m.matrix.clone().multiply(it.home);
        tip.applyMatrix4(move);
        move.decompose(it.group.position, it.group.quaternion, it.group.scale);
      }
      if (!it.flag) continue;
      const s = tip.clone().project(camera);
      tips.push({ it, tip, x: (s.x + 1) / 2 * w, y: (1 - s.y) / 2 * h });
    }
    tips.sort((a, b) => a.y - b.y || a.x - b.x);
    for (const { it, tip, x, y } of tips) {
      const [fw, fh] = it.flag.userData.px;
      let top = y - 26 - fh;                                          // free spot above the tip
      for (let moved = true; moved;) {
        moved = false;
        for (const r of placed) {
          if (Math.abs(r.x - x) * 2 < r.w + fw + 8 && top < r.top + r.h + 6 && r.top < top + fh + 6) { top = r.top - fh - 8; moved = true; }
        }
      }
      if (top < 4) {                                                  // no room above: hang it below the tip
        top = y + 26;
        for (const r of placed) if (Math.abs(r.x - x) * 2 < r.w + fw + 8 && top < r.top + r.h + 6 && r.top < top + fh + 6) top = r.top + r.h + 8;
      }
      placed.push({ x, w: fw, h: fh, top });
      const below = top > y, len = below ? top - y : y - top - fh;
      for (const s of [it.stem, it.dot, it.flag]) s.position.copy(tip);
      size(it.flag, fw, fh); size(it.dot, ...it.dot.userData.px); size(it.stem, 2, len);
      it.stem.center.set(0.5, below ? 1 : 0);
      it.flag.center.set(0.5, below ? 1 + len / fh : -len / fh);
    }
  }
}
