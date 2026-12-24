// Локальный справочник позволяет открывать приложение без сборки и сервера.
const CONTEXT = {
  title: 'Мои подборки',
  categories: {
    'Одежда': ['Название', 'Бренд', 'Цена'],
    'Обувь': ['Название', 'Бренд', 'Цена'],
    'Аксессуары': ['Название', 'Бренд', 'Цена'],
    'Косметика': ['Название', 'Бренд', 'Цена'],
    'Книги': ['Название', 'Автор', 'Цена', 'Где купить'],
    'Фильмы': ['Название', 'Год выпуска', 'Где посмотреть'],
    'Места': ['Название', 'Город', 'Адрес']
  },
  texts: {
    benefit: 'Скриншоты автоматически распределяются по коллекциям, чтобы потом быстро найти нужное.',
    add: 'Добавить скриншот',
    analyzing: 'Анализируем изображение…',
    check: 'Проверьте данные',
    changeCategory: 'Изменить категорию',
    save: 'Сохранить находку',
    recognitionFailed: 'Не удалось распознать изображение',
    firstHint: 'Добавь первый скриншот',
    emptyCategory: 'Здесь пока нет находок'
  }
};

const LEGACY_STORAGE_KEY = 'ff_challenge_findings_v1';
const CATEGORY_NAMES = Object.keys(CONTEXT.categories);
const storedFindings = new Map();
const findingPlural = new Intl.PluralRules('ru');
let detailImageUrl;
let detailOriginalUrl;

const state = {
  screen: 'home',
  category: null,
  pending: null,
  selectedId: null
};

const app = document.getElementById('app');
const fileInput = document.getElementById('file-input');
const toastEl = document.getElementById('toast');
let toastTimer;

function toast(message) {
  toastEl.textContent = message;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.hidden = true; }, 3000);
}

function loadLegacyFindings() {
  try {
    const items = JSON.parse(localStorage.getItem(LEGACY_STORAGE_KEY));
    return Array.isArray(items) ? items : [];
  } catch (err) {
    return [];
  }
}

function loadFindings() {
  return [...loadLegacyFindings(), ...storedFindings.values()]
    .sort((first, second) => first.createdAt.localeCompare(second.createdAt));
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[ch]);
}

async function screenshotId(file) {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  const hex = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  return `image:${hex}`;
}

async function findExistingScreenshot(id, original) {
  const current = await readStoredFinding(id);
  if (current) return current;
  await initialFindings;
  for (const item of storedFindings.values()) {
    // Older entries with a stored original used random record IDs.
    if (!item.id.startsWith('image:') && item.original?.size === original.size &&
        await screenshotId(item.original) === id) return item;
  }
  return null;
}

function openExistingScreenshot(item) {
  storedFindings.set(item.id, item);
  state.pending = null;
  state.selectedId = item.id;
  state.category = item.category;
  state.screen = 'detail';
  render();
  toast('Этот скриншот уже сохранён');
}

function metaLine(item) {
  const fields = CONTEXT.categories[item.category] || [];
  const interesting = fields.filter(f => f !== 'Название' && item.fields[f]);
  return interesting.map(f => item.fields[f]).join(' · ') || item.category;
}

function renderHome() {
  const items = loadFindings();
  const ratios = ['3 / 4', '1 / 1', '2 / 3', '4 / 5', '3 / 5', '5 / 6', '1 / 1'];
  const offsets = [0, 26, 8, 34, 0, 18, 10];
  const covers = CATEGORY_NAMES.map((name, i) => {
    const findings = items.filter(item => item.category === name);
    const cover = findings.at(-1)?.image;
    const count = findings.length;
    const noun = {one: 'находка', few: 'находки', many: 'находок'}[findingPlural.select(count)] || 'находок';
    return `
    <button class="board${count ? ' board-filled' : ''}" style="margin-top:${offsets[i]}px" data-action="open-category" data-category="${escapeHtml(name)}">
      <span class="board-art art-${name}" style="aspect-ratio:${ratios[i]}">
        ${cover ? `<img src="${escapeHtml(cover)}" alt="">` : ''}
      </span>
      <span class="board-caption">
        <span class="board-title">${escapeHtml(name)}</span>
        <span class="board-count">${count} ${noun}</span>
      </span>
    </button>`;
  }).join('');

  app.innerHTML = `
    <div class="topbar">
      <span class="avatar" role="img" aria-label="Логотип «Мои подборки»">
        <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true">
          <circle cx="12" cy="9" r="4.5"/>
          <path d="M12 13.5V20"/>
        </svg>
      </span>
      <h1>${CONTEXT.title}</h1>
    </div>
    <p class="benefit">${CONTEXT.texts.benefit}</p>
    ${items.length === 0 ? `<p class="hint">${CONTEXT.texts.firstHint}.</p>` : ''}
    <div class="masonry">${covers}</div>
    ${renderAddButton()}`;
}

