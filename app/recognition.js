// Models are downloaded on demand. The browser processes the screenshot locally.
const TESSERACT_SCRIPT = 'https://cdn.jsdelivr.net/npm/tesseract.js@6.0.1/dist/tesseract.min.js';
const TRANSFORMERS_MODULE = 'https://cdn.jsdelivr.net/npm/@xenova/transformers@2.17.2/dist/transformers.min.js';
const IMAGE_MODEL = 'Xenova/clip-vit-base-patch32';
const IMAGE_LABELS = {
  'clothing such as a hoodie, shirt, dress or trousers': 'Одежда',
  'footwear such as sneakers, sandals, shoes or boots': 'Обувь',
  'a fashion accessory such as a handbag, watch, belt or jewelry': 'Аксессуары',
  'a cosmetic product such as makeup, skincare or perfume': 'Косметика',
  'a book cover or a printed book': 'Книги',
  'a movie poster or film listing': 'Фильмы',
  'a place listing, map, restaurant or tourist attraction': 'Места',
  'something else or an unrelated screenshot': null
};

let classifierPromise;
let tesseractPromise;

function loadClassifier() {
  classifierPromise ??= import(TRANSFORMERS_MODULE).then(({env, pipeline}) => {
    env.allowLocalModels = false;
    env.backends.onnx.wasm.numThreads = 1;
    return pipeline('zero-shot-image-classification', IMAGE_MODEL, {
      revision: '6b7c523703ae26e39be4b03774966f8571c7f523'
    });
  }).catch(error => {
    classifierPromise = null;
    throw error;
  });
  return classifierPromise;
}

function loadTesseract() {
  tesseractPromise ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = TESSERACT_SCRIPT;
    script.onload = () => resolve(window.Tesseract);
    script.onerror = () => {
      script.remove();
      reject(new Error('Не удалось загрузить OCR'));
    };
    document.head.append(script);
  }).catch(error => {
    tesseractPromise = null;
    throw error;
  });
  return tesseractPromise;
}

async function readScreenshot(file) {
  const {createWorker, PSM} = await loadTesseract();
  const worker = await createWorker('rus+eng');
  try {
    await worker.setParameters({tessedit_pageseg_mode: PSM.SPARSE_TEXT});
    const {data} = await worker.recognize(file, {}, {blocks: true, text: true});
    const lines = (data.blocks || []).flatMap(block =>
      block.paragraphs.flatMap(paragraph => paragraph.lines)
    ).map(line => ({
      text: line.text.trim(),
      top: line.bbox.y0,
      height: line.bbox.y1 - line.bbox.y0
    }));
    return {text: data.text, lines};
  } finally {
    await worker.terminate();
  }
}

async function classifyScreenshot(preview) {
  const classify = await loadClassifier();
  const scores = await classify(preview, Object.keys(IMAGE_LABELS));
  const [best, next] = scores;
  if (best.score < 0.30 || best.score - next.score < 0.08) return null;
  return IMAGE_LABELS[best.label];
}

const PLACE_STREET = /(?:\b(?:street|avenue|road|boulevard|lane)\b|(?:^|[\s,])(?:улица|ул\.|проспект|пр-т|переулок|пер\.|бульвар|шоссе|набережная|наб\.|площадь)(?=\s|[,]))/iu;
const OCR_INTERFACE = /^(?:название|книга|фильм|место|адрес|город|автор|год выпуска|где купить|где посмотреть|магазин|платформа|купить|корзина|смотреть|подробнее|скидка|войти|поиск|отзывы|реклама|читать|меню|рейтинг|search|watch now|buy now|trailer)(?:\s*[:：]|$)/iu;

function screenshotTitle(category, lines) {
  const candidates = lines.filter(({text}) =>
    text.length > 2 && text.length <= 110 && /\p{L}{2,}/u.test(text) &&
    !OCR_INTERFACE.test(text) && !PLACE_STREET.test(text) &&
    !/https?:|www\.|[₽$€]|^(?:ISBN|©)/iu.test(text)
  ).sort((first, second) => second.height - first.height || first.top - second.top);
  const text = candidates[0]?.text;
  if (!text) return '';
  if (category === 'Фильмы') return text.replace(/\s*\((?:19|20)\d{2}\)\s*$/, '').trim();
  return text;
}

