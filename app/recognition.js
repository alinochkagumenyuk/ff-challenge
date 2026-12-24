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

async function readText(worker, image, mode) {
  await worker.setParameters({tessedit_pageseg_mode: mode});
  const {data} = await worker.recognize(image, {}, {blocks: true, text: true});
  const lines = (data.blocks || []).flatMap(block =>
    block.paragraphs.flatMap(paragraph => paragraph.lines)
  ).map(line => ({
    text: line.text.trim(),
    confidence: line.confidence,
    top: line.bbox.y0,
    bottom: line.bbox.y1,
    center: (line.bbox.x0 + line.bbox.x1) / 2,
    width: line.bbox.x1 - line.bbox.x0,
    height: line.bbox.y1 - line.bbox.y0
  }));
  return {text: data.text, lines};
}

function enlargeForReading(canvas, max, filter = 'none') {
  const scale = Math.min(3, max / Math.max(canvas.width, canvas.height));
  const enlarged = document.createElement('canvas');
  enlarged.width = Math.max(1, Math.round(canvas.width * scale));
  enlarged.height = Math.max(1, Math.round(canvas.height * scale));
  const context = enlarged.getContext('2d');
  context.filter = filter;
  context.imageSmoothingQuality = 'high';
  context.drawImage(canvas, 0, 0, enlarged.width, enlarged.height);
  return enlarged;
}

function coverWords(text) {
  return text.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N})!?]+$/gu, '').trim();
}

function bookCase(text, eachWord = false) {
  if (text !== text.toLocaleUpperCase('ru')) return text;
  const lowercase = text.toLocaleLowerCase('ru');
  return lowercase.replace(eachWord ? /(^|\s)\p{L}/gu : /^\p{L}/u, letter => letter.toLocaleUpperCase('ru'));
}

