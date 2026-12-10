// ================== CONFIGURAÇÃO ==================
const CONFIG = {
  author: 'Bruna B. da Rocha', // aparece nos créditos do mapa
  // Vista inicial (usada na primeira vez; depois o app lembra onde você parou)
  fallbackCenter: [-49.316, -28.735],
  fallbackZoom: 14,
  // Cores oferecidas para os desenhos (a primeira é a padrão)
  colors: ['#5ED3BE', '#FFD43B', '#E5484D', '#3D8BFF', '#3DDC84', '#F08C2E', '#B47CFF', '#FFFFFF'],
  defaultZone: 22, // fuso UTM sugerido quando não dá para calcular pelo local
  maxCacheTiles: 6000, // limite de imagens de mapa guardadas de uma vez para uso offline
};
// ==================================================

const $ = (id) => document.getElementById(id);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const STORE_KEY = 'webgis-desenhar.v1';
const VIEW_KEY = 'webgis-desenhar.view';
const TILE_CACHE = 'desenhar-tiles';

// ---------- Avisos ----------
const banner = $('banner');
function showBanner(msg, ms = 9000) {
  banner.textContent = msg;
  banner.style.display = 'block';
  clearTimeout(showBanner.t);
  showBanner.t = setTimeout(() => (banner.style.display = 'none'), ms);
}

// ---------- Números ----------
const fmtNum = (n, d = 2, group = true) =>
  n.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d, useGrouping: group });
const fmtLen = (m) => (m >= 1000 ? `${fmtNum(m / 1000, 3)} km` : `${fmtNum(m, 1)} m`);
function fmtArea(a) {
  if (a >= 1e6) return `${fmtNum(a / 1e6, 3)} km²`;
  if (a >= 1e4) return `${fmtNum(a / 1e4, 2)} ha`;
  return `${fmtNum(a, 1)} m²`;
}
const utmNum = (n) => fmtNum(n, 2, false); // sem separador de milhar: dá para colar no QGIS e no Excel
// Aceita 664450,91 | 664450.91 | 664.450,91
function parseNum(t) {
  let s = String(t ?? '').trim().replace(/\s/g, '');
  if (!s) return NaN;
  if (s.includes(',') && s.includes('.')) s = s.replace(/\./g, '').replace(',', '.');
  else if (s.includes(',')) s = s.replace(',', '.');
  else if ((s.match(/\./g) || []).length > 1) s = s.replace(/\./g, '');
  return /^[-+]?\d*\.?\d+$/.test(s) ? Number(s) : NaN;
}
function hexToRgba(hex, a) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}
const ACCENT = '#5ED3BE';
const lonLat = (c) => ol.proj.toLonLat(c);

async function copyText(text, okMsg = 'Copiado.') {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch { /* sem cópia */ }
    ta.remove();
  }
  showBanner(okMsg, 3000);
}
function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
const safeName = (s) => (String(s || 'desenho').normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'desenho').slice(0, 40);

// ---------- Mapas de fundo ----------
const ESRI = { imagery: 'World_Imagery', street: 'World_Street_Map' };
const esriUrl = (service) => `https://server.arcgisonline.com/ArcGIS/rest/services/${service}/MapServer/tile/{z}/{y}/{x}`;
const esriTiles = (key, attr, visible) =>
  new ol.layer.Tile({
    source: new ol.source.XYZ({ url: esriUrl(ESRI[key]), maxZoom: 19, attributions: attr, crossOrigin: 'anonymous' }),
    visible,
    properties: { key },
  });
const baseLayers = {
  street: esriTiles('street', `Autoria: ${CONFIG.author}; Base Map: Esri.WorldStreetMap`, false),
  imagery: esriTiles('imagery', `Autoria: ${CONFIG.author}; Fontes: BaseMap: Esri.WorldImagery`, true),
};

// ---------- Camada do desenho ----------
const source = new ol.source.Vector();
const geojson = new ol.format.GeoJSON();
let selected = null; // feição selecionada
let labelField = 'nome'; // atributo mostrado como rótulo ('' = nenhum); guardado em cada desenho
let newColor = CONFIG.colors[0];

const TYPE_LABEL = { Point: 'Ponto', LineString: 'Linha', Polygon: 'Área', Box: 'Retângulo', Circle: 'Círculo' };
function kindOf(f) {
  const t = f.get('tipo');
  if (t) return t;
  const g = f.getGeometry();
  const gt = g ? g.getType() : '';
  return /Point/.test(gt) ? 'Ponto' : /Line/.test(gt) ? 'Linha' : 'Área';
}

// ---------- Rótulos ----------
// Texto do rótulo da feição, conforme o atributo escolhido
function labelText(f) {
  if (!labelField) return '';
  if (labelField === 'tipo') return kindOf(f);
  if (labelField === '@medida') {
    const g = f.getGeometry();
    const t = g ? g.getType() : '';
    return /Line/.test(t) ? fmtLen(ol.sphere.getLength(g)) : /Polygon/.test(t) ? fmtArea(ol.sphere.getArea(g)) : '';
  }
  const v = f.get(labelField);
  if (v == null || v === '') return '';
  if (typeof v === 'number') return v.toLocaleString('pt-BR', { maximumFractionDigits: 3 });
  if (typeof v === 'boolean') return v ? 'Sim' : 'Não';
  return String(v);
}
// Opções da lista: as fixas e mais os atributos que as feições do desenho têm (ex.: colunas de um shapefile)
const LABEL_FIXED = [['', 'Nenhum'], ['nome', 'Nome'], ['descricao', 'Descrição'], ['tipo', 'Tipo'], ['@medida', 'Comprimento / área']];
const LABEL_SKIP = new Set(['cor', 'criado', ...LABEL_FIXED.map(([k]) => k)]);
function renderLabelOptions() {
  const keys = new Set();
  for (const f of source.getFeatures()) {
    for (const k of f.getKeys()) if (!LABEL_SKIP.has(k) && k !== f.getGeometryName()) keys.add(k);
  }
  if (labelField && !LABEL_SKIP.has(labelField)) keys.add(labelField); // mantém a escolha mesmo se sumir do desenho
  const opt = ([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`;
  const extra = [...keys].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const html = LABEL_FIXED.map(opt).join('')
    + (extra.length ? `<optgroup label="Atributos da tabela">${extra.map((k) => opt([k, k])).join('')}</optgroup>` : '');
  const sel = $('opt-label');
  if (sel.dataset.html !== html) { sel.innerHTML = html; sel.dataset.html = html; }
  sel.value = labelField;
}

function featureStyle(f) {
  const g = f.getGeometry();
  if (!g) return null;
  const color = f.get('cor') || CONFIG.colors[0];
  const isSel = f === selected;
  const type = g.getType();
  const isPoint = /Point/.test(type);
  const label = labelText(f);
  const text = label
    ? new ol.style.Text({
        text: label,
        font: '700 12px Manrope, "Segoe UI", sans-serif',
        fill: new ol.style.Fill({ color: '#fff' }),
        stroke: new ol.style.Stroke({ color: 'rgba(12, 20, 26, 0.9)', width: 3.5 }),
        offsetY: isPoint ? -18 : 0,
        overflow: true,
        placement: /Line/.test(type) ? 'line' : 'point',
      })
    : undefined;
  const styles = [];
  if (isSel) {
    styles.push(new ol.style.Style({
      stroke: new ol.style.Stroke({ color: 'rgba(255,255,255,0.85)', width: 7 }),
      image: new ol.style.Circle({ radius: 11, fill: new ol.style.Fill({ color: 'rgba(255,255,255,0.85)' }) }),
    }));
  }
  styles.push(new ol.style.Style({
    stroke: new ol.style.Stroke({ color, width: /Line/.test(type) ? 3.5 : 2.5 }),
    fill: new ol.style.Fill({ color: hexToRgba(color, isSel ? 0.35 : 0.25) }),
    image: new ol.style.Circle({
      radius: 7,
      fill: new ol.style.Fill({ color }),
      stroke: new ol.style.Stroke({ color: '#fff', width: 2 }),
    }),
    text,
  }));
  if (isSel && !isPoint) {
    styles.push(new ol.style.Style({
      image: new ol.style.Circle({ radius: 4.5, fill: new ol.style.Fill({ color: '#fff' }), stroke: new ol.style.Stroke({ color, width: 2 }) }),
      geometry: (feat) => {
        const gg = feat.getGeometry();
        const t = gg.getType();
        const cs = t === 'Polygon' ? gg.getCoordinates().flat()
          : t === 'MultiPolygon' ? gg.getCoordinates().flat(2)
          : t === 'MultiLineString' ? gg.getCoordinates().flat()
          : gg.getCoordinates();
        return new ol.geom.MultiPoint(cs);
      },
    }));
  }
  return styles;
}
const drawLayer = new ol.layer.Vector({ source, style: featureStyle, zIndex: 100 });

// Marcador do conversor de coordenadas e posição do GPS
const markerSource = new ol.source.Vector();
const markerLayer = new ol.layer.Vector({
  source: markerSource,
  zIndex: 200,
  style: (f) => f.get('kind') === 'accuracy'
    ? new ol.style.Style({ fill: new ol.style.Fill({ color: 'rgba(61,139,255,0.15)' }), stroke: new ol.style.Stroke({ color: 'rgba(61,139,255,0.6)', width: 1 }) })
    : f.get('kind') === 'gps'
      ? new ol.style.Style({ image: new ol.style.Circle({ radius: 7, fill: new ol.style.Fill({ color: '#3D8BFF' }), stroke: new ol.style.Stroke({ color: '#fff', width: 2.5 }) }) })
      : [
          new ol.style.Style({ image: new ol.style.Circle({ radius: 12, stroke: new ol.style.Stroke({ color: ACCENT, width: 2.5 }) }) }),
          new ol.style.Style({ image: new ol.style.Circle({ radius: 3, fill: new ol.style.Fill({ color: ACCENT }) }) }),
        ],
});

// ---------- Mapa ----------
function readStartView() {
  const m = location.hash.match(/^#map=(\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)/);
  if (m) return { zoom: Number(m[1]), center: [Number(m[3]), Number(m[2])] };
  try {
    const v = JSON.parse(localStorage.getItem(VIEW_KEY));
    if (v && Array.isArray(v.center)) return v;
  } catch { /* primeira vez */ }
  return null;
}
const startView = readStartView();

// Botão “minha localização” junto do zoom
class LocateControl extends ol.control.Control {
  constructor() {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.title = 'Minha localização';
    btn.setAttribute('aria-label', 'Minha localização');
    btn.setAttribute('aria-pressed', 'false');
    btn.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
    const el = document.createElement('div');
    el.className = 'ol-locate ol-unselectable ol-control';
    el.appendChild(btn);
    super({ element: el });
    btn.addEventListener('click', () => toggleLocate(btn));
  }
}

const controlOptions = {
  zoomOptions: { zoomInTipLabel: 'Aproximar', zoomOutTipLabel: 'Afastar' },
  attributionOptions: { tipLabel: 'Atribuições' },
  rotateOptions: { tipLabel: 'Restaurar o norte' },
};
const defaultControls = ol.control.defaults && ol.control.defaults.defaults
  ? ol.control.defaults.defaults(controlOptions)
  : ol.control.defaults(controlOptions);

const map = new ol.Map({
  target: 'map',
  layers: [...Object.values(baseLayers), drawLayer, markerLayer],
  view: new ol.View({
    center: ol.proj.fromLonLat(startView ? startView.center : CONFIG.fallbackCenter),
    zoom: startView ? startView.zoom : CONFIG.fallbackZoom,
    maxZoom: 21,
  }),
  controls: defaultControls.extend([new ol.control.ScaleLine({ units: 'metric' }), new LocateControl()]),
});

// Guarda a vista no endereço e no aparelho
map.on('moveend', () => {
  const v = map.getView();
  const [lon, lat] = lonLat(v.getCenter());
  history.replaceState(null, '', `#map=${v.getZoom().toFixed(2)}/${lat.toFixed(5)}/${lon.toFixed(5)}`);
  try { localStorage.setItem(VIEW_KEY, JSON.stringify({ center: [lon, lat], zoom: v.getZoom() })); } catch { /* sem espaço */ }
});

// Margens do enquadramento: descontam o painel flutuante
function fitPadding() {
  const p = $('panel');
  const desktop = window.matchMedia('(min-width: 761px)').matches;
  const left = desktop && !document.body.classList.contains('panel-collapsed') ? p.offsetWidth + 48 : 40;
  return [60, 60, 90, left];
}
function fitExtent(ext, maxZoom = 18) {
  if (!ext || ol.extent.isEmpty(ext)) return;
  map.getView().fit(ext, { padding: fitPadding(), maxZoom, duration: 400 });
}

// =====================================================================
//  Salvar no aparelho (localStorage) e histórico (desfazer/refazer)
// =====================================================================
const EMPTY = '{"type":"FeatureCollection","features":[]}';
function loadStore() {
  try {
    const s = JSON.parse(localStorage.getItem(STORE_KEY));
    if (s && s.docs) return s;
  } catch { /* nada salvo ainda */ }
  return { current: null, docs: {} };
}
let store = loadStore();
let currentId = null;
let lastState = EMPTY;
let undoStack = [];
let redoStack = [];
let loading = false;

const serialize = () => JSON.stringify(geojson.writeFeaturesObject(source.getFeatures(), { featureProjection: 'EPSG:3857', decimals: 8 }));

function persist() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(store));
    const t = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    const st = $('save-status');
    st.textContent = `Salvo neste aparelho às ${t}.`;
    st.classList.add('ok');
    return true;
  } catch {
    showBanner('Não foi possível salvar: a memória do navegador está cheia. Baixe o desenho em arquivo e apague desenhos antigos na aba Salvar.', 20000);
    return false;
  }
}

