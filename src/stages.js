// パズルステージ。収納サイズは「想定の折り方」から自動で計算する（必ず解ける）。
// 折り方は一般的なたたみ方の手順（袖ごと両わき→裾から、縦に折ってから横に など）。
// par（目安の手数）はこのお手本の手数。target はお手本どおりにたたんだ完成形。
import { GARMENTS } from './garments.js';
import { createCloth, fold, bbox, maxLayers, ceilHalf, rotateCloth } from './cloth.js';

const f = (axis, line, side) => ({ axis, line, side });

const DEFS = [
  { id: 'hanky-half', name: 'はじめての半分', garment: 'hanky', demo: true, locked: true,
    hint: '下のはしをつかんで、上へドラッグ！',
    folds: [f('y', 6, 1)] },
  { id: 'hanky-quarter', name: '四つ折り', garment: 'hanky', demo: true,
    hint: '縦にも横にも折れるよ。',
    folds: [f('y', 6, 1), f('x', 6, 1)] },
  { id: 'towel-thirds', name: '三つ折り', garment: 'faceTowel',
    hint: '半分じゃない位置でも折れる。マス目（1マス2cm）を数えよう。',
    folds: [f('y', 14, -1), f('y', 28, 1)] },
  { id: 'towel-shelf', name: 'タオル棚', garment: 'faceTowel',
    hint: '折りすぎると分厚くなって入らない！',
    folds: [f('y', 14, -1), f('y', 28, 1), f('x', 9, 1)] },
  { id: 'socks', name: '靴下', garment: 'socks',
    hint: 'つま先を折り返して、まっすぐにしよう。',
    folds: [f('x', 7, 1), f('y', 11, 1)] },
  { id: 'tee-sleeves', name: '袖をたたむ', garment: 'tshirt',
    hint: '両わきを袖ごと内側へ。',
    folds: [f('x', 13, -1), f('x', 33, 1)] },
  { id: 'skirt', name: 'スカート', garment: 'skirt',
    hint: '台形は一番広いところで測ろう。',
    folds: [f('x', 15, 1), f('y', 13, 1)] },
  { id: 'socks-compact', name: '靴下を小さく', garment: 'socks',
    hint: 'たけは半分より小さく。',
    folds: [f('x', 7, 1), f('y', 8, -1), f('y', 16, 1)] },
  { id: 'tee-classic', name: 'Tシャツ定番', garment: 'tshirt',
    hint: '両わきを袖ごと折って、最後に半分。',
    folds: [f('x', 15, -1), f('x', 31, 1), f('y', 17, 1)] },
  { id: 'pants', name: 'ズボン', garment: 'pants',
    hint: '縦半分にしてから、たけを三つ折り。',
    folds: [f('x', 10, 1), f('y', 17, -1), f('y', 34, 1)] },
  { id: 'hoodie', name: 'パーカー', garment: 'hoodie',
    hint: 'フードも折りたたもう。',
    folds: [f('y', 8, -1), f('x', 14, -1), f('x', 42, 1)] },
  { id: 'skirt-compact', name: 'スカートを細く', garment: 'skirt',
    hint: '半分にしたら、もう一度たてに。',
    folds: [f('x', 15, 1), f('x', 8, -1), f('y', 13, 1)] },
  { id: 'bath-towel', name: 'バスタオル', garment: 'bathTowel',
    hint: '大きな布も手順は同じ。',
    folds: [f('x', 10, -1), f('x', 20, 1), f('y', 30, 1), f('y', 15, 1)] },
  { id: 'pants-wide', name: '横長の引き出し', garment: 'pants', rotateStorage: true,
    hint: '向きが合わない？ 回転ボタン（R）を使おう。',
    folds: [f('x', 10, 1), f('y', 25, 1), f('y', 13, 1)] },
  { id: 'hoodie-thick', name: '厚手のパーカー', garment: 'hoodie',
    hint: 'ぶ厚い生地は重ねすぎ注意。袖は別々に。',
    folds: [f('y', 8, -1), f('x', 14, -1), f('x', 42, 1), f('y', 25, 1)] },
  { id: 'tee-compact', name: '小さな引き出し', garment: 'tshirt',
    hint: '1マスのずれも見逃さないで。',
    folds: [f('x', 20, -1), f('x', 33, 1), f('y', 12, -1), f('y', 24, 1)] },
  { id: 'hoodie-compact', name: 'パーカーをコンパクトに', garment: 'hoodie',
    hint: '大きな服ほど、最初の一手が大事。',
    folds: [f('y', 8, -1), f('x', 14, -1), f('x', 42, 1), f('x', 21, -1), f('x', 35, 1), f('y', 25, 1)] },
  { id: 'long-shirt', name: '長袖シャツ', garment: 'longShirt',
    hint: '長い袖をどう処理する？',
    folds: [f('x', 18, -1), f('x', 44, 1), f('x', 25, -1), f('x', 37, 1), f('y', 18, 1)] },
];

export function foldAll(garment, folds) {
  let c = createCloth(garment);
  for (const s of folds) {
    c = fold(c, s.axis, s.line, s.side);
    if (!c) throw new Error('invalid fold in stage definition');
  }
  return c;
}

export function storageFromFolds(garment, folds) {
  const c = foldAll(garment, folds);
  const b = bbox(c);
  return { w: b.w, d: b.h, h: ceilHalf(maxLayers(c) * garment.t) };
}

export const STAGES = DEFS.map((d) => {
  const garment = GARMENTS[d.garment];
  let storage = storageFromFolds(garment, d.folds);
  let target = foldAll(garment, d.folds);
  if (d.rotateStorage) {
    storage = { w: storage.d, d: storage.w, h: storage.h };
    target = rotateCloth(target);
  }
  return { ...d, garment, storage, target, par: d.folds.length };
});
