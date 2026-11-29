import { GARMENTS } from './garments.js';
import {
  createCloth, fold, partition, rotateCloth, flipCloth, bbox, maxLayers, evaluateFit, neatness, round1, CELL_CM,
} from './cloth.js';
import { STAGES } from './stages.js';
import { generateRound } from './ta.js';
import { sfx, initAudio, setMuted, isMuted } from './audio.js';
import { loadSave, writeSave } from './save.js';
import { drawMat, drawCloth, drawFoldingPart, drawFoldLine, drawStorage } from './render.js';

const $ = (s) => document.querySelector(s);
const canvas = $('#board');
const ctx = canvas.getContext('2d');

const TA_SECONDS = 90;
const TA_BONUS_SEC = 3;
const STAR_POP = { 3: ['きれい！', 'PERFECT'], 2: ['いいね！', 'GREAT'], 1: ['しまえた', 'GOOD'] };

let save = loadSave();
setMuted(!!save.muted);

let S = null; // 現在のゲーム状態
const cam = { x: 0, y: 0 };

// ---------- 画面遷移 ----------
const screens = { title: $('#screen-title'), stages: $('#screen-stages'), game: $('#screen-game') };
function show(name) {
  for (const [k, el] of Object.entries(screens)) el.classList.toggle('hidden', k !== name);
  if (name !== 'game') S = null;
  if (name === 'title') updateTitle();
  if (name === 'stages') renderStageList();
  closeModal();
}

const totalStars = () => STAGES.reduce((a, s) => a + (save.stages[s.id]?.stars || 0), 0);
const starsHtml = (n) => '★'.repeat(n) + `<span class="off">${'★'.repeat(3 - n)}</span>`;

function updateTitle() {
  let t = `★ ${totalStars()} / ${STAGES.length * 3}`;
  if (save.ta.count) t += `　TAベスト ${save.ta.count}枚`;
  $('#title-best').textContent = t;
  $('#btn-sound').textContent = isMuted() ? '🔇 効果音 OFF' : '🔊 効果音 ON';
}

function renderStageList() {
  const list = $('#stage-list');
  list.innerHTML = '';
  STAGES.forEach((st, i) => {
    const rec = save.stages[st.id];
    const unlocked = i === 0 || !!save.stages[STAGES[i - 1].id];
    const b = document.createElement('button');
    b.className = 'btn stage-btn';
    b.disabled = !unlocked;
    b.innerHTML =
      `<span class="no">STAGE ${i + 1}</span>` +
      `<span class="nm">${unlocked ? st.name : '？？？'}</span>` +
      `<span class="gm">${unlocked ? st.garment.name : '🔒'}${rec?.score ? `　最高 ${rec.score}点` : ''}</span>` +
      `<span class="stars">${starsHtml(rec?.stars || 0)}</span>`;
    b.onclick = () => { sfx.click(); startPuzzle(i); };
    list.appendChild(b);
  });
  $('#star-total').textContent = `★ ${totalStars()}`;
}

// ---------- ゲーム開始 ----------
function beginRound(garment, storage, target) {
  const cloth = createCloth(garment);
  Object.assign(S, {
    garment, storage, target, initial: cloth, cloth, moves: 0, history: [], axes: [], rot: 0,
    drag: null, anim: null, stored: null, shake: 0, script: 0, demoT0: performance.now(),
  });
  $('#rank').className = 'rank';
  const b = bbox(cloth);
  cam.x = (b.minX + b.maxX + 1) / 2;
  cam.y = (b.minY + b.maxY + 1) / 2;
}

function startPuzzle(i) {
  const stage = STAGES[i];
  show('game');
  S = { mode: 'puzzle', index: i, stage };
  beginRound(stage.garment, stage.storage, stage.target);
  $('#game-title').textContent = `${i + 1}. ${stage.name}`;
  $('#btn-skip').classList.add('hidden');
  toast(stage.hint, 4000);
}

