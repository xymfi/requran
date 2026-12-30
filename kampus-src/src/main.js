import * as THREE from "three/webgpu";
import { Q, QUALITY, FORCE_WEBGL, DEBUG, IS_MOBILE, WORLD } from "./config.js";
import { loadData, pointInRing, closestOnRing, centroid, obb } from "./world/geo.js";
import { Terrain } from "./world/terrain.js";
import { paintGround } from "./world/painter.js";
import { buildBuildings, BAKED_AO } from "./world/buildings.js";
import { buildSigns } from "./world/signs.js";
import { DETAIL } from "./world/facades.js";
import { buildWater, buildBridges } from "./world/water.js";
import { WATER_SKY } from "./world/waterMaterial.js";
import { planHighways, buildHighways } from "./world/highways.js";
import { carveGorges, buildGorges } from "./world/gorges.js";
import { buildSky } from "./world/sky.js";
import { DayNight, fmtTime } from "./world/daynight.js";
import { buildScenery } from "./world/scenery.js";
import { buildRoads } from "./world/roads.js";
import { buildLamps } from "./world/lamps.js";
import { buildStreet } from "./world/street.js";
import { buildParking } from "./world/parking.js";
import { buildBikes } from "./world/bikes.js";
import { useRoadSurface } from "./world/roadgrid.js";
import { buildSkyline } from "./world/skyline.js";
import { buildBanks } from "./world/banks.js";
import { buildVegetation } from "./world/vegetation.js";
import { buildLandmarks } from "./world/landmarks.js";
import { loadSurfaces } from "./world/surfaces.js";
import { groundMaterial } from "./world/ground.js";
import { useSkyEnvironment } from "./world/skyenv.js";
import { Collision } from "./world/collision.js";
import { Graph } from "./world/roadgraph.js";
import { Player } from "./player/player.js";
import { loadAvatarModels } from "./player/rigged.js";
import { Input } from "./player/input.js";
import { CameraRig } from "./player/camera.js";
import { Minimap } from "./ui/minimap.js";
import { Bubbles } from "./ui/bubbles.js";
import { Vehicle } from "./player/vehicles.js";
import { makeBezza, BEZZA, loadBezza, rollBezza, bezzaWarmup, bezzaSky } from "./player/bezza.js";
import { NurField } from "./game/nur.js";
import { Missions, MISSIONS } from "./game/missions.js";
import { planBusLine } from "./game/busplan.js";
import { BusLine } from "./game/buses.js";
import { Traffic } from "./game/traffic.js";
import { useGrade } from "./world/grade.js";
import { Crowd } from "./game/crowd.js";
import { Sound } from "./audio/sound.js";
import { loadSave, writeSave } from "./game/save.js";
import { Khowatir, openSpot } from "./game/khowatir.js";
import { Carta } from "./game/carta.js";
import { PerfGuard } from "./game/perfguard.js";
import { Bench, BENCH, BENCH_HOUR } from "./game/bench.js";

const $ = (s) => document.querySelector(s);
const status = (t) => ($("#load-msg").textContent = t);
const frame = () => new Promise((r) => requestAnimationFrame(() => r()));

// Spawn on Lingkungan Budi by Tasik Varsiti, looking toward Dewan Tunku Canselor (real metres)
// ?at=x,z[,lookX,lookZ] overrides it (real metres, see tools/geo-origin.mjs) for testing.
const SPAWN = { x: 560, z: 556, lookAt: [345, 224] };
// ?trailer plays the scripted cinematic trailer (src/trailer/); ?trailer=capture waits for
// tools/trailer/capture.mjs to step it frame by frame
const TRAILER = new URLSearchParams(location.search).get("trailer");
const at = new URLSearchParams(location.search).get("at")?.split(",").map(Number);
if (at?.length >= 2 && at.every(Number.isFinite)) Object.assign(SPAWN, { x: at[0], z: at[1], lookAt: at.length >= 4 ? [at[2], at[3]] : [at[0], at[1] - 100] });

