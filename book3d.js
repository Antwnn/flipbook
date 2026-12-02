/* ==========================================================================
   Livre 3D (Three.js) — modèle, animation des pages et interactions souris.
   Inutile de modifier ce fichier : le contenu vient de flipbook.json.
   ========================================================================== */
import * as THREE from 'three';

const PAGE_HEIGHT = 1;
const COVER_OVERHANG = 0.014;   // marge de cadrage de la caméra
const SEGMENTS_X = 32;
const SEGMENTS_Y = 14;
const BEND = 0.75;              // courbure des pages souples pendant qu'elles tournent
const COVER_BEND = 0.3;         // la couverture, plus raide, se courbe moins
const COVER_THICKNESS = 0.003;  // épaisseur d'une couverture souple
const COVER_MARGIN = 0.004;     // débord de la couverture autour des pages
const COVER_RADIUS = 0.006;     // arrondi des coins
const CURL = 0.15;              // courbure naturelle (radians) pour coverCurl = 1
const FAN = 0.022;              // décalage maximal des couches pour fan = 1
const PAGE_GAP = 0.0008;        // place occupée par une page imprimée dans la pile
const MAX_TWIST = 0.9;          // avance du coin qui mène le mouvement
const FLIP_TWIST = 0.35;        // pages tournées par bouton / clavier : léger mouvement en diagonale
const SOFT_DURATION = 0.95;     // secondes
const HARD_DURATION = 1.15;
const EDGE_ZONE = 0.72;         // au-delà de 72 % de la largeur : bord de page saisissable
const PEEK_SOFT = 0.05;         // coin qui se soulève au survol
const PEEK_HARD = 0.025;
const DEFAULT_VIEW = { x: -0.3, y: 0 };
const MAX_TILT = 1.4;
const MIN_ZOOM = 0.45;
const MAX_ZOOM = 2.5;
const PAPER_COLOR = '#fbf9f4';
const LAYER_COLOR = '#ebe9e4';
const MISSING_COLOR = '#d4d4d4';

export class Book3D {
  constructor(container, options) {
    this.container = container;
    this.pages = options.pages;
    this.onFlipRequest = options.onFlipRequest || function () {};
    this.onResize = options.onResize || function () {};
    this.reducedMotion = !!options.reducedMotion;

    this.H = PAGE_HEIGHT;
    this.W = options.ratio * PAGE_HEIGHT;
    this.leafCount = this.pages.length / 2;

    // Réglages du modèle (voir MODEL en haut de app.js)
    const model = options.model || {};
    this.model = {
      thickness: positive(model.thickness, 1 / 40) * this.H,
      layers: Math.max(1, Math.round(positive(model.layers, 12))),
      fan: Math.max(0, num(model.fan, 1)),
      coverCurl: Math.max(0, num(model.coverCurl, 1)),
      coverRoughness: clamp(num(model.coverRoughness, 0.72), 0, 1)
    };
    // Pile : couverture arrière, couches de la tranche, pages imprimées, couverture avant
    const inner = Math.max(0.002, this.model.thickness - 2 * COVER_THICKNESS);
    this.gap = Math.min(PAGE_GAP, (0.35 * inner) / Math.max(1, this.leafCount));
    this.blockThickness = Math.max(0.3 * inner, inner - this.leafCount * this.gap);
    this.stackRight = 1;   // part de l'épaisseur des pages posée à droite / à gauche
    this.stackLeft = 0;

    this.flipped = 0;
    this.landscape = true;
    this.focus = 'right';
    this.offset = -this.W / 2;
    this.offsetTarget = this.offset;
    this.time = 0;
    this.lastFrame = null;

    this.rot = { x: DEFAULT_VIEW.x, y: DEFAULT_VIEW.y };
    this.rotTarget = { x: DEFAULT_VIEW.x, y: DEFAULT_VIEW.y };
    this.rotVel = { x: 0, y: 0 };
    this.zoom = 1;
    this.zoomTarget = 1;
    this.fitDistance = 3;

    this.pointers = new Map();
    this.gesture = null;
    this.lastTap = 0;

    this._initRenderer();
    this._initScene();
    this._buildBook();
    this._initInput();
    this._resize();
    this.resizeObserver = new ResizeObserver(() => this._resize());
    this.resizeObserver.observe(container);
    this.frame = requestAnimationFrame(this._loop);
  }

  // --- API utilisée par app.js -------------------------------------------

  // flipped : nombre de feuilles tournées ; focus : 'left' | 'right' | 'center'
  setState(state, animate) {
    if (state.landscape !== this.landscape) {
      this.landscape = state.landscape;
      this._fit();
    }
    this.focus = state.focus;
    const offsetTarget = this.focus === 'right' ? -this.W / 2 : this.focus === 'left' ? this.W / 2 : 0;
    // Une page à la fois : le livre ne glisse qu'une fois la page à moitié tournée,
    // sinon elle tournerait hors de l'écran
    if (animate && !this.landscape && state.flipped !== this.flipped && offsetTarget !== this.offsetTarget) {
      this.offsetHoldUntil = this.time + SOFT_DURATION * 0.45;
    }
    this.offsetTarget = offsetTarget;
    this.flipped = state.flipped;
    this._syncLeaves(animate);
    if (!animate) this.offset = this.offsetTarget;
  }

  // Supprime le livre (avant d'en reconstruire un, par exemple après l'ajout de pages)
  destroy() {
    this.destroyed = true;
    cancelAnimationFrame(this.frame);
    this.resizeObserver.disconnect();
    this.scene.traverse((object) => {
      if (object.geometry) object.geometry.dispose();
      const materials = Array.isArray(object.material) ? object.material : object.material ? [object.material] : [];
      materials.forEach((material) => {
        if (material.map) material.map.dispose();
        material.dispose();
      });
    });
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.canvas.remove();
  }