// Registra o estado atual depois de qualquer mudança
function commit() {
  if (loading || !currentId) return;
  const now = serialize();
  if (now === lastState) return;
  undoStack.push(lastState);
  if (undoStack.length > 100) undoStack.shift();
  redoStack = [];
  lastState = now;
  const doc = store.docs[currentId];
  doc.data = now;
  doc.count = source.getFeatures().length;
  doc.updated = Date.now();
  persist();
  updateUndoButtons();
  renderDocs();
}
let commitTimer = null;
const commitSoon = () => { clearTimeout(commitTimer); commitTimer = setTimeout(commit, 500); };
const flushCommit = () => { if (commitTimer) { clearTimeout(commitTimer); commitTimer = null; commit(); } };

function loadState(text) {
  loading = true;
  const selId = selected && selected.getId();
  source.clear();
  try {
    source.addFeatures(geojson.readFeatures(text, { featureProjection: 'EPSG:3857' }));
  } catch {
    showBanner('Este desenho salvo está danificado e não pôde ser aberto.');
  }
  loading = false;
  select(selId ? source.getFeatureById(selId) : null);
  renderFeatures();
}

function undo() {
  flushCommit();
  if (!undoStack.length) return;
  redoStack.push(lastState);
  lastState = undoStack.pop();
  applyHistory();
}
function redo() {
  if (!redoStack.length) return;
  undoStack.push(lastState);
  lastState = redoStack.pop();
  applyHistory();
}
function applyHistory() {
  loadState(lastState);
  const doc = store.docs[currentId];
  doc.data = lastState;
  doc.count = source.getFeatures().length;
  doc.updated = Date.now();
  persist();
  updateUndoButtons();
  renderDocs();
}
function updateUndoButtons() {
  $('undo-btn').disabled = !undoStack.length;
  $('redo-btn').disabled = !redoStack.length;
}
$('undo-btn').addEventListener('click', undo);
$('redo-btn').addEventListener('click', redo);

// ---------- Vários desenhos ----------
const newId = () => 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
function openDoc(id) {
  flushCommit();
  if (!store.docs[id]) return;
  currentId = id;
  store.current = id;
  undoStack = [];
  redoStack = [];
  lastState = store.docs[id].data || EMPTY;
  labelField = store.docs[id].label ?? 'nome';
  drawLayer.changed();
  select(null);
  loadState(lastState);
  $('doc-name').value = store.docs[id].name;
  persist();
  updateUndoButtons();
  renderDocs();
}
function createDoc(name, data = EMPTY) {
  const id = newId();
  store.docs[id] = { name, data, count: 0, updated: Date.now(), created: Date.now() };
  try { store.docs[id].count = JSON.parse(data).features.length; } catch { /* vazio */ }
  openDoc(id);
  return id;
}
function uniqueName(base) {
  const names = new Set(Object.values(store.docs).map((d) => d.name));
  if (!names.has(base)) return base;
  let i = 2;
  while (names.has(`${base} (${i})`)) i++;
  return `${base} (${i})`;
}
const fmtDate = (t) => new Date(t).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

function renderDocs() {
  const ul = $('doc-list');
  const docs = Object.entries(store.docs).sort((a, b) => b[1].updated - a[1].updated);
  ul.innerHTML = docs.map(([id, d]) => `
    <li class="${id === currentId ? 'current' : ''}">
      <div class="dinfo"><div class="dname">${esc(d.name)}</div>
      <div class="dmeta">${d.count || 0} ${d.count === 1 ? 'feição' : 'feições'} · ${fmtDate(d.updated)}${id === currentId ? ' · aberto' : ''}</div></div>
      ${id === currentId ? '' : `<button class="small" type="button" data-open="${id}">Abrir</button>`}
      <button class="small danger" type="button" data-del="${id}" aria-label="Excluir ${esc(d.name)}">Excluir</button>
    </li>`).join('');
}
$('doc-list').addEventListener('click', (e) => {
  const open = e.target.closest('[data-open]');
  const del = e.target.closest('[data-del]');
  if (open) { openDoc(open.dataset.open); showBanner(`Desenho “${store.docs[currentId].name}” aberto.`, 3000); }
  if (del) {
    const id = del.dataset.del;
    const d = store.docs[id];
    if (!confirm(`Excluir o desenho “${d.name}” deste aparelho? Isso não pode ser desfeito.`)) return;
    delete store.docs[id];
    if (id === currentId) {
      currentId = null;
      const next = Object.entries(store.docs).sort((a, b) => b[1].updated - a[1].updated)[0];
      if (next) openDoc(next[0]); else createDoc('Meu desenho');
    } else {
      persist();
      renderDocs();
    }
  }
});
$('doc-name').addEventListener('input', () => {
  const d = store.docs[currentId];
  if (!d) return;
  d.name = $('doc-name').value.trim() || 'Sem nome';
  d.updated = Date.now();
  persist();
  renderDocs();
});
$('doc-new').addEventListener('click', () => {
  createDoc(uniqueName('Novo desenho'));
  $('doc-name').focus();
  $('doc-name').select();
});
$('doc-dup').addEventListener('click', () => {
  flushCommit();
  const d = store.docs[currentId];
  createDoc(uniqueName(`${d.name} – cópia`), d.data);
  showBanner('Cópia criada e aberta.', 3000);
});

