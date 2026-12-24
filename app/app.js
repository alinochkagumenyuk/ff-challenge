// Зеркало stage-2/context.md — чтобы каркас открывался без сборки и сервера.
const CONTEXT = {
  title: 'Мои подборки',
  categories: {
    'Одежда': ['Название', 'Бренд', 'Цена'],
    'Обувь': ['Название', 'Бренд', 'Цена'],
    'Аксессуары': ['Название', 'Бренд', 'Цена'],
    'Косметика': ['Название', 'Бренд', 'Цена'],
    'Книги': ['Название', 'Автор', 'Цена'],
    'Фильмы': ['Название', 'Год выпуска'],
    'Места': ['Название', 'Город', 'Адрес']
  },
  texts: {
    add: 'Добавить скриншот',
    analyzing: 'Анализируем изображение…',
    check: 'Проверьте данные',
    changeCategory: 'Изменить категорию',
    save: 'Сохранить находку',
    emptyCommon: 'Здесь пока пусто',
    recognitionFailed: 'Не удалось распознать изображение',
    firstHint: 'Добавь первый скриншот',
    emptyCategory: 'Здесь пока нет находок'
  }
};

const STORAGE_KEY = 'ff_challenge_findings_v1';
const CATEGORY_NAMES = Object.keys(CONTEXT.categories);

const state = {
  screen: 'home',
  category: null,
  pending: null,      // { image, category, fields, analyzing }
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

function loadFindings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch (err) {
    return [];
  }
}

function saveFindings(items) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[ch]);
}

function downscale(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Не удалось прочитать файл'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Не удалось открыть изображение'));
      img.onload = () => {
        const max = 1000;
        const scale = Math.min(1, max / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.72));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function metaLine(item) {
  const fields = CONTEXT.categories[item.category] || [];
  const interesting = fields.filter(f => f !== 'Название' && item.fields[f]);
  return interesting.map(f => item.fields[f]).join(' · ') || item.category;
}

function renderHome() {
  const items = loadFindings();
  const counts = {};
  CATEGORY_NAMES.forEach(name => { counts[name] = 0; });
  items.forEach(item => { if (counts[item.category] !== undefined) counts[item.category] += 1; });

  const hint = items.length === 0
    ? `${CONTEXT.texts.emptyCommon}. ${CONTEXT.texts.firstHint}.`
    : `${items.length} сохранённых находок.`;

  const ratios = ['3 / 4', '1 / 1', '2 / 3', '4 / 5', '3 / 5', '5 / 6', '1 / 1'];
  const offsets = [0, 26, 8, 34, 0, 18, 10];
  const covers = CATEGORY_NAMES.map((name, i) => `
    <button class="board" style="margin-top:${offsets[i]}px" data-action="open-category" data-category="${escapeHtml(name)}">
      <span class="board-art art-${name}" style="aspect-ratio:${ratios[i]}"></span>
      <span class="board-caption">
        <span class="board-title">${escapeHtml(name)}</span>
        <span class="board-count">${counts[name]} находок</span>
      </span>
    </button>`).join('');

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
    <p class="hint">${hint}</p>
    <div class="masonry">${covers}</div>
    <button class="fab" data-action="add" aria-label="${CONTEXT.texts.add}" title="${CONTEXT.texts.add}">+</button>`;
}

function renderCheck() {
  const p = state.pending;
  const fields = CONTEXT.categories[p.category] || [];
  const chips = CATEGORY_NAMES.map(name =>
    `<button class="chip ${name === p.category ? 'active' : ''}" data-action="pick-category" data-category="${escapeHtml(name)}">${escapeHtml(name)}</button>`
  ).join('');

  const status = p.analyzing
    ? `<p class="hint">${CONTEXT.texts.analyzing}</p>`
    : `<div class="error">${CONTEXT.texts.recognitionFailed}. Категорию и сведения можно выбрать и заполнить вручную.</div>
       <div class="notice">Заглушка каркаса: автоматическое определение категории и извлечение цены/адреса пока не подключены.</div>`;

  const fieldInputs = fields.map(field => `
    <label class="label" for="field-${escapeHtml(field)}">${escapeHtml(field)}</label>
    <input id="field-${escapeHtml(field)}" type="text" data-field="${escapeHtml(field)}" value="${escapeHtml(p.fields[field] || '')}" placeholder="пусто, если нет на скриншоте">`
  ).join('');

  app.innerHTML = `
    <div class="topbar">
      <button class="round-btn" data-action="home" aria-label="Назад">←</button>
      <h2>${CONTEXT.texts.check}</h2>
    </div>
    <img class="preview ${p.analyzing ? 'analyzing' : ''}" src="${p.image}" alt="Выбранный скриншот">
    ${status}
    <span class="label">${CONTEXT.texts.changeCategory}</span>
    <div class="chips">${chips}</div>
    ${fieldInputs}
    <button class="save-btn" data-action="save" ${p.analyzing ? 'disabled' : ''}>${CONTEXT.texts.save}</button>
    <div class="actions"><button class="pill-btn" data-action="home">Отмена</button></div>`;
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
    <button class="fab" data-action="add" aria-label="${CONTEXT.texts.add}" title="${CONTEXT.texts.add}">+</button>`;
}

