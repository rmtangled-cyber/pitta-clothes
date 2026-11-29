// 布モデル。DOM に依存しないので node からもテストできる。
// cloth = { cells: Map<"x,y", Layer[]> }  Layer = { ox, oy, back }（配列は下→上）

export const CELL_CM = 2;

export const key = (x, y) => x + ',' + y;
export function parseKey(k) {
  const i = k.indexOf(',');
  return [Number(k.slice(0, i)), Number(k.slice(i + 1))];
}

export function createCloth(garment) {
  const cells = new Map();
  for (let y = 0; y < garment.h; y++) {
    for (let x = 0; x < garment.w; x++) {
      if (garment.mask(x, y)) cells.set(key(x, y), [{ ox: x, oy: y, back: false }]);
    }
  }
  return { cells };
}

export function bbox(cloth) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const k of cloth.cells.keys()) {
    const [x, y] = parseKey(k);
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

export function maxLayers(cloth) {
  let m = 0;
  for (const s of cloth.cells.values()) if (s.length > m) m = s.length;
  return m;
}

const isMoving = (x, y, axis, line, side) => {
  const v = axis === 'x' ? x : y;
  return side > 0 ? v >= line : v < line;
};

// 折り線で布を「動く側」と「残る側」に分ける
export function partition(cloth, axis, line, side) {
  const moving = [];
  const staying = new Map();
  for (const [k, stack] of cloth.cells) {
    const [x, y] = parseKey(k);
    if (isMoving(x, y, axis, line, side)) moving.push([x, y, stack]);
    else staying.set(k, stack);
  }
  return { moving, staying };
}

// axis 'x': x = line の縦線で折る / 'y': y = line の横線で折る
// side +1: 座標 >= line の側を折り返す / -1: 座標 < line の側を折り返す
// 片側が空なら折れないので null を返す
export function fold(cloth, axis, line, side) {
  const { moving, staying } = partition(cloth, axis, line, side);
  if (moving.length === 0 || staying.size === 0) return null;
  const next = new Map();
  for (const [k, s] of staying) next.set(k, s.slice());
  for (const [x, y, stack] of moving) {
    const nx = axis === 'x' ? 2 * line - 1 - x : x;
    const ny = axis === 'y' ? 2 * line - 1 - y : y;
    const flipped = stack.slice().reverse().map((l) => ({ ...l, back: !l.back }));
    const k = key(nx, ny);
    const dest = next.get(k);
    next.set(k, dest ? dest.concat(flipped) : flipped);
  }
  return { cells: next };
}

function center(cloth) {
  const b = bbox(cloth);
  return [(b.minX + b.maxX + 1) / 2, (b.minY + b.maxY + 1) / 2];
}

export function translate(cloth, dx, dy) {
  if (!dx && !dy) return cloth;
  const cells = new Map();
  for (const [k, s] of cloth.cells) {
    const [x, y] = parseKey(k);
    cells.set(key(x + dx, y + dy), s);
  }
  return { cells };
}

// 変形後も外接矩形の中心がなるべく動かないように平行移動する
function keepCenter(before, after) {
  const [ax, ay] = center(before);
  const [bx, by] = center(after);
  return translate(after, Math.round(ax - bx), Math.round(ay - by));
}

// 画面上で時計回りに 90°（y は下向き）
export function rotateCloth(cloth) {
  const cells = new Map();
  for (const [k, s] of cloth.cells) {
    const [x, y] = parseKey(k);
    cells.set(key(-y - 1, x), s);
  }
  return keepCenter(cloth, { cells });
}

// 左右に裏返す
export function flipCloth(cloth) {
  const cells = new Map();
  for (const [k, s] of cloth.cells) {
    const [x, y] = parseKey(k);
    cells.set(key(-x - 1, y), s.slice().reverse().map((l) => ({ ...l, back: !l.back })));
  }
  return keepCenter(cloth, { cells });
}

// storage = { w, d: セル数, h: 高さ cm }  thickness = 1 枚あたりの厚さ cm
// 幅・奥行きに収まり、厚さが高さ以内なら入る（すき間の大きさは問わない）
export function evaluateFit(cloth, storage, thickness) {
  const b = bbox(cloth);
  const heightCm = round1(maxLayers(cloth) * thickness);
  const base = { w: b.w, d: b.h, heightCm };
  if (b.w > storage.w || b.h > storage.d) {
    const rotatedFits = b.h <= storage.w && b.w <= storage.d;
    return { ...base, ok: false, reason: 'overflow', rotatedFits };
  }
  if (heightCm > storage.h + 1e-9) return { ...base, ok: false, reason: 'thick' };
  return { ...base, ok: true, slackCm: ((storage.w - b.w) + (storage.d - b.h)) * CELL_CM };
}

// 重なり枚数のマップ（外接矩形の左上を原点に）を 8 通りの回転・反転で作る
function countMaps(cloth) {
  const b = bbox(cloth);
  const pts = [];
  for (const [k, s] of cloth.cells) {
    const [x, y] = parseKey(k);
    pts.push([x - b.minX, y - b.minY, s.length]);
  }
  const W = b.w, H = b.h;
  const tf = [
    (x, y) => [x, y], (x, y) => [W - 1 - x, y], (x, y) => [x, H - 1 - y], (x, y) => [W - 1 - x, H - 1 - y],
    (x, y) => [y, x], (x, y) => [H - 1 - y, x], (x, y) => [y, W - 1 - x], (x, y) => [H - 1 - y, W - 1 - x],
  ];
  return tf.map((f) => {
    const m = new Map();
    for (const [x, y, c] of pts) m.set(key(...f(x, y)), c);
    return m;
  });
}

// 重なり枚数まで含めた形の一致度（0〜1）。向き・裏表は問わない
export function shapeMatch(cloth, target) {
  const t = countMaps(target)[0];
  let best = 0;
  for (const m of countMaps(cloth)) {
    let inter = 0, union = 0;
    for (const [k, c] of m) {
      const d = t.get(k) || 0;
      inter += Math.min(c, d);
      union += Math.max(c, d);
    }
    for (const [k, d] of t) if (!m.has(k)) union += d;
    best = Math.max(best, inter / union);
  }
  return best;
}

const fillRatio = (c) => { const b = bbox(c); return c.cells.size / (b.w * b.h); };

// きれいさの採点（100 点満点）
// 形：お手本の仕上がりとの一致（重なり枚数まで） 50
// 手順：n 手目の折る向き（わき＝縦の折り線 / 裾・たけ＝横の折り線）がお手本と同じか 25
// 四角さ 10、手数 15
// axes / modelAxes は服を最初の向きにしたときの折り線の向き（'x' | 'y'）の列
export function neatness(cloth, target, moves, par, axes = null, modelAxes = null) {
  const shape = Math.round(50 * shapeMatch(cloth, target));
  let order = 25;
  if (axes && modelAxes) {
    const n = Math.max(axes.length, modelAxes.length);
    let same = 0;
    for (let i = 0; i < n; i++) if (axes[i] && axes[i] === modelAxes[i]) same++;
    order = Math.round((25 * same) / n);
  }
  const square = Math.round(10 * Math.min(1, fillRatio(cloth) / fillRatio(target)));
  const steps = Math.max(0, 15 - 5 * Math.max(0, moves - par));
  const score = shape + order + square + steps;
  const stars = score >= 90 ? 3 : score >= 70 ? 2 : 1;
  return { score, stars, shape, order, square, steps };
}

export const round1 = (v) => Math.round(v * 10) / 10;
export const ceilHalf = (v) => Math.ceil(round1(v) * 2 - 1e-9) / 2;
