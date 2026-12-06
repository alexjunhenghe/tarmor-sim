// Three.js viewport: model + hitbox meshes, color-by modes, raycasting,
// trajectories, hit labels, camera presets. Hitboxes render through the
// depth-peeling pipeline of SPEC §7.5 (separate hitbox scene, 3 peel passes,
// back-to-front composite) so overlapping transparent hitboxes composite in
// correct per-fragment depth order.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { hn } from './sim.js';

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

export const CLASS_COLORS = ['#9E9E9E', '#4DA3FF', '#36D6B8', '#58D658', '#FFD24A', '#FF9D3C', '#FF5C5C'];
export const UNPROTECTED_COLOR = '#E8E8E8';
export const PART_COLORS = {
  Head: '#E06C75', Chest: '#C7A94E', Stomach: '#61AFEF', LeftArm: '#6FBF73',
  RightArm: '#98C379', LeftLeg: '#B16286', RightLeg: '#D19A66',
};
export const PLATE_COLOR = '#FF7A00';
export const TRAJ_COLORS = {
  root: '#7FE3FF', stop: '#FFFFFF', deviation: '#FF7A5C', fragment: '#FF7A5C',
  ricochet: '#FFD24A', exit: '#8A919E', miss: '#5A6068', blocked: '#A9BCCC',
};