function renderDetail() {
  const item = loadFindings().find(i => i.id === state.selectedId);
  if (!item) { renderHome(); return; }
  const fields = (CONTEXT.categories[item.category] || []).map(field => `
    <div class="field"><b>${escapeHtml(field)}</b><span>${escapeHtml(item.fields[field] || '—')}</span></div>`
  ).join('');
  app.innerHTML = `
    <div class="topbar">
      <button class="round-btn" data-action="open-category" data-category="${escapeHtml(item.category)}" aria-label="Назад">←</button>
      <h2>${escapeHtml(item.fields['Название'] || item.category)}</h2>
    </div>
    <span class="tag">${escapeHtml(item.category)}</span>
    <img class="detail-img" src="${item.image}" alt="Оригинальный скриншот">
    <div class="field"><b>Категория</b><span>${escapeHtml(item.category)}</span></div>
    ${fields}`;
}

function render() {
  if (state.screen === 'check') renderCheck();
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
  p.category = name;
  const fields = CONTEXT.categories[name] || [];
  p.fields = {};
  fields.forEach(f => { p.fields[f] = oldFields[f] || ''; });
  renderCheck();
}

app.addEventListener('click', event => {
  const btn = event.target.closest('[data-action]');
  if (!btn) return;
  const action = btn.dataset.action;

  if (action === 'add') fileInput.click();
  else if (action === 'home') { state.screen = 'home'; render(); }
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
    if (!p || p.analyzing) return;
    const entry = {
      id: String(Date.now()),
      category: p.category,
      image: p.image,
      fields: collectFields(),
      createdAt: new Date().toISOString()
    };
    try {
      const items = loadFindings();
      items.push(entry);
      saveFindings(items);
    } catch (err) {
      toast('Не удалось сохранить находку: ' + err.message);
      return;
    }
    state.pending = null;
    state.category = entry.category;
    state.screen = 'category';
    render();
    toast('Находка добавлена в коллекцию');
  }
});

fileInput.addEventListener('change', async () => {
  const file = fileInput.files && fileInput.files[0];
  fileInput.value = '';
  if (!file) return;
  try {
    const image = await downscale(file);
    state.pending = { image, category: CATEGORY_NAMES[0], fields: {}, analyzing: true };
    state.screen = 'check';
    render();
    setTimeout(() => {
      if (state.pending) { state.pending.analyzing = false; renderCheck(); }
    }, 700);
  } catch (err) {
    toast('Не удалось загрузить изображение: ' + err.message);
  }
});

render();
