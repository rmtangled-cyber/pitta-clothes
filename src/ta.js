// タイムアタックの出題。パズルのお手本（正しいたたみ方）の仕上がりを収納サイズにするので必ず解ける。
import { STAGES } from './stages.js';
import { rotateCloth } from './cloth.js';

export function generateRound(rand = Math.random) {
  const pool = STAGES.filter((s) => !s.locked);
  const st = pool[Math.floor(rand() * pool.length)];
  let { storage, target } = st;
  if (rand() < 0.3 && storage.w !== storage.d) {
    storage = { w: storage.d, d: storage.w, h: storage.h };
    target = rotateCloth(target);
  }
  return { garment: st.garment, storage, target };
}