export class Viewer {
  constructor(host) {
    this.host = host;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0x000000, 0);
    host.appendChild(this.renderer.domElement);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.01, 100);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.maxDistance = 800;

    const hemi = new THREE.HemisphereLight(0xDFE6F0, 0x20242C, 1.1);
    this.scene.add(hemi);
    const d1 = new THREE.DirectionalLight(0xFFFFFF, 2.2); d1.position.set(2, 3, 2); this.scene.add(d1);
    const d2 = new THREE.DirectionalLight(0x7FB4E8, 0.9); d2.position.set(-2, 2, -2); this.scene.add(d2);
    const d3 = new THREE.DirectionalLight(0xFFF2DF, 2); d3.position.set(-2.5, 0.5, 2.5); this.scene.add(d3);
    this.scene.add(new THREE.GridHelper(4, 16, 0x242424, 0x1B1B1B));

    this.root = new THREE.Group();          // assembly: model (hitboxes live in hitScene)
    this.scene.add(this.root);
    this.modelGroup = new THREE.Group();
    this.root.add(this.modelGroup);
    this.hitGroup = new THREE.Group();
    // Hitbox scene (depth peeling, SPEC §7.5): own lights and its own root
    // mirroring the main root's recentering offset. Trajectories live here too,
    // as in the original, so they render into the peel passes.
    this.hitScene = new THREE.Scene();
    this.hitRoot = new THREE.Group();
    this.hitScene.add(this.hitRoot);
    this.hitRoot.add(this.hitGroup);
    const hh = new THREE.HemisphereLight(0xDFE6F0, 0x20242C, 1.1);
    this.hitScene.add(hh);
    const hd1 = new THREE.DirectionalLight(0xFFFFFF, 2.2); hd1.position.set(2, 3, 2); this.hitScene.add(hd1);
    const hd2 = new THREE.DirectionalLight(0x7FB4E8, 0.9); hd2.position.set(-2, 2, -2); this.hitScene.add(hd2);
    const hd3 = new THREE.DirectionalLight(0xFFF2DF, 2); hd3.position.set(-2.5, 0.5, 2.5); this.hitScene.add(hd3);
    this.trajGroup = new THREE.Group();
    this.hitScene.add(this.trajGroup);

    // ---- depth peeling state (SPEC §7.5) ----
    this.renderer.autoClear = false;
    this.peelUniforms = {
      uPrevDepth: { value: null },
      uPeel: { value: 0 },
      uResolution: { value: new THREE.Vector2(1, 1) },
    };
    this.blankTex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
    this.blankTex.needsUpdate = true;
    this.peelUniforms.uPrevDepth.value = this.blankTex;
    this.peelTargets = [];
    this.modelDepthTarget = null;
    this.depthOnlyMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, colorWrite: false });
    this.compositeScene = new THREE.Scene();
    this.compositeCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.compositeMat = new THREE.ShaderMaterial({
      uniforms: {
        tLayer: { value: null },
        tLayerDepth: { value: this.blankTex },
        tModelDepth: { value: this.blankTex },
        uModelOcclusion: { value: false },
      },
      vertexShader: 'varying vec2 vUv;\n void main() {\n vUv = uv;\n gl_Position = vec4(position.xy, 0.0, 1.0);\n }\n',
      fragmentShader: `
    uniform sampler2D tLayer;
    uniform sampler2D tLayerDepth;
    uniform sampler2D tModelDepth;
    uniform bool uModelOcclusion;
    varying vec2 vUv;
    void main() {
      vec4 layer = texture2D(tLayer, vUv);
      if (uModelOcclusion && layer.a > 0.0 &&
          texture2D(tLayerDepth, vUv).r >= texture2D(tModelDepth, vUv).r) discard;
      gl_FragColor = layer;
    }
`,
      depthTest: false, depthWrite: false, transparent: true, blending: THREE.NormalBlending,
    });
    this.compositeScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.compositeMat));
    this.anyHitVisible = false;

    this.meshes = [];          // hitbox meshes
    this.meshByName = new Map();
    this.components = [];      // armor components (from loadout)
    this.colorMode = 'class';
    this.opts = { showModel: true, showHit: true, platesOnly: false, modelOcclusion: false, opModel: 1, opHit: 0.42 };
    this.ammoPen = 1;
    this.bal = null;
    this.modelMaterials = [];
    this.savedFraming = null;
    this.selected = null;
    this.raycaster = new THREE.Raycaster();
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(host);
    this.resize();
    this.animate = this.animate.bind(this);
    this.raf = requestAnimationFrame(this.animate);
    this.onLabelReproject = null; // (label) => void, set by UI
    this.labels = [];
  }

  resize() {
    const w = this.host.clientWidth || 1, h = this.host.clientHeight || 1;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    const db = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.peelUniforms.uResolution.value.copy(db);
    this.ensurePeelTargets(db.x, db.y);
  }

  makePeelTarget(w, h) {
    const dt = new THREE.DepthTexture(w, h);
    dt.type = THREE.UnsignedIntType;
    return new THREE.WebGLRenderTarget(w, h, {
      depthBuffer: true, depthTexture: dt, format: THREE.RGBAFormat, type: THREE.UnsignedByteType,
    });
  }

  ensurePeelTargets(w, h) {
    if (w < 1 || h < 1) return;
    if (!this.peelTargets.length) {
      for (let i = 0; i < 3; i++) this.peelTargets.push(this.makePeelTarget(w, h));
      return;
    }
    const resizeTarget = (t) => {
      t.setSize(w, h);
      t.depthTexture.image.width = w;
      t.depthTexture.image.height = h;
    };
    for (const t of this.peelTargets) resizeTarget(t);
    if (this.modelDepthTarget) resizeTarget(this.modelDepthTarget);
  }

  animate() {
    this.raf = requestAnimationFrame(this.animate);
    this.controls.update();
    this.renderFrame();
    if (this.onLabelReproject) for (const l of this.labels) this.onLabelReproject(l);
  }

  // Main render + depth-peeling composite (SPEC §7.5). autoClear is off;
  // every pass clears its own target explicitly.
  renderFrame() {
    const r = this.renderer;
    r.setRenderTarget(null);
    r.clear();
    r.render(this.scene, this.camera);
    if (!this.peelTargets.length || !this.anyHitVisible) return;
    const occ = this.opts.modelOcclusion && this.opts.showModel && this.opts.opModel > 0 && this.opts.showHit;
    if (occ) this.renderModelDepth();
    for (let i = 0; i < 3; i++) {
      this.peelUniforms.uPeel.value = i === 0 ? 0 : 1;
      this.peelUniforms.uPrevDepth.value = i === 0 ? this.blankTex : this.peelTargets[i - 1].depthTexture;
      r.setRenderTarget(this.peelTargets[i]);
      r.clear();
      r.render(this.hitScene, this.camera);
    }
    r.setRenderTarget(null);
    this.compositeMat.uniforms.uModelOcclusion.value = occ;
    this.compositeMat.uniforms.tModelDepth.value = occ ? this.modelDepthTarget.depthTexture : this.blankTex;
    for (let i = 2; i >= 0; i--) {
      this.compositeMat.uniforms.tLayer.value = this.peelTargets[i].texture;
      this.compositeMat.uniforms.tLayerDepth.value = this.peelTargets[i].depthTexture;
      r.render(this.compositeScene, this.compositeCamera);
    }
  }

  // Depth pre-pass: model alone (camera restricted to layer 1, depth-only
  // override material) into the model depth target, for the occlusion discard.
  renderModelDepth() {
    const r = this.renderer;
    if (!this.modelDepthTarget) {
      const db = r.getDrawingBufferSize(new THREE.Vector2());
      this.modelDepthTarget = this.makePeelTarget(Math.max(1, db.x), Math.max(1, db.y));
    }
    const cam = this.camera;
    const savedMask = cam.layers.mask;
    const savedOverride = this.scene.overrideMaterial;
    cam.layers.set(1);
    this.scene.overrideMaterial = this.depthOnlyMaterial;
    r.setRenderTarget(this.modelDepthTarget);
    r.clearDepth();
    r.render(this.scene, cam);
    this.scene.overrideMaterial = savedOverride;
    cam.layers.mask = savedMask;
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.resizeObserver.disconnect();
    for (const t of this.peelTargets) t.dispose();
    this.modelDepthTarget?.dispose();
    this.blankTex.dispose();
    this.compositeScene.traverse((o) => { o.geometry?.dispose?.(); o.material?.dispose?.(); });
    this.renderer.dispose();
  }

  // ---- model + hitboxes ----
  async loadModel(colliders) {
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    const gltf = await loader.loadAsync('data/model.glb');
    const model = gltf.scene;
    model.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = false;
        o.frustumCulled = false;
        o.layers.enable(1);
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) this.modelMaterials.push(m);
      }
    });
    this.modelGroup.add(model);
    this.modelBox = new THREE.Box3().setFromObject(model);
    this.modelCenter = this.modelBox.getCenter(new THREE.Vector3());

    // pick hitbox coordinate convention (A or B) by centroid closeness
    const convA = (p) => [-p[0], p[1], p[2]];
    const convB = (p) => [p[0], p[1], -p[2]];
    const quatA = (q) => [q[0], -q[1], -q[2], q[3]];
    const quatB = (q) => [-q[0], -q[1], q[2], q[3]];
    const centroid = (conv) => {
      let x = 0, y = 0, z = 0;
      for (const c of colliders) { const p = conv(c.position); x += p[0]; y += p[1]; z += p[2]; }
      const n = Math.max(1, colliders.length);
      return new THREE.Vector3(x / n, y / n, z / n);
    };
    const cA = centroid(convA), cB = centroid(convB);
    const distA = Math.hypot(cA.x - this.modelCenter.x, (cA.y - this.modelCenter.y) * 0.5, cA.z - this.modelCenter.z);
    const distB = Math.hypot(cB.x - this.modelCenter.x, (cB.y - this.modelCenter.y) * 0.5, cB.z - this.modelCenter.z);
    const useA = distA <= distB;
    this.conv = useA ? { pos: convA, quat: quatA } : { pos: convB, quat: quatB };

    this.buildHitboxes(colliders);
    // shift collider root in X/Z if its bbox center is > 0.4 m from model center in XZ
    const hbBox = new THREE.Box3().setFromObject(this.hitGroup);
    const hbCenter = hbBox.getCenter(new THREE.Vector3());
    const dx = this.modelCenter.x - hbCenter.x, dz = this.modelCenter.z - hbCenter.z;
    if (Math.hypot(dx, dz) > 0.4) this.hitGroup.position.x += dx, this.hitGroup.position.z += dz;
    // recenter union bbox: x=0, z=0, min y=0. Model and hitboxes share the
    // offset so their relative placement is unchanged.
    const union = new THREE.Box3().setFromObject(this.root);
    union.union(new THREE.Box3().setFromObject(this.hitRoot));
    const uc = union.getCenter(new THREE.Vector3());
    this.root.position.set(-uc.x, -union.min.y, -uc.z);
    this.hitRoot.position.copy(this.root.position);
    this.root.updateMatrixWorld(true);
    this.hitRoot.updateMatrixWorld(true);
    const size = union.getSize(new THREE.Vector3());
    this.size = size;
    const target = new THREE.Vector3(0, size.y * 0.55, 0);
    this.controls.target.copy(target);
    const isDesktop = window.innerWidth >= 1101;
    const c = isDesktop ? 1.4 : 1.6;
    const l = Math.max(size.x, size.y, size.z) * c + 0.5;
    this.camera.position.set(l * 0.7, size.y * 0.75, l);
    this.camera.near = l / 100;
    this.camera.far = Math.max(l * 20, 1000);
    this.camera.updateProjectionMatrix();
    this.controls.update();
    this.savedFraming = { position: this.camera.position.clone(), target: target.clone() };
  }

  buildHitboxes(colliders) {
    this.colliders = colliders;
    const byName = new Map(colliders.map((c) => [c.name, c]));
    for (const col of colliders) {
      const group = new THREE.Group();
      const p = this.conv.pos(col.position);
      group.position.set(p[0], p[1], p[2]);
      const q = this.conv.quat(col.rotation);
      group.quaternion.set(q[0], q[1], q[2], q[3]);
      group.scale.set(col.scale[0], col.scale[1], col.scale[2]);
      let geo;
      if (col.shape === 'box') {
        geo = new THREE.BoxGeometry(col.size[0], col.size[1], col.size[2]);
      } else if (col.shape === 'capsule') {
        geo = new THREE.CapsuleGeometry(col.radius, Math.max(0.001, col.height - 2 * col.radius), 6, 14);
        if (col.direction === 0) geo.rotateZ(Math.PI / 2);
        else if (col.direction === 2) geo.rotateX(Math.PI / 2);
      } else {
        geo = new THREE.SphereGeometry(col.radius || 0.05, 20, 14);
      }
      const mat = new THREE.MeshStandardMaterial({
        color: UNPROTECTED_COLOR, roughness: 0.9, metalness: 0,
        transparent: false, opacity: this.opts.opHit, depthWrite: true, blending: THREE.NoBlending,
      });
      this.patchPeel(mat);
      const mesh = new THREE.Mesh(geo, mat);
      // R-11: the collider center goes through the same coordinate convention
      // as the position (original bundle Qn) — raw center was off by 2|cz|.
      if (col.center) {
        const cp = this.conv.pos(col.center);
        mesh.position.set(cp[0], cp[1], cp[2]);
      }
      const isPlate = !!col.armorPlateType || /^Plate_/.test(col.name);
      const isChild = col.colliderType === 'child';
      let parentPlate = null;
      if (isChild) {
        const parts = col.path.split('/');
        const parentName = parts[parts.length - 2];
        parentPlate = byName.get(parentName) || null;
      }
      mesh.userData = {
        collider: col, isPlate, isChild,
        parentPlate,
        key: null, uid: mesh,
      };
      group.add(mesh);
      this.hitGroup.add(group);
      this.meshes.push(mesh);
      this.meshByName.set(col.name, mesh);
    }
    // resolve keys: plate mesh itself for plates, parent plate for children
    for (const mesh of this.meshes) {
      const ud = mesh.userData;
      if (ud.isChild && ud.parentPlate) {
        const pm = this.meshByName.get(ud.parentPlate.name);
        ud.key = pm || mesh;
        ud.plateName = ud.parentPlate.name;
        ud.colliderForSim = ud.parentPlate;
      } else {
        ud.key = mesh;
        ud.plateName = ud.isPlate ? ud.collider.name : null;
        ud.colliderForSim = ud.collider;
      }
    }
  }

  // Depth-peel patch (SPEC §7.5, original bundle tn()): in peel passes after
  // the first, discard fragments at or behind the previous pass's depth.
  patchPeel(mat) {
    const P = this.peelUniforms;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uPrevDepth = P.uPrevDepth;
      shader.uniforms.uPeel = P.uPeel;
      shader.uniforms.uResolution = P.uResolution;
      const src = shader.fragmentShader;
      if (!src.includes('void main() {\n')) {
        console.error('peel patch: fragment shader has no void main() hook');
        return;
      }
      shader.fragmentShader = 'uniform sampler2D uPrevDepth;\n\nuniform float uPeel;\n\nuniform vec2 uResolution;\n\n' + src.replace('void main() {\n', 'void main() {\n\n\tif (uPeel > 0.5) {\n\n\t\tvec2 peelUv = gl_FragCoord.xy / uResolution;\n\n\t\tfloat prev = texture2D(uPrevDepth, peelUv).r;\n\n\t\tif (gl_FragCoord.z <= prev + 1e-6) discard;\n\n\t}\n');
    };
  }

  // ---- armor derivation ----
  updateArmor(components, bal, ammoPen) {
    this.components = components;
    this.bal = bal;
    if (ammoPen != null) this.ammoPen = ammoPen;
    for (const mesh of this.meshes) {
      const ud = mesh.userData;
      const col = ud.collider;
      let equipped = false, broken = false, armored = false, protect = null;
      if (ud.isPlate || ud.isChild) {
        const plateName = ud.plateName;
        for (const comp of components) {
          if (comp.plateColliders.includes(plateName)) {
            if (comp.durability > 0) equipped = true;
            else broken = true;
            protect = bestProtect(protect, comp);
          }
        }
        // children inherit the parent plate's flags
        if (ud.isChild) {
          const pm = this.meshByName.get(ud.parentPlate?.name);
          if (pm) {
            const pud = pm.userData;
            equipped = pud.equipped; broken = pud.broken; protect = pud.protect;
          }
        }
      } else {
        for (const comp of components) {
          if (comp.zones.includes(col.colliderType)) {
            armored = true;
            protect = bestProtect(protect, comp);
          }
        }
      }
      ud.equipped = equipped; ud.broken = broken; ud.armored = armored; ud.protect = protect;
    }
    this.applyColors();
    this.updateVisibility();
  }

  applyColors() {
    for (const mesh of this.meshes) {
      const ud = mesh.userData;
      const col = ud.collider;
      let color = UNPROTECTED_COLOR;
      if (this.colorMode === 'class') {
        if (ud.protect) color = CLASS_COLORS[clamp(ud.protect.cls | 0, 0, 6)];
        else if (ud.isPlate || ud.isChild) color = CLASS_COLORS[0];
        else color = UNPROTECTED_COLOR;
      } else if (this.colorMode === 'durability') {
        if (ud.protect) {
          const f = clamp(ud.protect.dur / Math.max(1, ud.protect.max), 0, 1);
          color = '#' + new THREE.Color().setHSL(0.33 * f, 0.65, 0.5).getHexString();
        }
      } else if (this.colorMode === 'rr') {
        if (ud.protect && this.bal) {
          const { RR } = hn(this.bal, ud.protect.dur, ud.protect.max, ud.protect.cls, 1);
          let r = 0;
          for (let i = 1; i <= 6; i++) if (this.bal.classRes[i] <= RR) r = i;
          color = CLASS_COLORS[r];
        }
      } else if (this.colorMode === 'parts') {
        color = (ud.isPlate || ud.isChild) ? PLATE_COLOR : (PART_COLORS[col.bodyPart] || UNPROTECTED_COLOR);
        if (ud.isChild) color = PLATE_COLOR;
      }
      mesh.material.color.set(color);
    }
  }

  updateVisibility() {
    let anyVisible = false;
    for (const mesh of this.meshes) {
      const ud = mesh.userData;
      let vis = this.opts.showHit;
      if (ud.isPlate || ud.isChild) {
        vis = vis && ud.equipped && !ud.broken;
      } else {
        vis = vis && !this.opts.platesOnly;
      }
      mesh.visible = vis;
      mesh.material.opacity = this.opts.opHit;
      if (vis) anyVisible = true;
    }
    this.anyHitVisible = anyVisible;
    this.modelGroup.visible = this.opts.showModel;
    for (const m of this.modelMaterials) {
      m.transparent = this.opts.opModel < 0.999;
      m.opacity = this.opts.opModel;
      m.depthWrite = true;
    }
  }

  setColorMode(mode) { this.colorMode = mode; this.applyColors(); }
  setOpts(patch) { Object.assign(this.opts, patch); this.updateVisibility(); }

  get physMeshes() {
    return this.meshes.filter((m) => {
      const ud = m.userData;
      if (ud.isPlate || ud.isChild) return ud.equipped && !ud.broken;
      return true;
    });
  }

  // ---- raycasting ----
  ndcFromEvent(e) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * 2 - 1,
      y: -((e.clientY - rect.top) / rect.height) * 2 + 1,
    };
  }

  raycastFromNDC(nx, ny, meshes) {
    this.raycaster.setFromCamera({ x: nx, y: ny }, this.camera);
    this.raycaster.near = 0;
    this.raycaster.far = Infinity;
    const hits = this.raycaster.intersectObjects(meshes, false);
    return hits.filter((h) => h.face).map((h) => {
      const mesh = h.object;
      const normal = h.face.normal.clone().transformDirection(mesh.matrixWorld);
      return {
        distance: h.distance,
        point: [h.point.x, h.point.y, h.point.z],
        normal: [normal.x, normal.y, normal.z],
        mesh,
        collider: mesh.userData.colliderForSim,
        rawCollider: mesh.userData.collider,
        plateName: mesh.userData.plateName,
        key: mesh.userData.key,
        uid: mesh.userData.uid,
      };
    });
  }

  raycastSegment(start, dir, far) {
    const origin = new THREE.Vector3(start[0], start[1], start[2]);
    const direction = new THREE.Vector3(dir[0], dir[1], dir[2]).normalize();
    this.raycaster.set(origin, direction);
    this.raycaster.near = 0;
    this.raycaster.far = far;
    const hits = this.raycaster.intersectObjects(this.physMeshes, false);
    return hits.filter((h) => h.face).map((h) => {
      const mesh = h.object;
      const normal = h.face.normal.clone().transformDirection(mesh.matrixWorld);
      return {
        distance: h.distance,
        point: [h.point.x, h.point.y, h.point.z],
        normal: [normal.x, normal.y, normal.z],
        mesh,
        collider: mesh.userData.colliderForSim,
        rawCollider: mesh.userData.collider,
        plateName: mesh.userData.plateName,
        key: mesh.userData.key,
        uid: mesh.userData.uid,
      };
    });
  }

  raycastVisible(nx, ny) {
    const vis = this.meshes.filter((m) => m.visible);
    return this.raycastFromNDC(nx, ny, vis);
  }

  cameraRayAim(nx, ny) {
    this.raycaster.setFromCamera({ x: nx, y: ny }, this.camera);
    this.raycaster.near = 0;
    this.raycaster.far = 5000;
    const hits = this.raycaster.intersectObjects(this.physMeshes, false)
      .filter((h) => h.face);
    if (hits.length) {
      const h = hits[0];
      return [h.point.x, h.point.y, h.point.z];
    }
    const dir = new THREE.Vector3();
    this.camera.getWorldDirection(dir);
    const p = this.camera.position.clone().addScaledVector(dir, 100);
    return [p.x, p.y, p.z];
  }

  shooterOrigin() {
    const p = this.camera.position;
    return [p.x, p.y - 0.001, p.z];
  }

  // ---- camera ----
  cameraPreset(name) {
    const target = this.controls.target.clone();
    const d = this.camera.position.distanceTo(target);
    const a = { front: Math.PI / 2, back: -Math.PI / 2, left: Math.PI, right: 0 }[name] ?? 0;
    this.camera.position.set(
      target.x + Math.sin(a) * d,
      target.y + 0.1 * d,
      target.z + Math.cos(a) * d,
    );
    this.controls.update();
  }

  resetCamera() {
    if (!this.savedFraming) return;
    this.camera.position.copy(this.savedFraming.position);
    this.controls.target.copy(this.savedFraming.target);
    this.controls.update();
  }

  project(point) {
    const v = new THREE.Vector3(point[0], point[1], point[2]).project(this.camera);
    const rect = this.renderer.domElement.getBoundingClientRect();
    return {
      x: (v.x + 1) / 2 * rect.width,
      y: (-v.y + 1) / 2 * rect.height,
      behind: v.z > 1,
    };
  }

  // ---- trajectories & flashes ----
  stateColorForLine(line) {
    const r = line.result;
    if (!r) return TRAJ_COLORS.miss;
    if (r.state === 'Deviation' || r.state === 'Fragment') return TRAJ_COLORS.deviation;
    if (r.state === 'Ricochet') return TRAJ_COLORS.ricochet;
    if (r.state === 'Exit') return TRAJ_COLORS.exit;
    if (r.state === 'StopHit') {
      const b = line.bullet;
      return (b.blockedBy || b.deflectedBy) ? TRAJ_COLORS.blocked : TRAJ_COLORS.stop;
    }
    return TRAJ_COLORS.stop;
  }

  addTrajectory(history, color, showSteps) {
    if (history.length < 2) return;
    const pts = history.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    const line = new THREE.Line(geo, new THREE.LineBasicMaterial({
      color, depthTest: false, transparent: true, opacity: 1,
    }));
    line.renderOrder = 999;
    this.trajGroup.add(line);
    if (showSteps) {
      const stepPts = pts.slice(0, -1);
      if (stepPts.length) {
        const sg = new THREE.BufferGeometry().setFromPoints(stepPts);
        const dots = new THREE.Points(sg, new THREE.PointsMaterial({
          color: 0xFFFFFF, size: 5, sizeAttenuation: false, depthTest: false, transparent: true,
        }));
        dots.renderOrder = 1000;
        this.trajGroup.add(dots);
      }
      const end = pts[pts.length - 1];
      const sphere = new THREE.Mesh(
        new THREE.SphereGeometry(0.011, 10, 8),
        new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true }),
      );
      sphere.position.copy(end);
      sphere.renderOrder = 1000;
      this.trajGroup.add(sphere);
    }
  }

  clearTrajectories() {
    while (this.trajGroup.children.length) {
      const c = this.trajGroup.children.pop();
      c.geometry?.dispose?.();
      c.material?.dispose?.();
    }
  }

  flash(mesh) {
    if (!mesh || mesh === this.selected) return;
    const mat = mesh.material;
    const prev = mat.emissive.getHex();
    mat.emissive.setHex(0x664400);
    setTimeout(() => { if (mesh !== this.selected) mat.emissive.setHex(prev); }, 90);
  }

  select(mesh) {
    if (this.selected && this.selected !== mesh) {
      this.selected.material.emissive.setHex(0x000000);
    }
    this.selected = mesh || null;
    if (mesh) mesh.material.emissive.setHex(0x333333);
  }
}

function bestProtect(cur, comp) {
  if (!cur) return { cls: comp.armorClass, dur: comp.durability, max: comp.maxDurability, name: comp.shortName || comp.name };
  if (comp.armorClass > cur.cls) return { cls: comp.armorClass, dur: comp.durability, max: comp.maxDurability, name: comp.shortName || comp.name };
  if (comp.armorClass === cur.cls) {
    const f1 = comp.durability / Math.max(1, comp.maxDurability);
    const f2 = cur.dur / Math.max(1, cur.max);
    if (f1 > f2) return { cls: comp.armorClass, dur: comp.durability, max: comp.maxDurability, name: comp.shortName || comp.name };
  }
  return cur;
}
