import * as THREE from "three/webgpu";
import { Q, QUALITY, FORCE_WEBGL, DEBUG, IS_MOBILE, WORLD } from "./config.js";
import { loadData } from "./world/geo.js";
import { Terrain } from "./world/terrain.js";
import { paintGround } from "./world/painter.js";
import { buildBuildings } from "./world/buildings.js";
import { buildWater, buildBridges } from "./world/water.js";
import { planHighways, buildHighways } from "./world/highways.js";
import { carveGorges, buildGorges } from "./world/gorges.js";
import { buildSky } from "./world/sky.js";
import { buildScenery } from "./world/scenery.js";
import { buildRoads } from "./world/roads.js";
import { buildVegetation } from "./world/vegetation.js";
import { buildLandmarks } from "./world/landmarks.js";
import { Collision } from "./world/collision.js";
import { Player } from "./player/player.js";
import { Input } from "./player/input.js";
import { CameraRig } from "./player/camera.js";
import { Minimap } from "./ui/minimap.js";
import { Vehicle } from "./player/vehicles.js";
import { NurField } from "./game/nur.js";
import { Missions, MISSIONS } from "./game/missions.js";
import { loadSave, writeSave } from "./game/save.js";

const $ = (s) => document.querySelector(s);
const status = (t) => ($("#load-msg").textContent = t);
const frame = () => new Promise((r) => requestAnimationFrame(() => r()));

// Spawn on Lingkungan Budi by Tasik Varsiti, looking toward Dewan Tunku Canselor (real metres)
// ?at=x,z[,lookX,lookZ] overrides it (real metres, see tools/geo-origin.mjs) for testing.
const SPAWN = { x: 560, z: 556, lookAt: [345, 224] };
const at = new URLSearchParams(location.search).get("at")?.split(",").map(Number);
if (at?.length >= 2 && at.every(Number.isFinite)) Object.assign(SPAWN, { x: at[0], z: at[1], lookAt: at.length >= 4 ? [at[2], at[3]] : [at[0], at[1] - 100] });