function startTA() {
  show('game');
  S = { mode: 'ta', ta: { time: TA_SECONDS, count: 0, lastTick: TA_SECONDS }, over: false };
  $('#btn-skip').classList.remove('hidden');
  nextTARound();
  toast('90秒で何枚しまえる？', 2500);
}

function nextTARound() {
  const r = generateRound();
  beginRound(r.garment, r.storage, r.target);
  $('#game-title').textContent = `TA：${r.garment.name}`;
}

// ---------- 操作 ----------
const canAct = () => S && !S.anim && !S.stored && !S.over && !modalOpen();

function foldSpec(p, q) {
  const dx = q.x - p.x, dy = q.y - p.y;
  if (Math.hypot(dx, dy) < 0.8) return null;
  if (S.stage?.locked) {
    // チュートリアル：決められた折り方（下から上へ半分）だけ
    const f = S.stage.folds[S.script];
    if (!f || S.script !== 0 || dy > -1.5 || Math.abs(dx) > Math.abs(dy)) return null;
    return { ...f, result: fold(S.cloth, f.axis, f.line, f.side) };
  }
  const axis = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
  const pa = axis === 'x' ? p.x : p.y;
  const qa = axis === 'x' ? q.x : q.y;
  const line = Math.round((pa + qa) / 2);
  const side = pa >= line ? 1 : -1;
  const result = fold(S.cloth, axis, line, side);
  if (!result) return null;
  return { axis, line, side, result };
}

// 元に戻せるように今の状態を積む
function pushHistory() {
  S.history.push({ cloth: S.cloth, script: S.script, moves: S.moves, axes: S.axes, rot: S.rot });
}

// チュートリアル（指アニメーション）の進み具合。手本どおりに折ったら次の手本へ、外れたら非表示
function advanceScript(spec) {
  const folds = S.stage?.folds;
  if (!S.stage?.demo || S.script < 0) return;
  const f = folds[S.script];
  S.script = f && spec && f.axis === spec.axis && f.line === spec.line ? S.script + 1 : -1;
  S.demoT0 = performance.now() + 500;
}

function startFold(spec) {
  pushHistory();
  // 服を最初の向きに戻したときの折り線の向きを記録（手順の採点用）
  const swap = S.rot % 2 === 1;
  S.axes = [...S.axes, swap ? (spec.axis === 'x' ? 'y' : 'x') : spec.axis];
  advanceScript(spec);
  const { moving, staying } = partition(S.cloth, spec.axis, spec.line, spec.side);
  S.anim = { type: 'fold', t0: performance.now(), dur: 300, spec, moving, staying: { cells: staying } };
  sfx.fold();
}

function doRotate() {
  if (!canAct() || S.stage?.locked) return;
  pushHistory();
  advanceScript(null);
  S.rot += 1;
  S.anim = { type: 'rotate', t0: performance.now(), dur: 180, from: S.cloth, result: rotateCloth(S.cloth) };
  sfx.rotate();
}

function doFlip() {
  if (!canAct() || S.stage?.locked) return;
  pushHistory();
  advanceScript(null);
  S.anim = { type: 'flip', t0: performance.now(), dur: 260, from: S.cloth, result: flipCloth(S.cloth) };
  sfx.flip();
}

// 1 手戻す（手数も戻る）
function doUndo() {
  if (!canAct() || !S.history.length || S.stage?.locked) return;
  const h = S.history.pop();
  S.cloth = h.cloth;
  S.script = h.script;
  S.moves = h.moves;
  S.axes = h.axes;
  S.rot = h.rot;
  S.demoT0 = performance.now() + 300;
  sfx.flip();
  checkAutoClear();
}

// 最初からやり直し（新しい挑戦として手数も 0 に戻す）
function doReset() {
  if (!canAct() || S.stage?.locked) return;
  S.cloth = S.initial;
  S.moves = 0;
  S.axes = [];
  S.rot = 0;
  S.history = [];
  S.script = 0;
  S.demoT0 = performance.now() + 300;
  sfx.reset();
}