function visibleSource(category, text) {
  const providers = category === 'Книги'
    ? [/\bApple Books\b/i, /\bGoogle Play Books\b/i, /ЛитРес/iu, /Читай-город/iu, /\bBookshop\.org\b/i]
    : [/Кинопоиск/iu, /\bNetflix\b/i, /\bApple TV\+?\b/i, /\bPrime Video\b/i, /(?:^|\s)Иви(?=\s|$)/iu, /\bOkko\b/i, /\bWink\b/i];
  return providers.map(pattern => text.match(pattern)?.[0].trim()).find(Boolean);
}

function extractScreenshotFields(category, ocr) {
  const {text, lines} = ocr;
  const fields = {};
  const labels = CONTEXT.categories[category] || [];
  for (const label of labels) {
    if (label === 'Цена') continue;
    const explicit = text.match(new RegExp(`^\\s*${label}\\s*[:：]\\s*(.+)$`, 'im'));
    if (explicit) fields[label] = explicit[1].trim();
  }
  if (labels.includes('Цена')) {
    // Product screenshots generally present the current price before the old price.
    const price = text.match(/(?<![\d.,])\d{1,3}(?:[ \u00a0\u202f]+\d{3})+(?:[.,]\d{2})?[ \t]*(?:₽|руб\.?|[РP](?![\p{L}]))|(?<![\d.,])\d+(?:[.,]\d{2})?[ \t]*(?:₽|руб\.?|[РP](?![\p{L}]))/iu);
    if (price) {
      const amount = price[0].match(/^[\d ,.\u00a0\u202f]+/)[0].trim();
      const [whole, fraction] = amount.replace(/\s/g, '').split(/[.,]/);
      const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
      fields['Цена'] = `${grouped}${fraction ? ',' + fraction : ''} ₽`;
    }
  }
  if (category === 'Книги' || category === 'Фильмы' || category === 'Места') {
    const titleLabel = {'Книги': 'Книга', 'Фильмы': 'Фильм', 'Места': 'Место'}[category];
    const labeled = text.match(new RegExp(`^\\s*${titleLabel}\\s*[:：]\\s*(.+)$`, 'im'));
    const title = fields['Название'] || labeled?.[1].trim() || screenshotTitle(category, lines);
    if (title) fields['Название'] = title;
  }
  if (category === 'Места' && !fields['Адрес']) {
    const address = text.split('\n').map(line => line.trim())
      .find(line => PLACE_STREET.test(line) && /\d/.test(line));
    if (address) fields['Адрес'] = address;
  }
  if (category === 'Фильмы' && !fields['Год выпуска']) {
    const year = text.match(/\(((?:19|20)\d{2})\)|\b((?:19|20)\d{2})\s*г(?:од)?[.\s]/iu);
    if (year) fields['Год выпуска'] = year[1] || year[2];
  }
  if (category === 'Книги' || category === 'Фильмы') {
    const label = LOOKUP_FIELDS[category];
    const alternative = category === 'Книги' ? 'Магазин' : 'Платформа';
    const labeled = text.match(new RegExp(`^\\s*${alternative}\\s*[:：]\\s*(.+)$`, 'im'));
    const source = fields[label] || labeled?.[1].trim() || visibleSource(category, text);
    if (source) fields[label] = source;
  }
  return fields;
}

function categoryFromText(text) {
  const signals = [
    ['Книги', /^(?:книга|автор|isbn)\s*[:：]/imu],
    ['Фильмы', /^(?:фильм|режисс[её]р|год выпуска)\s*[:：]/imu],
    ['Места', /^(?:место|адрес|город)\s*[:：]/imu]
  ];
  const matches = signals.filter(([, pattern]) => pattern.test(text));
  return matches.length === 1 ? matches[0][0] : null;
}

async function recognizeScreenshot(file, preview) {
  const [imageResult, textResult] = await Promise.allSettled([
    classifyScreenshot(preview),
    readScreenshot(file)
  ]);
  if (imageResult.status === 'rejected') console.warn('Категория', imageResult.reason);
  if (textResult.status === 'rejected') console.warn('Текст', textResult.reason);
  const ocr = textResult.status === 'fulfilled' ? textResult.value : {text: '', lines: []};
  const visual = imageResult.status === 'fulfilled' ? imageResult.value : null;
  return {category: categoryFromText(ocr.text) || visual, ocr};
}