async function main() {
  if (!navigator.gpu && !FORCE_WEBGL) console.info("WebGPU tiada — guna WebGL2");

  const renderer = new THREE.WebGPURenderer({ antialias: true, forceWebGL: FORCE_WEBGL });
  await renderer.init();
  const backend = renderer.backend.isWebGPUBackend ? "WebGPU" : "WebGL2";
  renderer.setPixelRatio(Q.pixelRatio);
  renderer.setSize(innerWidth, innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = Q.shadows > 0;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  $("#app").prepend(renderer.domElement);

  const { campus: world, terrain: dem } = await loadData(status);

  status("Membina muka bumi…");
  await frame();
  const terrain = new Terrain(dem, Q.terrainCell);
  terrain.carveWater(world.water);
  const gorges = carveGorges(world, terrain);
  const hwPlan = planHighways(world, terrain);

  status("Melukis jalan dan padang…");
  await frame();
  const ground = paintGround(world, terrain, Q.groundTex);
  const groundTex = new THREE.CanvasTexture(ground.canvas);
  groundTex.colorSpace = THREE.SRGBColorSpace;
  groundTex.flipY = false;
  groundTex.anisotropy = renderer.getMaxAnisotropy?.() ?? 8;
  const mapPaint = paintGround(world, terrain, 1600, { buildings: true, markings: false });

  status("Membina bangunan…");
  await frame();
  const scene = new THREE.Scene();
  const env = buildSky(scene);
  const scenery = buildScenery(terrain);
  scene.add(scenery.group);
  scene.add(terrain.buildMesh(groundTex));
  const landmarks = buildLandmarks(world, terrain); // before buildings: flags its footprints
  scene.add(landmarks.group);
  scene.add(buildBuildings(world, terrain));
  scene.add(buildRoads(world, terrain, { spawn: [SPAWN.x * WORLD.scale, SPAWN.z * WORLD.scale] }));
  scene.add(buildWater(world, terrain));
  const bridges = buildBridges(world, terrain);
  if (bridges.mesh) scene.add(bridges.mesh);
  const highways = buildHighways(hwPlan, terrain);
  scene.add(highways.group);
  const ravines = buildGorges(gorges, terrain);
  scene.add(ravines.group);

  status("Menanam pokok…");
  await frame();
  const veg = buildVegetation(world, terrain, { ...mapPaint, x0: terrain.x0, z0: terrain.z0 }, landmarks.clear);
  scene.add(veg.group);
  const col = new Collision(world, terrain, bridges.decks, [...highways.walls, ...ravines.walls], [...veg.trunks, ...landmarks.colliders]);

  const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.1, Q.far);
  const save = loadSave();
  const player = new Player(save.avatar || "lelaki");
  scene.add(player.object);
  player.pos.set(SPAWN.x * WORLD.scale, 0, SPAWN.z * WORLD.scale);
  player.pos.y = col.groundAt(player.pos.x, player.pos.z);
  player.yaw = Math.atan2(SPAWN.lookAt[0] * WORLD.scale - player.pos.x, SPAWN.lookAt[1] * WORLD.scale - player.pos.z);
  const rig = new CameraRig(camera);
  rig.snap(player);

  // vehicles: the bike is summoned on demand; the UM bus waits on Lingkungan Budi near the spawn
  const bike = new Vehicle("bike");
  bike.object.visible = false;
  scene.add(bike.object);
  const bus = new Vehicle("bus");
  scene.add(bus.object);
  parkOnRoad(bus, world, col, player.pos.x + Math.sin(player.yaw) * 22, player.pos.z + Math.cos(player.yaw) * 22, player.yaw);
  let vehicle = null;

  // collectibles + missions
  const nur = new NurField(world, terrain, save.stars);
  scene.add(nur.mesh);
  const missions = new Missions(world, terrain, scene, save);
  const persist = () => writeSave({ avatar: player.avatar, stars: [...nur.collected], done: [...missions.done], bonus: save.bonus });
  if (DEBUG) window.__game = { scene, player, camera, world, terrain, bus, bike, missions, nur };

  // ---------- HUD helpers ----------
  let toastT = 0;
  const toast = (msg, secs = 2.4) => {
    $("#toast").textContent = msg;
    $("#toast").classList.add("on");
    toastT = secs;
  };
  const score = () => nur.count + save.bonus;
  const showScore = (pop = false) => {
    $("#nur").textContent = score();
    $("#nur-of").textContent = "";
    $("#nur-chip").title = `Nur: ${nur.count}/${nur.total} bintang + bonus misi ${save.bonus}`;
    if (pop) { const c = $("#nur-chip"); c.classList.remove("pop"); void c.offsetWidth; c.classList.add("pop"); }
  };
  showScore();
  const freePointer = () => document.pointerLockElement && document.exitPointerLock();

  const renderMissions = () => {
    $("#mlist").innerHTML = "";
    for (const m of MISSIONS) {
      const li = document.createElement("li");
      const active = missions.active?.m.id === m.id;
      li.className = (missions.done.has(m.id) ? "done " : "") + (active ? "active" : "");
      li.innerHTML = `<div class="mi"><b></b><small></small><small></small></div><button type="button"></button>`;
      li.querySelector("b").textContent = m.title;
      li.querySelectorAll("small")[0].textContent = m.when;
      li.querySelectorAll("small")[1].textContent = m.where;
      const btn = li.querySelector("button");
      btn.textContent = active ? "Henti" : missions.done.has(m.id) ? "Main semula" : "Mula";
      btn.addEventListener("click", () => {
        if (active) missions.stop();
        else { missions.start(m.id); toast("Misi: " + m.title); }
        $("#missions").hidden = true;
      });
      $("#mlist").append(li);
    }
  };
  const toggleMissions = () => {
    renderMissions();
    $("#missions").hidden = !$("#missions").hidden;
    if (!$("#missions").hidden) freePointer();
  };
  missions.on.toast = (m) => toast(m);
  missions.on.change = () => { if (!$("#missions").hidden) renderMissions(); };
  missions.on.complete = (m, reward) => {
    save.bonus += reward;
    persist();
    showScore(true);
    $("#mc-title").textContent = m.title;
    $("#mc-when").textContent = m.when;
    $("#mc-where").textContent = m.where;
    $("#mc-outro").textContent = m.outro;
    $("#mc-reward").textContent = reward ? `+${reward} Nur` : "Misi diulang — tiada bonus tambahan";
    $("#mcard").hidden = false;
    freePointer();
  };
  $("#mc-ok").addEventListener("click", () => ($("#mcard").hidden = true));

  // ---------- F: ride / drive / get off ----------
  const interact = () => {
    if (vehicle) {
      vehicle.dismount(scene, col);
      vehicle = null;
      rig.setMode("walk");
      return;
    }
    if (bus.distanceTo(player.pos) < 2.5) {
      bus.mount(player);
      vehicle = bus;
      rig.setMode("bus", bus.spec.camDist);
      toast("Pandu bas UM · F untuk turun");
      return;
    }
    bike.summon(player, col);
    bike.mount(player);
    vehicle = bike;
    rig.setMode("bike", bike.spec.camDist);
  };

  const input = new Input(renderer.domElement, $("#touch"));
  const minimap = new Minimap($("#minimap"), $("#fullmap"), mapPaint.canvas, mapPaint.pxPerMetre, terrain);
  input.onKey = (code) => {
    if (code === "KeyM") minimap.toggleFull(player);
    if (code === "KeyH") $("#help").hidden = !$("#help").hidden;
    if (code === "KeyJ") toggleMissions();
    if ((code === "KeyF" || code === "KeyE") && $("#loading").hidden) interact();
  };
  $("#btn-map").addEventListener("click", () => minimap.toggleFull(player));
  $("#fullmap").addEventListener("click", () => minimap.toggleFull(player));
  $("#btn-help").addEventListener("click", () => ($("#help").hidden = !$("#help").hidden));
  $("#btn-missions").addEventListener("click", toggleMissions);
  if (IS_MOBILE) document.body.classList.add("touch");

  // avatar picker on the start screen
  const pick = (av) => {
    player.setAvatar(av);
    document.querySelectorAll(".av").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.av === player.avatar)));
  };
  document.querySelectorAll(".av").forEach((b) => b.addEventListener("click", () => pick(b.dataset.av)));
  pick(player.avatar);

  addEventListener("resize", () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
  });

  // compile shaders before revealing
  status("Menyediakan grafik…");
  player.update(0, input, rig.yaw, col);
  rig.update(0.016, input, player, col);
  env.follow(player.pos, camera.position);
  await renderer.compileAsync(scene, camera);

  $("#backend").textContent = `${backend} · ${QUALITY === "low" ? "Rendah" : "Tinggi"}`;
  $("#loading").classList.add("ready");
  status("Pilih watak, kemudian mula!");
  await new Promise((res) => $("#start").addEventListener("click", res, { once: true }));
  $("#loading").hidden = true;
  persist();
  if (!IS_MOBILE) renderer.domElement.requestPointerLock?.()?.catch?.(() => {});
  toast(IS_MOBILE ? "MOTOR untuk tunggang · Misi di bawah peta" : "F – motosikal · J – misi · H – kawalan", 5);

  let last = performance.now(), fpsT = 0, fpsN = 0, placeT = 0;
  const fpsEl = $("#fps"), placeEl = $("#place"), warnEl = $("#warn"), objEl = $("#objective"), promptEl = $("#prompt"), speedo = $("#speedo"), kmh = $("#kmh");
  renderer.setAnimationLoop(() => {
    const now = performance.now();
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;

    if (vehicle) {
      vehicle.update(dt, input, col);
      input.consumeJump(); // Space brakes while riding
    } else player.update(dt, input, rig.yaw, col);
    rig.update(dt, input, player, col);
    env.follow(player.pos, camera.position);
    scenery.update(dt);

    const got = nur.update(dt, player.pos);
    if (got.length) {
      persist();
      showScore(true);
      toast(`✦ +1 Nur (${nur.count}/${nur.total})`, 1.4);
    }
    missions.update(dt, player.pos, nur.count);
    minimap.draw(player, rig.yaw, missions.targetsForMap());
    renderer.render(scene, camera);

    if (toastT > 0 && (toastT -= dt) <= 0) $("#toast").classList.remove("on");
    fpsN++; fpsT += dt;
    if (fpsT > 0.5) {
      fpsEl.textContent = Math.round(fpsN / fpsT) + " FPS";
      fpsN = 0; fpsT = 0;
    }
    placeT -= dt;
    if (placeT < 0) {
      placeT = 0.2;
      const name = col.placeName(player.pos.x, player.pos.z);
      placeEl.textContent = name || "Kampus Universiti Malaya";
      warnEl.hidden = !player.outside;
      objEl.textContent = missions.objective(player.pos, nur.count) || "Terokai kampus · J untuk misi";
      const nearBus = !vehicle && bus.distanceTo(player.pos) < 2.5;
      promptEl.hidden = !(vehicle || nearBus);
      promptEl.innerHTML = vehicle ? `<kbd>F</kbd>Turun` : `<kbd>F</kbd>Pandu bas UM`;
      speedo.hidden = !vehicle;
      if (vehicle) kmh.textContent = vehicle.kmh();
      if (DEBUG) fpsEl.title = `x ${(player.pos.x / WORLD.scale).toFixed(0)} z ${(player.pos.z / WORLD.scale).toFixed(0)}`;
    }
  });
}