// Outra aba do navegador mexeu nos desenhos
window.addEventListener('storage', (e) => {
  if (e.key !== STORE_KEY) return;
  store = loadStore();
  if (!store.docs[currentId]) {
    const next = Object.keys(store.docs)[0];
    if (next) openDoc(next); else createDoc('Meu desenho');
    return;
  }
  const data = store.docs[currentId].data;
  const label = store.docs[currentId].label ?? 'nome';
  if (label !== labelField) { labelField = label; drawLayer.changed(); renderLabelOptions(); }
  if (data !== lastState) { lastState = data; loadState(data); }
  $('doc-name').value = store.docs[currentId].name;
  renderDocs();
});

// =====================================================================
//  Ferramentas de desenho
// =====================================================================
let tool = 'select';
let draw = null;
let snap = null;
let liveTip = null;
const selCollection = new ol.Collection();
const modify = new ol.interaction.Modify({ features: selCollection, pixelTolerance: 12 });
const translate = new ol.interaction.Translate({ features: selCollection, hitTolerance: 6 });
map.addInteraction(translate); // a edição de vértices fica depois, para ter prioridade sobre o mover
map.addInteraction(modify);
modify.on('modifyend', () => { recalcCircle(); commit(); });
translate.on('translateend', commit);

// Um círculo editado deixa de ser círculo perfeito: o raio salvo é removido
function recalcCircle() {
  if (selected && selected.get('tipo') === 'Círculo' && selected.get('raio_m') != null) selected.unset('raio_m');
}

function resetSnap() {
  if (snap) map.removeInteraction(snap);
  snap = new ol.interaction.Snap({ source, pixelTolerance: 12 });
  snap.setActive($('opt-snap').checked);
  map.addInteraction(snap); // o imã precisa ser a última interação
}

function newTip() {
  const el = document.createElement('div');
  el.className = 'measure-tip';
  const ov = new ol.Overlay({ element: el, offset: [0, -14], positioning: 'bottom-center', stopEvent: false });
  map.addOverlay(ov);
  return ov;
}
function clearTip() {
  if (liveTip) { map.removeOverlay(liveTip); liveTip = null; }
}

const DRAW_TEXT = {
  Point: 'Ponto: toque no mapa para marcar',
  LineString: 'Linha: toque para cada vértice',
  Polygon: 'Área: toque para cada vértice',
  Box: 'Retângulo: toque em dois cantos',
  Circle: 'Círculo: toque no centro e depois na borda',
};
function sketchStyle() {
  const c = newColor;
  return new ol.style.Style({
    stroke: new ol.style.Stroke({ color: c, width: 2.5, lineDash: [6, 5] }),
    fill: new ol.style.Fill({ color: hexToRgba(c, 0.2) }),
    image: new ol.style.Circle({ radius: 6, fill: new ol.style.Fill({ color: c }), stroke: new ol.style.Stroke({ color: '#fff', width: 2 }) }),
  });
}

function setTool(t) {
  if (draw) { draw.abortDrawing(); map.removeInteraction(draw); draw = null; }
  clearTip();
  tool = t;
  document.querySelectorAll('#tool-grid .tool').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tool === t)));
  const editing = t === 'select';
  modify.setActive(editing);
  translate.setActive(editing);
  $('draw-bar').hidden = editing;
  $('draw-hint').textContent = editing
    ? 'Clique numa feição para editar: arraste para mover, puxe os vértices para mudar a forma.'
    : t === 'Point' ? 'Clique no mapa para marcar cada ponto. Esc volta ao modo de edição.'
      : t === 'Box' || t === 'Circle' ? 'Clique e solte em dois lugares do mapa. Esc cancela.'
        : 'Clique para cada vértice e dê dois cliques para terminar. Backspace apaga o último ponto, Esc cancela.';
  if (editing) { resetSnap(); return; }
  if (pickMode) setPick(false);

  const freehand = $('opt-freehand').checked && (t === 'LineString' || t === 'Polygon');
  const opts = { type: t === 'Box' ? 'Circle' : t, style: sketchStyle(), freehand, stopClick: true };
  if (t === 'Box') opts.geometryFunction = ol.interaction.Draw.createBox();
  draw = new ol.interaction.Draw(opts);
  map.addInteraction(draw);
  resetSnap();

  const multi = t === 'LineString' || t === 'Polygon';
  $('draw-bar-text').textContent = DRAW_TEXT[t];
  $('db-undo').hidden = !multi;
  $('db-finish').hidden = !multi;

  let key;
  draw.on('drawstart', (e) => {
    if (t === 'Point') return;
    liveTip = newTip();
    const g = e.feature.getGeometry();
    key = g.on('change', () => {
      let txt = '';
      let pos = g.getLastCoordinate ? g.getLastCoordinate() : null;
      if (t === 'LineString') txt = fmtLen(ol.sphere.getLength(g));
      else if (t === 'Circle') {
        const poly = ol.geom.Polygon.fromCircle(g, 64);
        txt = `raio ${fmtLen(geodesicRadius(g))} · ${fmtArea(ol.sphere.getArea(poly))}`;
        pos = g.getCenter();
      } else {
        txt = fmtArea(ol.sphere.getArea(g));
        pos = ol.extent.getCenter(g.getExtent());
      }
      liveTip.getElement().textContent = txt;
      liveTip.setPosition(pos);
    });
  });
  draw.on('drawabort', () => { if (key) ol.Observable.unByKey(key); clearTip(); });
  draw.on('drawend', (e) => {
    if (key) ol.Observable.unByKey(key);
    clearTip();
    const f = e.feature;
    let g = f.getGeometry();
    const tipo = TYPE_LABEL[t];
    if (t === 'Circle') {
      f.set('raio_m', Math.round(geodesicRadius(g) * 100) / 100);
      g = ol.geom.Polygon.fromCircle(g, 72);
      f.setGeometry(g);
    }
    f.setId(newId());
    f.set('nome', `${tipo} ${source.getFeatures().filter((x) => x.get('tipo') === tipo).length + 1}`);
    f.set('descricao', '');
    f.set('cor', newColor);
    f.set('tipo', tipo);
    f.set('criado', new Date().toISOString());
    f.setStyle(null);
    // espera o OpenLayers terminar o desenho antes de gravar
    setTimeout(() => {
      source.addFeature(f);
      select(f);
      commit();
    }, 0);
  });
}
// Raio real (no terreno) de um círculo desenhado em Web Mercator
function geodesicRadius(circle) {
  const c = circle.getCenter();
  const r = circle.getRadius();
  return ol.sphere.getDistance(lonLat(c), lonLat([c[0] + r, c[1]]));
}

document.querySelectorAll('#tool-grid .tool').forEach((b) => b.addEventListener('click', () => {
  setTool(b.dataset.tool);
  if (b.dataset.tool !== 'select' && isMobile()) setPanel(false);
}));
$('opt-freehand').addEventListener('change', () => { if (tool !== 'select') setTool(tool); });
$('opt-snap').addEventListener('change', (e) => snap && snap.setActive(e.target.checked));
$('opt-label').addEventListener('change', (e) => {
  labelField = e.target.value;
  if (currentId) { store.docs[currentId].label = labelField; persist(); }
  drawLayer.changed();
});
$('db-undo').addEventListener('click', () => draw && draw.removeLastPoint());
$('db-finish').addEventListener('click', () => draw && draw.finishDrawing());
$('db-cancel').addEventListener('click', () => setTool('select'));

// ---------- Cores ----------
function colorButtons(el, current, onPick) {
  el.innerHTML = CONFIG.colors.map((c) =>
    `<button type="button" role="radio" aria-checked="${c.toLowerCase() === String(current).toLowerCase()}" data-c="${c}" style="background:${c}" aria-label="Cor ${c}"></button>`).join('');
  el.onclick = (e) => {
    const b = e.target.closest('[data-c]');
    if (!b) return;
    el.querySelectorAll('button').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
    onPick(b.dataset.c);
  };
}
colorButtons($('color-row'), newColor, (c) => {
  newColor = c;
  if (draw) setTool(tool);
});

// ---------- Seleção ----------
function select(f) {
  selected = f || null;
  selCollection.clear();
  if (selected) selCollection.push(selected);
  drawLayer.changed();
  renderSelCard(true);
  renderFeatures();
}

map.on('singleclick', (evt) => {
  if (pickMode) { pickFromMap(evt.coordinate); return; }
  if (tool !== 'select') return;
  let hit = null;
  map.forEachFeatureAtPixel(evt.pixel, (f) => { hit = f; return true; }, { layerFilter: (l) => l === drawLayer, hitTolerance: 6 });
  select(hit);
  if (hit && isMobile()) { selectTab(tabs[0]); setPanel(true); }
});
map.on('pointermove', (e) => {
  if (e.dragging) return;
  const over = tool === 'select' && map.hasFeatureAtPixel(e.pixel, { layerFilter: (l) => l === drawLayer, hitTolerance: 6 });
  map.getTargetElement().style.cursor = pickMode ? 'crosshair' : over ? 'pointer' : '';
});

