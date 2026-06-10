/* =====================================================
   Money Scanner — camera, dual-pass OCR (printed +
   handwriting), scan history, and Garmin-style insights.
   ===================================================== */
const $ = id => document.getElementById(id);

/* ================= Money extraction ================= */
function extractMoney(text) {
  // (boundary)(integer part with optional thousands groups)(decimal sep + exactly 2 digits)(no digit after)
  const re = /(^|[^\d.,])((?:\d{1,3}(?:[.,]\d{3})+|\d+)[.,]\d{2})(?!\d)/g;
  const results = [];
  let m;
  while ((m = re.exec(text)) !== null) {
    const raw = m[2];
    const value = normalizeAmount(raw);
    if (value !== null) results.push({ raw, value, included: true });
  }
  return results;
}

/* Normalize "1.234,56" / "1,234.56" / "12,34" -> number */
function normalizeAmount(raw) {
  const decSep = raw[raw.length - 3];
  if (decSep !== '.' && decSep !== ',') return null;
  const intPart = raw.slice(0, -3).replace(/[.,]/g, '');
  const value = parseFloat(intPart + '.' + raw.slice(-2));
  return isFinite(value) ? value : null;
}

/* Merge amounts found by the two OCR passes. Group by value;
   if both passes saw the same value, keep the higher count so
   duplicates on a receipt (two items at 4.99) aren't lost. */
function mergeAmounts(listA, listB) {
  const group = list => {
    const m = new Map();
    for (const item of list) {
      if (!m.has(item.value)) m.set(item.value, []);
      m.get(item.value).push(item);
    }
    return m;
  };
  const a = group(listA), b = group(listB);
  const merged = [];
  for (const value of new Set([...a.keys(), ...b.keys()])) {
    const itemsA = a.get(value) || [], itemsB = b.get(value) || [];
    merged.push(...(itemsA.length >= itemsB.length ? itemsA : itemsB));
  }
  return merged;
}

/* ================= Image processing ================= */
function drawScaled(source, maxDim = 1800) {
  let w = source.videoWidth || source.naturalWidth || source.width;
  let h = source.videoHeight || source.naturalHeight || source.height;
  const scale = Math.min(maxDim / Math.max(w, h), 2.5);
  w = Math.round(w * scale);
  h = Math.round(h * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  canvas.getContext('2d').drawImage(source, 0, 0, w, h);
  return canvas;
}

function toGray(canvas) {
  const ctx = canvas.getContext('2d');
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const px = data.data;
  const gray = new Uint8ClampedArray(px.length / 4);
  for (let i = 0, j = 0; i < px.length; i += 4, j++) {
    gray[j] = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
  }
  return { data, gray };
}

/* Pass A input: grayscale with mild contrast boost (good for printed text) */
function enhanceContrast(src) {
  const canvas = document.createElement('canvas');
  canvas.width = src.width; canvas.height = src.height;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(src, 0, 0);
  const { data, gray } = toGray(canvas);
  const px = data.data;
  for (let i = 0, j = 0; i < px.length; i += 4, j++) {
    let g = (gray[j] - 128) * 1.25 + 128;
    g = g < 0 ? 0 : g > 255 ? 255 : g;
    px[i] = px[i + 1] = px[i + 2] = g;
  }
  ctx.putImageData(data, 0, 0);
  return canvas;
}

/* Pass B input: Otsu-binarized black & white (helps handwriting and
   uneven pen strokes stand out cleanly). */
function binarizeOtsu(src) {
  const canvas = document.createElement('canvas');
  canvas.width = src.width; canvas.height = src.height;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(src, 0, 0);
  const { data, gray } = toGray(canvas);

  const hist = new Array(256).fill(0);
  for (let j = 0; j < gray.length; j++) hist[gray[j] | 0]++;
  const total = gray.length;
  let sumAll = 0;
  for (let t = 0; t < 256; t++) sumAll += t * hist[t];
  let sumB = 0, wB = 0, best = 0, threshold = 127;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB, mF = (sumAll - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) { best = between; threshold = t; }
  }

  const px = data.data;
  for (let i = 0, j = 0; i < px.length; i += 4, j++) {
    const v = gray[j] > threshold ? 255 : 0;
    px[i] = px[i + 1] = px[i + 2] = v;
  }
  ctx.putImageData(data, 0, 0);
  return canvas;
}

/* ================= OCR (two passes) ================= */
let ocrWorker = null;
let onOcrProgress = () => {};
async function getWorker() {
  if (ocrWorker) return ocrWorker;
  ocrWorker = await Tesseract.createWorker('eng', 1, {
    logger: m => { if (m.status === 'recognizing text') onOcrProgress(m.progress); }
  });
  return ocrWorker;
}

