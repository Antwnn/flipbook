/* ==========================================================================
   Flipbook — interface (contrôles, miniatures, son, lien vers une page)
   Tout le contenu vient de flipbook.json : inutile de modifier ce fichier.
   ========================================================================== */

// --- Réglages du modèle 3D -------------------------------------------------
const MODEL = {
  ratio: 1 / 1.35,       // largeur / hauteur d'une page (null = largeur/hauteur de flipbook.json)
  thickness: 1 / 40,     // épaisseur du livre, en fraction de sa hauteur
  layers: 12,            // nombre de couches de pages visibles sur la tranche
  fan: 1,                // éventail des couches : 0 = parfaitement alignées, 2 = très décalées
  coverCurl: 1,          // courbure de la couverture : 0 = plate, 2 = très soulevée
  coverRoughness: 0.72   // aspect de la couverture : 0 = brillant, 1 = totalement mat
};

const CONFIG_URL = 'flipbook.json';
const DEFAULT_WIDTH = 595;   // A4 portrait
const DEFAULT_HEIGHT = 842;

const els = {
  stage: document.getElementById('stage'),
  scene: document.getElementById('scene'),
  message: document.getElementById('message'),
  hint: document.getElementById('hint'),
  toast: document.getElementById('toast'),
  controls: document.getElementById('controls'),
  thumbs: document.getElementById('thumbs'),
  thumbsList: document.getElementById('thumbs-list'),
  clearAdded: document.getElementById('btn-clear-added'),
  indicator: document.getElementById('indicator'),
  prev: document.getElementById('btn-prev'),
  next: document.getElementById('btn-next'),
  addBtn: document.getElementById('btn-add'),
  addInput: document.getElementById('add-input'),
  addDialog: document.getElementById('add-dialog'),
  addSummary: document.getElementById('add-summary'),
  addList: document.getElementById('add-list'),
  addNote: document.getElementById('add-note'),
  addCancel: document.getElementById('add-cancel'),
  addConfirm: document.getElementById('add-confirm'),
  thumbsBtn: document.getElementById('btn-thumbs'),
  resetBtn: document.getElementById('btn-reset'),
  soundBtn: document.getElementById('btn-sound'),
  fullscreenBtn: document.getElementById('btn-fullscreen')
};

let Book3D = null;
let book = null;
let config = null;
let addedPages = [];    // pages ajoutées avec le bouton (non enregistrées) : { src }
let pages = [];
let ratio = DEFAULT_WIDTH / DEFAULT_HEIGHT;
let landscape = true;   // double page (true) ou une page à la fois (false)
let flipped = 0;        // nombre de feuilles tournées
let current = 0;        // première page visible
let soundOn = false;
let audioCtx = null;
let noiseBuffer = null;

init();

// --- Démarrage -------------------------------------------------------------