// Medidas e coordenadas de uma feição
function measuresOf(f) {
  const g = f.getGeometry();
  const t = g.getType();
  const rows = [];
  if (t === 'Point') {
    const [lon, lat] = lonLat(g.getCoordinates());
    const u = UTM.toUTM(lat, lon);
    rows.push(['UTM', `${u.zone}${u.band} ${utmNum(u.easting)} E`], ['', `${utmNum(u.northing)} N`]);
    rows.push(['Lat/Long', `${fmtNum(lat, 6, false)}, ${fmtNum(lon, 6, false)}`]);
  } else if (/Line/.test(t)) {
    rows.push(['Comprimento', fmtLen(ol.sphere.getLength(g))]);
    rows.push(['Vértices', String(vertices(g).length)]);
  } else {
    const a = ol.sphere.getArea(g);
    rows.push(['Área', `${fmtNum(a, 1)} m²`]);
    if (a >= 1000) rows.push(['', `${fmtNum(a / 1e4, 4)} ha`]);
    rows.push(['Perímetro', fmtLen(ol.sphere.getLength(g))]);
    if (f.get('raio_m') != null) rows.push(['Raio', fmtLen(f.get('raio_m'))]);
    const c = t === 'Polygon' ? g.getInteriorPoint().getCoordinates() : ol.extent.getCenter(g.getExtent());
    const [lon, lat] = lonLat(c);
    const u = UTM.toUTM(lat, lon);
    rows.push(['Centro (UTM)', `${u.zone}${u.band} ${utmNum(u.easting)} E`], ['', `${utmNum(u.northing)} N`]);
  }
  return rows;
}
// Vértices de qualquer geometria (sem repetir o fechamento dos anéis)
function vertices(g) {
  const t = g.getType();
  if (t === 'Point') return [g.getCoordinates()];
  if (t === 'MultiPoint' || t === 'LineString') return g.getCoordinates();
  if (t === 'MultiLineString') return g.getCoordinates().flat();
  if (t === 'Polygon') return g.getCoordinates().flatMap((r) => r.slice(0, -1));
  if (t === 'MultiPolygon') return g.getCoordinates().flat().flatMap((r) => r.slice(0, -1));
  return [];
}

function renderSelCard(fill = false) {
  const card = $('sel-card');
  if (!selected) { card.hidden = true; return; }
  card.hidden = false;
  $('sel-kind').textContent = kindOf(selected);
  if (fill) {
    $('sel-name').value = selected.get('nome') || '';
    $('sel-desc').value = selected.get('descricao') || '';
    colorButtons($('sel-colors'), selected.get('cor') || CONFIG.colors[0], (c) => {
      if (!selected) return;
      selected.set('cor', c);
      commit();
    });
  }
  $('sel-measures').innerHTML = measuresOf(selected)
    .map(([k, v]) => `<div><span>${esc(k)}</span><span>${esc(v)}</span></div>`).join('');
}
$('sel-name').addEventListener('input', (e) => { if (selected) { selected.set('nome', e.target.value); commitSoon(); } });
$('sel-desc').addEventListener('input', (e) => { if (selected) { selected.set('descricao', e.target.value); commitSoon(); } });
$('sel-close').addEventListener('click', () => select(null));
$('sel-zoom').addEventListener('click', () => selected && fitExtent(selected.getGeometry().getExtent()));
$('sel-delete').addEventListener('click', deleteSelected);
$('sel-copy').addEventListener('click', () => {
  if (!selected) return;
  const vs = vertices(selected.getGeometry()).map(lonLat);
  const [clon, clat] = vs[0];
  const zone = UTM.zoneOf(clat, clon);
  const lines = vs.map(([lon, lat], i) => {
    const u = UTM.toUTM(lat, lon, zone);
    return vs.length === 1 ? `${u.zone}${u.band} ${utmNum(u.easting)} E ${utmNum(u.northing)} N`
      : `${i + 1}\t${utmNum(u.easting)}\t${utmNum(u.northing)}`;
  });
  const head = vs.length === 1 ? '' : `Vértice\tE (fuso ${zone})\tN\n`;
  copyText(head + lines.join('\n'), vs.length === 1 ? 'Coordenada UTM copiada.' : `${vs.length} vértices copiados (fuso ${zone}). Cole no Excel ou num editor.`);
});
function deleteSelected() {
  if (!selected) return;
  source.removeFeature(selected);
  select(null);
  commit();
}

// Lista de feições
function renderFeatures() {
  renderLabelOptions();
  const feats = source.getFeatures().slice().reverse();
  $('feat-count').textContent = feats.length ? `(${feats.length})` : '';
  $('feat-list').innerHTML = feats.length
    ? feats.map((f) => {
        const g = f.getGeometry();
        const t = g ? g.getType() : '';
        const meta = !g ? '' : /Point/.test(t) ? kindOf(f) : /Line/.test(t) ? fmtLen(ol.sphere.getLength(g)) : fmtArea(ol.sphere.getArea(g));
        const c = f.get('cor') || CONFIG.colors[0];
        const shape = /Point/.test(t) ? `<circle cx="8" cy="8" r="5" fill="${c}" stroke="#fff" stroke-width="1.5"/>`
          : /Line/.test(t) ? `<path d="M2 13 C6 2, 10 14, 14 3" fill="none" stroke="${c}" stroke-width="2.5" stroke-linecap="round"/>`
          : `<rect x="2" y="3" width="12" height="10" rx="2" fill="${c}" fill-opacity=".4" stroke="${c}" stroke-width="2"/>`;
        return `<li><button type="button" data-id="${esc(f.getId())}" aria-current="${f === selected}">
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">${shape}</svg>
          <span class="fname">${esc(f.get('nome') || '(sem nome)')}</span><span class="fmeta">${esc(meta)}</span></button></li>`;
      }).join('')
    : '<li class="empty">Nada desenhado ainda. Escolha uma ferramenta acima e clique no mapa.</li>';
}
$('feat-list').addEventListener('click', (e) => {
  const b = e.target.closest('[data-id]');
  if (!b) return;
  const f = source.getFeatureById(b.dataset.id);
  if (!f) return;
  if (tool !== 'select') setTool('select');
  select(f);
  fitExtent(f.getGeometry().getExtent(), 18);
});
$('zoom-all').addEventListener('click', () => {
  if (!source.getFeatures().length) { showBanner('O desenho ainda está vazio.', 3000); return; }
  fitExtent(source.getExtent());
});

// Atualiza lista e medidas enquanto a feição é editada
let rafPending = false;
source.on('changefeature', () => {
  if (loading || rafPending) return;
  rafPending = true;
  requestAnimationFrame(() => {
    rafPending = false;
    renderFeatures();
    renderSelCard(false);
  });
});

// =====================================================================
//  GPS
// =====================================================================
let watchId = null;
let firstFix = true;
function showPosition(pos) {
  const c = ol.proj.fromLonLat([pos.coords.longitude, pos.coords.latitude]);
  markerSource.getFeatures().filter((f) => /gps|accuracy/.test(f.get('kind'))).forEach((f) => markerSource.removeFeature(f));
  const acc = new ol.Feature(ol.geom.Polygon.circular([pos.coords.longitude, pos.coords.latitude], pos.coords.accuracy, 48).transform('EPSG:4326', 'EPSG:3857'));
  acc.set('kind', 'accuracy');
  const dot = new ol.Feature(new ol.geom.Point(c));
  dot.set('kind', 'gps');
  markerSource.addFeatures([acc, dot]);
  return c;
}
function gpsError(err) {
  const msg = err && err.code === 1
    ? 'O navegador não deu permissão para usar a localização. Libere nas configurações do site.'
    : location.protocol === 'file:' || !window.isSecureContext
      ? 'A localização só funciona com a página aberta por https (site publicado).'
      : 'Não foi possível obter a sua posição. Tente ao ar livre, com o GPS ligado.';
  showBanner(msg, 12000);
}
function toggleLocate(btn) {
  if (!navigator.geolocation) { showBanner('Este navegador não informa a localização.'); return; }
  if (watchId !== null) {
    navigator.geolocation.clearWatch(watchId);
    watchId = null;
    btn.setAttribute('aria-pressed', 'false');
    markerSource.getFeatures().filter((f) => /gps|accuracy/.test(f.get('kind'))).forEach((f) => markerSource.removeFeature(f));
    return;
  }
  btn.setAttribute('aria-pressed', 'true');
  firstFix = true;
  watchId = navigator.geolocation.watchPosition((pos) => {
    const c = showPosition(pos);
    if (firstFix) {
      firstFix = false;
      map.getView().animate({ center: c, zoom: Math.max(map.getView().getZoom(), 17), duration: 500 });
    }
  }, (err) => {
    gpsError(err);
    navigator.geolocation.clearWatch(watchId);
    watchId = null;
    btn.setAttribute('aria-pressed', 'false');
  }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 });
}
$('gps-point').addEventListener('click', () => {
  if (!navigator.geolocation) { showBanner('Este navegador não informa a localização.'); return; }
  const btn = $('gps-point');
  btn.disabled = true;
  btn.textContent = 'Buscando sua posição…';
  navigator.geolocation.getCurrentPosition((pos) => {
    btn.disabled = false;
    btn.textContent = 'Marcar ponto na minha posição (GPS)';
    const c = showPosition(pos);
    const t = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    const f = addPoint(c, `GPS ${t}`, `Precisão aproximada: ±${Math.round(pos.coords.accuracy)} m`);
    map.getView().animate({ center: c, zoom: Math.max(map.getView().getZoom(), 17), duration: 500 });
    select(f);
  }, (err) => {
    btn.disabled = false;
    btn.textContent = 'Marcar ponto na minha posição (GPS)';
    gpsError(err);
  }, { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 });
});

function addPoint(coord3857, nome, descricao, noCommit = false) {
  const f = new ol.Feature(new ol.geom.Point(coord3857));
  f.setId(newId());
  f.setProperties({ nome, descricao: descricao || '', cor: newColor, tipo: 'Ponto', criado: new Date().toISOString() });
  source.addFeature(f);
  if (!noCommit) commit();
  return f;
}

