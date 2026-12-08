// Rigged GLB characters (Mixamo-named skeleton, no animation clips). The walk,
// run, jump and riding poses are procedural: each bone is turned in the
// character's own frame (x = his left, y = up, z = forward) on top of its
// T-pose rest rotation, so any Mixamo-style rig works without hand-tuned axes.
import * as THREE from "three/webgpu";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import * as SkeletonUtils from "three/addons/utils/SkeletonUtils.js";
import { PLAYER } from "../config.js";

// avatar id → model file (served from public/models)
export const MODEL_FILES = {
  lelaki: "models/hoodie-boy.glb",
};

const templates = {};

// Load every avatar model; a missing or broken file just keeps the built-in body.
export async function loadAvatarModels() {
  const loader = new GLTFLoader();
  await Promise.all(
    Object.entries(MODEL_FILES).map(async ([id, url]) => {
      try {
        const gltf = await loader.loadAsync(url);
        templates[id] = gltf.scene;
      } catch (e) {
        console.warn(`Model watak ${id} gagal dimuatkan — guna badan asas`, e);
      }
    }),
  );
}

export const hasModel = (id) => !!templates[id];

const BONES = ["Hips", "Spine", "Spine1", "Spine2", "Neck", "Head", "LeftShoulder", "LeftArm", "LeftForeArm", "LeftHand",
  "RightShoulder", "RightArm", "RightForeArm", "RightHand", "LeftUpLeg", "LeftLeg", "LeftFoot", "RightUpLeg", "RightLeg", "RightFoot"];

const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0);
const _p = new THREE.Quaternion(), _r = new THREE.Quaternion(), _rootInv = new THREE.Quaternion(), _b = new THREE.Vector3();

export class RiggedBody {
  constructor(id) {
    const src = SkeletonUtils.clone(templates[id]);
    this.root = new THREE.Group(); // character frame: feet at 0, facing +z
    this.fit = new THREE.Group(); // scale + offset of the imported model
    this.fit.add(src);
    this.root.add(this.fit);

    src.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true;
        o.frustumCulled = false; // skinned bounds don't follow the pose
        const m = o.material;
        // matte fabric: the generated roughness map reads shiny under the sun
        o.material = new THREE.MeshStandardMaterial({ map: m.map, normalMap: m.normalMap, roughness: 0.82, metalness: 0, side: THREE.DoubleSide });
      }
    });

    this.b = {};
    src.traverse((o) => {
      if (!o.isBone) return;
      const name = o.name.replace(/^mixamorig[:_]?/, "");
      if (BONES.includes(name)) this.b[name] = o;
    });
    for (const b of Object.values(this.b)) b.userData.rest = b.quaternion.clone();

    // size to the player's height, feet on the ground
    src.updateMatrixWorld(true);
    const box = new THREE.Box3();
    src.traverse((o) => {
      if (o.isSkinnedMesh) { o.skeleton.update(); o.computeBoundingBox(); box.union(o.boundingBox.clone().applyMatrix4(o.matrixWorld)); }
    });
    const s = PLAYER.height / (box.max.y - box.min.y || 1);
    this.fit.scale.setScalar(s);
    this.fit.position.set(-((box.min.x + box.max.x) / 2) * s, -box.min.y * s, -((box.min.z + box.max.z) / 2) * s);
    this.baseY = this.fit.position.y;
    this.hipH = this.pos("Hips").y;

    // turn the T-pose arms down to the sides once, measured from the real bone layout
    this.down = {};
    for (const side of ["Left", "Right"]) {
      const sx = side === "Left" ? 1 : -1;
      const from = this.pos(side + "ForeArm").sub(this.pos(side + "Arm")).normalize();
      const to = _b.set(0.14 * sx, -1, 0.04).normalize();
      this.down[side] = new THREE.Quaternion().setFromUnitVectors(from, to);
    }
    this.pose({});
  }

  // bone head position in the character frame
  pos(name) {
    this.root.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(this.root.matrixWorld).invert();
    return this.b[name].getWorldPosition(new THREE.Vector3()).applyMatrix4(inv);
  }

  // rest rotation, then `q` applied about the bone's own pivot in the character frame
  turn(name, q) {
    const bone = this.b[name];
    if (!bone) return;
    bone.parent.getWorldQuaternion(_p).premultiply(_rootInv); // parent, in the character frame
    _r.copy(_p).invert().multiply(q).multiply(_p);
    bone.quaternion.copy(_r).multiply(bone.userData.rest);
  }

  // o: { phase, swing (0..1), run, air, ride }
  pose({ phase = 0, swing = 0, run = false, air = false, ride = false } = {}) {
    this.root.getWorldQuaternion(_rootInv).invert();
    const ax = (axis, a) => new THREE.Quaternion().setFromAxisAngle(axis, a);
    const both = (fn) => { fn("Left", 1); fn("Right", -1); };
    const bend = (name, a) => this.turn(name, ax(X, a));
    this.fit.position.y = this.baseY;

    if (ride) {
      this.fit.position.y = this.baseY - (this.hipH - 0.78); // hips on the seat, where the old body's were
      bend("Hips", 0);
      bend("Spine", 0.18); // lean towards the bars
      both((s, sx) => {
        this.turn(s + "UpLeg", ax(Y, 0.12 * sx).multiply(ax(X, -1.4))); // thighs forward, knees a little apart
        bend(s + "Leg", 1.45);
        this.turn(s + "Arm", ax(X, -1.05).multiply(this.down[s])); // hands forward to the bars
        bend(s + "ForeArm", -0.35);
      });
      return;
    }

    const sw = Math.sin(phase) * swing; // + : left leg forward
    const lift = air ? 0.5 : 0;
    bend("Hips", 0);
    this.turn("Spine", ax(Y, sw * 0.12).multiply(ax(X, run ? 0.12 : 0.03)));
    this.turn("Neck", ax(Y, -sw * 0.08));
    both((s, sx) => {
      const leg = sx > 0 ? sw : -sw; // + : this leg forward
      // forward swing is a negative turn about x; the knee bends most as the leg comes through
      bend(s + "UpLeg", -leg * (run ? 0.75 : 0.5) - lift * (sx > 0 ? 0.9 : 0.1));
      const through = Math.max(0, Math.sin(phase + (sx > 0 ? 0 : Math.PI) + 0.9)) * swing;
      bend(s + "Leg", through * (run ? 1.4 : 0.8) + 0.05 + lift * (sx > 0 ? 1.1 : 0.3));
      bend(s + "Foot", -through * 0.25);
      // arms swing against the legs
      this.turn(s + "Arm", ax(X, leg * (run ? 0.6 : 0.5) - lift * 0.6).multiply(this.down[s]));
      bend(s + "ForeArm", -(run ? 0.9 : 0.25) - Math.max(0, -leg) * 0.3);
    });
  }
}