async function processImage(source, displayUrl) {
  showProcessing(displayUrl);
  try {
    setProgress(0.02, 'Loading OCR engine…');
    const base = drawScaled(source);
    const worker = await getWorker();

    onOcrProgress = p => setProgress(p * 0.5, 'Pass 1/2 — printed text… ' + Math.round(p * 50) + '%');
    await worker.setParameters({ tessedit_pageseg_mode: '3' });
    const textA = (await worker.recognize(enhanceContrast(base))).data.text || '';

    onOcrProgress = p => setProgress(0.5 + p * 0.5, 'Pass 2/2 — handwriting… ' + Math.round(50 + p * 50) + '%');
    await worker.setParameters({ tessedit_pageseg_mode: '11' });
    const textB = (await worker.recognize(binarizeOtsu(base))).data.text || '';

    const merged = mergeAmounts(extractMoney(textA), extractMoney(textB));
    showResults(merged, textA, textB, displayUrl);
  } catch (err) {
    console.error(err);
    alert('Scanning failed: ' + err.message + '\nCheck your internet connection (needed on first use) and try again.');
    backToCamera();
  } finally {
    $('overlay-processing').classList.add('hidden');
  }
}

function showProcessing(displayUrl) {
  $('frozen-frame').src = displayUrl;
  setProgress(0, 'Reading image…');
  $('overlay-processing').classList.remove('hidden');
}
function setProgress(frac, label) {
  $('progress-fill').style.width = Math.round(frac * 100) + '%';
  $('progress-label').textContent = label;
}

/* ================= Camera (Snapchat-style) ================= */
let stream = null;
async function startCamera() {
  if (stream || !navigator.mediaDevices?.getUserMedia) {
    if (!navigator.mediaDevices?.getUserMedia) showCamFallback();
    return;
  }
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } },
      audio: false
    });
    $('camera-feed').srcObject = stream;
    $('cam-fallback').classList.add('hidden');
    $('btn-shutter').style.visibility = 'visible';
  } catch (err) {
    console.warn('Camera unavailable:', err.name);
    showCamFallback();
  }
}
function stopCamera() {
  if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
  $('camera-feed').srcObject = null;
}
function showCamFallback() {
  $('cam-fallback').classList.remove('hidden');
  $('btn-shutter').style.visibility = 'hidden';
}

function capturePhoto() {
  const video = $('camera-feed');
  if (!stream || !video.videoWidth) return;
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  canvas.getContext('2d').drawImage(video, 0, 0);
  const displayUrl = canvas.toDataURL('image/jpeg', 0.85);
  stopCamera();
  processImage(canvas, displayUrl);
}

function handleFile(file) {
  if (!file) return;
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => { stopCamera(); processImage(img, url); };
  img.onerror = () => { alert('Could not read that image. Please try again.'); URL.revokeObjectURL(url); };
  img.src = url;
}

/* ================= History storage ================= */
const STORE_KEY = 'moneyScanHistory';
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function loadHistory() {
  try { return JSON.parse(localStorage.getItem(STORE_KEY)) || []; }
  catch { return []; }
}
function saveHistory(h) { localStorage.setItem(STORE_KEY, JSON.stringify(h)); }