function renderAddButton() {
  return `<button class="fab" data-action="add">
    <span class="fab-icon" aria-hidden="true">+</span>
    ${CONTEXT.texts.add}
  </button>`;
}

function renderCrop() {
  const pending = state.pending;
  app.innerHTML = `
    <div class="topbar">
      <button class="round-btn" data-action="cancel-finding" aria-label="Назад">←</button>
      <h2>Обрезать скриншот</h2>
    </div>
    <p class="hint crop-hint">Потяни за углы рамки, чтобы оставить нужную область.</p>
    ${renderCropEditor(pending.image)}
    <div class="crop-actions">
      <button class="save-btn" data-action="apply-crop">Применить обрезку</button>
      <button class="pill-btn" data-action="skip-crop">Без обрезки</button>
      <button class="pill-btn crop-reset" type="button">Сбросить рамку</button>
    </div>`;
  bindCropEditor(app.querySelector('.crop-stage'), pending.crop,
    app.querySelector('[data-action=apply-crop]'), app.querySelector('.crop-reset'));
}

function renderCheck() {
  const p = state.pending;
  const fields = CONTEXT.categories[p.category] || [];
  const chips = CATEGORY_NAMES.map(name =>
    `<button class="chip ${name === p.category ? 'active' : ''}" data-action="pick-category" data-category="${escapeHtml(name)}" ${p.analyzing ? 'disabled' : ''}>${escapeHtml(name)}</button>`
  ).join('');

  const status = p.analyzing
    ? `<p class="hint" role="status">${CONTEXT.texts.analyzing}</p>
       <button class="pill-btn" data-action="manual">Заполнить вручную</button>`
    : recognitionStatus(p);

  const fieldInputs = fields.map(field => `
    <label class="label" for="field-${escapeHtml(field)}">${escapeHtml(field)}</label>
    <input id="field-${escapeHtml(field)}" type="text" data-field="${escapeHtml(field)}" value="${escapeHtml(p.fields[field] || '')}">`
  ).join('');

  app.innerHTML = `
    <div class="topbar">
      <button class="round-btn" data-action="cancel-finding" aria-label="Назад">←</button>
      <h2>${CONTEXT.texts.check}</h2>
    </div>
    <div class="finding-layout">
      <img class="preview ${p.analyzing ? 'analyzing' : ''}" src="${p.image}" alt="Выбранный скриншот">
      <div>
        ${status}
        <span class="label">${CONTEXT.texts.changeCategory}</span>
        <div class="chips">${chips}</div>
        ${fieldInputs}
        <div class="lookup-panel">${lookupPanel(p, p.fields)}</div>
        <button class="save-btn" data-action="save" ${p.analyzing || !p.category || p.saving ? 'disabled' : ''}>${CONTEXT.texts.save}</button>
        <div class="actions"><button class="pill-btn" data-action="cancel-finding">Отмена</button></div>
      </div>
    </div>`;
}

function recognitionStatus(pending) {
  if (pending.suggestedCategory) {
    return `<p class="hint" role="status">Предложенная категория: ${escapeHtml(pending.suggestedCategory)}</p>`;
  }
  if (pending.ocr.text) {
    return '<p class="hint" role="status">Выберите категорию для распознанного текста.</p>';
  }
  return `<p class="hint" role="status">${CONTEXT.texts.recognitionFailed}. Категорию и сведения можно выбрать и заполнить вручную.</p>`;
}

function lookupLink(label, url) {
  const safe = httpsLink(url);
  return safe ? `<a href="${escapeHtml(safe)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>` : '';
}