function doSkip() {
  if (!canAct() || S.mode !== 'ta') return;
  S.ta.time = Math.max(0, S.ta.time - 5);
  toast('スキップ −5秒');
  nextTARound();
}

// from: 運んできたときの描画原点（なければ盤面の位置から）
function tryStore(from = null) {
  if (!canAct() || S.mode !== 'puzzle') return;
  if (S.stage.locked && (S.script < S.stage.folds.length || !from)) return;
  const fit = evaluateFit(S.cloth, S.storage, S.garment.t);
  if (!fit.ok) {
    sfx.fail();
    S.shake = performance.now();
    let msg;
    if (fit.reason === 'overflow') msg = fit.rotatedFits ? 'はみ出してる！ 回転すると入るかも？' : 'はみ出してる！';
    else msg = `分厚すぎて入らない！（厚さ ${fit.heightCm}cm）`;
    toast(msg);
    return;
  }
  S.anim = { type: 'store', t0: performance.now(), dur: 450, fit, from };
}

// タイムアタック：収納に入る大きさになったら自動でしまう。向きが違うだけなら回して入れる
function checkAutoClear() {
  if (S.mode !== 'ta' || S.anim || S.stored || S.over) return;
  let fit = evaluateFit(S.cloth, S.storage, S.garment.t);
  if (!fit.ok && fit.rotatedFits) {
    const r = rotateCloth(S.cloth);
    const rf = evaluateFit(r, S.storage, S.garment.t);
    if (rf.ok || rf.reason === 'thick') { S.cloth = r; fit = rf; }
  }
  if (fit.ok) {
    S.anim = { type: 'store', t0: performance.now(), dur: 450, fit, from: null };
  } else if (fit.reason === 'thick') {
    toast('サイズはOK…でも分厚すぎ！ 戻して折り直そう');
  }
}

function onStored(fit) {
  const token = S;
  if (S.mode === 'puzzle') {
    const { stage, index } = S;
    const n = neatness(S.cloth, S.target, S.moves, stage.par, S.axes, stage.folds.map((f) => f.axis));
    const [label, cls] = STAR_POP[n.stars];
    ({ 3: sfx.perfect, 2: sfx.great, 1: sfx.good })[n.stars]();
    rankPop(label, cls);
    const prev = save.stages[stage.id];
    save.stages[stage.id] = {
      stars: Math.max(n.stars, prev?.stars || 0),
      score: Math.max(n.score, prev?.score || 0),
    };
    writeSave(save);
    const moves = S.moves;
    setTimeout(() => {
      if (S !== token) return;
      let note = '';
      if (n.order < 25) note = `<br>たたむ順番がちがうかも。お手本：${orderText(stage)}`;
      else if (n.shape < 45) note = '<br>収納にうすく見えるのが、お手本の仕上がり。近づけてみよう！';
      else if (n.steps < 15) note = `<br>${stage.par}手でたためるかな？`;
      else if (n.stars < 3) note = '<br>四角く、きっちり重ねるともっときれいに。';
      const buttons = [];
      if (index < STAGES.length - 1) buttons.push({ label: '次のステージ', cls: 'primary', on: () => startPuzzle(index + 1) });
      buttons.push({ label: 'もう一度', cls: index < STAGES.length - 1 ? '' : 'primary', on: () => startPuzzle(index) });
      buttons.push({ label: 'ステージをえらぶ', cls: 'ghost', on: () => show('stages') });
      openModal(
        index === STAGES.length - 1 && n.stars === 3 ? '全クリア！' : 'しまえた！',
        `<div class="big-stars stars">${starsHtml(n.stars)}</div>` +
          `きれいさ <strong style="font-size:1.4rem">${n.score}</strong> 点` +
          `<div class="breakdown">形 ${n.shape}/50　順番 ${n.order}/25　四角さ ${n.square}/10<br>手数 ${n.steps}/15（${moves}手／目安 ${stage.par}手）</div>` +
          note,
        buttons,
      );
    }, 950);
  } else {
    sfx.great();
    rankPop('IN!', 'PERFECT');
    S.ta.count += 1;
    S.ta.time += TA_BONUS_SEC;
    toast(`しまえた！ +${TA_BONUS_SEC}秒`, 900);
    setTimeout(() => {
      if (S === token && !S.over) nextTARound();
    }, 900);
  }
}