async function init() {
  try {
    const res = await fetch(CONFIG_URL, { cache: 'no-cache' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    config = await res.json();
  } catch (err) {
    console.error(err);
    showMessage(
      'Impossible de lire le fichier flipbook.json. ' +
      'Vérifiez qu\'il n\'y a pas d\'erreur de virgule ou de guillemet, ' +
      'et ouvrez le site via Live Server (pas en double-cliquant sur index.html).'
    );
    return;
  }

  if (config.titre) document.title = config.titre;

  const width = Number(config.largeur) > 0 ? Number(config.largeur) : DEFAULT_WIDTH;
  const height = Number(config.hauteur) > 0 ? Number(config.hauteur) : DEFAULT_HEIGHT;
  ratio = MODEL.ratio > 0 ? MODEL.ratio : width / height;

  try {
    ({ Book3D } = await import('./book3d.js'));
  } catch (err) {
    console.error(err);
    showMessage('La librairie 3D n\'a pas pu être chargée. Vérifiez votre connexion internet.');
    return;
  }

  if (!startBook(pageFromHash())) return;
  bindControls();
  showHint();
}

// (Re)construit le livre, par exemple après l'ajout de pages
function startBook(startIndex) {
  pages = buildPageList(config, addedPages);
  if (pages.length === 0) {
    showMessage('Aucune page à afficher : ajoutez une couverture ou des pages dans flipbook.json.');
    return false;
  }

  if (book) book.destroy();
  book = null;
  try {
    book = new Book3D(els.scene, {
      pages: pages,
      ratio: ratio,
      model: MODEL,
      reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      onFlipRequest: (dir) => (dir === 'next' ? next() : prev()),
      onResize: onResize
    });
  } catch (err) {
    console.error(err);
    showMessage('Votre navigateur ne permet pas d\'afficher le livre en 3D (WebGL indisponible).');
    return false;
  }

  els.thumbsList.textContent = '';
  buildThumbnails();
  els.clearAdded.hidden = addedPages.length === 0;
  landscape = isLandscape(els.scene.clientWidth, els.scene.clientHeight);
  flipped = 0;
  current = 0;
  goTo(startIndex !== null ? startIndex : 0, false);
  return true;
}

// Couverture + pages + pages ajoutées + (page blanche si besoin) + dos.
// Le nombre total de pages doit être pair : chaque feuille a un recto et un verso.
function buildPageList(config, extra) {
  const list = [];
  if (config.cover) list.push({ src: config.cover, hard: true });
  (config.pages || []).forEach((src) => list.push({ src: src, hard: false }));
  (extra || []).forEach((page) => list.push({ src: page.src, hard: false }));
  if (config.dosCover) {
    // Le dos doit tomber seul à gauche, au verso de la dernière feuille
    if (list.length % 2 === 0) list.push({ src: null, hard: false });
    list.push({ src: config.dosCover, hard: true });
  } else if (list.length % 2 === 1) {
    list.push({ src: null, hard: false });
  }
  return list;
}

// --- Navigation ------------------------------------------------------------

function leafCount() {
  return pages.length / 2;
}

function isLandscape(w, h) {
  return w >= 560 && w / h >= ratio * 1.25;
}

function onResize(w, h) {
  if (!book) return;
  const l = isLandscape(w, h);
  if (l === landscape) return;
  const first = visiblePages()[0];
  landscape = l;
  goTo(first, false);
}

// Pages visibles à l'écran (index commençant à 0)
function visiblePages() {
  if (!landscape) return [current];
  if (flipped === 0) return [0];
  if (flipped === leafCount()) return [pages.length - 1];
  return [2 * flipped - 1, 2 * flipped];
}

function focusSide() {
  if (!landscape) return current % 2 === 0 ? 'right' : 'left';
  if (flipped === 0) return 'right';
  if (flipped === leafCount()) return 'left';
  return 'center';
}

function goTo(index, animate = true) {
  index = clamp(index, 0, pages.length - 1);
  if (landscape) setSpread(Math.floor((index + 1) / 2), animate);
  else setPage(index, animate);
}

function next() {
  if (landscape) setSpread(flipped + 1);
  else setPage(current + 1);
}

function prev() {
  if (landscape) setSpread(flipped - 1);
  else setPage(current - 1);
}

// Mode double page : f = nombre de feuilles tournées
function setSpread(f, animate = true) {
  f = clamp(f, 0, leafCount());
  current = f === 0 ? 0 : f === leafCount() ? pages.length - 1 : 2 * f - 1;
  apply(f, animate);
}

// Mode une page : p = page affichée
function setPage(p, animate = true) {
  p = clamp(p, 0, pages.length - 1);
  current = p;
  apply(Math.floor((p + 1) / 2), animate);
}

function apply(f, animate) {
  const turned = f !== flipped;
  flipped = f;
  book.setState({ flipped: f, focus: focusSide(), landscape: landscape }, animate);
  if (turned && animate) playFlipSound();
  updateUI();
}

function updateUI() {
  const total = pages.length;
  const visible = visiblePages();
  els.indicator.textContent = visible.length === 2
    ? 'Page ' + (visible[0] + 1) + '–' + (visible[1] + 1) + ' / ' + total
    : 'Page ' + (visible[0] + 1) + ' / ' + total;

  els.prev.disabled = visible[0] <= 0;
  els.next.disabled = visible[visible.length - 1] >= total - 1;

  history.replaceState(null, '', '#page=' + (visible[0] + 1));
  updateThumbnails(visible);
}

function pageFromHash() {
  const match = location.hash.match(/page=(\d+)/);
  if (!match) return null;
  return clamp(parseInt(match[1], 10) - 1, 0, pages.length - 1);
}

// --- Miniatures ------------------------------------------------------------

function buildThumbnails() {
  const thumbWidth = Math.round(76 * ratio);
  pages.forEach((page, i) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'thumb';
    btn.title = 'Aller à la page ' + (i + 1);
    btn.setAttribute('aria-label', 'Aller à la page ' + (i + 1));

    const frame = document.createElement('span');
    frame.className = 'thumb__img';
    frame.style.width = thumbWidth + 'px';
    if (page.src) frame.appendChild(createThumbImage(page.src));

    const label = document.createElement('span');
    label.textContent = i + 1;

    btn.appendChild(frame);
    btn.appendChild(label);
    btn.addEventListener('click', () => goTo(i));
    els.thumbsList.appendChild(btn);
  });
}

function createThumbImage(src) {
  const img = document.createElement('img');
  img.alt = '';
  img.draggable = false;
  img.addEventListener('error', () => {
    const missing = document.createElement('span');
    missing.className = 'page-missing';
    missing.textContent = 'Page introuvable';
    img.replaceWith(missing);
  }, { once: true });
  img.src = src;
  return img;
}

function updateThumbnails(visible) {
  const items = els.thumbsList.children;
  for (let i = 0; i < items.length; i++) {
    items[i].classList.toggle('is-active', visible.indexOf(i) !== -1);
  }
  if (!els.thumbs.hidden && items[visible[0]]) {
    items[visible[0]].scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
  }
}

function toggleThumbnails() {
  const open = els.thumbs.hidden;
  els.thumbs.hidden = !open;
  els.thumbsBtn.setAttribute('aria-pressed', String(open));
  setLabel(els.thumbsBtn, open ? 'Masquer les miniatures' : 'Afficher les miniatures');
  if (open) updateThumbnails(visiblePages());
}

// --- Son -------------------------------------------------------------------

function toggleSound() {
  soundOn = !soundOn;
  if (soundOn && !audioCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (Ctx) audioCtx = new Ctx();
  }
  if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
  els.soundBtn.setAttribute('aria-pressed', String(soundOn));
  setLabel(els.soundBtn, soundOn ? 'Couper le son' : 'Activer le son');
}

// Bruissement de papier synthétisé (aucun fichier audio nécessaire)
function playFlipSound() {
  if (!soundOn || !audioCtx) return;
  const ctx = audioCtx;
  const now = ctx.currentTime;
  const duration = 0.45;

  if (!noiseBuffer) {
    noiseBuffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * duration), ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }

  const source = ctx.createBufferSource();
  source.buffer = noiseBuffer;

  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.Q.value = 0.7;
  filter.frequency.setValueAtTime(700, now);
  filter.frequency.exponentialRampToValueAtTime(3200, now + duration * 0.7);

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(0.12, now + 0.07);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

  source.connect(filter);
  filter.connect(gain);
  gain.connect(ctx.destination);
  source.start(now);
  source.stop(now + duration);
}