// =====================================================================
//  Conversor de coordenadas
// =====================================================================
const zoneOptions = (withAuto) => (withAuto ? '<option value="auto">Automático (pelo local)</option>' : '') +
  Array.from({ length: 60 }, (_, i) => i + 1)
    .map((z) => `<option value="${z}">Fuso ${z} (MC ${UTM.centralMeridian(z) < 0 ? '−' : ''}${Math.abs(UTM.centralMeridian(z))}°)</option>`).join('');
$('cv-zone-geo').innerHTML = zoneOptions(true);
$('cv-zone-utm').innerHTML = zoneOptions(false);
$('ex-zone').innerHTML = zoneOptions(true).replace('Automático (pelo local)', 'Automático (pelo centro do desenho)');
{
  const [lon, lat] = lonLat(map.getView().getCenter());
  $('cv-zone-utm').value = String(UTM.zoneOf(lat, lon) || CONFIG.defaultZone);
  $('cv-hemi').value = lat < 0 ? 'S' : 'N';
}

const cvDir = () => document.querySelector('input[name=cv-dir]:checked').value;
document.querySelectorAll('input[name=cv-dir]').forEach((r) => r.addEventListener('change', () => {
  $('cv-geo').hidden = cvDir() !== 'geo';
  $('cv-utm').hidden = cvDir() !== 'utm';
  $('cv-result').hidden = true;
  $('cv-error').textContent = '';
  $('batch-help').innerHTML = cvDir() === 'geo'
    ? 'Uma coordenada por linha, latitude e longitude separadas por ponto e vírgula: <code>-28,735; -49,316</code>'
    : `Uma coordenada por linha, E e N separados por ponto e vírgula: <code>664450,91; 6820211,46</code>. Usa o fuso e o hemisfério escolhidos acima.`;
}));

let lastResult = null; // { coord3857, label, desc }
function placeMarker(c) {
  markerSource.getFeatures().filter((f) => !f.get('kind')).forEach((f) => markerSource.removeFeature(f));
  markerSource.addFeature(new ol.Feature(new ol.geom.Point(c)));
}
function cvError(msg) {
  $('cv-error').textContent = msg;
  $('cv-result').hidden = true;
}