// お手本の順番を「わき → わき → 裾」のように言葉で
function orderText(stage) {
  const g = stage.garment;
  return stage.folds.map((f) => {
    if (f.axis === 'x') return g.id === 'socks' ? 'つま先' : g.id.includes('Towel') || g.id === 'hanky' ? 'たて' : 'わき';
    return g.id === 'hoodie' && f.line === 8 ? 'フード' : g.id.includes('Towel') || g.id === 'hanky' ? 'よこ' : '裾';
  }).join(' → ');
}

function endTA() {
  S.over = true;
  S.drag = null;
  sfx.end();
  const { count } = S.ta;
  const isBest = count > (save.ta.count || 0);
  if (isBest) save.ta = { count };
  writeSave(save);
  openModal(
    'タイムアップ！',
    `しまった服 <strong style="font-size:2rem">${count}</strong> 枚${isBest ? '　🎉 NEW!' : ''}` +
      `<br>ベスト ${save.ta.count}枚`,
    [
      { label: 'もう一度', cls: 'primary', on: () => startTA() },
      { label: 'タイトルへ', cls: 'ghost', on: () => show('title') },
    ],
  );
}

// ---------- UI 部品 ----------
let toastTimer = 0;
function toast(msg, ms = 1800) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}

function rankPop(text, cls) {
  const el = $('#rank');
  el.className = 'rank';
  void el.offsetWidth;
  el.textContent = text;
  el.className = `rank show ${cls}`;
}

const modalOpen = () => !$('#modal').classList.contains('hidden');
function openModal(title, html, buttons) {
  $('#modal-title').textContent = title;
  $('#modal-body').innerHTML = html;
  const box = $('#modal-buttons');
  box.innerHTML = '';
  for (const b of buttons) {
    const el = document.createElement('button');
    el.className = `btn ${b.cls || ''}`;
    el.textContent = b.label;
    el.onclick = () => { sfx.click(); closeModal(); b.on(); };
    box.appendChild(el);
  }
  $('#modal').classList.remove('hidden');
}
function closeModal() {
  $('#modal').classList.add('hidden');
}

// ---------- 入力 ----------
function toWorld(e) {
  const r = canvas.getBoundingClientRect();
  const v = S.view;
  return { x: (e.clientX - r.left - v.ox) / v.cs, y: (e.clientY - r.top - v.oy) / v.cs };
}

canvas.addEventListener('pointerdown', (e) => {
  initAudio();
  if (!canAct() || !S.view || S.drag) return;
  const p = toWorld(e);
  const b = bbox(S.cloth);
  if (p.x < b.minX - 1.5 || p.x > b.maxX + 2.5 || p.y < b.minY - 1.5 || p.y > b.maxY + 2.5) return;
  S.drag = { p, spec: null, id: e.pointerId };
  canvas.setPointerCapture(e.pointerId);
  canvas.classList.add('dragging');
});
// 収納パネルの上まで運んだら「しまう」モード（パズルのみ）
function canCarry() {
  if (S.mode !== 'puzzle') return false;
  return !S.stage.locked || S.script >= S.stage.folds.length;
}
canvas.addEventListener('pointermove', (e) => {
  if (!S?.drag || e.pointerId !== S.drag.id) return;
  const r = canvas.getBoundingClientRect();
  const sx = e.clientX - r.left, sy = e.clientY - r.top;
  const pn = S.layout?.panel;
  const inPanel = pn && sx >= pn.x && sx <= pn.x + pn.w && sy >= pn.y && sy <= pn.y + pn.h;
  if (inPanel) {
    S.drag.spec = null;
    S.drag.carry = canCarry() ? { sx, sy } : null;
  } else {
    S.drag.carry = null;
    S.drag.spec = foldSpec(S.drag.p, toWorld(e));
  }
});
function endDrag(e, commit) {
  if (!S?.drag || e.pointerId !== S.drag.id) return;
  const { spec, carry, p } = S.drag;
  S.drag = null;
  canvas.classList.remove('dragging');
  if (!commit || !canAct()) return;
  if (carry) tryStore([carry.sx - p.x * S.view.cs, carry.sy - p.y * S.view.cs]);
  else if (spec) startFold(spec);
}
canvas.addEventListener('pointerup', (e) => endDrag(e, true));
canvas.addEventListener('pointercancel', (e) => endDrag(e, false));

