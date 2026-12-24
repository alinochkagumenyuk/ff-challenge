const LOOKUP_FIELDS = {
  'Места': 'Адрес',
  'Книги': 'Где купить',
  'Фильмы': 'Где посмотреть'
};
const LOOKUP_HINTS = {
  'Места': 'адрес',
  'Книги': 'где купить книгу',
  'Фильмы': 'где посмотреть фильм'
};
const lookupCache = new Map();
let appleRequestNumber = 0;

function matchingText(value) {
  return String(value ?? '').normalize('NFKD').replace(/\p{M}/gu, '')
    .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function lookupQuery(category, fields) {
  const qualifier = {'Места': 'Город', 'Книги': 'Автор', 'Фильмы': 'Год выпуска'}[category];
  return [fields['Название'], fields[qualifier]].filter(Boolean).join(' ');
}

function lookupKey(category, fields) {
  return JSON.stringify([category, fields['Название'], fields['Город'], fields['Автор'], fields['Год выпуска']]);
}

function lookupSearchLink(category, fields) {
  const title = lookupQuery(category, fields);
  if (!title) return '';
  return `https://www.google.com/search?${new URLSearchParams({q: `${title} ${LOOKUP_HINTS[category]}`})}`;
}

function lookupCountry() {
  return new Intl.Locale(navigator.language.replace(/_/g, '-')).maximize().region || 'US';
}

function httpsLink(value, hosts) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && (!hosts || hosts.includes(url.hostname))) return url.href;
  } catch {
    return '';
  }
  return '';
}

async function lookupJson(base, params) {
  const url = new URL(base);
  url.search = new URLSearchParams(params);
  const response = await fetch(url, {signal: AbortSignal.timeout(10000)});
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

async function lookupPlace(fields) {
  const data = await lookupJson('https://photon.komoot.io/api/', {
    q: lookupQuery('Места', fields),
    lang: 'default',
    limit: 6
  });
  const title = matchingText(fields['Название']);
  const city = matchingText(fields['Город']);
  const matches = data.features.map(feature => feature.properties).filter(place =>
    matchingText(place.name) === title && (!city || [place.city, place.locality, place.district]
      .some(name => matchingText(name) === city))
  );
  const addresses = new Map();
  for (const place of matches) {
    if (!place.street || !place.housenumber) continue;
    const value = [`${place.street}, ${place.housenumber}`, place.city, place.country].filter(Boolean).join(', ');
    const kind = {N: 'node', W: 'way', R: 'relation'}[place.osm_type];
    if (!kind || !Number.isSafeInteger(place.osm_id)) continue;
    addresses.set(matchingText(value), {
      value,
      city: place.city,
      label: 'OpenStreetMap',
      url: `https://www.openstreetmap.org/${kind}/${place.osm_id}`,
      credit: '© OpenStreetMap',
      creditUrl: 'https://www.openstreetmap.org/copyright'
    });
  }
  if (addresses.size > 1) return {ambiguous: true};
  return addresses.values().next().value || null;
}

function searchAppleBooks(term, country) {
  // Apple Search uses a callback for cross-origin catalog requests.
  return new Promise((resolve, reject) => {
    const callback = `__bookLookup${++appleRequestNumber}`;
    const script = document.createElement('script');
    const timer = setTimeout(() => finish(null, new Error('Каталог книг не ответил')), 10000);
    function finish(data, error) {
      clearTimeout(timer);
      script.remove();
      delete window[callback];
      if (error) reject(error);
      else resolve(data.results);
    }
    script.src = `https://itunes.apple.com/search?${new URLSearchParams({
      term, country, media: 'ebook', entity: 'ebook', limit: 12, callback
    })}`;
    window[callback] = data => finish(data);
    script.onerror = () => finish(null, new Error('Каталог книг недоступен'));
    document.head.append(script);
  });
}

function matchesAuthor(name, author) {
  const keywords = matchingText(author).split(' ').filter(word => word.length > 1);
  const candidate = matchingText(name).split(' ');
  return !keywords.length || keywords.every(word => candidate.includes(word));
}

function authorIdentity(name) {
  return matchingText(name.replace(/^(?:[\p{Lu}]{1,3}\.?\s+)+/u, ''));
}

async function lookupBook(fields, country) {
  const results = await searchAppleBooks(lookupQuery('Книги', fields), country);
  const title = matchingText(fields['Название']);
  const matches = results.filter(book =>
    matchingText(book.trackName) === title &&
    matchesAuthor(book.artistName, fields['Автор']) &&
    typeof book.price === 'number' && book.price >= 0 &&
    httpsLink(book.trackViewUrl, ['books.apple.com'])
  );
  if (!fields['Автор'] && new Set(matches.map(book => authorIdentity(book.artistName))).size > 1) {
    return {ambiguous: true};
  }
  const book = matches[0];
  if (!book) return null;
  return {value: 'Apple Books', label: 'Открыть в Apple Books', url: book.trackViewUrl, country};
}

async function lookupMovie(fields, country) {
  const base = 'https://api.streamx.qzz.io';
  const {metas} = await lookupJson(`${base}/search`, {q: fields['Название'], type: 'movie'});
  const title = matchingText(fields['Название']);
  const year = fields['Год выпуска'];
  const matches = metas.filter(movie => matchingText(movie.name) === title &&
    /^tt\d+$/.test(movie.id) && (!year || movie.releaseInfo === year));
  const ids = new Set(matches.map(movie => movie.id));
  if (ids.size > 1) return {ambiguous: true};
  const id = ids.values().next().value;
  if (!id) return null;
  const offers = await lookupJson(`${base}/streaming/movie/${id}`, {country});
  if (offers.country !== country || !Array.isArray(offers.providers)) return null;
  const provider = offers.providers.find(item => httpsLink(item.webUrl) &&
    item.types?.some(type => ['flatrate', 'subscription', 'free', 'ads', 'rent'].includes(type)));
  if (!provider) return null;
  return {
    value: provider.name.trim(),
    label: `Открыть в «${provider.name.trim()}»`,
    url: provider.webUrl,
    country,
    credit: 'JustWatch',
    creditUrl: httpsLink(offers.justWatchUrl, ['www.justwatch.com'])
  };
}

function lookupFinding(category, fields) {
  const country = lookupCountry();
  const key = `${country}:${lookupKey(category, fields)}`;
  if (lookupCache.has(key)) return lookupCache.get(key);
  const providers = {'Места': lookupPlace, 'Книги': lookupBook, 'Фильмы': lookupMovie};
  const pending = providers[category](fields, country).catch(error => {
    lookupCache.delete(key);
    throw error;
  });
  lookupCache.set(key, pending);
  return pending;
}