// --- Plein écran -----------------------------------------------------------

function isFullscreen() {
  return !!(document.fullscreenElement || document.webkitFullscreenElement);
}

function toggleFullscreen() {
  const root = document.documentElement;
  if (isFullscreen()) {
    (document.exitFullscreen || document.webkitExitFullscreen).call(document);
  } else {
    const request = (root.requestFullscreen || root.webkitRequestFullscreen).call(root);
    // Le navigateur peut refuser le plein écran : on ignore simplement le refus
    if (request && request.catch) request.catch(() => {});
  }
}

function onFullscreenChange() {
  const on = isFullscreen();
  document.body.classList.toggle('is-fullscreen', on);
  setLabel(els.fullscreenBtn, on ? 'Quitter le plein écran' : 'Plein écran');
}

// --- Contrôles -------------------------------------------------------------

function bindControls() {
  els.prev.addEventListener('click', prev);
  els.next.addEventListener('click', next);
  els.thumbsBtn.addEventListener('click', toggleThumbnails);
  els.resetBtn.addEventListener('click', () => book.resetView());
  els.soundBtn.addEventListener('click', toggleSound);

  els.addBtn.addEventListener('click', () => els.addInput.click());
  els.addInput.addEventListener('change', onImagesChosen);
  els.addCancel.addEventListener('click', () => els.addDialog.close());
  els.addConfirm.addEventListener('click', confirmAddPages);
  els.clearAdded.addEventListener('click', clearAddedPages);

  if (document.fullscreenEnabled || document.webkitFullscreenEnabled) {
    els.fullscreenBtn.addEventListener('click', toggleFullscreen);
    document.addEventListener('fullscreenchange', onFullscreenChange);
    document.addEventListener('webkitfullscreenchange', onFullscreenChange);
  } else {
    els.fullscreenBtn.hidden = true;
  }

  document.addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey || els.addDialog.open) return;
    switch (e.key) {
      case 'ArrowRight':
      case 'PageDown':
        next();
        break;
      case 'ArrowLeft':
      case 'PageUp':
        prev();
        break;
      case 'Home':
        goTo(0);
        break;
      case 'End':
        goTo(pages.length - 1);
        break;
      default:
        return;
    }
    e.preventDefault();
  });

  // Lien modifié à la main dans la barre d'adresse (ex : #page=5)
  window.addEventListener('hashchange', () => {
    const index = pageFromHash();
    if (index !== null) goTo(index);
    else updateUI();   // lien invalide : on remet l'adresse de la page affichée
  });
}