$('#btn-puzzle').onclick = () => { initAudio(); sfx.click(); show('stages'); };
$('#btn-ta').onclick = () => { initAudio(); sfx.click(); startTA(); };
$('#btn-sound').onclick = () => {
  initAudio();
  setMuted(!isMuted());
  save.muted = isMuted();
  writeSave(save);
  updateTitle();
  sfx.click();
};
document.querySelectorAll('[data-back]').forEach((b) => { b.onclick = () => show(b.dataset.back); });
function goBack() {
  if (!S) return;
  show(S.mode === 'puzzle' ? 'stages' : 'title');
}
$('#btn-back').onclick = goBack;
$('#btn-rotate').onclick = doRotate;
$('#btn-flip').onclick = doFlip;
$('#btn-reset').onclick = doReset;
$('#btn-undo').onclick = doUndo;
$('#btn-skip').onclick = doSkip;
$('#btn-store').onclick = tryStore;

window.addEventListener('keydown', (e) => {
  if (!S || modalOpen()) return;
  const k = e.key.toLowerCase();
  if (k === 'r') doRotate();
  else if (k === 'f') doFlip();
  else if (k === 'z') doUndo();
  else if (k === 'backspace') { e.preventDefault(); doReset(); }
  else if (k === 'enter' || k === ' ') { e.preventDefault(); tryStore(); }  // パズルのみ（tryStore 内で判定）
  else if (k === 'escape') goBack();
});

// ---------- ループ ----------
const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

function update(now, dt) {
  const a = S.anim;
  if (a && now - a.t0 >= a.dur) {
    S.anim = null;
    if (a.type === 'fold') {
      S.cloth = a.spec.result;
      S.moves += 1;
      if (S.stage?.demo && S.script === S.stage.folds.length) toast('服をつかんで、引き出しまで運ぼう！', 3000);
      checkAutoClear();
    } else if (a.type === 'rotate' || a.type === 'flip') {
      S.cloth = a.result;
      checkAutoClear();
    } else if (a.type === 'store') {
      S.stored = a.fit;
      onStored(a.fit);
    }
  }
  if (!S.drag && !S.anim && !S.stored) {
    const b = bbox(S.cloth);
    const k = Math.min(1, dt * 7);
    cam.x += ((b.minX + b.maxX + 1) / 2 - cam.x) * k;
    cam.y += ((b.minY + b.maxY + 1) / 2 - cam.y) * k;
  }
  if (S.mode === 'ta' && !S.over && !modalOpen() && S.anim?.type !== 'store') {
    S.ta.time -= dt;
    const sec = Math.ceil(S.ta.time);
    if (sec < S.ta.lastTick) {
      S.ta.lastTick = sec;
      if (sec <= 10 && sec > 0) sfx.tick();
    }
    if (S.ta.time <= 0) {
      S.ta.time = 0;
      S.anim = null;
      endTA();
    }
  }
}

