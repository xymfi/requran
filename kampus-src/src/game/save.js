// Progress kept on this device (no account, no server).
const KEY = "rq_k3d";

export function loadSave() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY)) || {};
    return { avatar: s.avatar || null, stars: s.stars || [], done: s.done || [], bonus: s.bonus || 0, mute: !!s.mute, cards: s.cards || [], shared: s.shared || [], tut: !!s.tut, name: s.name || "" };
  } catch {
    return { avatar: null, stars: [], done: [], bonus: 0, mute: false, cards: [], shared: [], tut: false, name: "" };
  }
}

export function writeSave(s) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* private mode / quota: progress just isn't kept */
  }
}