function lookupSource(source) {
  const credit = source.creditUrl ? ` · ${lookupLink(source.credit, source.creditUrl)}` : '';
  return `<p class="hint">Из интернета${source.country ? ` (${escapeHtml(source.country)})` : ''} · ${lookupLink(source.label, source.url)}${credit}</p>`;
}

function lookupPanel(pending, fields) {
  const target = LOOKUP_FIELDS[pending.category];
  if (!target || !fields['Название']) return '';
  if (pending.lookup?.result) return lookupSource(pending.lookup.result);
  if (fields[target]) return '';
  if (pending.lookup?.loading) return '<p class="hint" role="status">Ищем в интернете…</p>';
  const status = pending.lookup?.message;
  const search = lookupLink('Открыть поиск', lookupSearchLink(pending.category, fields));
  return status
    ? `<p class="hint" role="status">${escapeHtml(status)} ${search}</p>`
    : `<button class="pill-btn" data-action="lookup">${escapeHtml(`Найти в интернете: ${LOOKUP_HINTS[pending.category]}`)}</button>`;
}

function refreshLookupPanel(pending) {
  const panel = app.querySelector('.lookup-panel');
  if (panel) panel.innerHTML = lookupPanel(pending, collectFields());
}

async function findOnline() {
  const pending = state.pending;
  if (!pending || pending.analyzing || pending.saving || pending.lookup?.loading) return;
  const fields = collectFields();
  const category = pending.category;
  const target = LOOKUP_FIELDS[category];
  if (!target || !fields['Название'] || fields[target]) return;
  const request = {key: lookupKey(category, fields), loading: true};
  pending.lookup = request;
  refreshLookupPanel(pending);
  try {
    const result = await lookupFinding(category, fields);
    if (state.pending !== pending || pending.lookup !== request) return;
    if (result?.value) {
      request.result = result;
      document.getElementById(`field-${target}`).value = result.value;
    } else {
      request.message = result?.ambiguous
        ? 'Найдено несколько совпадений. Уточните данные.'
        : 'Каталог не нашёл точного совпадения.';
    }
  } catch {
    request.message = 'Каталог недоступен.';
  } finally {
    request.loading = false;
    if (state.pending === pending && pending.lookup === request) refreshLookupPanel(pending);
  }
}

function renderCategory() {
  const items = loadFindings().filter(item => item.category === state.category);
  const content = items.length === 0
    ? `<p class="hint">${CONTEXT.texts.emptyCategory}</p>`
    : `<div class="pins">${items.map((item, index) => `
         <button class="pin" data-action="open-detail" data-id="${escapeHtml(item.id)}">
           <img class="pin-img" src="${item.image}" style="aspect-ratio:${index % 2 === 0 ? '3 / 4' : '4 / 5'}" alt="${escapeHtml(item.fields['Название'] || state.category)}">
           <div class="pin-title">${escapeHtml(item.fields['Название'] || state.category)}</div>
           <div class="pin-meta">${escapeHtml(metaLine(item))}</div>
         </button>`).join('')}</div>`;

  app.innerHTML = `
    <div class="topbar">
      <button class="round-btn" data-action="home" aria-label="К подборкам">←</button>
      <h2>${escapeHtml(state.category)}</h2>
    </div>
    ${content}
    ${renderAddButton()}`;
}

function renderDetail() {
  const item = loadFindings().find(i => i.id === state.selectedId);
  if (!item) { renderHome(); return; }
  const fields = (CONTEXT.categories[item.category] || []).map(field => `
    <div class="field"><b>${escapeHtml(field)}</b><span>${escapeHtml(item.fields[field] || '—')}</span></div>`
  ).join('');
  const displayImage = item.cropped || item.original;
  detailImageUrl = displayImage ? URL.createObjectURL(displayImage) : null;
  detailOriginalUrl = item.cropped && item.original ? URL.createObjectURL(item.original) : null;
  app.innerHTML = `
    <div class="topbar">
      <button class="round-btn" data-action="open-category" data-category="${escapeHtml(item.category)}" aria-label="Назад">←</button>
      <h2>${escapeHtml(item.fields['Название'] || item.category)}</h2>
    </div>
    <span class="tag">${escapeHtml(item.category)}</span>
    <div class="finding-layout">
      <img class="detail-img" src="${detailImageUrl || item.image}" alt="Скриншот">
      <div>
        <div class="field"><b>Категория</b><span>${escapeHtml(item.category)}</span></div>
        ${fields}
        ${item.source ? lookupSource(item.source) : detailSearchLink(item)}
        ${detailOriginalUrl ? `<p class="hint"><a href="${detailOriginalUrl}" target="_blank" rel="noopener">Открыть исходный скриншот</a></p>` : ''}
        ${item.original ? '<button class="pill-btn review-again" data-action="review-again">Распознать заново</button>' : ''}
      </div>
    </div>`;
}