function layout() {
  const W = canvas.clientWidth, H = canvas.clientHeight;
  let main, panel;
  if (W >= H * 1.05) {
    const pw = Math.round(Math.max(170, W * 0.32));
    main = { x: 0, y: 0, w: W - pw, h: H };
    panel = { x: W - pw, y: 0, w: pw, h: H };
  } else {
    const ph = Math.round(Math.max(150, H * 0.32));
    main = { x: 0, y: 0, w: W, h: H - ph };
    panel = { x: 0, y: H - ph, w: W, h: ph };
  }
  const g = S.garment, st = S.storage;
  const M = Math.max(g.w, g.h);
  const cs = Math.max(2, Math.min(main.w / (M + 4), main.h / (M + 4), panel.w / (st.w + 4), (panel.h - 40) / (st.d + 3)));
  return { W, H, main, panel, cs };
}

function updateHud() {
  const st = S.storage;
  const shown = S.drag?.spec ? S.drag.spec.result : S.cloth;
  const b = bbox(shown);
  const h = round1(maxLayers(shown) * S.garment.t);
  const cls = (ok) => (ok ? 'ok' : 'ng');
  const cur =
    `<span class="${cls(b.w <= st.w)}">${b.w * CELL_CM}</span>×` +
    `<span class="${cls(b.h <= st.d)}">${b.h * CELL_CM}</span>cm　厚さ ` +
    `<span class="${cls(h <= st.h)}">${h}</span>cm`;
  const box = `${st.w * CELL_CM}×${st.d * CELL_CM}cm　高さ ${st.h}cm`;
  let info, warn = false;
  if (S.mode === 'puzzle') info = `手数 ${S.moves}／目安 ${S.stage.par}`;
  else {
    info = `⏱ ${Math.ceil(S.ta.time)}　${S.ta.count}枚`;
    warn = S.ta.time <= 10;
  }
  const locked = !!S.stage?.locked;
  const sig = cur + box + info + warn + S.history.length + locked + S.script + S.mode;
  if (sig === S.hudSig) return;
  S.hudSig = sig;
  $('#cur-size').innerHTML = cur;
  $('#box-size').textContent = box;
  const pill = $('#game-info');
  pill.textContent = info;
  pill.classList.toggle('warn', warn);
  $('#btn-undo').disabled = locked || S.history.length === 0;
  for (const id of ['#btn-rotate', '#btn-flip', '#btn-reset']) $(id).disabled = locked;
  $('#btn-store').classList.toggle('hidden', S.mode !== 'puzzle');
  $('#btn-store').disabled = locked; // チュートリアルはドラッグでしまう
}