function bookCoverFields(lines, width) {
  const textLines = lines.map(line => ({...line, text: coverWords(line.text)}))
    .filter(line => {
      const {text, confidence, width: lineWidth} = line;
      return confidence >= 68 && lineWidth >= width * 0.17 && text.length >= 4 &&
        /^[\p{L}\p{M}][\p{L}\p{M}\p{N}\s’'–-]+$/u.test(text) &&
        !/^(?:обществ|подписки|рекомендации|от автора|бестселлер|главная|друзья|профиль|входящие)/iu.test(text);
    }).sort((first, second) => first.top - second.top);
  const groups = [];
  for (const line of textLines) {
    const group = groups.at(-1);
    const last = group?.at(-1);
    if (last && line.top - last.bottom <= Math.max(line.height, last.height) * 0.9 &&
        Math.abs(line.center - last.center) <= width * 0.14) group.push(line);
    else groups.push([line]);
  }
  const score = group => group.reduce((sum, line) => sum + line.height * Math.sqrt(line.width / width), 0);
  const title = groups.filter(group => group.length <= 4 && group.map(line => line.text).join(' ').length <= 100)
    .sort((first, second) => score(second) - score(first))[0];
  if (!title) return {};
  const last = title.at(-1);
  const author = textLines.find(line => line.top > last.bottom + last.height * 0.45 &&
    Math.abs(line.center - last.center) <= width * 0.16 && line.height <= last.height &&
    /^[\p{Lu}][\p{L}’-]{2,}(?:\s+[\p{Lu}][\p{L}’-]{2,}){1,2}$/u.test(line.text));
  return {
    title: bookCase(title.map(line => line.text).join(' ')),
    author: author ? bookCase(author.text, true) : ''
  };
}

async function readScreenshot(file, categoryPromise) {
  const {createWorker, PSM} = await loadTesseract();
  const worker = await createWorker('rus+eng');
  try {
    const ocr = await readText(worker, file, PSM.SPARSE_TEXT);
    const category = categoryFromText(ocr.text) || await categoryPromise;
    if (category === 'Книги' && !/^(?:название|книга)\s*[:：]/imu.test(ocr.text)) {
      try {
        const image = await openScreenshot(file);
        const region = enlargeForReading(screenshotCanvas(image, [0.23, 0.20, 0.76, 0.56]), 1500);
        const focused = await readText(worker, region, PSM.SINGLE_BLOCK);
        ocr.book = bookCoverFields(focused.lines, region.width);
      } catch (error) {
        console.warn('Обложка книги', error);
      }
    }
    return ocr;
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

const CLOTHING_TYPES = [
  ['Худи', 'hoodie or hooded sweatshirt', 'hoodie: a long-sleeve pullover with a visible hood'],
  ['Жилет', 'sleeveless vest or gilet', 'sleeveless vest: a sleeveless garment with bare arms and standing collar'],
  ['Куртка', 'jacket or coat', 'jacket: long sleeves and a front zip'],
  ['Футболка', 'short sleeve T-shirt', 'short sleeve T-shirt'],
  ['Рубашка', 'shirt or blouse', 'button-up shirt or blouse'],
  ['Платье', 'dress', 'dress'],
  ['Брюки', 'trousers or jeans', 'trousers or jeans'],
  ['Юбка', 'skirt', 'skirt'],
  ['Свитер', 'sweater', 'knitted sweater with long sleeves'],
  [null, 'other product', 'other product']
];

async function clothingType(file, preview) {
  const classify = await loadClassifier();
  const [best, next] = await classify(preview, CLOTHING_TYPES.map(type => type[1]), {
    hypothesis_template: 'This is a product photo of a {}.'
  });
  if (best.score >= 0.45 && best.score - next.score >= 0.12) {
    return CLOTHING_TYPES.find(type => type[1] === best.label)[0];
  }
  const image = await openScreenshot(file);
  if (image.naturalHeight / image.naturalWidth >= 1.5) return null;
  const torso = screenshotCanvas(image, [0.12, 0.24, 0.89, 0.95]).toDataURL('image/jpeg', 0.9);
  const [focused, alternative] = await classify(torso, CLOTHING_TYPES.map(type => type[2]), {
    hypothesis_template: 'A clothing product photograph of a {}.'
  });
  if (focused.score < 0.55 || focused.score - alternative.score < 0.18) return null;
  return CLOTHING_TYPES.find(type => type[2] === focused.label)[0];
}

async function readProductBrand(file, text) {
  if (!/\d[ \t]*(?:₽|руб\.?|[РP](?![\p{L}]))/iu.test(text)) return null;
  const image = await openScreenshot(file);
  if (image.naturalHeight / image.naturalWidth < 1.5) return null;
  const {createWorker, PSM} = await loadTesseract();
  const worker = await createWorker('eng');
  try {
    await worker.setParameters({tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'});
    const header = screenshotCanvas(image, [0.36, 0.085, 0.66, 0.121]);
    const regular = await readText(worker, enlargeForReading(header, 1200, 'grayscale(1)'), PSM.SINGLE_WORD);
    const contrast = await readText(worker, enlargeForReading(header, 1200, 'grayscale(1) contrast(2)'), PSM.SINGLE_WORD);
    const brand = regular.text.trim();
    if (/^[A-Za-z]{4,24}$/.test(brand) && brand.toLowerCase() === contrast.text.trim().toLowerCase() &&
        Math.max(regular.lines[0]?.confidence || 0, contrast.lines[0]?.confidence || 0) >= 60 &&
        !/^(?:wildberries|marketplace|sale|video|ozon|lamoda|yandex)$/i.test(brand)) return brand;
    return null;
  } finally {
    await worker.terminate();
  }
}

const PLACE_STREET = /(?:\b(?:street|avenue|road|boulevard|lane)\b|(?:^|[\s,])(?:улица|ул\.|проспект|пр-т|переулок|пер\.|бульвар|шоссе|набережная|наб\.|площадь)(?=\s|[,]))/iu;
const OCR_INTERFACE = /^(?:название|книга|фильм|место|адрес|город|автор|год выпуска|где купить|где посмотреть|магазин|платформа|купить|корзина|смотреть|подробнее|скидка|войти|поиск|отзывы|реклама|читать|меню|рейтинг|search|watch now|buy now|trailer)(?:\s*[:：]|$)/iu;

function screenshotTitle(category, lines) {
  const candidates = lines.filter(({text, confidence}) =>
    confidence >= 70 &&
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
    const book = category === 'Книги' ? ocr.book : null;
    const title = fields['Название'] || labeled?.[1].trim() || book?.title || screenshotTitle(category, lines);
    if (title) fields['Название'] = title;
    if (!fields['Автор'] && book?.author) fields['Автор'] = book.author;
  }
  if (category === 'Одежда' && !fields['Название'] && ocr.clothing) fields['Название'] = ocr.clothing;
  if (labels.includes('Бренд') && !fields['Бренд'] && ocr.brand) fields['Бренд'] = ocr.brand;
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
  const visual = classifyScreenshot(preview).catch(error => {
    console.warn('Категория', error);
    return null;
  });
  const ocr = await readScreenshot(file, visual).catch(error => {
    console.warn('Текст', error);
    return {text: '', lines: []};
  });
  const category = categoryFromText(ocr.text) || await visual;
  if (category === 'Одежда') {
    [ocr.clothing, ocr.brand] = await Promise.all([
      clothingType(file, preview).catch(() => null),
      readProductBrand(file, ocr.text).catch(() => null)
    ]);
  }
  return {category, ocr};
}