// --- Ajout de pages --------------------------------------------------------
// Les pages ajoutées ne sont pas enregistrées : elles restent dans le livre
// jusqu'au rechargement de la page, puis disparaissent.

let chosenImages = [];

function imageExtension(file) {
  const name = file.name.toLowerCase();
  if (file.type === 'image/png' || name.endsWith('.png')) return 'png';
  if (file.type === 'image/jpeg' || /\.jpe?g$/.test(name)) return 'jpg';
  return null;
}

function onImagesChosen() {
  const files = Array.from(els.addInput.files || []);
  els.addInput.value = '';
  if (!files.length) return;
  chosenImages = files.filter(imageExtension);
  const refused = files.filter((file) => !imageExtension(file));

  els.addList.textContent = '';
  files.forEach((file) => {
    const item = document.createElement('li');
    item.textContent = file.name;
    if (!imageExtension(file)) {
      item.className = 'is-refused';
      item.textContent += ' — ignoré (seuls les PNG et JPG sont acceptés)';
    }
    els.addList.appendChild(item);
  });

  const n = chosenImages.length;
  els.addSummary.textContent = n
    ? n + (n > 1 ? ' pages seront ajoutées' : ' page sera ajoutée') + ' à la fin du livre, avant la 4e de couverture.'
    : 'Aucune image utilisable : choisissez des fichiers PNG ou JPG.';
  els.addNote.textContent = 'Ces pages ne sont pas enregistrées : elles disparaîtront si vous rechargez la page.';
  els.addConfirm.hidden = n === 0;
  els.addCancel.textContent = n === 0 && refused.length ? 'Fermer' : 'Annuler';
  els.addDialog.showModal();
}

function confirmAddPages() {
  if (!chosenImages.length) return;
  const count = chosenImages.length;
  const firstNew = (config.cover ? 1 : 0) + (config.pages || []).length + addedPages.length;
  chosenImages.forEach((file) => addedPages.push({ src: URL.createObjectURL(file) }));
  chosenImages = [];
  els.addDialog.close();
  startBook(firstNew);
  showToast(count + (count > 1 ? ' pages ajoutées' : ' page ajoutée') + ' (jusqu\'au rechargement de la page).');
}

function clearAddedPages() {
  addedPages.forEach((page) => URL.revokeObjectURL(page.src));
  addedPages = [];
  startBook(0);
  showToast('Les pages ajoutées ont été retirées.');
}

let toastTimer = null;

function showToast(text) {
  els.toast.textContent = text;
  els.toast.hidden = false;
  els.toast.classList.remove('is-hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.add('is-hidden'), 4500);
}

// Petite aide affichée quelques secondes au démarrage
function showHint() {
  const touch = window.matchMedia('(pointer: coarse)').matches;
  els.hint.textContent = touch
    ? 'Glissez pour faire pivoter le livre · Balayez ou touchez une page pour la tourner'
    : 'Glissez pour faire pivoter le livre · Cliquez sur une page ou tirez son coin pour la tourner';
  els.hint.hidden = false;
  setTimeout(() => els.hint.classList.add('is-hidden'), 5000);
}

function setLabel(btn, text) {
  btn.title = text;
  btn.setAttribute('aria-label', text);
}

function showMessage(text) {
  els.message.textContent = text;
  els.message.hidden = false;
  els.controls.hidden = true;
}

function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v));
}