function draw(now) {
  const dpr = window.devicePixelRatio || 1;
  const cw = Math.round(canvas.clientWidth * dpr), ch = Math.round(canvas.clientHeight * dpr);
  if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const L = layout();
  S.layout = L;
  const { main, panel, cs } = L;
  let ox = main.x + main.w / 2 - cam.x * cs;
  const oy = main.y + main.h / 2 - cam.y * cs;
  S.view = { ox, oy, cs };

  ctx.clearRect(0, 0, L.W, L.H);
  drawMat(ctx, main, ox, oy, cs);

  // 収納パネル
  ctx.fillStyle = '#f3e6d3';
  ctx.fillRect(panel.x, panel.y, panel.w, panel.h);
  ctx.fillStyle = '#ead9c4';
  if (panel.x > 0) ctx.fillRect(panel.x, panel.y, 2, panel.h);
  else ctx.fillRect(panel.x, panel.y, panel.w, 2);
  const st = S.storage;
  const bw = st.w * cs, bh = st.d * cs;
  const box = { x: panel.x + (panel.w - bw) / 2, y: panel.y + 34 + (panel.h - 34 - bh) / 2, w: bw, h: bh };
  ctx.fillStyle = '#8a7a82';
  ctx.font = '800 13px "M PLUS Rounded 1c", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(`収納  ${st.w * CELL_CM} × ${st.d * CELL_CM} cm`, panel.x + panel.w / 2, panel.y + 22);
  S.box = box;
  const carry = S.drag?.carry;
  drawStorage(ctx, box, !!S.stored || !!carry);

  // 収納先での原点（布の外接矩形を箱の中央に）
  const storedOrigin = (cloth) => {
    const b = bbox(cloth);
    return [box.x + (bw - b.w * cs) / 2 - b.minX * cs, box.y + (bh - b.h * cs) / 2 - b.minY * cs];
  };
  // お手本の完成形をうすく
  if (!S.stored && S.anim?.type !== 'store' && S.target) {
    const [tx, ty] = storedOrigin(S.target);
    drawCloth(ctx, S.target, S.garment, tx, ty, cs, { alpha: 0.32, shadow: false });
  }

  if (S.shake) {
    const t = (now - S.shake) / 350;
    if (t >= 1) S.shake = 0;
    else ox += Math.sin(t * 30) * cs * 0.6 * (1 - t);
  }

  const a = S.anim;
  const g = S.garment;
  if (S.stored) {
    const [sx, sy] = storedOrigin(S.cloth);
    drawCloth(ctx, S.cloth, g, sx, sy, cs, { shadow: false });
  } else if (a?.type === 'store') {
    const t = ease(Math.min(1, (now - a.t0) / a.dur));
    const [sx, sy] = storedOrigin(S.cloth);
    const [fx, fy] = a.from || [ox, oy];
    drawCloth(ctx, S.cloth, g, fx + (sx - fx) * t, fy + (sy - fy) * t, cs, { shadow: t < 0.9 });
  } else if (a?.type === 'fold') {
    const t = ease(Math.min(1, (now - a.t0) / a.dur));
    drawCloth(ctx, a.staying, g, ox, oy, cs);
    drawFoldingPart(ctx, a.moving, g, a.spec, t, ox, oy, cs);
  } else if (a?.type === 'rotate' || a?.type === 'flip') {
    const t = ease(Math.min(1, (now - a.t0) / a.dur));
    const b = bbox(a.from);
    const cx = ox + ((b.minX + b.maxX + 1) / 2) * cs, cy = oy + ((b.minY + b.maxY + 1) / 2) * cs;
    ctx.save();
    ctx.translate(cx, cy);
    let target = a.from;
    if (a.type === 'rotate') ctx.rotate((t * Math.PI) / 2);
    else {
      const c = Math.cos(t * Math.PI);
      ctx.scale(Math.max(0.02, Math.abs(c)), 1);
      if (c < 0) target = a.result;
    }
    ctx.translate(-cx, -cy);
    drawCloth(ctx, target, g, ox, oy, cs);
    ctx.restore();
  } else if (carry) {
    drawCloth(ctx, S.cloth, g, ox, oy, cs, { alpha: 0.25, shadow: false, outline: false });
    const p = S.drag.p;
    drawCloth(ctx, S.cloth, g, carry.sx - p.x * cs, carry.sy - p.y * cs, cs, { alpha: 0.92 });
  } else if (S.drag?.spec) {
    const spec = S.drag.spec;
    drawCloth(ctx, S.cloth, g, ox, oy, cs, { alpha: 0.3, shadow: false, outline: false });
    drawCloth(ctx, spec.result, g, ox, oy, cs, { alpha: 0.92 });
    drawFoldLine(ctx, spec, bbox(S.cloth), ox, oy, cs);
  } else {
    drawCloth(ctx, S.cloth, g, ox, oy, cs);
  }

  if (S.stage?.demo && !S.drag && !a && !S.stored && S.script >= 0) {
    if (S.script < S.stage.folds.length) drawDemo(S.stage.folds[S.script], now, ox, oy, cs);
    else drawStoreDemo(now, ox, oy, cs);
  }

  updateHud();
}