  resetView() {
    // Ramène la rotation au tour le plus proche pour éviter de tourner plusieurs fois
    const turns = Math.round(this.rot.y / (Math.PI * 2)) * Math.PI * 2;
    this.rot.y -= turns;
    this.rotTarget.y = DEFAULT_VIEW.y;
    this.rotTarget.x = DEFAULT_VIEW.x;
    this.rotVel.x = this.rotVel.y = 0;
    this.zoomTarget = 1;
  }

  // --- Mise en place -----------------------------------------------------

  _initRenderer() {
    // Lève une erreur si WebGL n'est pas disponible (gérée par app.js)
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 1);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.container.appendChild(renderer.domElement);

    this.renderer = renderer;
    this.canvas = renderer.domElement;
    this.maxAnisotropy = renderer.capabilities.getMaxAnisotropy();

    // Résolution des pages : plus basse sur mobile ou pour les gros livres
    const small = Math.min(window.screen.width, window.screen.height) < 700;
    const pageCount = this.leafCount * 2;
    const size = pageCount > 100 ? 768 : small || pageCount > 24 ? 1024 : 1600;
    this.texH = Math.min(renderer.capabilities.maxTextureSize, size);
    this.texW = Math.round(this.texH * this.W / this.H);
  }

  _initScene() {
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(30, 1, 0.05, 50);

    const hemi = new THREE.HemisphereLight(0xffffff, 0x3a3a3a, 0.9);

    const key = new THREE.DirectionalLight(0xfff6ea, 2.4);
    key.position.set(-1.6, 2.4, 3.2);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    const extent = Math.max(this.W * 2, this.H) * 0.75 + 0.2;
    const cam = key.shadow.camera;
    cam.left = -extent;
    cam.right = extent;
    cam.top = extent;
    cam.bottom = -extent;
    cam.near = 0.5;
    cam.far = 10;
    // Feuilles fermées (recto + verso + tranche) : un biais faible suffit, l'ombre colle au papier
    key.shadow.bias = -0.0002;
    key.shadow.normalBias = 0.0015;

    const fill = new THREE.DirectionalLight(0xeef2ff, 0.9);
    fill.position.set(3, 0.5, 2);
    const back = new THREE.DirectionalLight(0xffffff, 0.8);
    back.position.set(0.5, 1, -3);

    this.scene.add(hemi, key, fill, back);

    // Flottement > rotation utilisateur > recentrage du livre
    this.floatGroup = new THREE.Group();
    this.rotGroup = new THREE.Group();
    this.offsetGroup = new THREE.Group();
    this.rotGroup.rotation.order = 'XYZ';
    this.floatGroup.add(this.rotGroup);
    this.rotGroup.add(this.offsetGroup);
    this.scene.add(this.floatGroup);
  }

  _buildBook() {
    this.leaves = [];
    this.pickables = [];
    const m = this.model;
    // Dos carré collé : reprend la couleur du bord de la couverture
    this.edgeMaterial = new THREE.MeshStandardMaterial({ color: '#33302c', roughness: m.coverRoughness, metalness: 0 });
    this.coverRimMaterial = new THREE.MeshStandardMaterial({ color: '#f3f1ec', roughness: 0.9, metalness: 0, vertexColors: true, side: THREE.DoubleSide });
    this.paperRimMaterial = new THREE.MeshStandardMaterial({ color: PAPER_COLOR, roughness: 0.95, metalness: 0, vertexColors: true, side: THREE.DoubleSide });

    const curl = CURL * m.coverCurl;
    for (let i = 0; i < this.leafCount; i++) {
      const front = this.pages[2 * i];
      const back = this.pages[2 * i + 1];
      const leaf = {
        index: i,
        hard: (i === 0 && !!front.hard) || (i === this.leafCount - 1 && !!back.hard),  // couverture
        progress: 0,      // 0 = à droite, 1 = tournée à gauche
        tween: null,
        dragging: false,
        dir: 1,           // sens du mouvement en cours (1 = vers la gauche)
        twist: FLIP_TWIST,
        peek: 0,
        peekTarget: 0,
        shown: null,
        shownTwist: null
      };
      // Courbure naturelle au repos : le coin opposé au dos se soulève (surtout en haut).
      // Une couverture ne se soulève que lorsqu'elle est sur le dessus de la pile.
      if (leaf.hard && i === 0) {
        leaf.curlRight = curl;
        leaf.curlLeft = 0;
      } else if (leaf.hard) {
        leaf.curlRight = 0;
        leaf.curlLeft = curl;
      } else {
        leaf.curlRight = leaf.curlLeft = curl * 0.6;
      }
      this._buildLeaf(leaf, front, back);
      this.offsetGroup.add(leaf.object);
      this.leaves.push(leaf);
    }
    // Pages imprimées (hors couvertures) : utilisées pour la navigation
    this.contentLeaves = this.leaves.filter((leaf) => !leaf.hard);
    this.contentLeaves.forEach((leaf, slot) => { leaf.slot = slot; });

    this.rightStack = this._buildLayers(1);
    this.leftStack = this._buildLayers(-1);

    const first = this.leaves[0];
    const last = this.leaves[this.leafCount - 1];
    if (this.leafCount > 1 && first.hard && last.hard) {
      this.spine = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), this.edgeMaterial);
      this.spine.castShadow = true;
      this.spine.receiveShadow = true;
      this.offsetGroup.add(this.spine);
    }
  }

  // Une feuille imprimée (page ou couverture souple) qui tourne autour du dos
  _buildLeaf(leaf, front, back) {
    const i = leaf.index;
    const cover = leaf.hard;
    const roughness = cover ? this.model.coverRoughness : 0.9;
    leaf.sheet = new Sheet({
      width: this.W + (cover ? COVER_MARGIN : 0),
      height: this.H + (cover ? 2 * COVER_MARGIN : 0),
      thickness: cover ? COVER_THICKNESS : this.gap * 0.6,
      radius: cover ? COVER_RADIUS : COVER_RADIUS * 0.5,
      segX: SEGMENTS_X,
      segY: SEGMENTS_Y,
      materials: [
        this._pageMaterial(front, 2 * i, roughness),
        this._pageMaterial(back, 2 * i + 1, roughness),
        cover ? this.coverRimMaterial : this.paperRimMaterial
      ],
      rimShade: cover ? 0.85 : 0.7
    });
    const mesh = leaf.sheet.mesh;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.leaf = leaf;
    this.pickables.push(mesh);
    leaf.object = mesh;
  }

  // Couches de papier visibles sur la tranche (côté droit : sign = 1, gauche : -1).
  // Chacune a son décalage en éventail et sa courbure ; les plus profondes sont plus sombres.
  _buildLayers(sign) {
    const m = this.model;
    const n = m.layers;
    const random = seededRandom(sign > 0 ? 7 : 13);
    const spacing = this.blockThickness / n;
    const fan = FAN * m.fan;
    const group = new THREE.Group();
    group.scale.x = sign;
    let curl = CURL * m.coverCurl * 0.5;

    for (let k = 0; k < n; k++) {
      const depth = n > 1 ? k / (n - 1) : 0;    // 0 = couche du dessus
      const shade = 1 - 0.22 * depth;
      const material = new THREE.MeshStandardMaterial({
        color: new THREE.Color(LAYER_COLOR).multiplyScalar(shade),
        roughness: 0.95,
        metalness: 0
      });
      const sheet = new Sheet({
        width: this.W - 0.002 + fan * (0.8 * depth + 0.4 * random()),
        height: this.H - 0.002 + fan * 0.3 * (random() - 0.5),
        yShift: fan * (0.3 * (random() - 0.5) - 0.35 * depth),
        thickness: spacing * 0.62,
        radius: COVER_RADIUS * 0.5,
        segX: 20,
        segY: 8,
        materials: [material, material, this.paperRimMaterial],
        rimShade: 0.45 * shade
      });
      // Courbure décroissante vers le bas de la pile : les couches ne se traversent jamais
      const layerCurl = curl;
      sheet.update((u, yn) => restCurl(layerCurl, u, yn));
      curl *= 1 - (0.6 + 0.8 * random()) / n;
      sheet.mesh.position.z = this.blockThickness - (k + 0.5) * spacing;
      sheet.mesh.castShadow = true;
      sheet.mesh.receiveShadow = true;
      group.add(sheet.mesh);
      this.pickables.push(sheet.mesh);
    }
    this.offsetGroup.add(group);
    return group;
  }

  // --- Textures des pages ------------------------------------------------

  // Les pages impaires sont au verso d'une feuille : on les voit de dos, donc en miroir
  _pageMaterial(page, index, roughness) {
    const texture = this._pageTexture(page, index, index % 2 === 1);
    return new THREE.MeshStandardMaterial({ map: texture, roughness: roughness, metalness: 0 });
  }

  // La page est dessinée dans un canvas : image, page blanche ou « Page introuvable »
  _pageTexture(page, index, mirror) {
    const canvas = document.createElement('canvas');
    canvas.width = this.texW;
    canvas.height = this.texH;
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = this.maxAnisotropy;

    // Pli central : à gauche pour une page de droite, à droite pour une page de gauche
    const gutter = page.hard ? null : index % 2 === 0 ? 'left' : 'right';

    const draw = (img, missing) => {
      const ctx = canvas.getContext('2d');
      const w = canvas.width;
      const h = canvas.height;
      ctx.save();
      // Le verso d'une page souple est vu de dos : on le dessine en miroir
      if (mirror) {
        ctx.translate(w, 0);
        ctx.scale(-1, 1);
      }
      ctx.fillStyle = missing ? MISSING_COLOR : PAPER_COLOR;
      ctx.fillRect(0, 0, w, h);
      if (missing) {
        ctx.fillStyle = '#6b6b6b';
        ctx.font = Math.round(h * 0.03) + 'px -apple-system, "Segoe UI", Roboto, Arial, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('Page introuvable', w / 2, h / 2);
      } else if (img) {
        const iw = img.naturalWidth || w;
        const ih = img.naturalHeight || h;
        // Couverture : remplit toute la face (sans déformation) ; pages : image entière
        const scale = page.hard ? Math.max(w / iw, h / ih) : Math.min(w / iw, h / ih);
        const dw = iw * scale;
        const dh = ih * scale;
        ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
      }
      if (gutter) {
        const gw = w * 0.1;
        const x0 = gutter === 'left' ? 0 : w;
        const grad = ctx.createLinearGradient(x0, 0, gutter === 'left' ? gw : w - gw, 0);
        grad.addColorStop(0, 'rgba(0, 0, 0, 0.2)');
        grad.addColorStop(0.35, 'rgba(0, 0, 0, 0.06)');
        grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = grad;
        ctx.fillRect(gutter === 'left' ? 0 : w - gw, 0, gw, h);
      }
      ctx.restore();
      texture.needsUpdate = true;
      if (index === 0 && page.hard && img) this._sampleCoverColor(ctx, w, h);
    };

    draw(null, false);
    if (page.src) {
      loadImage(page.src).then(
        (img) => draw(img, false),
        () => draw(null, true)
      );
    }
    return texture;
  }

  // La tranche et le dos reprennent la couleur du bord de la couverture
  _sampleCoverColor(ctx, w, h) {
    try {
      const data = ctx.getImageData(0, 0, Math.max(1, Math.round(w * 0.03)), h).data;
      let r = 0, g = 0, b = 0;
      const n = data.length / 4;
      for (let k = 0; k < data.length; k += 4) {
        r += data[k];
        g += data[k + 1];
        b += data[k + 2];
      }
      this.edgeMaterial.color.setRGB(r / n / 255, g / n / 255, b / n / 255, THREE.SRGBColorSpace);
    } catch (err) {
      // Image d'un autre site : couleur par défaut
    }
  }

  // --- Animation des feuilles --------------------------------------------

  // Hauteur (z) de la charnière d'une feuille posée à droite (avant d'être tournée)
  _zRight(leaf) {
    const t = COVER_THICKNESS;
    const stack = t + this.blockThickness * this.stackRight;
    if (leaf.hard) return leaf.index === 0 ? stack + this.contentLeaves.length * this.gap + t / 2 : t / 2;
    return stack + (this.contentLeaves.length - 1 - leaf.slot + 0.5) * this.gap;
  }

  // … et posée à gauche (une fois tournée)
  _zLeft(leaf) {
    const t = COVER_THICKNESS;
    const stack = t + this.blockThickness * this.stackLeft;
    if (leaf.hard) return leaf.index === 0 ? t / 2 : stack + this.contentLeaves.length * this.gap + t / 2;
    return stack + (leaf.slot + 0.5) * this.gap;
  }

  _syncLeaves(animate) {
    const moving = [];
    this.leaves.forEach((leaf) => {
      if (leaf.dragging) return;
      const target = leaf.index < this.flipped ? 1 : 0;
      if ((leaf.tween ? leaf.tween.to : leaf.progress) === target) return;
      moving.push({ leaf: leaf, target: target });
    });

    if (!animate) {
      moving.forEach((m) => {
        m.leaf.progress = m.target;
        m.leaf.tween = null;
        m.leaf.peek = m.leaf.peekTarget = 0;
      });
      return;
    }

    // Vers l'avant : feuilles dans l'ordre ; vers l'arrière : dans l'ordre inverse
    const forward = moving.filter((m) => m.target === 1).sort((a, b) => a.leaf.index - b.leaf.index);
    const backward = moving.filter((m) => m.target === 0).sort((a, b) => b.leaf.index - a.leaf.index);
    const list = forward.concat(backward);
    const stagger = list.length > 1 ? Math.min(0.12, 0.6 / (list.length - 1)) : 0;
    const fast = list.length > 2;
    list.forEach((m, k) => this._tween(m.leaf, m.target, k * stagger, fast));
  }

  _tween(leaf, to, delay, fast) {
    if (!leaf.tween && (leaf.progress <= 0 || leaf.progress >= 1)) {
      leaf.dir = leaf.progress < 0.5 ? 1 : -1;
      if (leaf.peek < 0.002) leaf.twist = FLIP_TWIST;
    }
    // Le coin soulevé au survol devient le début du mouvement
    if (leaf.peek > 0) {
      leaf.progress = this._displayed(leaf);
      leaf.peek = leaf.peekTarget = 0;
    }
    const from = leaf.progress;
    const base = leaf.hard ? HARD_DURATION : SOFT_DURATION;
    const duration = (fast ? base * 0.65 : base) * Math.max(0.35, Math.abs(to - from));
    leaf.tween = { from: from, to: to, start: this.time + delay, duration: duration };
  }

  _displayed(leaf) {
    if (leaf.peek <= 0) return leaf.progress;
    return leaf.progress < 0.5 ? leaf.progress + leaf.peek : leaf.progress - leaf.peek;
  }

  _updateLeaves(dt) {
    const smooth = 1 - Math.exp(-dt * 10);
    this.leaves.forEach((leaf) => {
      const tw = leaf.tween;
      if (tw) {
        const t = (this.time - tw.start) / tw.duration;
        if (t >= 1) {
          leaf.progress = tw.to;
          leaf.tween = null;
        } else if (t > 0) {
          leaf.progress = tw.from + (tw.to - tw.from) * easeInOut(t);
        }
      }
      if (leaf.tween || leaf.dragging) leaf.peekTarget = 0;
      leaf.peek += (leaf.peekTarget - leaf.peek) * smooth;
      if (leaf.peek < 0.0005 && leaf.peekTarget === 0) leaf.peek = 0;
      leaf.d = this._displayed(leaf);
    });

    // Avancement dans le livre : répartit l'épaisseur des pages entre la droite et la gauche.
    // L'épaisseur d'une page qui tourne quitte la pile de droite quand elle se soulève
    // et n'arrive à gauche qu'à l'atterrissage, sous la page : on ne la voit jamais flotter.
    const content = this.contentLeaves;
    const n = Math.max(1, content.length);
    this.stackRight = content.length ? 1 - content.reduce((sum, leaf) => sum + smoothstep(0, 0.2, leaf.d), 0) / n : 1;
    this.stackLeft = content.length ? content.reduce((sum, leaf) => sum + smoothstep(0.8, 1, leaf.d), 0) / n : 0;

    this.leaves.forEach((leaf) => {
      const d = leaf.d;
      leaf.object.position.z = lerp(this._zRight(leaf), this._zLeft(leaf), d);
      if (d === leaf.shown && leaf.twist === leaf.shownTwist) return;
      leaf.shown = d;
      leaf.shownTwist = leaf.twist;
      this._bendLeaf(leaf, d);
    });
  }

  // Chaque rangée de la feuille est une courbe : l'angle augmente de la reliure vers le bord.
  // La longueur de la feuille est conservée, ce qui donne une vraie courbure de papier.
  _bendLeaf(leaf, d) {
    const forward = leaf.dir >= 0;
    const q = forward ? d : 1 - d;
    const lift = q * (1 - q);
    const bend = leaf.hard ? COVER_BEND : BEND;
    const spineAngle = Math.PI * (q - bend * lift);
    const edgeAngle = Math.PI * (q + bend * lift);
    const twist = leaf.hard ? leaf.twist * 0.4 : leaf.twist;
    const curlRight = leaf.curlRight * (1 - d);
    const curlLeft = leaf.curlLeft * d;

    leaf.sheet.update((u, yn) => {
      // Le coin qui mène (bas si twist > 0) se courbe davantage
      const rowEdge = spineAngle + (edgeAngle - spineAngle) * (1 - 2 * yn * twist);
      let a = spineAngle + (rowEdge - spineAngle) * Math.pow(u, 1.5);
      a = Math.min(Math.PI, Math.max(0, a));
      if (!forward) a = Math.PI - a;
      return a + restCurl(curlRight, u, yn) - restCurl(curlLeft, u, yn);
    });
  }

  _updateEdges() {
    // Les couches de la tranche s'amincissent d'un côté et s'épaississent de l'autre
    this._updateStack(this.rightStack, this.stackRight);
    this._updateStack(this.leftStack, this.stackLeft);

    if (!this.spine) return;
    const front = this.leaves[0];
    const back = this.leaves[this.leafCount - 1];
    const t = COVER_THICKNESS;
    const zMin = Math.min(front.object.position.z, back.object.position.z) - t / 2;
    const zMax = Math.max(front.object.position.z, back.object.position.z) + t / 2;
    const s = (front.shown + back.shown) / 2;
    // Légèrement en retrait des faces des couvertures pour éviter le scintillement (z-fighting)
    const inset = 0.0006;
    this.spine.scale.set(t, this.H + 2 * COVER_MARGIN, Math.max(0.0005, zMax - zMin - 2 * inset));
    this.spine.position.set(lerp(-t / 2, t / 2, s), 0, (zMin + zMax) / 2);
  }

  _updateStack(group, amount) {
    group.visible = amount > 0.01;
    group.position.z = COVER_THICKNESS;
    group.scale.z = Math.max(0.001, amount);
  }

  // --- Boucle de rendu ---------------------------------------------------

  _loop = (now) => {
    if (this.destroyed) return;
    this.frame = requestAnimationFrame(this._loop);
    const dt = this.lastFrame === null ? 0 : Math.min(0.05, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    this.time += dt;

    this._updateLeaves(dt);
    this._updateEdges();

    if (!(this.time < this.offsetHoldUntil)) {
      this.offset += (this.offsetTarget - this.offset) * (1 - Math.exp(-dt * 5));
    }
    this.offsetGroup.position.x = this.offset;

    // Rotation à la souris, avec inertie
    const rotating = this.gesture && this.gesture.type === 'rotate';
    if (!rotating) {
      this.rotTarget.x += this.rotVel.x * dt;
      this.rotTarget.y += this.rotVel.y * dt;
      const decay = Math.exp(-dt * 3.5);
      this.rotVel.x *= decay;
      this.rotVel.y *= decay;
    }
    this.rotTarget.x = clamp(this.rotTarget.x, -MAX_TILT, MAX_TILT);
    const follow = 1 - Math.exp(-dt * 14);
    this.rot.x += (this.rotTarget.x - this.rot.x) * follow;
    this.rot.y += (this.rotTarget.y - this.rot.y) * follow;
    this.rotGroup.rotation.x = this.rot.x;
    this.rotGroup.rotation.y = this.rot.y;

    // Flottement léger, le livre reste centré
    if (!this.reducedMotion) {
      const t = this.time;
      this.floatGroup.position.y = Math.sin(t * 1.1) * 0.014;
      this.floatGroup.rotation.x = Math.sin(t * 0.9 + 1) * 0.015;
      this.floatGroup.rotation.z = Math.sin(t * 0.7) * 0.01;
    }

    this.zoom += (this.zoomTarget - this.zoom) * (1 - Math.exp(-dt * 10));
    this.camera.position.set(0, 0, this.fitDistance * this.zoom);
    this.camera.lookAt(0, 0, 0);

    this.renderer.render(this.scene, this.camera);
    if (!this.ready) {
      this.ready = true;
      this.canvas.classList.add('is-ready');
    }
  };

  _resize() {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this._fit();
    this.onResize(w, h);
  }

  // Distance de la caméra pour que le livre (ouvert ou une page) tienne à l'écran
  _fit() {
    const w = (this.landscape ? 2 * this.W : this.W) + 2 * COVER_OVERHANG;
    const h = this.H + 2 * COVER_OVERHANG;
    const tan = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    this.fitDistance = Math.max(h / 2 / tan, w / 2 / (tan * this.camera.aspect)) * 1.2 + 0.05;
  }

  // --- Souris, tactile ---------------------------------------------------

  _initInput() {
    const c = this.canvas;
    c.addEventListener('pointerdown', this._onPointerDown);
    c.addEventListener('pointermove', this._onPointerMove);
    c.addEventListener('pointerup', this._onPointerUp);
    c.addEventListener('pointercancel', this._onPointerUp);
    c.addEventListener('pointerleave', () => {
      if (!this.gesture) this._clearHover();
    });
    c.addEventListener('wheel', this._onWheel, { passive: false });
    c.addEventListener('dblclick', (e) => {
      if (!this._pick(e.clientX, e.clientY)) this.resetView();
    });
    c.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  _ndc(cx, cy) {
    const rect = this.canvas.getBoundingClientRect();
    return new THREE.Vector2(((cx - rect.left) / rect.width) * 2 - 1, -((cy - rect.top) / rect.height) * 2 + 1);
  }

  // Point du livre sous la souris, en coordonnées du livre
  _pick(cx, cy) {
    if (!this.raycaster) this.raycaster = new THREE.Raycaster();
    this.raycaster.setFromCamera(this._ndc(cx, cy), this.camera);
    // Les couches masquées (pile vide d'un côté) ne doivent pas capter les clics
    const hit = this.raycaster.intersectObjects(this.pickables, false).find((h) => isShown(h.object));
    if (!hit) return null;
    const p = this.offsetGroup.worldToLocal(hit.point.clone());
    return { x: p.x, y: p.y };
  }

  // Projection de la souris sur le plan du livre (pour suivre une page saisie)
  _projectToBook(cx, cy, z) {
    this.raycaster.setFromCamera(this._ndc(cx, cy), this.camera);
    const inverse = this.offsetGroup.matrixWorld.clone().invert();
    const ray = this.raycaster.ray.clone().applyMatrix4(inverse);
    const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -z);
    return ray.intersectPlane(plane, new THREE.Vector3());
  }

  _busy() {
    return this.leaves.some((leaf) => leaf.tween);
  }

  // Bord de page que l'on peut attraper pour la tourner à la main
  _grabbable(hit) {
    if (!hit || this._busy()) return null;
    const right = hit.x > 0;
    if (Math.abs(hit.x) / this.W < EDGE_ZONE) return null;
    if (!this.landscape && (this.focus === 'right') !== right) return null;
    const leaf = right ? this.leaves[this.flipped] : this.leaves[this.flipped - 1];
    if (!leaf) return null;
    return { leaf: leaf, dir: right ? 1 : -1, yNorm: clamp(hit.y / this.H, -0.5, 0.5) };
  }

  _clearHover() {
    this.leaves.forEach((leaf) => { leaf.peekTarget = 0; });
    this.canvas.style.cursor = '';
  }

  _hover(cx, cy) {
    const hit = this._pick(cx, cy);
    const grab = this._grabbable(hit);
    this.leaves.forEach((leaf) => { leaf.peekTarget = 0; });
    // Près d'un coin : la page se soulève légèrement
    if (grab && Math.abs(grab.yNorm) > 0.28 && !grab.leaf.dragging) {
      const leaf = grab.leaf;
      if (leaf.peek < 0.002) {
        leaf.dir = leaf.progress < 0.5 ? 1 : -1;
        leaf.twist = -2 * grab.yNorm * MAX_TWIST;
      }
      leaf.peekTarget = leaf.hard ? PEEK_HARD : PEEK_SOFT;
    }
    this.canvas.style.cursor = hit ? 'pointer' : 'grab';
  }

  _pinchDistance() {
    const pts = Array.from(this.pointers.values());
    return pts.length < 2 ? 0 : Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
  }

  _onPointerDown = (e) => {
    if (e.button !== undefined && e.button > 0) return;
    this.canvas.setPointerCapture(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (this.pointers.size === 2) {
      this._releasePage(false);
      this.gesture = { type: 'pinch', dist: this._pinchDistance(), zoom: this.zoomTarget };
      return;
    }
    if (this.pointers.size > 2) return;

    const hit = this._pick(e.clientX, e.clientY);
    const grab = this._grabbable(hit);
    const now = performance.now();
    this.gesture = {
      type: grab ? 'page' : 'rotate',
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      startTime: now,
      lastTime: now,
      moved: false,
      hit: hit,
      grab: grab,
      rotStart: { x: this.rotTarget.x, y: this.rotTarget.y },
      q: 0,
      qVel: 0
    };
    this.rotVel.x = this.rotVel.y = 0;
  };

  _onPointerMove = (e) => {
    if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = this.gesture;
    if (!g) {
      if (e.pointerType === 'mouse') this._hover(e.clientX, e.clientY);
      return;
    }
    if (g.type === 'pinch') {
      const dist = this._pinchDistance();
      if (g.dist > 0 && dist > 0) this.zoomTarget = clamp(g.zoom * g.dist / dist, MIN_ZOOM, MAX_ZOOM);
      return;
    }
    if (e.pointerId !== g.pointerId) return;

    if (!g.moved && Math.hypot(e.clientX - g.startX, e.clientY - g.startY) > 6) {
      g.moved = true;
      this.canvas.style.cursor = 'grabbing';
      if (g.type === 'page') this._startPageDrag(g);
    }
    if (!g.moved) return;

    const now = performance.now();
    const dt = Math.max(1, now - g.lastTime) / 1000;
    const dx = e.clientX - g.lastX;
    const dy = e.clientY - g.lastY;

    if (g.type === 'rotate') {
      const k = 3.5 / Math.max(300, this.canvas.clientHeight);
      this.rotTarget.y += dx * k;
      this.rotTarget.x = clamp(this.rotTarget.x + dy * k, -MAX_TILT, MAX_TILT);
      this.rotVel.y = lerp(this.rotVel.y, (dx * k) / dt, 0.5);
      this.rotVel.x = lerp(this.rotVel.x, (dy * k) / dt, 0.5);
    } else if (g.type === 'page') {
      this._dragPage(g, e.clientX, e.clientY, dt);
    }
    g.lastX = e.clientX;
    g.lastY = e.clientY;
    g.lastTime = now;
  };

  _onPointerUp = (e) => {
    this.pointers.delete(e.pointerId);
    const g = this.gesture;
    if (!g) return;
    if (g.type === 'pinch') {
      if (this.pointers.size === 0) this.gesture = null;
      return;
    }
    if (e.pointerId !== g.pointerId) return;
    this.gesture = null;
    this.canvas.style.cursor = '';

    if (e.type === 'pointercancel') {
      this._releasePage(false, g);
      return;
    }
    if (!g.moved) {
      this._click(g);
      return;
    }
    if (g.type === 'page') {
      const complete = g.q > 0.3 || (g.qVel > 1.2 && g.q > 0.04);
      this._releasePage(complete, g);
      return;
    }

    // Balayage rapide au doigt : tourne la page au lieu de faire pivoter le livre
    const elapsed = performance.now() - g.startTime;
    const dx = e.clientX - g.startX;
    const dy = e.clientY - g.startY;
    if (g.pointerType !== 'mouse' && elapsed < 350 && Math.abs(dx) > 40 && Math.abs(dx) > 1.5 * Math.abs(dy)) {
      this.rotTarget.x = g.rotStart.x;
      this.rotTarget.y = g.rotStart.y;
      this.rotVel.x = this.rotVel.y = 0;
      this.onFlipRequest(dx < 0 ? 'next' : 'prev');
      return;
    }
    // Relâché sans élan : pas d'inertie
    if (performance.now() - g.lastTime > 80) this.rotVel.x = this.rotVel.y = 0;
  };

  _click(g) {
    const hit = g.hit;
    if (!hit) {
      // Double tape dans le vide : recentrer la vue
      if (g.pointerType !== 'mouse') {
        const now = performance.now();
        if (now - this.lastTap < 320) this.resetView();
        this.lastTap = now;
      }
      return;
    }
    let next;
    if (g.grab) next = g.grab.dir > 0;
    else if (this.landscape) next = hit.x > 0;
    else next = hit.x > (this.focus === 'right' ? this.W / 2 : -this.W / 2);
    this.onFlipRequest(next ? 'next' : 'prev');
  }

  _startPageDrag(g) {
    const leaf = g.grab.leaf;
    if (leaf.tween) {
      g.type = 'rotate';
      return;
    }
    if (leaf.peek < 0.002) {
      leaf.dir = leaf.progress < 0.5 ? 1 : -1;
      leaf.twist = -2 * g.grab.yNorm * MAX_TWIST;
    }
    leaf.progress = this._displayed(leaf);
    leaf.peek = leaf.peekTarget = 0;
    leaf.dragging = true;
    g.grabX = g.hit.x;
    g.planeZ = leaf.object.position.z;
    g.q = g.grab.dir > 0 ? leaf.progress : 1 - leaf.progress;
  }

  _dragPage(g, cx, cy, dt) {
    const p = this._projectToBook(cx, cy, g.planeZ);
    if (!p) return;
    const leaf = g.grab.leaf;
    let q = g.grab.dir > 0
      ? (g.grabX - p.x) / (g.grabX + this.W)
      : (p.x - g.grabX) / (this.W - g.grabX);
    q = clamp(q, 0, 1);
    g.qVel = lerp(g.qVel, (q - g.q) / dt, 0.5);
    g.q = q;
    leaf.progress = g.grab.dir > 0 ? q : 1 - q;
  }

  // Fin d'une page tenue à la main : elle tourne ou retombe
  _releasePage(complete, g) {
    g = g || this.gesture;
    if (!g || g.type !== 'page' || !g.grab || !g.grab.leaf.dragging) return;
    g.grab.leaf.dragging = false;
    if (complete) this.onFlipRequest(g.grab.dir > 0 ? 'next' : 'prev');
    this._syncLeaves(true);
  }

  _onWheel = (e) => {
    e.preventDefault();
    const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    this.zoomTarget = clamp(this.zoomTarget * Math.exp(delta * 0.0015), MIN_ZOOM, MAX_ZOOM);
  };
}

// --- Utilitaires -----------------------------------------------------------

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = reject;
    // Image d'un autre site : sans autorisation (CORS), elle ne pourrait pas être affichée en 3D
    if (new URL(src, location.href).origin !== location.origin) img.crossOrigin = 'anonymous';
    img.src = src;
  });
}