function recordScan(includedValues) {
  const d = new Date();
  const rec = {
    id: d.getTime() + '-' + Math.random().toString(36).slice(2, 7),
    timestamp: d.toISOString(),
    date: d.toLocaleDateString(),
    time: d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
    dayOfWeek: DAY_NAMES[d.getDay()],
    hour: d.getHours(),
    amounts: includedValues,
    total: round2(includedValues.reduce((s, v) => s + v, 0))
  };
  const h = loadHistory();
  h.push(rec);
  saveHistory(h);
  return rec.id;
}
function updateRecord(id, includedValues) {
  const h = loadHistory();
  const rec = h.find(r => r.id === id);
  if (!rec) return;
  rec.amounts = includedValues;
  rec.total = round2(includedValues.reduce((s, v) => s + v, 0));
  saveHistory(h);
}
function deleteRecord(id) {
  saveHistory(loadHistory().filter(r => r.id !== id));
}
function round2(v) { return Math.round(v * 100) / 100; }
function fmtMoney(v) {
  return v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/* ================= Results view ================= */
let amounts = [];
let currentRecordId = null;

function showResults(found, textA, textB, imgUrl) {
  amounts = found;
  currentRecordId = null;
  $('preview-img').src = imgUrl;
  const raw = (textA.trim() + '\n\n— handwriting pass —\n' + textB.trim()).trim();
  $('raw-text').textContent = raw || '(no text detected)';
  if (amounts.length > 0) {
    currentRecordId = recordScan(amounts.filter(a => a.included).map(a => a.value));
  }
  renderAmounts();
  $('view-results').classList.remove('hidden');
  $('view-results').querySelector('.results-body').scrollTop = 0;
}

function renderAmounts() {
  const list = $('amount-list');
  list.innerHTML = '';
  if (amounts.length === 0) {
    list.innerHTML = '<div class="empty-state">No money amounts found.<br>Try a sharper, well-lit photo taken straight-on.</div>';
  } else {
    amounts.forEach(a => {
      const item = document.createElement('div');
      item.className = 'amount-item' + (a.included ? '' : ' excluded');
      item.innerHTML =
        '<div class="check">✓</div>' +
        '<div class="value">' + a.value.toFixed(2) + '</div>' +
        '<div class="raw">saw “' + a.raw + '”</div>';
      item.addEventListener('click', () => {
        a.included = !a.included;
        if (currentRecordId) updateRecord(currentRecordId, amounts.filter(x => x.included).map(x => x.value));
        renderAmounts();
      });
      list.appendChild(item);
    });
  }
  const included = amounts.filter(a => a.included);
  const total = included.reduce((s, a) => s + a.value, 0);
  $('total-amount').textContent = fmtMoney(total);
  $('total-count').textContent = included.length + ' of ' + amounts.length + ' amounts included';
  $('saved-badge').style.display = currentRecordId ? 'inline-block' : 'none';
}

function backToCamera() {
  $('view-results').classList.add('hidden');
  $('view-stats').classList.add('hidden');
  $('input-camera').value = '';
  $('input-gallery').value = '';
  startCamera();
}

/* ================= Charts (hand-rolled SVG bars) ================= */
function niceCeil(v) {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const f = v / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
}
function fmtShort(v) {
  if (v >= 1000) return (v / 1000).toFixed(1).replace(/\.0$/, '') + 'k';
  return Number.isInteger(v) ? String(v) : v.toFixed(2);
}

function renderBarChart(elId, values, labels, opts = {}) {
  const W = 340, H = 170, padL = 8, padR = 36, padT = 16, padB = 22;
  const cw = W - padL - padR, ch = H - padT - padB;
  const max = niceCeil(Math.max(...values, 0));
  const n = values.length;
  const gap = n > 12 ? 2.5 : 8;
  const bw = (cw - gap * (n - 1)) / n;
  let bars = '', xlabels = '', grid = '', vlabels = '';

  for (const frac of [0.5, 1]) {
    const y = padT + ch - frac * ch;
    grid += `<line class="gridline" x1="${padL}" y1="${y}" x2="${padL + cw}" y2="${y}"/>`;
    grid += `<text class="ylab" x="${padL + cw + 5}" y="${y + 3}">${fmtShort(max * frac)}</text>`;
  }
  grid += `<line class="gridline" x1="${padL}" y1="${padT + ch}" x2="${padL + cw}" y2="${padT + ch}" stroke-dasharray="none"/>`;

  for (let i = 0; i < n; i++) {
    const v = values[i];
    const x = padL + i * (bw + gap);
    const hl = opts.highlightIndex === i;
    if (v > 0) {
      const bh = Math.max(v / max * ch, 2.5);
      const y = padT + ch - bh;
      bars += `<rect x="${x}" y="${y}" width="${bw}" height="${bh}" rx="${Math.min(3, bw / 2)}" fill="${hl ? 'var(--chart-hl)' : 'var(--chart-bar)'}"/>`;
      if (opts.valueLabels) vlabels += `<text class="vlab" x="${x + bw / 2}" y="${y - 4}">${fmtShort(round2(v))}</text>`;
    } else {
      bars += `<rect x="${x}" y="${padT + ch - 2}" width="${bw}" height="2" rx="1" fill="var(--dark-border)"/>`;
    }
    const every = opts.labelEvery || 1;
    if (labels[i] != null && labels[i] !== '' && i % every === 0) {
      xlabels += `<text class="xlab${hl ? ' hl' : ''}" x="${x + bw / 2}" y="${H - 6}">${labels[i]}</text>`;
    }
  }
  $(elId).innerHTML = `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">${grid}${bars}${vlabels}${xlabels}</svg>`;
}

/* ================= Stats view ================= */
function sameDay(a, b) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

function openStats() {
  stopCamera();
  renderStats();
  $('view-stats').classList.remove('hidden');
  $('view-stats').querySelector('.stats-body').scrollTop = 0;
}

function renderStats() {
  const h = loadHistory();
  const now = new Date();

  const weekCutoff = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
  let today = 0, cToday = 0, week = 0, cWeek = 0, all = 0;
  for (const r of h) {
    const d = new Date(r.timestamp);
    all += r.total;
    if (sameDay(d, now)) { today += r.total; cToday++; }
    if (d >= weekCutoff) { week += r.total; cWeek++; }
  }
  $('sum-today').textContent = fmtMoney(today);
  $('sum-week').textContent = fmtMoney(week);
  $('sum-all').textContent = fmtMoney(all);
  $('cnt-today').textContent = cToday + (cToday === 1 ? ' scan' : ' scans');
  $('cnt-week').textContent = cWeek + (cWeek === 1 ? ' scan' : ' scans');
  $('cnt-all').textContent = h.length + (h.length === 1 ? ' scan' : ' scans');

  const hasData = h.length > 0;
  $('stats-empty').classList.toggle('hidden', hasData);
  $('stats-charts').classList.toggle('hidden', !hasData);
  if (!hasData) return;

  // --- by day of week ---
  const byDow = new Array(7).fill(0);
  for (const r of h) byDow[new Date(r.timestamp).getDay()] += r.total;
  renderBarChart('chart-dow', byDow, ['S', 'M', 'T', 'W', 'T', 'F', 'S'],
    { highlightIndex: now.getDay(), valueLabels: true });

  // --- last 7 days ---
  const days = [], dayVals = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    days.push(i === 0 ? 'Today' : d.toLocaleDateString(undefined, { weekday: 'short' }));
    dayVals.push(h.filter(r => sameDay(new Date(r.timestamp), d)).reduce((s, r) => s + r.total, 0));
  }
  renderBarChart('chart-7day', dayVals, days, { highlightIndex: 6, valueLabels: true });

  // --- by hour of day ---
  const byHour = new Array(24).fill(0);
  for (const r of h) byHour[r.hour ?? new Date(r.timestamp).getHours()] += r.total;
  const hourLabels = new Array(24).fill('');
  hourLabels[0] = '12am'; hourLabels[6] = '6am'; hourLabels[12] = '12pm'; hourLabels[18] = '6pm';
  renderBarChart('chart-hour', byHour, hourLabels, { highlightIndex: now.getHours() });

  // --- recent scans ---
  const list = $('recent-list');
  list.innerHTML = '';
  const recent = [...h].reverse().slice(0, 10);
  if (recent.length === 0) {
    list.innerHTML = '<div class="recent-empty">No scans yet.</div>';
  }
  for (const r of recent) {
    const d = new Date(r.timestamp);
    const item = document.createElement('div');
    item.className = 'recent-item';
    item.innerHTML =
      '<div class="r-when"><div class="r-date">' +
      d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) + ' · ' + r.time +
      '</div><div class="r-sub">' + r.amounts.length + (r.amounts.length === 1 ? ' amount' : ' amounts') + '</div></div>' +
      '<div class="r-total">' + fmtMoney(r.total) + '</div>' +
      '<button class="r-del" aria-label="Delete scan"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/></svg></button>';
    item.querySelector('.r-del').addEventListener('click', () => { deleteRecord(r.id); renderStats(); });
    list.appendChild(item);
  }
}