async function main() {
  if (TRAILER !== null || BENCH) Math.random = seeded(20261218); // the same crowd and traffic on every take
  if (!navigator.gpu && !FORCE_WEBGL) console.info("WebGPU tiada — guna WebGL2");

  const renderer = new THREE.WebGPURenderer({ antialias: true, forceWebGL: FORCE_WEBGL, trackTimestamp: BENCH }); // GPU timing for ?bench
  await renderer.init();
  const backend = renderer.backend.isWebGPUBackend ? "WebGPU" : "WebGL2";
  renderer.setPixelRatio(Q.pixelRatio);
  renderer.setSize(innerWidth, innerHeight);
  useGrade(renderer); // tone mapping + colour grade
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = Q.shadows > 0;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  $("#app").prepend(renderer.domElement);

  const bezzaReady = loadBezza(); // ~215 KB, downloads alongside the map data
  const surfaces = loadSurfaces(renderer); // CC0 surface textures (KTX2), optional
  const { campus: world, terrain: dem } = await loadData(status);

  status("Membina muka bumi…");
  await frame();
  const terrain = new Terrain(dem, Q.terrainCell);
  const nearLake = (p) => world.water.some((w) => p.p.some(([x, z]) => pointInRing(x, z, w.p) || closestOnRing(x, z, w.p)[2] < 15));
  terrain.gradeRoads([...world.roads, ...world.paths.filter(nearLake)].filter((r) => !r.b && !r.u));
  terrain.carveWater(world.water);
  const gorges = carveGorges(world, terrain);
  const hwPlan = planHighways(world, terrain);

  status("Melukis jalan dan padang…");
  await frame();
  const ground = paintGround(world, terrain, Q.groundTex, { ao: BAKED_AO });
  const groundTex = new THREE.CanvasTexture(ground.canvas);
  groundTex.colorSpace = THREE.SRGBColorSpace;
  groundTex.flipY = false;
  groundTex.anisotropy = renderer.getMaxAnisotropy?.() ?? 8;
  const mapPaint = paintGround(world, terrain, 1600, { buildings: true, markings: false });

  status("Membina bangunan…");
  await frame();
  const scene = new THREE.Scene();
  const env = buildSky(scene);
  bezzaSky(env.U);
  useSkyEnvironment(scene, env.U); // sky reflections on every standard material
  const scenery = buildScenery(terrain);
  scene.add(scenery.group);
  const skyline = buildSkyline(env.U, terrain.heightAt(970, 0) - 25);
  if (skyline) scene.add(skyline);
  await surfaces;
  scene.add(terrain.buildMesh(groundTex, groundMaterial(groundTex)));
  const landmarks = buildLandmarks(world, terrain); // before buildings: flags its footprints
  scene.add(landmarks.group);
  const bldg = buildBuildings(world, terrain);
  scene.add(bldg);
  if (DEBUG) console.info("buildings", bldg.userData.stats);
  scene.add(buildRoads(world, terrain, { spawn: [SPAWN.x * WORLD.scale, SPAWN.z * WORLD.scale] }));
  scene.add(buildWater(world, terrain));
  const bridges = buildBridges(world, terrain);
  if (bridges.mesh) scene.add(bridges.mesh);
  const highways = buildHighways(hwPlan, terrain, world);
  scene.add(highways.group);
  const ravines = buildGorges(gorges, terrain);
  scene.add(ravines.group);

  status("Menanam pokok…");
  await frame();
  // no plants where the player starts or at the bus stops
  const open = [SPAWN, ...world.pois.filter((p) => p.k === "bus_stop").map((p) => ({ x: p.p[0] / WORLD.scale, z: p.p[1] / WORLD.scale }))]
    .map((o) => (x, z) => Math.hypot(x - o.x * WORLD.scale, z - o.z * WORLD.scale) < 5);
  const veg = buildVegetation(world, terrain, { ...mapPaint, x0: terrain.x0, z0: terrain.z0 }, [...landmarks.clear, ...open], groundTex);
  scene.add(veg.group);
  if (DEBUG) console.info("plants", JSON.stringify(veg.stats));
  const banks = buildBanks(world, terrain);
  scene.add(banks);
  if (DEBUG) console.info("banks", banks.userData.stats);
  const col = new Collision(world, terrain, bridges.decks, [...highways.walls, ...ravines.walls], [...veg.trunks, ...landmarks.colliders, ...bldg.userData.colliders]);
  const signs = buildSigns(world, terrain, bldg.userData.roads, col);
  if (signs) scene.add(signs);

  // ---------- life: lamps, the bus line, traffic, students, day and night ----------
  status("Menghidupkan kampus…");
  await frame();
  const lamps = buildLamps(world, terrain, col);
  scene.add(lamps.group);
  for (const l of lamps.lamps) col.addCircle({ x: l.x, z: l.z, r: 0.14 });
  if (DETAIL) {
    const barriers = await fetch(import.meta.env.BASE_URL + "data/barriers.json").then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const street = buildStreet(world, terrain, col, bldg.userData.roads, lamps.lamps, barriers?.barriers || []);
    scene.add(street);
    if (DEBUG) console.info("street", street.userData.stats);
  }
  useRoadSurface(world, terrain);
  const parking = buildParking(world, terrain, col);
  scene.add(parking);
  if (DEBUG) console.info("parking", parking.userData.stats);
  const bikeRows = buildBikes(world, terrain, col, parking.userData.bikeBays, open);
  scene.add(bikeRows);
  for (const s of bikeRows.userData.spots) veg.clearAt(...s);
  if (DEBUG) console.info("bikes", bikeRows.userData.stats);
  const roadGraph = new Graph(world.roads.filter((r) => !r.elevated && !r.u && !/^(motorway|trunk)/.test(r.k)));
  const inCampus = (x, z) => world.boundary.some((r) => pointInRing(x, z, r));
  const plan = planBusLine(roadGraph, world.pois.filter((p) => p.k === "bus_stop" && inCampus(p.p[0], p.p[1])));
  const busLine = plan ? new BusLine(roadGraph, plan, terrain, col, scene) : null;
  const traffic = new Traffic(roadGraph, world, col, scene);
  await bezzaReady;
  const trafficBezza = makeBezza();
  scene.add(trafficBezza);
  traffic.addSpecial(trafficBezza, BEZZA.len, (d) => rollBezza(trafficBezza, d));
  const crowd = new Crowd(world, col, scene, busLine);
  if (QUALITY === "low") crowd.lamp = (x, z) => (dn.night > 0.05 && lamps.lightAt ? lamps.lightAt(x, z) : 0); // high has real lamp lights
  const dn = new DayNight(env, { clouds: scenery.cloudMat, renderer });
  const sound = new Sound();

  status("Memuatkan watak…");
  await loadAvatarModels();
  const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.1, Q.far);
  const save = TRAILER !== null || BENCH ? { avatar: "lelaki", stars: [], done: [], bonus: 0, mute: true, cards: [], shared: [], tut: true, name: "" } : loadSave();
  sound.muted = save.mute;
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
  // the silver Bezza VQC 3375, parked at the Faculty of Engineering for the player to drive
  const car = new Vehicle("car");
  scene.add(car.object);
  parkAtFaculty(car, world, col);
  let vehicle = null; // what the player drives
  let ride = null; // the line bus the player rides as a passenger

  // collectibles + missions
  const nur = new NurField(world, terrain, save.stars);
  scene.add(nur.mesh);
  const missions = new Missions(world, terrain, scene, save);
  missions.env = { hour: () => dn.timeOfDay, stops: busLine?.stops || [] };
  const khowatir = new Khowatir({ world, col, missions, terrain, scene, save, avatar: () => player.avatar });
  const carta = new Carta({
    at: openSpot(world, col, terrain, missions.resolve({ building: "Dewan Tunku Canselor" }), 2.6),
    terrain, scene, score: () => score(), name: save.name,
  });
  for (const h of khowatir.halaqah) veg.clearAt(h.x, h.z, 4);
  veg.clearAt(carta.x, carta.z, 4);
  Object.assign(missions.env, { avatar: () => player.avatar, checkpoint: carta, cards: () => khowatir.cards.size, cardTargets: (p) => khowatir.targets(p), mats: khowatir.halaqah });
  // floodlights on the prayer halls so they read at Maghrib and Isyak (high tier; low relies on the glowing glass)
  const flood = [];
  if (QUALITY !== "low")
    for (const n of ["Masjid Ar-Rahman", "Surau API"]) {
      const t = missions.resolve({ building: n });
      if (!t) continue;
      const L = new THREE.PointLight(0xffd6a0, 0, 45, 1.4);
      L.position.set(t[0], terrain.heightAt(t[0], t[1]) + 10, t[1]);
      scene.add(L);
      flood.push(L);
    }
  const persist = () => TRAILER === null && writeSave({ avatar: player.avatar, stars: [...nur.collected], done: [...missions.done], bonus: save.bonus, mute: sound.muted, cards: [...khowatir.cards], shared: [...khowatir.shared], tut: save.tut, name: save.name });
  if (DEBUG) window.__game = { veg, parking, bikeRows, carta, khowatir, scene, player, camera, rig, world, terrain, bus, bike, car, missions, nur, busLine, traffic, crowd, dn, col, roadGraph, lamps, sound, get ride() { return ride; } };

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
  const bubbles = new Bubbles($("#bubbles"));
  khowatir.on.toast = (m) => toast(m, 3.5);
  khowatir.on.change = () => { persist(); sound.nur(); };
  khowatir.on.open = () => freePointer();
  carta.on.open = () => freePointer();
  carta.on.name = (n) => { save.name = n; persist(); };
  carta.on.sign = () => missions.signed(); // before the score is read, so a mission's reward counts
  khowatir.on.reward = (n) => {
    save.bonus += n;
    persist();
    if (n) { showScore(true); sound.jingle(); }
    missions.shared();
  };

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
        sound.click();
        if (active) missions.stop();
        else { missions.start(m.id); toast("Misi: " + m.title); }
        $("#missions").hidden = true;
      });
      $("#mlist").append(li);
    }
    $("#kw-count").textContent = `Jejak Khowatir: ${khowatir.cards.size}/20 kad dikumpul · ${khowatir.shared.size}/20 dikongsi. Kongsi di halaqah (Taman Tasik, Padang C, Masjid Ar-Rahman, Surau API, Surau KK5, KK12).`;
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
    sound.jingle();
    $("#mc-title").textContent = m.title;
    $("#mc-when").textContent = m.when;
    $("#mc-where").textContent = m.where;
    $("#mc-outro").textContent = m.outro;
    $("#mc-reward").textContent = reward ? `+${reward} Nur` : "Misi diulang — tiada bonus tambahan";
    $("#mc-link").hidden = !m.link;
    if (m.link) $("#mc-link").href = m.link;
    $("#mcard").hidden = false;
    freePointer();
  };
  $("#mc-ok").addEventListener("click", () => ($("#mcard").hidden = true));

  // ---------- the living world talks back ----------
  const stopName = (s) => s?.name || "hentian";
  const upcoming = (b) => busLine.stops[b.state === "dwell" ? (b.next + 1) % busLine.stops.length : b.next];
  dn.on.prayer = (p) => { toast(`🕌 Masuk waktu ${p.n}`, 4); sound.bell(); };
  traffic.on.horn = (x, z) => sound.horn(x, z);
  const basePhrase = crowd.phrase;
  crowd.phrase = (p) => {
    const pr = dn.currentPrayer(), since = (dn.timeOfDay - pr.t + 24) % 24;
    if (since < 0.6 && Math.random() < 0.6) return `Dah masuk waktu ${pr.n}. Jom solat!`;
    if (dn.night > 0.6 && Math.random() < 0.3) return "Selamat malam! Jangan tidur lewat sangat.";
    return basePhrase(p);
  };
  crowd.on.say = (p, text) => { bubbles.show(() => [p.x, p.y + 2.15, p.z], text); sound.blip(p.x, p.z); };
  crowd.on.greet = (p) => missions.greeted(p.uid);
  let ikhtilatTip = false;
  crowd.on.modest = () => {
    if (ikhtilatTip) return;
    ikhtilatTip = true;
    toast("Jaga ikhtilat: tundukkan pandangan & jaga batas (An-Nur 24:30–31)", 4.5);
  };
  if (busLine) {
    busLine.on.arrive = (b, stop) => {
      crowd.busArrived(b, stop);
      sound.busStop(b.x, b.z, true);
      if (ride === b) toast(`Hentian ${stopName(stop)} · F untuk turun`, 3);
    };
    busLine.on.depart = (b) => { if (ride === b) toast(`Seterusnya: ${stopName(busLine.stops[b.next])}`, 3); };
  }

  // ---------- F: ride / drive / board / get off ----------
  const board = (b) => {
    ride = b;
    player.object.visible = false;
    player.vel.set(0, 0, 0);
    rig.setMode("bus", 15);
    sound.busStop(b.x, b.z, false);
    toast(`Naik bas UM · seterusnya: ${stopName(upcoming(b))}`, 3);
    missions.boarded();
  };
  const alight = () => {
    const b = ride, stop = busLine.stops[b.next];
    ride = null;
    const [dx, dz] = busLine.door(b);
    const p = { x: dx + Math.cos(b.yaw) * 0.6, z: dz - Math.sin(b.yaw) * 0.6 };
    col.resolve(p, 0.35, b.y);
    player.pos.set(p.x, col.groundAt(p.x, p.z, b.y + 1), p.z);
    player.yaw = b.yaw + Math.PI / 2;
    player.object.visible = true;
    rig.setMode("walk");
    toast(`Turun di ${stopName(stop)}`);
    missions.alighted(stop);
  };
  const interact = () => {
    if (ride) {
      if (ride.state === "dwell") alight();
      else toast("Tunggu bas berhenti di hentian");
      return;
    }
    if (vehicle) {
      vehicle.dismount(scene, col);
      vehicle = null;
      rig.setMode("walk");
      return;
    }
    if (carta.near(player.pos)) return carta.open();
    const mat = khowatir.near(player.pos);
    if (mat) return khowatir.open(mat);
    const nb = busLine?.boardable(player.pos.x, player.pos.z);
    if (nb) return board(nb);
    if (bus.distanceTo(player.pos) < 2.5) {
      bus.mount(player);
      vehicle = bus;
      rig.setMode("bus", bus.spec.camDist);
      toast("Pandu bas UM · F untuk turun");
      return;
    }
    if (car && car.distanceTo(player.pos) < 2.2) {
      car.mount(player);
      vehicle = car;
      rig.setMode("car", car.spec.camDist);
      toast(`Pandu Bezza ${BEZZA.plate} · F untuk turun`);
      return;
    }
    bike.summon(player, col);
    bike.mount(player);
    vehicle = bike;
    rig.setMode("bike", bike.spec.camDist);
  };

  const input = new Input(renderer.domElement, $("#touch"));
  const minimap = new Minimap($("#minimap"), $("#fullmap"), mapPaint.canvas, mapPaint.pxPerMetre, terrain);
  if (plan) minimap.paintBusLine(busLine);
  minimap.halaqah = khowatir.halaqah;
  minimap.checkpoint = Object.assign(carta, { letter: "C", color: "#7b4fd6" });
  minimap.cards = () => khowatir.targets(player.pos, Infinity);
  minimap.goals = () => missions.targetsForMap(player.pos);
  const busMarkers = () => (busLine ? busLine.buses.map((b) => ({ x: b.x, z: b.z })) : []);
  const toggleSound = () => {
    sound.setMuted(!sound.muted);
    $("#btn-sound").textContent = sound.muted ? "Senyap (B)" : "Bunyi (B)";
    persist();
  };
  $("#btn-sound").textContent = sound.muted ? "Senyap (B)" : "Bunyi (B)";
  input.onKey = (code) => {
    if (code === "KeyM") minimap.toggleFull(player, busMarkers());
    if (code === "KeyH") $("#help").hidden = !$("#help").hidden;
    if (code === "KeyJ") toggleMissions();
    if (code === "KeyB") toggleSound();
    if (code === "KeyT" && $("#loading").hidden) { dn.skip(1); toast(`⏩ ${fmtTime(dn.hour)}`, 1.4); }
    if ((code === "KeyF" || code === "KeyE") && $("#loading").hidden) interact();
  };
  $("#btn-map").addEventListener("click", () => minimap.toggleFull(player, busMarkers()));
  $("#fullmap").addEventListener("click", () => minimap.toggleFull(player));
  $("#btn-help").addEventListener("click", () => ($("#help").hidden = !$("#help").hidden));

  // short written tutorial at the start (can be skipped; H → "Tunjuk tutorial" shows it again)
  const tutPages = [...document.querySelectorAll(".tut-page")];
  let tutI = 0;
  const tutShow = (i) => {
    tutI = i;
    tutPages.forEach((p, k) => (p.hidden = k !== i));
    $("#tut-n").textContent = `${i + 1}/${tutPages.length}`;
    $("#tut-next").textContent = i === tutPages.length - 1 ? "Jom main!" : "Seterusnya";
  };
  const tutOpen = () => { freePointer(); $("#help").hidden = true; tutShow(0); $("#tut").hidden = false; };
  const tutClose = () => { $("#tut").hidden = true; save.tut = true; persist(); };
  $("#tut-skip").addEventListener("click", tutClose);
  $("#tut-next").addEventListener("click", () => (tutI < tutPages.length - 1 ? tutShow(tutI + 1) : tutClose()));
  $("#btn-tut").addEventListener("click", tutOpen);
  $("#btn-missions").addEventListener("click", toggleMissions);
  $("#btn-sound").addEventListener("click", toggleSound);
  $("#btn-time")?.addEventListener("click", () => { dn.skip(1); toast(`⏩ ${fmtTime(dn.hour)}`, 1.4); });
  if (IS_MOBILE) document.body.classList.add("touch");

  // avatar picker on the start screen
  const pick = (av) => {
    player.setAvatar(av);
    khowatir.seatFriends();
    document.querySelectorAll(".av").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.av === player.avatar)));
  };
  document.querySelectorAll(".av").forEach((b) => b.addEventListener("click", () => pick(b.dataset.av)));
  pick(player.avatar);

  addEventListener("resize", () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
  });

  // ---------- per-frame obstacle list: everything that moves or is parked ----------
  const obstacles = [];
  const circlesOf = (v, kind, speed) => {
    const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw);
    for (const [o, r] of v.spec.circles) obstacles.push({ x: v.pos.x + fx * o, y: v.pos.y, z: v.pos.z + fz * o, r, fx, fz, speed, kind });
  };
  const gatherObstacles = () => {
    obstacles.length = 0;
    traffic.obstacles(obstacles);
    busLine?.obstacles(obstacles);
    crowd.obstacles(obstacles);
    if (vehicle) circlesOf(vehicle, "player", Math.abs(vehicle.speed));
    else if (!ride) obstacles.push({ x: player.pos.x, y: player.pos.y, z: player.pos.z, r: 0.45, speed: player.speed, kind: "player" });
    if (vehicle !== bus) circlesOf(bus, "parked", 0);
    if (vehicle !== bike && bike.object.visible) circlesOf(bike, "parked", 0);
    if (car && vehicle !== car) circlesOf(car, "parked", 0);
    // what the player (or the player's vehicle) can bump into
    col.dynamic.length = 0;
    for (const o of obstacles) if (o.kind === "car" || o.kind === "bus" || o.kind === "parked") col.dynamic.push(o);
    if (!vehicle && !ride) crowd.colliders(col.dynamic, player.pos);
  };

  // compile shaders before revealing
  status("Menyediakan grafik…");
  player.update(0, input, rig.yaw, col);
  rig.update(0.016, input, player, col);
  env.follow(player.pos, camera.position);
  gatherObstacles();
  traffic.update(0.016, player.pos, camera, obstacles);
  crowd.update(0.016, { focus: player.pos, cam: camera, onFoot: true, rider: null, female: player.avatar === "perempuan" });
  await renderer.compileAsync(scene, camera);
  // the detailed Bezza is usually off screen here: compile it now, not when it first drives by
  const warm = bezzaWarmup();
  if (warm) {
    // in front of the camera, and one real frame (behind the loading screen) so the shadow
    // pass builds its version of the material too
    warm.position.copy(camera.position).addScaledVector(camera.getWorldDirection(new THREE.Vector3()), 6);
    scene.add(warm);
    await renderer.compileAsync(warm, camera, scene);
    renderer.render(scene, camera);
    scene.remove(warm);
  }

  if (TRAILER !== null) {
    const { Trailer } = await import("./trailer/director.js");
    const trailer = new Trailer({ renderer, scene, camera, player, bike, bus, busLine, traffic, crowd, dn, env, col, terrain, world, roadGraph, missions, khowatir, carta, nur, landmarks });
    $("#loading").hidden = true;
    document.body.classList.add("trailer");
    const simulate = (dt) => {
      dt = trailer.update(dt); // time of day, subjects and the camera; returns the world dt (slow motion)
      WATER_SKY.value.copy(env.U.horizon.value).lerp(env.U.zenith.value, 0.3);
      gatherObstacles();
      const focus = trailer.focus;
      traffic.update(dt, focus, camera, obstacles);
      busLine?.update(dt, obstacles);
      crowd.update(dt, { focus, cam: camera, onFoot: false, rider: null, female: false });
      env.follow(focus, camera.position);
      scenery.update(dt);
      parking.userData.update?.(camera.position);
      bikeRows.userData.update(camera.position);
      veg.update(camera);
      lamps.update(dt, focus, dn.night);
      for (const L of flood) { L.visible = dn.night > 0.03; L.intensity = dn.night * 150; }
      for (const v of [bike, bus, car, ...(busLine?.buses.map((b) => b.v) || [])]) v?.setNight(dn.night);
      nur.update(dt, far);
      khowatir.update(dt, far, dn.night);
      carta.update();
      trailer.overlay();
      renderer.render(scene, camera);
    };
    const far = new THREE.Vector3(1e9, 0, 1e9);
    if (TRAILER === "capture") {
      // the capture script drives a virtual clock: step(dt) simulates and renders one frame
      window.__trailer = {
        duration: trailer.duration, fps: trailer.fps,
        seek: (t) => trailer.seek(t),
        step: (dt) => { trailer.clock(dt); simulate(dt); return new Promise((r) => requestAnimationFrame(() => r())); },
      };
    } else {
      let last = performance.now();
      renderer.setAnimationLoop(() => {
        const now = performance.now(), dt = Math.min(0.05, (now - last) / 1000);
        last = now;
        simulate(dt);
      });
    }
    return;
  }

  const tier = `${backend} · ${QUALITY === "low" ? "Rendah" : "Tinggi"}`;
  const tierLabel = (level) => (level ? `${tier}\nauto −${level}` : tier); // #backend keeps the line break
  const perf = new PerfGuard({
    renderer, camera, env,
    onChange: (level) => {
      $("#backend").textContent = tierLabel(level);
      toast("Grafik dikurangkan supaya lebih lancar", 2.5);
    },
  });
  $("#backend").textContent = tierLabel(perf.level);
  $("#loading").classList.add("ready");
  status("Pilih watak, kemudian mula!");
  if (!BENCH) await new Promise((res) => $("#start").addEventListener("click", res, { once: true }));
  sound.start();
  $("#loading").hidden = true;
  persist();
  if (!save.tut) tutOpen();
  else if (!IS_MOBILE) renderer.domElement.requestPointerLock?.()?.catch?.(() => {});
  toast(IS_MOBILE ? "MOTOR untuk tunggang · Misi di bawah peta" : "F – motosikal · J – misi · T – cepatkan masa · H – kawalan", 5);

  let last = performance.now(), fpsT = 0, fpsN = 0, placeT = 0, waterT = 0, water = 0, stepN = 0;
  const fpsEl = $("#fps"), placeEl = $("#place"), warnEl = $("#warn"), objEl = $("#objective"), promptEl = $("#prompt"), speedo = $("#speedo"), kmh = $("#kmh");
  const clockT = $("#clock-t"), clockP = $("#clock-p"), rideBtn = $(".b-ride");
  const far = new THREE.Vector3(1e9, 0, 1e9);
  // ?bench: fixed spots, fixed hour, no automatic step-down (src/game/bench.js, tools/bench.mjs)
  const bench = BENCH ? new Bench({ player, rig, col, renderer }) : null;
  if (bench) { dn.hour = BENCH_HOUR; dn.apply(); }
  renderer.setAnimationLoop(() => {
    const now = performance.now(), raw = (now - last) / 1000;
    if (!bench) perf.update(raw);
    const dt = Math.min(0.05, raw);
    last = now;

    if (!bench) dn.update(dt);
    WATER_SKY.value.copy(env.U.horizon.value).lerp(env.U.zenith.value, 0.3);
    gatherObstacles();

    if (ride) {
      player.pos.set(ride.x, ride.y, ride.z);
      player.yaw = ride.yaw;
      player.speed = ride.speed;
      input.consumeJump();
    } else if (vehicle) {
      vehicle.update(dt, input, col);
      input.consumeJump(); // Space is the handbrake (drift) while riding
    } else player.update(dt, input, rig.yaw, col);
    const rider = vehicle ? { x: vehicle.pos.x, z: vehicle.pos.z, fx: Math.sin(vehicle.yaw), fz: Math.cos(vehicle.yaw), speed: Math.abs(vehicle.speed) } : null;
    traffic.update(dt, player.pos, camera, obstacles);
    busLine?.update(dt, obstacles);
    crowd.update(dt, { focus: player.pos, cam: camera, onFoot: !vehicle && !ride, rider, female: player.avatar === "perempuan" });
    rig.update(dt, input, player, col);
    env.follow(player.pos, camera.position);
    scenery.update(dt);
    parking.userData.update?.(camera.position);
    bikeRows.userData.update(camera.position);
    veg.update(camera);
    lamps.update(dt, player.pos, dn.night);
    for (const L of flood) { L.visible = dn.night > 0.03; L.intensity = dn.night * 150; }
    for (const v of [bike, bus, car, ...(busLine?.buses.map((b) => b.v) || [])]) v?.setNight(dn.night);
    bubbles.update(dt, camera);

    const got = nur.update(dt, ride ? far : player.pos);
    if (got.length) {
      persist();
      showScore(true);
      sound.nur();
      toast(`✦ +1 Nur (${nur.count}/${nur.total})`, 1.4);
    }
    missions.update(dt, player.pos, nur.count);
    if (!ride) khowatir.update(dt, player.pos, dn.night);
    carta.update();
    const marks = missions.active ? missions.targetsForMap(player.pos) : khowatir.targets(player.pos);
    minimap.draw(player, rig.yaw, marks, busMarkers());

    // sound
    if ((waterT -= dt) <= 0) {
      waterT = 0.5;
      let d = Infinity;
      for (const w of world.water) if (Math.abs(w.p[0][0] - player.pos.x) < 600) d = Math.min(d, closestOnRing(player.pos.x, player.pos.z, w.p)[2]);
      water = Math.max(0, Math.min(1, 1 - d / 45));
    }
    if (!vehicle && !ride && player.onGround && player.speed > 0.6) {
      const n = Math.floor(player.walkPhase / Math.PI);
      if (n !== stepN) { stepN = n; sound.step(player.speed > 5); }
    }
    const fwd = camera.getWorldDirection(_v), fl = Math.hypot(fwd.x, fwd.z) || 1;
    const voices = [
      ...traffic.nearest(player.pos.x, player.pos.z, 3).map(({ c, d }) => ({ x: c.x, z: c.z, speed: c.speed, d })),
      ...(busLine?.buses.filter((b) => b !== ride).map((b) => ({ x: b.x, z: b.z, speed: b.speed, bus: true, d: Math.hypot(b.x - player.pos.x, b.z - player.pos.z) })) || []),
    ].sort((a, b) => a.d - b.d);
    sound.update(dt, {
      listener: { x: camera.position.x, z: camera.position.z, rx: -fwd.z / fl, rz: fwd.x / fl },
      day: 1 - dn.night, night: dn.night, water,
      speed: ride ? ride.speed : vehicle ? Math.abs(vehicle.speed) : player.speed,
      vehicle: ride ? null : vehicle?.kind || null,
      throttle: vehicle ? Math.max(0, input.move().y) : 0,
      cars: ride ? voices.slice(0, 2).concat([{ x: ride.x, z: ride.z, speed: ride.speed, bus: true }]) : voices.slice(0, 3),
    });

    renderer.render(scene, camera);
    bench?.update(raw);

    if (toastT > 0 && (toastT -= dt) <= 0) $("#toast").classList.remove("on");
    fpsN++; fpsT += dt;
    if (fpsT > 0.5) {
      fpsEl.textContent = Math.round(fpsN / fpsT) + " FPS";
      fpsN = 0; fpsT = 0;
    }
    placeT -= dt;
    if (placeT < 0) {
      placeT = 0.2;
      const stop = busLine?.nearestStop(player.pos.x, player.pos.z);
      const atStop = stop && stop.d < 9 && !ride;
      const sn = atStop && stopName(stop.stop);
      const name = atStop ? (/^hentian/i.test(sn) ? sn : `Hentian bas · ${sn}`) : col.placeName(player.pos.x, player.pos.z);
      placeEl.textContent = ride ? "Dalam bas UM" : name || "Kampus Universiti Malaya";
      warnEl.hidden = !player.outside || !!ride;
      objEl.textContent = missions.objective(player.pos, nur.count) || "Terokai kampus · J untuk misi";
      const nearBus = !vehicle && !ride && bus.distanceTo(player.pos) < 2.5;
      const nearCar = !vehicle && !ride && !nearBus && car && car.distanceTo(player.pos) < 2.2;
      const canBoard = !vehicle && !ride && busLine?.boardable(player.pos.x, player.pos.z);
      const atCp = !vehicle && !ride && carta.near(player.pos);
      const sit = !vehicle && !ride && !atCp && khowatir.prompt(player.pos);
      let html = "";
      if (ride) html = ride.state === "dwell" ? `<kbd>F</kbd>Turun di ${esc(stopName(busLine.stops[ride.next]))}` : `🚌 Seterusnya: ${esc(stopName(upcoming(ride)))}`;
      else if (vehicle) html = `<kbd>F</kbd>Turun`;
      else if (atCp) html = `<kbd>F</kbd>Simpan skor ke carta`;
      else if (sit) html = `<kbd>F</kbd>${sit}`;
      else if (canBoard) html = `<kbd>F</kbd>Naik bas UM → ${esc(stopName(upcoming(canBoard)))}`;
      else if (nearBus) html = `<kbd>F</kbd>Pandu bas UM`;
      else if (nearCar) html = `<kbd>F</kbd>Pandu Bezza ${BEZZA.plate}`;
      else if (atStop) { const s = Math.round(busLine.eta(stop.stop)); html = s < 5 ? "🚌 Bas sedang tiba" : `🚌 Bas tiba ~${s < 60 ? s + " saat" : Math.round(s / 60) + " min"}`; }
      promptEl.hidden = !html;
      promptEl.innerHTML = html;
      if (rideBtn) rideBtn.textContent = ride || vehicle ? "TURUN" : atCp ? "CARTA" : sit ? "HALAQAH" : canBoard ? "NAIK" : nearBus || nearCar ? "PANDU" : "MOTOR";
      speedo.hidden = !vehicle;
      if (vehicle) kmh.textContent = vehicle.kmh();
      clockT.textContent = fmtTime(dn.hour);
      const np = dn.nextPrayer();
      clockP.textContent = `${np.n} ${fmtTime(np.t)}`;
      if (DEBUG) fpsEl.title = `x ${(player.pos.x / WORLD.scale).toFixed(0)} z ${(player.pos.z / WORLD.scale).toFixed(0)}`;
    }
  });
}
const _v = new THREE.Vector3();
function seeded(a) {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

// Park the Bezza in the car park nearest the Faculty of Engineering tower (or by its road)
function parkAtFaculty(v, world, col) {
  const b = world.buildings.find((o) => /^Menara Kejuruteraan/.test(o.n || "")) || world.buildings.find((o) => /Kejuruteraan/.test(o.n || ""));
  if (!b) return v.placeAt(0, 0, 0, col);
  const [bx, bz] = centroid(b.p);
  let best = null;
  for (const lot of world.parking) {
    const o = obb(lot.p), d = Math.hypot(o.c[0] - bx, o.c[1] - bz);
    if (d < 90 && o.W > 4 && (!best || d < best.d)) best = { d, o };
  }
  if (best) {
    const { c, u, v: w, L, W } = best.o;
    // a bay along the lot's long edge, nose out towards the aisle
    for (const t of [0, 0.25, -0.25, 0.4, -0.4]) {
      const x = c[0] + u[0] * L * t + w[0] * Math.max(0, W / 2 - 2.6), z = c[1] + u[1] * L * t + w[1] * Math.max(0, W / 2 - 2.6);
      if (col.solidAt(x, z, 1.3)) continue;
      return v.placeAt(x, z, Math.atan2(-w[0], -w[1]), col);
    }
  }
  parkOnRoad(v, world, col, bx, bz, 0);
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