function convert() {
  $('cv-error').textContent = '';
  try {
    let lat, lon, u;
    if (cvDir() === 'geo') {
      lat = UTM.parseAngle($('cv-lat').value, 'lat');
      lon = UTM.parseAngle($('cv-lon').value, 'lon');
      if (Number.isNaN(lat)) return cvError('Latitude inválida. Use graus decimais (-28,735) ou graus, minutos e segundos (28°44\'06"S).');
      if (Number.isNaN(lon)) return cvError('Longitude inválida. Use graus decimais (-49,316) ou graus, minutos e segundos (49°18\'58"O).');
      const zv = $('cv-zone-geo').value;
      u = UTM.toUTM(lat, lon, zv === 'auto' ? undefined : Number(zv));
    } else {
      const zone = Number($('cv-zone-utm').value);
      const south = $('cv-hemi').value === 'S';
      const E = parseNum($('cv-e').value);
      const N = parseNum($('cv-n').value);
      if (!Number.isFinite(E)) return cvError('Digite a coordenada E (leste) em metros, por exemplo 664450,91.');
      if (!Number.isFinite(N)) return cvError('Digite a coordenada N (norte) em metros, por exemplo 6820211,46.');
      if (E < 100000 || E > 900000) return cvError('E costuma ficar entre 166.000 e 834.000 m. Confira se não trocou E com N.');
      if (N < 0 || N > 10000000) return cvError('N precisa ficar entre 0 e 10.000.000 m. Confira se não trocou E com N.');
      ({ lat, lon } = UTM.toLatLon(zone, south, E, N));
      u = UTM.toUTM(lat, lon, zone);
    }
    showResult(lat, lon, u);
  } catch (err) {
    cvError(err.message);
  }
}
function showResult(lat, lon, u) {
  const c = ol.proj.fromLonLat([lon, lat]);
  placeMarker(c);
  const hemi = u.south ? 'Sul' : 'Norte';
  const utmText = `${u.zone}${u.band} ${utmNum(u.easting)} E ${utmNum(u.northing)} N`;
  lastResult = { c, lat, lon, u, utmText };
  const el = $('cv-result');
  el.hidden = false;
  el.innerHTML = `
    <div class="big">E ${utmNum(u.easting)} m<br>N ${utmNum(u.northing)} m</div>
    <div class="measures">
      <div><span>Fuso</span><span>${u.zone} ${u.band} · hemisfério ${hemi}</span></div>
      <div><span>Meridiano central</span><span>${u.mc < 0 ? '−' : ''}${Math.abs(u.mc)}°</span></div>
      ${u.epsg ? `<div><span>Sistema (QGIS)</span><span>SIRGAS 2000 / UTM ${u.zone}${u.south ? 'S' : 'N'} · EPSG:${u.epsg}</span></div>` : ''}
      <div><span>Lat/Long</span><span>${fmtNum(lat, 7, false)}, ${fmtNum(lon, 7, false)}</span></div>
      <div><span></span><span>${UTM.toDMS(lat, 'lat')}, ${UTM.toDMS(lon, 'lon')}</span></div>
    </div>
    ${u.outside ? `<p class="warn">Este ponto fica fora da faixa normal do fuso ${u.zone}. A conversão está certa, mas a distorção é maior.</p>` : ''}
    <div class="tools">
      <button class="small" type="button" data-r="copy">Copiar</button>
      <button class="small" type="button" data-r="zoom">Ver no mapa</button>
      <button class="small" type="button" data-r="add">Pôr no desenho</button>
    </div>`;
}
$('cv-result').addEventListener('click', (e) => {
  const b = e.target.closest('[data-r]');
  if (!b || !lastResult) return;
  const r = lastResult;
  if (b.dataset.r === 'copy') {
    copyText(`${r.utmText}\nLat/Long: ${fmtNum(r.lat, 7, false)}; ${fmtNum(r.lon, 7, false)} (${UTM.toDMS(r.lat, 'lat')}, ${UTM.toDMS(r.lon, 'lon')})`, 'Coordenadas copiadas.');
  } else if (b.dataset.r === 'zoom') {
    map.getView().animate({ center: r.c, zoom: Math.max(map.getView().getZoom(), 16), duration: 500 });
    if (isMobile()) setPanel(false);
  } else {
    const n = source.getFeatures().filter((x) => x.get('tipo') === 'Ponto').length + 1;
    const f = addPoint(r.c, `Ponto ${n}`, `UTM ${r.utmText}`);
    select(f);
    showBanner('Ponto adicionado ao desenho.', 3000);
  }
});
$('cv-go').addEventListener('click', convert);
['cv-lat', 'cv-lon', 'cv-e', 'cv-n'].forEach((id) => $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter') convert(); }));

// Pegar a coordenada clicando no mapa
let pickMode = false;
function setPick(on) {
  pickMode = on;
  $('cv-pick').setAttribute('aria-pressed', String(on));
  $('cv-pick').textContent = on ? 'Clique no mapa…' : 'Pegar no mapa';
  if (on) {
    if (tool !== 'select') setTool('select');
    if (isMobile()) setPanel(false);
    showBanner('Clique no mapa para pegar a coordenada.', 4000);
  }
}
$('cv-pick').addEventListener('click', () => setPick(!pickMode));
function pickFromMap(c) {
  setPick(false);
  const [lon, lat] = lonLat(c);
  if (cvDir() === 'geo') {
    $('cv-lat').value = fmtNum(lat, 7, false);
    $('cv-lon').value = fmtNum(lon, 7, false);
  } else {
    const zone = Number($('cv-zone-utm').value);
    $('cv-hemi').value = lat < 0 ? 'S' : 'N';
    const u = UTM.toUTM(lat, lon, zone);
    $('cv-e').value = utmNum(u.easting);
    $('cv-n').value = utmNum(u.northing);
  }
  convert();
  if (isMobile()) { selectTab(tabs[2]); setPanel(true); }
}

// ---------- Lista de coordenadas ----------
let batchRows = [];
function splitPair(line) {
  if (/[;\t]/.test(line)) return line.split(/[;\t]/).map((s) => s.trim()).filter(Boolean);
  const commas = (line.match(/,/g) || []).length;
  if (commas === 1 && /\./.test(line)) return line.split(',').map((s) => s.trim());
  const parts = line.trim().split(/\s+/);
  return parts.length === 2 ? parts : null;
}
$('batch-go').addEventListener('click', () => {
  const dir = cvDir();
  const lines = $('batch-in').value.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) { showBanner('Cole ou digite as coordenadas, uma por linha.', 4000); return; }
  const zoneGeo = $('cv-zone-geo').value;
  const zoneUtm = Number($('cv-zone-utm').value);
  const south = $('cv-hemi').value === 'S';
  batchRows = lines.map((line, i) => {
    const pair = splitPair(line);
    const row = { i: i + 1, line, ok: false };
    if (!pair || pair.length !== 2) return { ...row, err: 'separe os dois valores com ;' };
    try {
      if (dir === 'geo') {
        const lat = UTM.parseAngle(pair[0], 'lat');
        const lon = UTM.parseAngle(pair[1], 'lon');
        if (Number.isNaN(lat) || Number.isNaN(lon)) return { ...row, err: 'latitude ou longitude inválida' };
        const u = UTM.toUTM(lat, lon, zoneGeo === 'auto' ? undefined : Number(zoneGeo));
        return { ...row, ok: true, lat, lon, u };
      }
      const E = parseNum(pair[0]);
      const N = parseNum(pair[1]);
      if (!Number.isFinite(E) || !Number.isFinite(N)) return { ...row, err: 'E ou N inválido' };
      const { lat, lon } = UTM.toLatLon(zoneUtm, south, E, N);
      return { ...row, ok: true, lat, lon, u: UTM.toUTM(lat, lon, zoneUtm) };
    } catch (err) {
      return { ...row, err: err.message };
    }
  });
  const good = batchRows.filter((r) => r.ok).length;
  $('batch-out').innerHTML = `<table><thead><tr><th>#</th><th>Fuso</th><th>E</th><th>N</th><th>Lat</th><th>Long</th></tr></thead><tbody>${batchRows.map((r) => r.ok
    ? `<tr><td>${r.i}</td><td>${r.u.zone}${r.u.band}</td><td>${utmNum(r.u.easting)}</td><td>${utmNum(r.u.northing)}</td><td>${fmtNum(r.lat, 6, false)}</td><td>${fmtNum(r.lon, 6, false)}</td></tr>`
    : `<tr><td>${r.i}</td><td colspan="5" class="bad">“${esc(r.line)}”: ${esc(r.err)}</td></tr>`).join('')}</tbody></table>`;
  $('batch-csv').disabled = !good;
  $('batch-add').disabled = !good;
  if (good < batchRows.length) showBanner(`${batchRows.length - good} linha(s) não puderam ser convertidas; veja na tabela.`, 6000);
});
$('batch-csv').addEventListener('click', () => {
  const head = ['n', 'entrada', 'fuso', 'hemisferio', 'E', 'N', 'latitude', 'longitude'];
  const cell = (x) => (/[";\r\n]/.test(String(x)) ? `"${String(x).replace(/"/g, '""')}"` : String(x));
  const lines = [head.join(';'), ...batchRows.map((r) => (r.ok
    ? [r.i, r.line, r.u.zone + r.u.band, r.u.south ? 'S' : 'N', utmNum(r.u.easting), utmNum(r.u.northing), fmtNum(r.lat, 8, false), fmtNum(r.lon, 8, false)]
    : [r.i, r.line, 'ERRO', r.err, '', '', '', '']).map(cell).join(';'))];
  saveBlob(new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }), 'coordenadas_convertidas.csv');
});
$('batch-add').addEventListener('click', () => {
  const ok = batchRows.filter((r) => r.ok);
  ok.forEach((r) => addPoint(ol.proj.fromLonLat([r.lon, r.lat]), `Coordenada ${r.i}`, `UTM ${r.u.zone}${r.u.band} ${utmNum(r.u.easting)} E ${utmNum(r.u.northing)} N`, true));
  commit();
  fitExtent(source.getExtent(), 17);
  showBanner(`${ok.length} ponto(s) adicionados ao desenho.`, 4000);
});

// ---------- Coordenadas do cursor ----------
const coords = $('coords');
let coordMode = 0; // 0 = decimal + UTM, 1 = graus/min/seg
coords.addEventListener('click', () => { coordMode = (coordMode + 1) % 2; });
map.on('pointermove', (e) => {
  const [lon, lat] = lonLat(e.coordinate);
  if (coordMode === 1) { coords.textContent = `${UTM.toDMS(lat, 'lat')}  ${UTM.toDMS(lon, 'lon')}`; return; }
  let utm = '';
  try {
    const u = UTM.toUTM(lat, lon);
    utm = `  ·  ${u.zone}${u.band} ${fmtNum(u.easting, 0, false)} E ${fmtNum(u.northing, 0, false)} N`;
  } catch { /* fora da faixa UTM */ }
  coords.textContent = `${lat.toFixed(5)}, ${lon.toFixed(5)}${utm}`;
});

// =====================================================================
//  Baixar e abrir arquivos
// =====================================================================
function syncExportFields() {
  const f = $('ex-format').value;
  $('ex-crs-wrap').hidden = f !== 'shp';
  $('ex-zone-wrap').hidden = !((f === 'shp' && $('ex-crs').value === 'utm') || f === 'csv');
}
$('ex-format').addEventListener('change', syncExportFields);
$('ex-crs').addEventListener('change', syncExportFields);
syncExportFields();

// Fuso usado na exportação: o escolhido, ou o do centro do desenho
function exportZone() {
  const ext = source.getExtent();
  const [lon, lat] = lonLat(ol.extent.getCenter(ext));
  const v = $('ex-zone').value;
  return { zone: v === 'auto' ? UTM.zoneOf(lat, lon) : Number(v), south: lat < 0 };
}

// Atributos de cada feição para o shapefile
function attrsOf(f) {
  const g = f.getGeometry();
  const t = g.getType();
  const p = {
    nome: f.get('nome') || '', descricao: f.get('descricao') || '', cor: f.get('cor') || '',
    tipo: kindOf(f), criado: (f.get('criado') || '').slice(0, 19).replace('T', ' '),
    comp_m: null, area_m2: null, area_ha: null, raio_m: f.get('raio_m') ?? null,
  };
  if (/Line/.test(t)) p.comp_m = ol.sphere.getLength(g);
  if (/Polygon/.test(t)) {
    p.area_m2 = ol.sphere.getArea(g);
    p.area_ha = p.area_m2 / 1e4;
    p.comp_m = ol.sphere.getLength(g); // perímetro
  }
  if (t === 'Point') {
    const [lon, lat] = lonLat(g.getCoordinates());
    p.lat = lat;
    p.lon = lon;
  }
  return p;
}
const SHP_FIELDS = [
  { name: 'nome', type: 'C', len: 100 }, { name: 'descricao', type: 'C', len: 254 },
  { name: 'cor', type: 'C', len: 9 }, { name: 'tipo', type: 'C', len: 20 },
  { name: 'comp_m', type: 'N', len: 16, dec: 2 }, { name: 'area_m2', type: 'N', len: 18, dec: 2 },
  { name: 'area_ha', type: 'N', len: 16, dec: 4 }, { name: 'raio_m', type: 'N', len: 14, dec: 2 },
  { name: 'lat', type: 'N', len: 14, dec: 8 }, { name: 'lon', type: 'N', len: 14, dec: 8 },
  { name: 'utm_e', type: 'N', len: 14, dec: 3 }, { name: 'utm_n', type: 'N', len: 14, dec: 3 },
  { name: 'fuso', type: 'C', len: 4 }, { name: 'criado', type: 'C', len: 19 },
];

// Aplica uma função a todas as coordenadas de uma geometria GeoJSON
function mapCoords(geom, fn) {
  const walk = (c) => (typeof c[0] === 'number' ? fn(c) : c.map(walk));
  return { ...geom, coordinates: walk(geom.coordinates) };
}

$('ex-btn').addEventListener('click', () => {
  flushCommit();
  const feats = source.getFeatures();
  if (!feats.length) { showBanner('O desenho ainda está vazio: não há o que baixar.', 4000); return; }
  const doc = store.docs[currentId];
  const base = safeName(doc.name);
  const format = $('ex-format').value;
  try {
    if (format === 'kml') {
      const clones = feats.map((f) => {
        const k = new ol.Feature(f.getGeometry().clone());
        k.set('name', f.get('nome') || '');
        k.set('description', f.get('descricao') || '');
        const c = f.get('cor') || CONFIG.colors[0];
        if (!/Point/.test(f.getGeometry().getType())) {
          k.setStyle(new ol.style.Style({ stroke: new ol.style.Stroke({ color: c, width: 3 }), fill: new ol.style.Fill({ color: hexToRgba(c, 0.3) }) }));
        }
        return k;
      });
      const text = new ol.format.KML().writeFeatures(clones, { featureProjection: 'EPSG:3857', decimals: 8 });
      saveBlob(new Blob([text], { type: 'application/vnd.google-earth.kml+xml' }), `${base}.kml`);
    } else if (format === 'csv') {
      const { zone, south } = exportZone();
      const head = ['feicao', 'nome', 'tipo', 'vertice', 'fuso', 'E', 'N', 'latitude', 'longitude'];
      const cell = (x) => (/[";\r\n]/.test(String(x ?? '')) ? `"${String(x).replace(/"/g, '""')}"` : String(x ?? ''));
      const rows = [head.join(';')];
      feats.forEach((f, fi) => vertices(f.getGeometry()).forEach((c, vi) => {
        const [lon, lat] = lonLat(c);
        const u = UTM.toUTM(lat, lon, zone);
        rows.push([fi + 1, f.get('nome'), kindOf(f), vi + 1, `${zone}${south ? 'S' : 'N'}`, utmNum(u.easting), utmNum(u.northing), fmtNum(lat, 8, false), fmtNum(lon, 8, false)].map(cell).join(';'));
      }));
      saveBlob(new Blob(['﻿' + rows.join('\r\n')], { type: 'text/csv;charset=utf-8' }), `${base}_vertices_utm.csv`);
    } else {
      const crsType = $('ex-crs').value;
      const { zone, south } = exportZone();
      const crs = crsType === 'utm' ? { type: 'utm', zone, south } : { type: crsType };
      const gj = geojson.writeFeaturesObject(feats, { featureProjection: 'EPSG:3857', decimals: 9 });
      const out = gj.features.map((gf, i) => {
        const p = attrsOf(feats[i]);
        if (p.lat != null) {
          const u = UTM.toUTM(p.lat, p.lon, crsType === 'utm' ? zone : undefined);
          p.utm_e = u.easting;
          p.utm_n = u.northing;
          p.fuso = `${u.zone}${u.south ? 'S' : 'N'}`;
        }
        const geometry = crsType === 'utm'
          ? mapCoords(gf.geometry, ([lon, lat]) => { const u = UTM.toUTM(lat, lon, zone); return [u.easting, u.northing]; })
          : gf.geometry;
        return { geometry, properties: p };
      });
      const blob = Shapefile.build(base, out, SHP_FIELDS, crs);
      saveBlob(blob, `${base}_shp.zip`);
      if (crsType === 'utm') showBanner(`Shapefile em SIRGAS 2000 / UTM fuso ${zone}${south ? 'S' : 'N'}${UTM.epsg(zone, south) ? ` (EPSG:${UTM.epsg(zone, south)})` : ''}.`, 6000);
    }
  } catch (err) {
    showBanner(`Não foi possível gerar o arquivo: ${err.message}`, 10000);
  }
});

