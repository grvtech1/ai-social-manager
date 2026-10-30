// Stub muse-rig.js for tests — mirrors the contract of the real muse-rig.js
// (AI-PopUp-work/presenter/rig/muse-rig.js).
// Does NOT implement GSAP animation; just exposes the same surface.
const SHAPES = ['X', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const MuseRig = {
  SHAPES,
  mount(el, _data) { if (el) el.dataset.rigMounted = '1'; },
  render(_t) {},
};
if (typeof window !== 'undefined') window.MuseRig = MuseRig;
if (typeof module !== 'undefined') module.exports = MuseRig;
