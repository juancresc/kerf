// A standing mannequin for scale in the 3D preview. Only the preview draws it: it is never part of
// the document, so it can't show up in the 2D drawing or in any export.

const SHOES = 25;              // mm
// Joint heights and segment lengths as fractions of body height (Drillis & Contini)
const K = { ankle: .039, knee: .285, hip: .53, elbow: .63, shoulder: .818, chin: .87,
            hipX: .052, shoulderX: .115, forearm: .146, hand: .108 };

/** Elbow height from the floor in mm, shoes on: about right for a desk to type at, standing. */
export const elbowHeight = (height) => Math.round(height * K.elbow + SHOES);

/** A note that always faces the viewer, "175 cm", centred at the origin (part of the scene, so prints show it). */
function heightNote(THREE, height) {
  const c = document.createElement('canvas'), g = c.getContext('2d');
  c.width = 512; c.height = 160;
  g.fillStyle = 'rgba(255,255,255,.92)';
  g.strokeStyle = '#9ca3af';
  g.lineWidth = 5;
  g.beginPath();
  g.roundRect(5, 5, c.width - 10, c.height - 10, 36);
  g.fill();
  g.stroke();
  g.fillStyle = '#1f2937';
  g.font = '600 96px -apple-system, system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(`${Math.round(height / 10)} cm`, c.width / 2, c.height / 2 + 4);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  const note = new THREE.Sprite(new THREE.SpriteMaterial({ map, transparent: true, depthTest: false, toneMapped: false }));
  note.name = 'height-note';
  note.renderOrder = 999;
  const tall = height * .05;
  note.scale.set(tall * c.width / c.height, tall, 1);
  return note;
}

const OPACITY = 0.45;          // always see-through, so it never hides the furniture

/** Fade the person with the parts: see = 0 (solid parts) … 1 (almost invisible). The height note stays solid. */
export function fadePerson(root, see = 0) {
  root.traverse(o => { if (o.isMesh && o.material.colorWrite) o.material.opacity = Math.max(0.08, Math.min(OPACITY, 1 - see)); });
}

/** Group with its feet on y = 0 at the origin, looking toward −Z, elbows bent 90° (mm). */
export function buildPerson(THREE, height) {
  const root = new THREE.Group();
  root.name = 'person';
  const h = height, y = (k) => SHOES + h * k;
  const skin = new THREE.MeshStandardMaterial({ color: '#c9a58a', roughness: .9 });
  const shirt = new THREE.MeshStandardMaterial({ color: '#7d93a8', roughness: .95 });
  const trousers = new THREE.MeshStandardMaterial({ color: '#4b5563', roughness: .95 });
  const shoe = new THREE.MeshStandardMaterial({ color: '#2b2f36', roughness: .8 });
  const depthOnly = new THREE.MeshBasicMaterial({ colorWrite: false, transparent: true });
  const add = (geo, mat) => {
    const m = new THREE.Mesh(geo, mat);
    // Drawn after the furniture. A first pass only fills the depth buffer, so the nearest surface
    // shows and the joints inside (capsules overlapping) don't.
    mat.transparent = true;
    m.renderOrder = 6;
    const depth = new THREE.Mesh(geo, depthOnly);
    depth.renderOrder = 5;
    m.add(depth);
    root.add(m);
    return m;
  };
  const limb = (a, b, r, mat) => {
    const p = new THREE.Vector3(...a), q = new THREE.Vector3(...b), d = q.clone().sub(p);
    const m = add(new THREE.CapsuleGeometry(r, d.length(), 8, 20), mat);
    m.position.copy(p).add(q).multiplyScalar(.5);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
  };
  const ball = (at, size, mat) => {
    const m = add(new THREE.SphereGeometry(1, 28, 20), mat);
    m.position.set(...at);
    m.scale.set(...size);
  };
  for (const s of [-1, 1]) {
    const hx = s * h * K.hipX, sx = s * h * K.shoulderX;
    const foot = add(new THREE.CapsuleGeometry(h * .024, h * .095, 6, 16), shoe);
    foot.rotation.x = Math.PI / 2;
    foot.position.set(hx, h * .024, -h * .035);
    limb([hx, y(K.ankle), 0], [hx, y(K.knee), 0], h * .026, trousers);
    limb([hx, y(K.knee), 0], [hx, y(K.hip), 0], h * .04, trousers);
    limb([sx, y(K.elbow), 0], [sx, y(K.shoulder) - h * .02, 0], h * .025, shirt);
    limb([sx, y(K.elbow), 0], [sx, y(K.elbow), -h * K.forearm], h * .02, skin);
    ball([sx, y(K.elbow), -h * (K.forearm + K.hand * .5)], [h * .022, h * .013, h * K.hand * .5], skin);
  }
  ball([0, y(.545), 0], [h * .092, h * .06, h * .062], trousers);
  const torso = add(new THREE.CapsuleGeometry(h * .085, h * .13, 10, 28), shirt);
  torso.position.set(0, y(.69), 0);
  torso.scale.set(1.08, 1, .7);
  limb([-h * .085, y(K.shoulder) - h * .022, 0], [h * .085, y(K.shoulder) - h * .022, 0], h * .03, shirt);
  limb([0, y(K.shoulder), 0], [0, y(K.chin) + h * .015, 0], h * .027, skin);
  ball([0, y((K.chin + 1) / 2), -h * .006], [h * .045, h * (1 - K.chin) / 2, h * .054], skin);
  const note = heightNote(THREE, h);
  note.position.set(0, y(1) + h * .05, 0);
  root.add(note);
  fadePerson(root);
  return root;
}