// Quando o arquivo não diz em que sistema está, pergunta (sugere o fuso do centro do mapa)
function askCrs(name, why) {
  const [lon, lat] = lonLat(map.getView().getCenter());
  const guess = `${UTM.zoneOf(lat, lon)}${lat < 0 ? 'S' : 'N'}`;
  const help = `"${name}": ${why}.\n\nInforme o sistema de coordenadas do arquivo:\n• fuso UTM em SIRGAS 2000, ex.: 22S\n• ou código EPSG, ex.: 31982 (SIRGAS 2000 UTM 22S), 29192 (SAD69 UTM 22S), 5880 (Policônica)`;
  let msg = help;
  for (;;) {
    const t = window.prompt(msg, guess);
    if (t == null) return null;
    try { return CRS.fromUserText(t); } catch (err) { msg = `${err.message}.\n\n${help}`; }
  }
}

// KML (sempre em lat/long WGS 84) -> feições do mapa, com nome e descrição.
// Um MultiGeometry com tipos misturados vira uma feição para cada parte.
function kmlFeatures(text) {
  const feats = new ol.format.KML({ extractStyles: false }).readFeatures(text, { featureProjection: 'EPSG:3857' });
  return feats.flatMap((f) => {
    f.set('nome', f.get('name') || f.get('nome') || '');
    f.set('descricao', f.get('description') || f.get('descricao') || '');
    f.unset('name'); f.unset('description'); f.unset('styleUrl');
    const g = f.getGeometry();
    if (!g || g.getType() !== 'GeometryCollection') return [f];
    return g.getGeometries().map((part) => {
      const c = f.clone();
      c.setGeometry(part);
      return c;
    });
  });
}

// Shapefile (já lido em lon/lat) -> feições do mapa. Os atributos da tabela vão junto.
function shapefileFeatures(result, problems, converted) {
  problems.push(...result.warnings);
  return result.layers.flatMap((layer) => {
    if (layer.from) converted.add(layer.from);
    layer.features.forEach((f) => {
      const p = f.properties;
      if ('geometry' in p) { p.geometry_ = p.geometry; delete p.geometry; }
      const pick = (...keys) => keys.map((k) => p[k]).find((x) => x != null && x !== '');
      if (p.nome == null) p.nome = String(pick('NOME', 'Nome', 'name', 'NAME', 'Name') ?? '');
      if (p.descricao == null) p.descricao = String(pick('DESCRICAO', 'Descricao', 'descr', 'DESCR', 'description') ?? '');
      if (p.cor != null && !/^#[0-9a-f]{6}$/i.test(p.cor)) delete p.cor;
      if (!p.tipo || !['Ponto', 'Linha', 'Área', 'Retângulo', 'Círculo'].includes(p.tipo)) delete p.tipo;
    });
    return geojson.readFeatures({ type: 'FeatureCollection', features: layer.features }, { featureProjection: 'EPSG:3857' });
  });
}

// Abrir shapefile, KML ou KMZ e juntar ao desenho atual
const uploadLog = []; // arquivos enviados nesta sessão, para a lista da aba Upload
function renderUploadLog() {
  $('up-log-wrap').hidden = !uploadLog.length;
  $('up-log').innerHTML = uploadLog.map((u) => `<li class="${u.error ? 'err' : 'ok'}">
    <span class="fname">${esc(u.name)}</span>
    <span class="fmeta">${u.error ? esc(u.error) : `${u.count} feição(ões)${u.from ? ` · convertido de ${esc(u.from)}` : ''}`}</span>
    ${u.warnings.length ? `<span class="fwarn">${esc(u.warnings.join(' · '))}</span>` : ''}</li>`).join('');
}

async function importFiles(list) {
  let added = 0;
  const problems = [];
  const converted = new Set();
  const all = [...list];
  if (!all.length) return;
  // Arquivos soltos de shapefile (.shp, .dbf, .prj...) são lidos juntos, pelo nome
  const shpParts = all.filter((f) => /\.(shp|shx|dbf|prj|cpg|qmd|sbn|sbx|xml)$/i.test(f.name));
  const jobs = all.filter((f) => !shpParts.includes(f)).map((f) => ({ name: f.name, file: f }));
  if (shpParts.length) jobs.push({ name: 'shapefile', parts: shpParts });
  for (const job of jobs) {
    const file = job.file;
    const warns = [];
    const conv = new Set();
    try {
      let feats;
      if (job.parts) {
        job.name = job.parts.filter((f) => /\.shp$/i.test(f.name)).map((f) => f.name).join(', ') || 'shapefile';
        const files = await Promise.all(job.parts.map(async (f) => ({ name: f.name, data: new Uint8Array(await f.arrayBuffer()) })));
        feats = shapefileFeatures(Shapefile.read(files, askCrs), warns, conv);
      } else if (/\.(zip|kmz)$/i.test(file.name)) {
        // .kmz é um .zip com o .kml dentro; um .zip pode trazer shapefile ou KML
        const files = await Shapefile.unzip(new Uint8Array(await file.arrayBuffer()), /\.(shp|dbf|prj|cpg|kml)$/i);
        const kmls = files.filter((f) => /\.kml$/i.test(f.name));
        if (files.some((f) => /\.shp$/i.test(f.name))) {
          feats = shapefileFeatures(Shapefile.read(files, askCrs), warns, conv);
        } else if (kmls.length) {
          feats = kmls.flatMap((k) => kmlFeatures(new TextDecoder().decode(k.data)));
        } else {
          throw new Error('não há shapefile nem KML dentro do arquivo');
        }
      } else if (/\.kml$/i.test(file.name)) {
        feats = kmlFeatures(await file.text());
      } else {
        throw new Error('formato não suportado; use Shapefile (.zip ou .shp/.dbf/.prj), KML ou KMZ');
      }
      feats = feats.filter((f) => f.getGeometry() && f.getGeometry().getType() !== 'GeometryCollection');
      feats.forEach((f) => {
        f.setId(newId());
        f.setStyle(null);
        if (!f.get('cor')) f.set('cor', newColor);
        if (!f.get('tipo')) f.set('tipo', kindOf(f));
        if (f.get('nome') == null) f.set('nome', f.get('NOME') || f.get('Nome') || f.get('name') || '');
        if (f.get('descricao') == null) f.set('descricao', '');
      });
      loading = true;
      source.addFeatures(feats);
      loading = false;
      added += feats.length;
      problems.push(...warns);
      conv.forEach((c) => converted.add(c));
      uploadLog.unshift({ name: job.name, count: feats.length, from: [...conv].join(', '), warnings: warns });
    } catch (err) {
      loading = false;
      problems.push(`${job.name}: ${err.message}`);
      uploadLog.unshift({ name: job.name, error: err.message, warnings: [] });
    }
  }
  renderUploadLog();
  if (added) {
    commit();
    renderFeatures();
    fitExtent(source.getExtent());
  }
  const conv = added && converted.size ? ` Convertidas de ${[...converted].join(', ')} para lat/long SIRGAS 2000.` : '';
  showBanner(problems.length
    ? `${added ? `${added} feição(ões) adicionadas.${conv} ` : ''}Atenção: ${problems.join(' | ')}`
    : `${added} feição(ões) adicionadas ao desenho.${conv}`, problems.length || conv ? 10000 : 4000);
  if (added && isMobile()) setPanel(false); // no celular, fecha o painel para mostrar o que chegou
}

$('im-file').addEventListener('change', async (e) => {
  await importFiles(e.target.files);
  e.target.value = '';
});
// Arrastar e soltar os arquivos na área de upload
const dropZone = $('up-drop');
['dragenter', 'dragover'].forEach((t) => dropZone.addEventListener(t, (e) => { e.preventDefault(); dropZone.classList.add('over'); }));
['dragleave', 'drop'].forEach((t) => dropZone.addEventListener(t, () => dropZone.classList.remove('over')));
dropZone.addEventListener('drop', (e) => { e.preventDefault(); importFiles(e.dataTransfer.files); });

// =====================================================================
//  Uso sem internet
// =====================================================================
const online = $('net-status');
function updateOnline() {
  online.hidden = false;
  online.classList.toggle('ok', navigator.onLine);
  online.textContent = navigator.onLine ? 'Conectado' : 'Sem internet · seus desenhos continuam sendo salvos';
  if (navigator.onLine) setTimeout(() => { if (navigator.onLine) online.hidden = true; }, 3000);
}
window.addEventListener('online', updateOnline);
window.addEventListener('offline', updateOnline);
if (!navigator.onLine) updateOnline();

const canCache = 'caches' in window && 'serviceWorker' in navigator && window.isSecureContext && location.protocol !== 'file:';
if (canCache) {
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
    .then((reg) => reg.update())
    .catch(() => { /* sem modo offline */ });
  // Chegou uma versão nova do app: recarrega uma vez para usá-la
  if (navigator.serviceWorker.controller) {
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reloaded) return;
      reloaded = true;
      flushCommit();
      location.reload();
    });
  }
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
} else {
  $('offline-info').textContent = location.protocol === 'file:'
    ? 'Os desenhos ficam salvos neste aparelho. Aberta pelo duplo clique, a página não consegue guardar o mapa de fundo: para isso, publique a pasta (GitHub Pages, Netlify) e abra pelo endereço https.'
    : 'Este navegador não permite guardar o mapa de fundo. Os desenhos continuam salvos neste aparelho.';
  $('cache-btn').disabled = true;
  $('cache-clear').hidden = true;
  $('cache-depth').closest('label').hidden = true;
}