/* ================= Wiring ================= */
$('btn-shutter').addEventListener('click', capturePhoto);
$('btn-gallery').addEventListener('click', () => $('input-gallery').click());
$('btn-stats').addEventListener('click', openStats);
$('btn-fallback-camera').addEventListener('click', () => $('input-camera').click());
$('btn-fallback-gallery').addEventListener('click', () => $('input-gallery').click());
$('input-camera').addEventListener('change', e => handleFile(e.target.files[0]));
$('input-gallery').addEventListener('change', e => handleFile(e.target.files[0]));
$('btn-rescan').addEventListener('click', backToCamera);
$('btn-close-results').addEventListener('click', backToCamera);
$('btn-close-stats').addEventListener('click', backToCamera);
$('btn-clear-history').addEventListener('click', () => {
  if (confirm('Delete all saved scan history? This cannot be undone.')) {
    saveHistory([]);
    renderStats();
  }
});

/* Pause the camera when the app is backgrounded; resume on return */
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    stopCamera();
  } else if ($('view-results').classList.contains('hidden') &&
             $('view-stats').classList.contains('hidden') &&
             $('overlay-processing').classList.contains('hidden')) {
    startCamera();
  }
});

/* Auto-open the camera on launch (Snapchat-style).
   "?nocam" skips it for desktop debugging. */
if (location.search.includes('nocam')) {
  showCamFallback();
} else {
  startCamera();
}

/* ================= PWA ================= */
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!reloaded) { reloaded = true; location.reload(); }
  });
}