function detailSearchLink(item) {
  const target = LOOKUP_FIELDS[item.category];
  if (!target || item.fields[target] || !item.fields['Название']) return '';
  return `<p class="hint">${lookupLink(`Найти в интернете: ${LOOKUP_HINTS[item.category]}`, lookupSearchLink(item.category, item.fields))}</p>`;
}

function render() {
  if (detailImageUrl) {
    URL.revokeObjectURL(detailImageUrl);
    detailImageUrl = null;
  }
  if (detailOriginalUrl) {
    URL.revokeObjectURL(detailOriginalUrl);
    detailOriginalUrl = null;
  }
  if (state.screen === 'crop') renderCrop();
  else if (state.screen === 'check') renderCheck();
  else if (state.screen === 'category') renderCategory();
  else if (state.screen === 'detail') renderDetail();
  else renderHome();
}

function collectFields() {
  const result = {};
  app.querySelectorAll('[data-field]').forEach(el => {
    result[el.dataset.field] = el.value.trim();
  });
  return result;
}

function pickCategory(name) {
  const p = state.pending;
  if (!p) return;
  const oldFields = collectFields();
  if (p.category === name) return;
  p.category = name;
  p.lookup = null;
  const fields = CONTEXT.categories[name] || [];
  p.fields = extractScreenshotFields(name, p.ocr);
  fields.forEach(field => {
    if (Object.hasOwn(oldFields, field)) p.fields[field] = oldFields[field];
  });
  renderCheck();
  void findOnline();
}

app.addEventListener('input', event => {
  const p = state.pending;
  const field = event.target.dataset.field;
  if (!p || !field || !LOOKUP_FIELDS[p.category]) return;
  const current = collectFields();
  const target = LOOKUP_FIELDS[p.category];
  if (p.lookup && (lookupKey(p.category, current) !== p.lookup.key || field === target)) {
    if (field !== target && p.lookup.result && current[target] === p.lookup.result.value) {
      document.getElementById(`field-${target}`).value = '';
    }
    p.lookup = null;
  }
  refreshLookupPanel(p);
});

app.addEventListener('click', async event => {
  const btn = event.target.closest('[data-action]');
  if (!btn) return;
  const action = btn.dataset.action;

  if (action === 'add') fileInput.click();
  else if (action === 'cancel-finding') {
    state.screen = state.pending.returnTo;
    state.pending = null;
    render();
  }
  else if (action === 'apply-crop' || action === 'skip-crop') {
    await analyzePendingScreenshot(action === 'apply-crop');
  }
  else if (action === 'review-again') {
    const item = loadFindings().find(finding => finding.id === state.selectedId);
    if (!item?.original) return;
    btn.disabled = true;
    try {
      const decoded = await openScreenshot(item.original);
      if (state.screen === 'detail' && state.selectedId === item.id) {
        startCrop(item.id, item.original, decoded, item);
      }
    } catch (error) {
      btn.disabled = false;
      toast(`Не удалось открыть скриншот: ${error.message}`);
    }
  }
  else if (action === 'home') {
    state.pending = null;
    state.screen = 'home';
    render();
  }
  else if (action === 'manual') {
    state.pending.analyzing = false;
    renderCheck();
  }
  else if (action === 'lookup') await findOnline();
  else if (action === 'pick-category') pickCategory(btn.dataset.category);
  else if (action === 'open-category') {
    state.category = btn.dataset.category;
    state.screen = 'category';
    render();
  }
  else if (action === 'open-detail') {
    state.selectedId = btn.dataset.id;
    state.screen = 'detail';
    render();
  }
  else if (action === 'save') {
    const p = state.pending;
    if (!p || p.analyzing || !p.category || p.saving) return;
    const fields = collectFields();
    const source = p.lookup?.result;
    const entry = {
      id: p.id,
      category: p.category,
      image: p.image,
      original: p.original,
      cropped: p.cropped,
      fields,
      source: source && p.lookup.key === lookupKey(p.category, fields) &&
        fields[LOOKUP_FIELDS[p.category]] === source.value ? source : null,
      createdAt: p.existing?.createdAt || new Date().toISOString()
    };
    p.saving = true;
    btn.disabled = true;
    try {
      await storeFinding(entry, Boolean(p.existing));
      storedFindings.set(entry.id, entry);
    } catch (err) {
      if (err.name === 'ConstraintError') {
        const existing = await readStoredFinding(entry.id).catch(() => null);
        if (existing) {
          if (state.pending === p) openExistingScreenshot(existing);
          return;
        }
      }
      p.saving = false;
      if (state.pending === p) btn.disabled = false;
      toast('Не удалось сохранить находку: ' + err.message);
      return;
    }
    if (state.pending === p) {
      state.pending = null;
      state.category = entry.category;
      state.screen = 'category';
    }
    if (state.screen === 'home' || state.screen === 'category') render();
    toast(p.existing ? 'Находка обновлена' : 'Находка добавлена в коллекцию');
  }
});