// Lista as imagens (tiles) da área visível, do zoom atual até alguns níveis acima
function tilesForView(depth) {
  const ext = map.getView().calculateExtent(map.getSize());
  const z0 = Math.max(0, Math.floor(map.getView().getZoom()) - 2);
  let z1 = Math.min(19, Math.floor(map.getView().getZoom()) + depth);
  const W = 20037508.342789244;
  const build = (zMax) => {
    const list = [];
    for (let z = z0; z <= zMax; z++) {
      const size = (2 * W) / 2 ** z;
      const x0 = Math.max(0, Math.floor((ext[0] + W) / size));
      const x1 = Math.min(2 ** z - 1, Math.floor((ext[2] + W) / size));
      const y0 = Math.max(0, Math.floor((W - ext[3]) / size));
      const y1 = Math.min(2 ** z - 1, Math.floor((W - ext[1]) / size));
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) list.push([z, x, y]);
    }
    return list;
  };
  let list = build(z1);
  while (list.length > CONFIG.maxCacheTiles && z1 > z0) list = build(--z1);
  return { list, z0, z1 };
}

let caching = false;
$('cache-btn').addEventListener('click', async () => {
  if (caching) { caching = false; return; }
  const baseKey = Object.entries(baseLayers).find(([, l]) => l.getVisible());
  if (!baseKey) { showBanner('Escolha um mapa de fundo (Satélite ou Ruas) antes de guardar.', 5000); return; }
  if (!navigator.onLine) { showBanner('Sem internet agora: conecte-se para guardar o mapa.', 5000); return; }
  const { list, z1 } = tilesForView(Number($('cache-depth').value));
  const service = ESRI[baseKey[0]];
  const cache = await caches.open(TILE_CACHE);
  caching = true;
  const btn = $('cache-btn');
  btn.textContent = 'Parar';
  $('cache-progress').hidden = false;
  const bar = $('cache-progress').firstElementChild;
  let done = 0, failed = 0, next = 0;
  const worker = async () => {
    while (caching && next < list.length) {
      const [z, x, y] = list[next++];
      const url = esriUrl(service).replace('{z}', z).replace('{y}', y).replace('{x}', x);
      try {
        if (!(await cache.match(url))) {
          const r = await fetch(url, { mode: 'cors' });
          if (r.ok) await cache.put(url, r); else failed++;
        }
      } catch { failed++; }
      done++;
      if (done % 10 === 0 || done === list.length) {
        bar.style.width = `${(100 * done) / list.length}%`;
        $('cache-status').textContent = `Guardando… ${done.toLocaleString('pt-BR')} de ${list.length.toLocaleString('pt-BR')} imagens`;
      }
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  const stopped = !caching;
  caching = false;
  btn.textContent = 'Guardar a área visível do mapa';
  $('cache-progress').hidden = true;
  bar.style.width = '0';
  await showCacheInfo(stopped
    ? `Parado. ${done.toLocaleString('pt-BR')} imagens guardadas.`
    : `Pronto: a área visível ficou guardada até o zoom ${z1}${failed ? ` (${failed} imagens falharam)` : ''}.`);
});
async function showCacheInfo(prefix = '') {
  if (!canCache) return;
  let msg = prefix;
  try {
    const cache = await caches.open(TILE_CACHE);
    const n = (await cache.keys()).length;
    msg += `${msg ? ' ' : ''}${n.toLocaleString('pt-BR')} imagens de mapa guardadas neste aparelho`;
    if (navigator.storage && navigator.storage.estimate) {
      const { usage } = await navigator.storage.estimate();
      msg += ` (${fmtNum(usage / 1048576, 1)} MB usados).`;
    } else msg += '.';
  } catch { /* sem cache */ }
  $('cache-status').textContent = msg;
}
$('cache-clear').addEventListener('click', async () => {
  if (!confirm('Apagar os mapas de fundo guardados? Seus desenhos não são apagados.')) return;
  await caches.delete(TILE_CACHE);
  showCacheInfo('Mapas guardados apagados.');
});

// Instalar como aplicativo
let installEvt = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installEvt = e;
  $('install-btn').hidden = false;
});
$('install-btn').addEventListener('click', async () => {
  if (!installEvt) return;
  installEvt.prompt();
  await installEvt.userChoice;
  installEvt = null;
  $('install-btn').hidden = true;
});

// ---------- Mapa de fundo ----------
document.querySelectorAll('input[name=base]').forEach((r) =>
  r.addEventListener('change', () => {
    if (!r.checked) return;
    Object.entries(baseLayers).forEach(([key, layer]) => layer.setVisible(key === r.value));
  })
);

// =====================================================================
//  Painel (celular, abas, recolher) e teclado
// =====================================================================
const panel = $('panel');
const isMobile = () => window.matchMedia('(max-width: 760px)').matches;
const panelToggle = $('panel-toggle');
function setPanel(open) {
  panel.classList.toggle('open', open);
  panelToggle.textContent = open ? 'Ver o mapa' : 'Ferramentas';
  panelToggle.setAttribute('aria-expanded', String(open));
}
panelToggle.setAttribute('aria-controls', 'panel');
panelToggle.setAttribute('aria-expanded', 'false');
panelToggle.addEventListener('click', () => setPanel(!panel.classList.contains('open')));

const tabs = [...document.querySelectorAll('.tabs [role=tab]')];
// Título do painel conforme a aba aberta (altere os textos aqui)
const TAB_TITLES = {
  'tab-btn-draw': 'Desenhar no mapa',
  'tab-btn-upload': 'Enviar arquivos',
  'tab-btn-saved': 'Salvar e baixar',
  'tab-btn-utm': 'Converter coordenadas',
  'tab-btn-map': 'Mapa de fundo',
};
function selectTab(tab, focus = false) {
  tabs.forEach((t) => {
    const on = t === tab;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
    $(t.getAttribute('aria-controls')).hidden = !on;
  });
  if (TAB_TITLES[tab.id]) $('panel-title').textContent = TAB_TITLES[tab.id];
  if (focus) tab.focus();
  if (tab.id === 'tab-btn-map') showCacheInfo();
}
tabs.forEach((t, i) => {
  t.addEventListener('click', () => selectTab(t));
  t.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight') selectTab(tabs[(i + 1) % tabs.length], true);
    if (e.key === 'ArrowLeft') selectTab(tabs[(i - 1 + tabs.length) % tabs.length], true);
  });
});

function setCollapsed(c) {
  document.body.classList.toggle('panel-collapsed', c);
  $('panel-expand').hidden = !c;
  (c ? $('panel-expand') : $('panel-collapse')).focus();
}
$('panel-collapse').addEventListener('click', () => setCollapsed(true));
$('panel-expand').addEventListener('click', () => setCollapsed(false));
window.matchMedia('(max-width: 760px)').addEventListener('change', () => {
  if (document.body.classList.contains('panel-collapsed')) {
    document.body.classList.remove('panel-collapsed');
    $('panel-expand').hidden = true;
  }
});

const SHORTCUTS = { v: 'select', p: 'Point', l: 'LineString', a: 'Polygon', r: 'Box', c: 'Circle' };
document.addEventListener('keydown', (e) => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement && document.activeElement.tagName);
  const mod = e.ctrlKey || e.metaKey;
  if (mod && !typing && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if (mod && !typing && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
  if (e.key === 'Escape') {
    if (pickMode) setPick(false);
    else if (tool !== 'select') setTool('select');
    else if (selected) select(null);
    return;
  }
  if (typing || mod || e.altKey) return;
  if ((e.key === 'Delete' || e.key === 'Backspace') && draw) { e.preventDefault(); draw.removeLastPoint(); return; }
  if ((e.key === 'Delete' || e.key === 'Backspace') && selected) { e.preventDefault(); deleteSelected(); return; }
  if (e.key === 'Enter' && draw) { draw.finishDrawing(); return; }
  const t = SHORTCUTS[e.key.toLowerCase()];
  if (t) setTool(t);
});

// Nunca deixa a página inteira rolar (o mapa sumiria da tela)
window.addEventListener('scroll', () => { if (window.scrollY || window.scrollX) window.scrollTo(0, 0); });
// Antes de fechar, grava o que estiver pendente
window.addEventListener('pagehide', flushCommit);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushCommit(); });

// ---------- Início ----------
(function init() {
  const ids = Object.keys(store.docs);
  if (!ids.length) createDoc('Meu desenho');
  else openDoc(store.docs[store.current] ? store.current : ids[0]);
  setTool('select');
  if (!startView && source.getFeatures().length) fitExtent(source.getExtent());
  $('save-status').textContent = 'Tudo o que você desenha é salvo neste aparelho automaticamente.';
  $('save-status').classList.remove('ok');
})();