// 指のアニメーションで次の折り方を見せる
function drawDemo(f, now, ox, oy, cs) {
  const t = (now - S.demoT0) / 2200;
  if (t < 0) return;
  const p = t % 1;
  const b = bbox(S.cloth);
  const lo = f.axis === 'x' ? b.minX : b.minY;
  const hi = f.axis === 'x' ? b.maxX : b.maxY;
  const grab = f.side > 0 ? hi + 0.5 : lo + 0.5;
  const drop = 2 * f.line - grab;
  const mid = f.axis === 'x' ? (b.minY + b.maxY + 1) / 2 : (b.minX + b.maxX + 1) / 2;
  const k = p < 0.2 ? 0 : p > 0.75 ? 1 : ease((p - 0.2) / 0.55);
  const along = grab + (drop - grab) * k;
  const pt = (v) => (f.axis === 'x' ? [ox + v * cs, oy + mid * cs] : [ox + mid * cs, oy + v * cs]);
  const [gx, gy] = pt(grab);
  const [cx, cy] = pt(along);
  const [lx, ly] = pt(f.line);
  const alpha = fingerAlpha(p);
  ctx.save();
  ctx.globalAlpha = alpha;
  // 折り線のめやす
  ctx.setLineDash([6, 6]);
  ctx.strokeStyle = 'rgba(224,69,123,0.55)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  if (f.axis === 'x') { ctx.moveTo(lx, oy + (b.minY - 1) * cs); ctx.lineTo(lx, oy + (b.maxY + 2) * cs); }
  else { ctx.moveTo(ox + (b.minX - 1) * cs, ly); ctx.lineTo(ox + (b.maxX + 2) * cs, ly); }
  ctx.stroke();
  ctx.restore();
  drawFinger(gx, gy, cx, cy, p, alpha);
}

// 指のアニメーションで「服を引き出しまで運ぶ」を見せる
function drawStoreDemo(now, ox, oy, cs) {
  const t = (now - S.demoT0) / 2200;
  if (t < 0 || !S.box) return;
  const p = t % 1;
  const b = bbox(S.cloth);
  const gx = ox + ((b.minX + b.maxX + 1) / 2) * cs, gy = oy + ((b.minY + b.maxY + 1) / 2) * cs;
  const tx = S.box.x + S.box.w / 2, ty = S.box.y + S.box.h / 2;
  const k = p < 0.2 ? 0 : p > 0.75 ? 1 : ease((p - 0.2) / 0.55);
  const cx = gx + (tx - gx) * k, cy = gy + (ty - gy) * k;
  const alpha = fingerAlpha(p);
  // 運ばれていく服の影
  if (k > 0) {
    ctx.save();
    ctx.globalAlpha = alpha * 0.5;
    drawCloth(ctx, S.cloth, S.garment, ox + (cx - gx), oy + (cy - gy), cs, { shadow: false });
    ctx.restore();
  }
  drawFinger(gx, gy, cx, cy, p, alpha);
}

const fingerAlpha = (p) => (p < 0.1 ? p / 0.1 : p > 0.88 ? Math.max(0, (1 - p) / 0.12) : 1);

function drawFinger(gx, gy, cx, cy, p, alpha) {
  const pressed = p >= 0.15 && p <= 0.8;
  ctx.save();
  ctx.globalAlpha = alpha;
  // 軌跡
  if (pressed || p > 0.8) {
    ctx.strokeStyle = 'rgba(224,69,123,0.8)';
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(gx, gy);
    ctx.lineTo(cx, cy);
    ctx.stroke();
  }
  // タッチ点
  ctx.fillStyle = pressed ? 'rgba(224,69,123,0.45)' : 'rgba(224,69,123,0.2)';
  ctx.beginPath();
  ctx.arc(cx, cy, pressed ? 14 : 18, 0, Math.PI * 2);
  ctx.fill();
  // 指
  ctx.font = '34px system-ui, "Apple Color Emoji", "Segoe UI Emoji", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText('👆', cx + 4, cy + (pressed ? 2 : 8));
  ctx.restore();
}

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (S) {
    update(now, dt);
    if (S) draw(now);
  }
  requestAnimationFrame(frame);
}

updateTitle();
requestAnimationFrame(frame);

// デバッグ／自動テスト用
window.__pitta = { get state() { return S; }, GARMENTS, STAGES };