function startCrop(id, file, decoded, existing = null) {
  state.pending = {
    id,
    image: screenshotCanvas(decoded).toDataURL('image/jpeg', 0.82),
    original: file,
    decoded,
    crop: [...FULL_CROP],
    returnTo: state.screen,
    existing,
    category: null,
    suggestedCategory: null,
    ocr: {text: '', lines: []},
    lookup: null,
    fields: {},
    analyzing: false,
    saving: false
  };
  state.screen = 'crop';
  render();
  window.scrollTo(0, 0);
}

async function analyzePendingScreenshot(applyCrop) {
  const pending = state.pending;
  if (pending.preparing) return;
  pending.preparing = true;
  try {
    const crop = [...pending.crop];
    if (applyCrop) pending.cropped = await croppedScreenshot(pending.decoded, crop);
    if (state.pending !== pending) return;
    if (pending.cropped) pending.image = screenshotCanvas(pending.decoded, crop).toDataURL('image/jpeg', 0.82);
    pending.decoded = null;
    pending.analyzing = true;
    state.screen = 'check';
    render();
    window.scrollTo(0, 0);
    const {category, ocr} = await recognizeScreenshot(pending.cropped || pending.original, pending.image);
    if (state.pending !== pending || !pending.analyzing) return;
    pending.suggestedCategory = category;
    pending.category = category;
    pending.ocr = ocr;
    pending.fields = extractScreenshotFields(category, ocr);
  } catch (error) {
    if (state.pending === pending) toast(`Не удалось обработать скриншот: ${error.message}`);
  } finally {
    pending.preparing = false;
    if (state.pending === pending && pending.analyzing) {
      pending.analyzing = false;
      renderCheck();
      void findOnline();
    }
  }
}

let uploadVersion = 0;
fileInput.addEventListener('change', async () => {
  const file = fileInput.files && fileInput.files[0];
  fileInput.value = '';
  if (!file) return;
  const version = ++uploadVersion;
  try {
    if (!file.size) throw new Error('Файл пуст');
    const id = await screenshotId(file);
    const existing = await findExistingScreenshot(id, file).catch(error => {
      console.warn('Не удалось проверить повторную загрузку', error);
      return null;
    });
    if (version !== uploadVersion) return;
    if (existing) {
      openExistingScreenshot(existing);
      return;
    }
    const decoded = await openScreenshot(file);
    if (version !== uploadVersion) return;
    startCrop(id, file, decoded);
  } catch (err) {
    if (version === uploadVersion) toast('Не удалось загрузить изображение: ' + err.message);
  }
});

render();
const initialFindings = readStoredFindings().then(items => {
  for (const item of items) storedFindings.set(item.id, item);
  if (state.screen === 'home' || state.screen === 'category') render();
}).catch(error => console.warn('Не удалось открыть сохранённые находки', error));