// Feuille avec une épaisseur (recto, verso et tranche) que l'on peut courber.
// Sa forme est donnée par l'angle de la feuille en chaque point, de la reliure (u = 0)
// jusqu'au bord libre (u = 1) ; yn va de -0.5 (bas) à 0.5 (haut).
class Sheet {
  constructor(o) {
    const nx = o.segX;
    const ny = o.segY;
    const cols = nx + 1;
    const count = cols * (ny + 1);
    this.w = o.width;
    this.h = o.height;
    this.t = o.thickness;
    this.yShift = o.yShift || 0;
    this.nx = nx;
    this.ny = ny;
    this.count = count;

    // Grille à plat ; les deux coins du côté libre sont arrondis
    const fx = new Float32Array(count);
    const fy = new Float32Array(count);
    const r = Math.min(o.radius || 0, this.w / 4, this.h / 4);
    for (let iy = 0; iy <= ny; iy++) {
      for (let ix = 0; ix <= nx; ix++) {
        const i = iy * cols + ix;
        let x = (ix / nx) * this.w;
        let y = (0.5 - iy / ny) * this.h;
        if (r > 0 && x > this.w - r && Math.abs(y) > this.h / 2 - r) {
          const cx = this.w - r;
          const cy = Math.sign(y) * (this.h / 2 - r);
          const dist = Math.hypot(x - cx, y - cy);
          if (dist > r) {
            x = cx + ((x - cx) / dist) * r;
            y = cy + ((y - cy) / dist) * r;
          }
        }
        fx[i] = x;
        fy[i] = y;
      }
    }
    this.fx = fx;
    this.fy = fy;

    // Contour de la feuille, pour construire la tranche
    const ring = [];
    for (let ix = 0; ix <= nx; ix++) ring.push(ix);
    for (let iy = 1; iy <= ny; iy++) ring.push(iy * cols + nx);
    for (let ix = nx - 1; ix >= 0; ix--) ring.push(ny * cols + ix);
    for (let iy = ny - 1; iy > 0; iy--) ring.push(iy * cols);
    this.ring = ring;

    const total = 2 * count + 2 * ring.length;
    const uv = new Float32Array(total * 2);
    const color = new Float32Array(total * 3).fill(1);
    for (let i = 0; i < count; i++) {
      const u = fx[i] / this.w;
      const v = fy[i] / this.h + 0.5;
      uv[i * 2] = uv[(count + i) * 2] = u;
      uv[i * 2 + 1] = uv[(count + i) * 2 + 1] = v;
    }
    // Tranche : plus sombre côté verso, ce qui dessine une fine ligne d'ombre entre les feuilles
    const shade = o.rimShade === undefined ? 0.7 : o.rimShade;
    for (let k = 0; k < ring.length; k++) {
      const j = (2 * count + 2 * k + 1) * 3;
      color[j] = color[j + 1] = color[j + 2] = shade;
    }

    const index = [];
    for (let iy = 0; iy < ny; iy++) {
      for (let ix = 0; ix < nx; ix++) {
        const a = iy * cols + ix;
        index.push(a, a + cols, a + 1, a + cols, a + cols + 1, a + 1);
      }
    }
    const frontLength = index.length;
    for (let iy = 0; iy < ny; iy++) {
      for (let ix = 0; ix < nx; ix++) {
        const a = count + iy * cols + ix;
        index.push(a, a + 1, a + cols, a + cols, a + 1, a + cols + 1);
      }
    }
    for (let k = 0; k < ring.length; k++) {
      const f0 = 2 * count + 2 * k;
      const f1 = 2 * count + 2 * ((k + 1) % ring.length);
      index.push(f0, f0 + 1, f1, f0 + 1, f1 + 1, f1);
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(total * 3), 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geometry.setAttribute('color', new THREE.BufferAttribute(color, 3));
    geometry.setIndex(index);
    geometry.addGroup(0, frontLength, 0);
    geometry.addGroup(frontLength, frontLength, 1);
    geometry.addGroup(2 * frontLength, ring.length * 6, 2);
    this.geometry = geometry;
    this.mesh = new THREE.Mesh(geometry, o.materials);
    this.update(() => 0);
  }

  update(angleAt) {
    const cols = this.nx + 1;
    const half = this.t / 2;
    const count = this.count;
    const pos = this.geometry.attributes.position.array;

    for (let iy = 0; iy <= this.ny; iy++) {
      let x = 0;
      let z = 0;
      let prev = 0;
      for (let ix = 0; ix <= this.nx; ix++) {
        const i = iy * cols + ix;
        const yn = this.fy[i] / this.h;
        const fx = this.fx[i];
        let a;
        if (ix === 0) {
          a = angleAt(0, yn);
        } else {
          a = angleAt((prev + fx) / 2 / this.w, yn);
          x += Math.cos(a) * (fx - prev);
          z += Math.sin(a) * (fx - prev);
        }
        prev = fx;
        // Recto et verso de part et d'autre de la surface moyenne
        const nx = -Math.sin(a) * half;
        const nz = Math.cos(a) * half;
        const y = this.fy[i] + this.yShift;
        pos[i * 3] = x + nx;
        pos[i * 3 + 1] = y;
        pos[i * 3 + 2] = z + nz;
        const j = (count + i) * 3;
        pos[j] = x - nx;
        pos[j + 1] = y;
        pos[j + 2] = z - nz;
      }
    }

    for (let k = 0; k < this.ring.length; k++) {
      const src = this.ring[k] * 3;
      const back = (count + this.ring[k]) * 3;
      const f = (2 * count + 2 * k) * 3;
      for (let c = 0; c < 3; c++) {
        pos[f + c] = pos[src + c];
        pos[f + 3 + c] = pos[back + c];
      }
    }

    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.computeVertexNormals();
    this.geometry.computeBoundingSphere();
  }
}

// Courbure naturelle d'une feuille au repos : le bord libre se soulève, surtout en haut
function restCurl(curl, u, yn) {
  return curl ? curl * u * u * (0.35 + 0.65 * (yn + 0.5)) : 0;
}

// Hasard reproductible : la tranche est identique à chaque chargement
function seededRandom(seed) {
  let s = seed >>> 0;
  return function () {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function num(value, fallback) {
  return typeof value === 'number' && isFinite(value) ? value : fallback;
}

function positive(value, fallback) {
  const v = num(value, fallback);
  return v > 0 ? v : fallback;
}

// Un objet est affiché si lui et tous ses parents sont visibles
function isShown(object) {
  for (let o = object; o; o = o.parent) {
    if (!o.visible) return false;
  }
  return true;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v));
}

function easeInOut(t) {
  return -(Math.cos(Math.PI * t) - 1) / 2;
}