// Park a vehicle in the left lane of the road closest to (x, z), facing roughly `yaw`
function parkOnRoad(v, world, col, x, z, yaw) {
  let best = null;
  for (const r of world.roads) {
    if (r.elevated || r.b || r.w < 5.5 || /^(motorway|trunk)/.test(r.k)) continue;
    for (let i = 1; i < r.p.length; i++) {
      const [ax, az] = r.p[i - 1], [bx, bz] = r.p[i], ex = bx - ax, ez = bz - az, l2 = ex * ex + ez * ez;
      if (l2 < 64) continue;
      const t = Math.max(0.2, Math.min(0.8, ((x - ax) * ex + (z - az) * ez) / l2));
      const px = ax + ex * t, pz = az + ez * t, d = Math.hypot(px - x, pz - z);
      if (!best || d < best.d) best = { d, px, pz, ex, ez, w: r.w };
    }
  }
  if (!best) return v.placeAt(x, z, yaw, col);
  let h = Math.atan2(best.ex, best.ez);
  if (Math.cos(h - yaw) < 0) h += Math.PI; // face the same general way as the player
  const lx = Math.cos(h), lz = -Math.sin(h); // left of heading
  v.placeAt(best.px + lx * best.w * 0.25, best.pz + lz * best.w * 0.25, h, col);
}

main().catch((e) => {
  console.error(e);
  status("Maaf, permainan gagal dimuatkan: " + e.message);
  $("#loading").classList.add("error");
});
