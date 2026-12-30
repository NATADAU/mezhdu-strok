/*!
 * «Между строк» — литературный альманах.
 * Статический рендерер публикаций: vanilla JS, без зависимостей и сборки.
 * Для ежедневного выпуска этот файл редактировать не нужно — только data/*.json.
 */
(function () {
  'use strict';

  /* ------------------------------------------------------------------ *
   * Константы и значения по умолчанию
   * ------------------------------------------------------------------ */

  var CONFIG_URL = 'data/config.json';
  var PUBLICATIONS_URL = 'data/publications.json';
  var DEFAULT_TIME_ZONE = 'Europe/Moscow';
  var MAX_NESTING = 3;
  var ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

  // Используется, если config.json не загрузился или в нём нет нужного поля.
  var DEFAULT_CONFIG = {
    site: {
      kicker: 'Литературный альманах',
      title: 'Между строк',
      subtitle: 'Издание для одного читателя',
      tagline: 'Тринадцать дней до Нового года — тринадцать новых страниц',
      issue: 'Декабрь · 2026',
      circulation: 'Тираж — один экземпляр',
      timeZone: DEFAULT_TIME_ZONE
    },
    editorial: { title: 'От редакции', paragraphs: [], signature: '' },
    feedback: { url: '' },
    colophon: [],
    footerNote: 'Продолжение следует…',
    messages: {
      beforeFirstTitle: 'Скоро первая страница',
      beforeFirst: 'Первая публикация появится здесь {date}.',
      emptyTitle: 'Публикаций пока нет',
      empty: 'Редакция готовит материалы. Загляните чуть позже.',
      notFound: 'Такой публикации в альманахе пока нет. Показана последняя доступная публикация.',
      loadErrorTitle: 'Публикация не загрузилась',
      loadError: 'Не удалось загрузить публикации. Попробуйте обновить страницу чуть позже.',
      anonymous: 'Автор пожелал остаться неизвестным'
    },
    ornaments: {
      masthead: 'assets/ornaments/masthead.svg',
      divider: 'assets/ornaments/divider.svg',
      end: 'assets/ornaments/end.svg',
      rubricDefault: 'assets/ornaments/rubric-default.svg'
    },
    rubrics: []
  };

  var REVEAL_LABELS = {
    answer: 'Открыть ответ',
    gift: 'Открыть подарок',
    author: 'Узнать автора'
  };

  var state = {
    config: DEFAULT_CONFIG,
    rubrics: {},
    all: [],
    available: [],
    issues: [],
    preview: false,
    simulatedDate: null,
    today: '',
    currentId: null,
    renderingId: null,
    dryRun: false,
    loaded: false
  };

  var dom = {};
  var letterKey = null;

  /* ------------------------------------------------------------------ *
   * Утилиты
   * ------------------------------------------------------------------ */

  function isObject(v) {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
  }

  function str(v) {
    if (typeof v === 'string') return v.trim();
    if (typeof v === 'number' && isFinite(v)) return String(v);
    return '';
  }

  function getPath(obj, path) {
    return path.split('.').reduce(function (acc, key) {
      return isObject(acc) ? acc[key] : undefined;
    }, obj);
  }

  // Глубокое слияние: значения из override заменяют defaults, если тип совпадает.
  function merge(defaults, override) {
    if (!isObject(override)) return defaults;
    var out = {};
    Object.keys(defaults).forEach(function (key) {
      var d = defaults[key];
      var o = override[key];
      if (isObject(d)) out[key] = merge(d, o);
      else if (Array.isArray(d)) out[key] = Array.isArray(o) ? o : d;
      else if (typeof d === 'string') out[key] = (typeof o === 'string' && o.trim()) ? o.trim() : d;
      else out[key] = (o !== undefined ? o : d);
    });
    return out;
  }

  // Книжная типографика: неразрывные пробелы, без изменения исходных текстов.
  function typography(value) {
    if (typeof value !== 'string') return value;
    return value.replace(/(^|[^А-Яа-яЁёA-Za-z0-9_-])(а|в|во|и|к|ко|с|со|у|о|об|от|до|за|из|на|не|ни|но|по|под|над|при|для|без|про|через|или|да|то|что)[ \t]+(?=\S)/gi, '$1$2\u00A0')
      .replace(/(^|[^А-Яа-яЁё])([А-ЯЁ]\.)[ \t]*(?=[А-ЯЁ])/g, '$1$2\u00A0');
  }

  // Безопасное создание элементов: текст попадает в DOM только через textContent.
  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (key) {
        var val = attrs[key];
        if (val === null || val === undefined || val === false) return;
        if (key === 'class') node.className = val;
        else if (key === 'text') node.textContent = typography(val);
        else node.setAttribute(key, val === true ? '' : String(val));
      });
    }
    (children || []).forEach(function (child) {
      if (child === null || child === undefined || child === false) return;
      node.appendChild(typeof child === 'string' ? document.createTextNode(typography(child)) : child);
    });
    return node;
  }

  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  // Перевод строки внутри текста превращается в <br>, сам текст — в текстовые узлы.
  function appendLines(node, text) {
    var lines = text.split(/\r?\n/);
    lines.forEach(function (line, i) {
      if (i > 0) node.appendChild(document.createElement('br'));
      node.appendChild(document.createTextNode(typography(line)));
    });
    return node;
  }

  // Абзацы разделяются пустой строкой.
  function paragraphs(text, className) {
    return text.split(/\r?\n[ \t]*\r?\n/).map(function (chunk) {
      return chunk.trim();
    }).filter(Boolean).map(function (chunk) {
      return appendLines(el('p', { class: className || null }), chunk);
    });
  }

  function prefersReducedMotion() {
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  function warn(message) {
    if (state.renderingId) message = state.renderingId + ': ' + message;
    state.issues.push(message);
    if (window.console && console.warn) console.warn('[Между строк] ' + message);
  }

  /* ------------------------------------------------------------------ *
   * Проверка ссылок и путей
   * ------------------------------------------------------------------ */

  var SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;

  // kind: 'image' — только http(s) и относительные пути; 'link' — ещё mailto:.
  function safeUrl(value, kind) {
    if (typeof value !== 'string') return null;
    var raw = value.trim();
    if (!raw) return null;
    if (/[\u0000-\u001F\u007F\s]/.test(raw.replace(/ /g, '%20'))) return null;
    if (raw.indexOf('\\') !== -1) return null;
    var hasScheme = SCHEME_RE.test(raw);
    if (!hasScheme) {
      // Относительный путь или якорь. Протокол-относительные «//host» запрещены.
      if (raw.slice(0, 2) === '//') return null;
      return raw;
    }
    var parsed;
    try { parsed = new URL(raw); } catch (e) { return null; }
    var allowed = kind === 'link' ? ['http:', 'https:', 'mailto:'] : ['http:', 'https:'];
    return allowed.indexOf(parsed.protocol) !== -1 ? parsed.href : null;
  }

  function isExternal(href) {
    if (!SCHEME_RE.test(href)) return false;
    try {
      var u = new URL(href);
      return u.protocol === 'mailto:' ? false : u.origin !== window.location.origin;
    } catch (e) {
      return false;
    }
  }

  // Только ссылки на Google Формы; пустая настройка не создаёт мёртвую кнопку.
  function feedbackUrl(value) {
    var href = safeUrl(value, 'link');
    if (!href) return null;
    try {
      var url = new URL(href);
      if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
      if (url.hostname === 'forms.gle' && url.pathname.length > 1) return url.href;
      if (url.hostname === 'docs.google.com' && /^\/forms\/.+/.test(url.pathname)) return url.href;
    } catch (e) { /* Относительные адреса формы не принимаются. */ }
    return null;
  }

  function bindFeedback() {
    var section = document.getElementById('feedback');
    var link = document.getElementById('feedback-link');
    var href = feedbackUrl(state.config.feedback.url);
    section.hidden = !href;
    if (href) link.setAttribute('href', href);
    else link.removeAttribute('href');
    if (state.config.feedback.url && !href) warn('Ссылка обратной связи отклонена: нужен HTTPS-адрес Google Формы.');
  }

  /* ------------------------------------------------------------------ *
   * Даты (сравниваются строки YYYY-MM-DD; «сегодня» — в часовом поясе редакции)
   * ------------------------------------------------------------------ */

  function isValidIsoDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    var p = value.split('-').map(Number);
    var d = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
    return d.getUTCFullYear() === p[0] && d.getUTCMonth() === p[1] - 1 && d.getUTCDate() === p[2];
  }

  function todayIn(timeZone) {
    function compute(tz) {
      var parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit'
      }).formatToParts(new Date());
      var map = {};
      parts.forEach(function (part) { map[part.type] = part.value; });
      return map.year + '-' + map.month + '-' + map.day;
    }
    try {
      return compute(timeZone);
    } catch (e) {
      warn('Неизвестный часовой пояс «' + timeZone + '», используется ' + DEFAULT_TIME_ZONE + '.');
      return compute(DEFAULT_TIME_ZONE);
    }
  }

  function isoToUtcDate(iso) {
    var p = iso.split('-').map(Number);
    return new Date(Date.UTC(p[0], p[1] - 1, p[2], 12));
  }

  function formatDate(iso, style) {
    var date = isoToUtcDate(iso);
    var fmt = function (opts) {
      opts.timeZone = 'UTC';
      return new Intl.DateTimeFormat('ru-RU', opts).format(date);
    };
    if (style === 'short') return fmt({ day: 'numeric', month: 'short' });
    if (style === 'dayMonth') return fmt({ day: 'numeric', month: 'long' });
    // full: «Суббота, 19 декабря 2026»
    var weekday = fmt({ weekday: 'long' });
    weekday = weekday.charAt(0).toUpperCase() + weekday.slice(1);
    return weekday + ', ' + fmt({ day: 'numeric', month: 'long' }) + ' ' + iso.slice(0, 4);
  }

  /* ------------------------------------------------------------------ *
   * Загрузка данных (без устаревшего кэша)
   * ------------------------------------------------------------------ */

  function loadJson(url) {
    var bust = url + (url.indexOf('?') === -1 ? '?' : '&') + 't=' + Date.now();
    return fetch(bust, { cache: 'no-store', credentials: 'same-origin' }).then(function (res) {
      if (!res.ok) throw new Error(url + ': HTTP ' + res.status);
      return res.text();
    }).then(function (text) {
      try {
        return JSON.parse(text);
      } catch (e) {
        throw new Error(url + ': ошибка в JSON — ' + e.message);
      }
    });
  }

  /* ------------------------------------------------------------------ *
   * Нормализация данных
   * ------------------------------------------------------------------ */

  function normalizeConfig(raw) {
    var cfg = merge(DEFAULT_CONFIG, raw);
    cfg.colophon = (Array.isArray(cfg.colophon) ? cfg.colophon : []).map(str).filter(Boolean);
    cfg.editorial.paragraphs = (Array.isArray(cfg.editorial.paragraphs) ? cfg.editorial.paragraphs : [])
      .map(str).filter(Boolean);
    Object.keys(cfg.ornaments).forEach(function (key) {
      var safe = safeUrl(cfg.ornaments[key], 'image');
      if (!safe) warn('Недопустимый путь к орнаменту «' + key + '» в config.json.');
      cfg.ornaments[key] = safe || DEFAULT_CONFIG.ornaments[key] || '';
    });

    var rubrics = {};
    (Array.isArray(cfg.rubrics) ? cfg.rubrics : []).forEach(function (r, i) {
      if (!isObject(r) || !str(r.name)) {
        warn('Рубрика №' + (i + 1) + ' в config.json пропущена: нет поля name.');
        return;
      }
      var ornament = r.ornament === undefined ? null : safeUrl(r.ornament, 'image');
      if (r.ornament !== undefined && !ornament) warn('Недопустимый путь к виньетке рубрики «' + str(r.name) + '».');
      rubrics[str(r.name)] = { name: str(r.name), ornament: ornament, description: str(r.description) };
    });
    state.rubrics = rubrics;
    return cfg;
  }

  function normalizeEpigraph(v) {
    if (typeof v === 'string') return v.trim() ? { text: v.trim(), source: '' } : null;
    if (isObject(v) && str(v.text)) return { text: str(v.text), source: str(v.source) };
    return null;
  }

  function normalizeAuthor(v) {
    if (typeof v === 'string') return v.trim() ? { name: v.trim(), anonymous: false, note: '' } : null;
    if (!isObject(v)) return null;
    var name = str(v.name);
    return { name: name, anonymous: v.anonymous === true || !name, note: str(v.note) };
  }

  function normalizePublications(raw) {
    var list = raw;
    if (isObject(raw) && Array.isArray(raw.publications)) list = raw.publications;
    if (!Array.isArray(list)) throw new Error('publications.json должен содержать массив публикаций.');

    var seen = {};
    var out = [];
    list.forEach(function (p, i) {
      var where = 'Запись №' + (i + 1);
      if (!isObject(p)) { warn(where + ' пропущена: это не объект.'); return; }
      var id = str(p.id);
      if (!ID_PATTERN.test(id)) { warn(where + ' пропущена: некорректный id «' + id + '».'); return; }
      where = where + ' (' + id + ')';
      if (seen[id]) { warn(where + ' пропущена: id повторяется.'); return; }
      if (!isValidIsoDate(p.date)) { warn(where + ' пропущена: дата должна быть в формате ГГГГ-ММ-ДД.'); return; }
      var title = str(p.title);
      if (!title) { warn(where + ' пропущена: нет заголовка.'); return; }
      if (typeof p.published !== 'boolean') warn(where + ': поле published должно быть true или false — запись считается черновиком.');
      if (p.blocks !== undefined && !Array.isArray(p.blocks)) warn(where + ': поле blocks должно быть массивом.');
      seen[id] = true;
      out.push({
        id: id,
        number: (typeof p.number === 'number' && p.number > 0 && Math.floor(p.number) === p.number) ? p.number : null,
        date: p.date,
        published: p.published === true,
        rubric: str(p.rubric),
        title: title,
        subtitle: str(p.subtitle),
        epigraph: normalizeEpigraph(p.epigraph),
        author: normalizeAuthor(p.author),
        blocks: Array.isArray(p.blocks) ? p.blocks : [],
        dropcap: p.dropcap !== false,
        order: i
      });
    });

    out.sort(function (a, b) {
      if (a.date !== b.date) return a.date < b.date ? -1 : 1;
      var an = a.number === null ? Infinity : a.number;
      var bn = b.number === null ? Infinity : b.number;
      if (an !== bn) return an - bn;
      return a.order - b.order;
    });
    return out;
  }

  function isAvailable(pub) {
    if (state.preview && !state.simulatedDate) return true;
    return pub.published && pub.date <= state.today;
  }

  /* ------------------------------------------------------------------ *
   * Рендер блоков
   * ------------------------------------------------------------------ */

  // Текст и/или вложенные блоки для riddle, hint, reveal.
  function renderContent(block, depth, className) {
    var wrap = el('div', { class: className });
    var text = str(block.text);
    if (text) paragraphs(text).forEach(function (p) { wrap.appendChild(p); });
    if (Array.isArray(block.blocks)) {
      if (depth >= MAX_NESTING) warn('Слишком глубокая вложенность блоков — внутренние блоки пропущены.');
      else renderBlocks(block.blocks, depth + 1).forEach(function (n) { wrap.appendChild(n); });
    }
    return wrap.childNodes.length ? wrap : null;
  }

  function ornamentImage(src, className) {
    if (!src || state.dryRun) return null;
    var img = el('img', { class: className, src: src, alt: '', 'aria-hidden': 'true', loading: 'lazy', decoding: 'async' });
    img.addEventListener('error', function () { img.remove(); });
    return img;
  }

  // This key comes only from the reader's URL fragment, never from the server.
  function base64urlBytes(value) {
    var encoded = value.replace(/-/g, '+').replace(/_/g, '/');
    while (encoded.length % 4) encoded += '=';
    return Uint8Array.from(atob(encoded), function (c) { return c.charCodeAt(0); });
  }

  async function decryptLetter(block, key) {
    var cryptoKey = await window.crypto.subtle.importKey(
      'raw', base64urlBytes(key), { name: 'AES-GCM' }, false, ['decrypt']
    );
    var buffer = await window.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: base64urlBytes(block.iv) },
      cryptoKey, base64urlBytes(block.ciphertext)
    );
    var result = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer));
    if (!Array.isArray(result) || !result.every(function (p) { return typeof p === 'string'; })) {
      throw new Error('Invalid letter');
    }
    return result;
  }

  // Праздничные украшения только у компактной иллюстрации финального выпуска.
  function festiveLetterDecoration() {
    var root = el('div', { class: 'festive-decoration', 'aria-hidden': 'true' });
    for (var arc = 0; arc < 2; arc++) {
      var garland = el('span', { class: 'festive-garland', style: 'left:' + (arc * 50) + '%;' });
      for (var i = 0; i < 6; i++) {
        var t = (i + 0.5) / 6;
        var x = t * 100;
        var y = 6 + 28 * Math.sin(Math.PI * t);
        garland.appendChild(el('span', {
          class: 'festive-bulb festive-bulb--' + ((i + arc) % 3),
          style: 'left:' + x + '%;top:' + y + 'px;--delay:' + (-(i + arc) * 0.36) + 's;'
        }));
      }
      root.appendChild(garland);
    }
    [[7,25,1.3,0],[22,18,0.8,1.6],[89,29,1,0.8],[77,20,0.8,2.2],
     [12,57,1.1,1.2],[92,68,1.3,0.4],[5,81,0.7,2.4],[86,88,0.8,1.0]].forEach(function (s) {
      root.appendChild(el('span', { class: 'festive-star', text: '✦',
        style: 'left:' + s[0] + '%;top:' + s[1] + '%;font-size:' + s[2] + 'rem;--delay:-' + s[3] + 's;' }));
    });
    ['left', 'right'].forEach(function (side) {
      var ribbon = el('span', { class: 'festive-ribbon festive-ribbon--' + side });
      root.appendChild(ribbon);
    });
    return root;
  }

  var BLOCKS = {
    'sealed-letter': function (b) {
      var wrap = el('div', { class: 'b-sealed-letter' });
      if (state.dryRun) return wrap;
      var fallback = el('p', { class: 'b-paragraph', text: 'Это письмо для одного читателя. Оно откроется по ссылке из личного новогоднего сообщения.' });
      wrap.appendChild(fallback);
      if (!letterKey) return wrap;
      if (!window.crypto || !window.crypto.subtle) {
        fallback.textContent = 'Для открытия письма нужен современный браузер и защищённое соединение.';
        return wrap;
      }
      fallback.textContent = 'Открываем письмо…';
      decryptLetter(b, letterKey).then(function (paragraphList) {
        clear(wrap);
        var groups = b.paragraphGroups;
        var kinds = ['intro', 'advice', 'closing', 'farewell'];
        var validGroups = Array.isArray(groups) && groups.every(function (g) {
          return isObject(g) && kinds.indexOf(g.kind) >= 0 && Number.isInteger(g.count) && g.count > 0;
        }) && groups.reduce(function (sum, g) { return sum + g.count; }, 0) === paragraphList.length;
        if (!validGroups) groups = [{ kind: 'intro', count: paragraphList.length }];
        var offset = 0;
        groups.forEach(function (g) {
          var part = el('div', { class: 'letter-part letter-part--' + g.kind });
          paragraphList.slice(offset, offset + g.count).forEach(function (text, paragraphIndex) {
            var emphasis = (Array.isArray(g.emphasis) ? g.emphasis : []).find(function (m) {
              return isObject(m) && m.paragraph === paragraphIndex &&
                Number.isInteger(m.start) && m.start >= 0 && Number.isInteger(m.length) && m.length > 0 &&
                m.start + m.length <= text.length;
            });
            var p;
            if (emphasis) {
              var line = typography(text);
              p = el('p', { class: 'b-paragraph' });
              p.appendChild(document.createTextNode(line.slice(0, emphasis.start)));
              var strong = el('strong', { class: 'letter-emphasis' });
              strong.textContent = line.slice(emphasis.start, emphasis.start + emphasis.length);
              p.appendChild(strong);
              p.appendChild(document.createTextNode(line.slice(emphasis.start + emphasis.length)));
            } else {
              p = BLOCKS.paragraph({ text: text });
            }
            if (p) part.appendChild(p);
          });
          wrap.appendChild(part);
          offset += g.count;
        });
      }).catch(function () {
        fallback.textContent = 'Не удалось открыть письмо. Проверь, что ссылка из новогоднего сообщения скопирована целиком.';
      });
      return wrap;
    },

    paragraph: function (b) {
      var text = str(b.text);
      return text ? appendLines(el('p', { class: 'b-paragraph' }), text) : null;
    },

    heading: function (b) {
      var text = str(b.text);
      if (!text) return null;
      return el(b.level === 4 ? 'h4' : 'h3', { class: 'b-heading', text: text });
    },

    quote: function (b) {
      var text = str(b.text);
      if (!text) return null;
      var source = str(b.source);
      return el('figure', { class: 'b-quote' }, [
        el('blockquote', null, paragraphs(text)),
        source ? el('figcaption', { class: 'b-quote__source', text: source }) : null
      ]);
    },

    epigraph: function (b) {
      var text = str(b.text);
      if (!text) return null;
      return renderEpigraph({ text: text, source: str(b.source) }, 'b-epigraph');
    },

    poem: function (b) {
      var text = typeof b.text === 'string' ? b.text.replace(/\s+$/, '').replace(/^\s*\n/, '') : '';
      if (!text.trim()) return null;
      var title = str(b.title);
      var author = str(b.author) || str(b.source);
      var stanzas = text.split(/\r?\n[ \t]*\r?\n/).filter(function (s) { return s.trim(); });
      var body = el('div', { class: 'b-poem__body' });
      stanzas.forEach(function (stanza) {
        var p = el('p', { class: 'b-poem__stanza' });
        stanza.split(/\r?\n/).forEach(function (line) {
          var indent = (line.match(/^[ \u00A0]+/) || [''])[0].length;
          var span = el('span', { class: 'b-poem__line', text: line.trim() || '\u00A0' });
          if (indent) span.style.setProperty('--indent', Math.min(indent, 12) / 2 + 'em');
          p.appendChild(span);
        });
        body.appendChild(p);
      });
      return el('figure', { class: 'b-poem' }, [
        title ? el('p', { class: 'b-poem__title', text: title }) : null,
        body,
        author ? el('figcaption', { class: 'b-poem__author', text: author }) : null
      ]);
    },

    image: function (b) {
      var src = safeUrl(b.src, 'image');
      if (!src) { warn('Изображение пропущено: недопустимый или пустой src.'); return null; }
      var alt = str(b.alt);
      if (!alt && b.decorative !== true) warn('У изображения «' + src + '» нет alt-текста.');
      var caption = str(b.caption);
      var credit = str(b.credit);
      if (state.dryRun) return el('figure');
      var img = el('img', {
        src: src,
        alt: alt,
        loading: 'lazy',
        decoding: 'async',
        width: (typeof b.width === 'number' && b.width > 0) ? Math.round(b.width) : null,
        height: (typeof b.height === 'number' && b.height > 0) ? Math.round(b.height) : null
      });
      var figure = el('figure', { class: 'b-image' + (b.wide === true ? ' b-image--wide' : '') + (b.compact === true ? ' b-image--compact' : '') }, [
        img,
        (caption || credit) ? el('figcaption', null, [
          caption ? el('span', { class: 'b-image__caption', text: caption }) : null,
          credit ? el('span', { class: 'b-image__credit', text: credit }) : null
        ]) : null
      ]);
      if (b.compact === true) figure.insertBefore(festiveLetterDecoration(), figure.firstChild);
      img.addEventListener('error', function () {
        var fallback = el('p', { class: 'b-image__error', text: alt ? 'Изображение не загрузилось: ' + alt : 'Изображение не загрузилось.' });
        if (img.parentNode) img.parentNode.replaceChild(fallback, img);
      });
      return figure;
    },

    ornament: function (b) {
      var src = b.src !== undefined ? safeUrl(b.src, 'image') : state.config.ornaments.divider;
      if (b.src !== undefined && !src) warn('Путь к орнаменту отклонён — показан знак ⁂.');
      var wrap = el('div', { class: 'b-ornament', 'aria-hidden': 'true' });
      if (src && !state.dryRun) {
        var img = el('img', { src: src, alt: '', loading: 'lazy', decoding: 'async' });
        img.addEventListener('error', function () {
          wrap.textContent = '⁂';
        });
        wrap.appendChild(img);
      } else {
        wrap.textContent = '⁂';
      }
      return wrap;
    },

    riddle: function (b, depth) {
      var content = renderContent(b, depth, 'b-riddle__body');
      if (!content) return null;
      return el('section', { class: 'b-riddle', 'aria-label': str(b.label) || 'Загадка' }, [
        el('p', { class: 'b-riddle__label', 'aria-hidden': 'true', text: str(b.label) || 'Загадка' }),
        content
      ]);
    },

    hint: function (b, depth) {
      var content = renderContent(b, depth, 'b-details__body');
      if (!content) return null;
      return el('details', { class: 'b-details b-hint' }, [
        el('summary', { class: 'b-details__summary' }, [el('span', { text: str(b.label) || 'Подсказка' })]),
        content
      ]);
    },

    reveal: function (b, depth) {
      var content = renderContent(b, depth, 'b-details__body');
      if (!content) return null;
      var kind = REVEAL_LABELS[b.kind] ? b.kind : 'answer';
      return el('details', { class: 'b-details b-reveal', 'data-kind': kind }, [
        el('summary', { class: 'b-details__summary' }, [el('span', { text: str(b.label) || REVEAL_LABELS[kind] })]),
        content
      ]);
    },

    // Галерея: только согласованная миниатюра кадрируется; увеличенная версия — целиком.
    gallery: function (b) {
      var items = Array.isArray(b.items) ? b.items : [];
      var grid = el('div', { class: 'b-gallery__grid' });
      var section = el('section', { class: 'b-gallery', 'aria-label': 'Картинная галерея' }, [
        el('p', { class: 'b-gallery__hint', text: 'Нажми на картину, чтобы рассмотреть её целиком.' }),
        grid
      ]);
      var dialog = null;
      if (!state.dryRun) {
        dialog = el('dialog', { class: 'gallery-dialog', 'aria-label': 'Увеличенная картина' });
        section.appendChild(dialog);
      }
      items.forEach(function (item, index) {
        if (!isObject(item)) return;
        var src = safeUrl(item.src, 'image');
        var alt = str(item.alt);
        var number = item.number || index + 1;
        var caption = str(item.artist) + '. «' + str(item.title) + '», ' + str(item.year);
        if (!src || !alt) { warn('Галерея: нет пути или описания картины ' + number); return; }
        var figure = el('figure', { class: 'b-gallery__figure' });
        if (!state.dryRun) {
          var img = el('img', { src: src, alt: alt, width: item.width, height: item.height, loading: 'lazy', decoding: 'async' });
          var link = el('a', { href: src, target: '_blank', rel: 'noopener', class: 'b-gallery__image' + (item.crop === true ? ' b-gallery__image--crop' : ''), 'aria-label': 'Увеличить картину ' + number + ': ' + caption }, [img]);
          img.addEventListener('error', function () {
            if (img.parentNode) img.parentNode.replaceChild(el('span', { class: 'b-image__error', text: 'Изображение не загрузилось: ' + alt }), img);
          });
          link.addEventListener('click', function (event) {
            if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || typeof dialog.showModal !== 'function') return;
            event.preventDefault();
            clear(dialog);
            var close = el('button', { type: 'button', class: 'gallery-dialog__close', text: 'Закрыть ×' });
            close.addEventListener('click', function () { dialog.close(); });
            dialog.appendChild(close);
            dialog.appendChild(el('img', { src: src, alt: alt, width: item.width, height: item.height }));
            dialog.appendChild(el('p', { class: 'gallery-dialog__caption', text: caption }));
            dialog.showModal();
            close.focus();
            dialog.addEventListener('close', function () { link.focus(); }, { once: true });
          });
          figure.appendChild(link);
        }
        var artistLine = el('span', { class: 'b-gallery__artist', text: number + '. ' + str(item.artist) });
        var titleLine = el('span', { class: 'b-gallery__title', text: '«' + str(item.title) + '», ' + str(item.year) });
        figure.appendChild(el('figcaption', null, [artistLine, titleLine]));
        grid.appendChild(figure);
      });
      return grid.childNodes.length ? section : null;
    },

    // Сопоставление без оценок и отправки данных: выбор действует только на открытой странице.
    matching: function (b) {
      var choices = Array.isArray(b.choices) ? b.choices : [];
      var items = Array.isArray(b.items) ? b.items : [];
      var wrap = el('section', { class: 'b-matching', 'aria-label': 'Литературные фрагменты' }, [
        el('h3', { class: 'b-heading', text: 'Литературная путаница' }),
        el('p', { class: 'b-matching__hint', text: 'Выбери номер картины для каждого фрагмента. Повторное нажатие отменяет выбор. Один номер — один фрагмент.' })
      ]);
      var rows = [];
      items.forEach(function (item, index) {
        if (!isObject(item) || !str(item.text)) return;
        var label = str(item.label) || String(index + 1);
        var group = el('div', { class: 'b-matching__choices', role: 'group', 'aria-label': 'Картина для фрагмента ' + label });
        var row = { value: null, buttons: [] };
        rows.push(row);
        choices.forEach(function (choice) {
          var button = el('button', { class: 'b-matching__button', type: 'button', text: String(choice), 'aria-label': 'Картина ' + choice, 'aria-pressed': 'false' });
          row.buttons.push({ node: button, choice: choice });
          button.addEventListener('click', function () {
            if (row.value === choice) {
              row.value = null;
            } else {
              rows.forEach(function (other) { if (other.value === choice) other.value = null; });
              row.value = choice;
            }
            rows.forEach(function (entry) {
              entry.buttons.forEach(function (option) {
                option.node.setAttribute('aria-pressed', String(entry.value === option.choice));
              });
            });
          });
          group.appendChild(button);
        });
        var fragment = appendLines(el('p', { class: 'b-matching__text' + (item.kind === 'poem' ? ' b-matching__text--poem' : '') }), str(item.text));
        wrap.appendChild(el('div', { class: 'b-matching__item' }, [
          el('p', { class: 'b-matching__letter', text: label + '.' }),
          fragment, group
        ]));
      });
      return rows.length ? wrap : null;
    },

    'empty-frame': function (b) {
      return el('section', { class: 'b-empty-frame' }, [
        el('div', { class: 'b-empty-frame__inner' }, [
          el('h3', { class: 'b-empty-frame__title', text: str(b.title) }),
          el('p', { text: str(b.text) })
        ])
      ]);
    },

    link: function (b) {
      var href = safeUrl(b.href, 'link');
      if (!href) { warn('Ссылка пропущена: недопустимый или пустой адрес.'); return null; }
      var text = str(b.text) || href;
      var note = str(b.note);
      var external = isExternal(href);
      var a = el('a', {
        href: href,
        target: external ? '_blank' : null,
        rel: external ? 'noopener noreferrer' : null
      }, [text, external ? el('span', { class: 'visually-hidden', text: ' (откроется в новой вкладке)' }) : null]);
      return el('p', { class: 'b-link' }, [a, note ? el('span', { class: 'b-link__note', text: note }) : null]);
    }
  };

  function renderBlocks(blocks, depth) {
    var nodes = [];
    (Array.isArray(blocks) ? blocks : []).forEach(function (block, i) {
      if (!isObject(block) || typeof block.type !== 'string') {
        warn('Блок №' + (i + 1) + ' пропущен: нет поля type.');
        return;
      }
      var renderer = Object.prototype.hasOwnProperty.call(BLOCKS, block.type) ? BLOCKS[block.type] : null;
      if (!renderer) {
        warn('Неизвестный тип блока «' + block.type + '» — блок пропущен.');
        if (state.preview) nodes.push(el('p', { class: 'b-unknown', text: 'Неизвестный тип блока «' + block.type + '» — в обычном режиме он не показывается.' }));
        return;
      }
      var node;
      try {
        node = renderer(block, depth || 0);
      } catch (e) {
        warn('Блок «' + block.type + '» не отрисован: ' + e.message);
        node = null;
      }
      if (node) nodes.push(node);
    });
    return nodes;
  }

  function renderEpigraph(epi, className) {
    return el('figure', { class: className }, [
      el('blockquote', null, paragraphs(epi.text)),
      epi.source ? el('figcaption', { class: className + '__source', text: epi.source }) : null
    ]);
  }

  /* ------------------------------------------------------------------ *
   * Рендер страницы
   * ------------------------------------------------------------------ */

  function bindConfigText() {
    var nodes = document.querySelectorAll('[data-bind]');
    Array.prototype.forEach.call(nodes, function (node) {
      var value = str(getPath(state.config, node.getAttribute('data-bind')));
      if (value) {
        node.textContent = typography(value);
        node.hidden = false;
      } else {
        node.hidden = true;
      }
    });
    var ornaments = document.querySelectorAll('[data-ornament]');
    Array.prototype.forEach.call(ornaments, function (img) {
      var src = state.config.ornaments[img.getAttribute('data-ornament')];
      if (src) img.setAttribute('src', src);
      img.addEventListener('error', function () { img.hidden = true; });
    });

    var editorialText = dom.editorialText;
    clear(editorialText);
    state.config.editorial.paragraphs.forEach(function (text) {
      editorialText.appendChild(appendLines(el('p'), text));
    });
    dom.editorial.hidden = !state.config.editorial.paragraphs.length;

    var colophon = dom.colophon;
    clear(colophon);
    state.config.colophon.forEach(function (line) {
      colophon.appendChild(el('li', { text: line }));
    });
    colophon.hidden = !state.config.colophon.length;
  }

  function renderPreviewBanner() {
    var banner = dom.previewBanner;
    if (!state.preview) { banner.hidden = true; return; }
    clear(banner);
    var exitHref = window.location.pathname + window.location.hash;
    var mode = state.simulatedDate
      ? 'Показан альманах так, как читатель увидит его ' + formatDate(state.simulatedDate, 'dayMonth') + ' ' + state.simulatedDate.slice(0, 4) + '.'
      : 'Видны черновики и будущие публикации.';
    banner.appendChild(el('p', { class: 'preview-banner__title' }, [
      el('strong', { text: 'Предварительный просмотр. ' }), mode
    ]));
    banner.appendChild(el('p', { class: 'preview-banner__note', text: 'Это не защита: любой, кто знает адрес сайта, может открыть data/publications.json.' }));
    banner.appendChild(el('p', { class: 'preview-banner__actions' }, [
      el('a', { href: exitHref, text: 'Выйти из просмотра' })
    ]));
    if (state.issues.length) {
      var unique = state.issues.filter(function (msg, i, arr) { return arr.indexOf(msg) === i; });
      var list = el('ul', { class: 'preview-banner__issues' });
      unique.forEach(function (msg) { list.appendChild(el('li', { text: msg })); });
      banner.appendChild(el('details', { class: 'preview-banner__details' }, [
        el('summary', { text: 'Замечания к данным: ' + unique.length }),
        list
      ]));
    }
    banner.hidden = false;
  }

  function showNotice(text) {
    if (!text) { dom.notice.hidden = true; dom.notice.textContent = ''; return; }
    dom.notice.textContent = typography(text);
    dom.notice.hidden = false;
  }

  function renderState(title, text, extra) {
    clear(dom.publication);
    var box = el('section', { class: 'state', 'aria-labelledby': 'state-title' }, [
      ornamentImage(state.config.ornaments.divider, 'state__ornament'),
      el('h2', { class: 'state__title', id: 'state-title', tabindex: '-1', text: title }),
      text ? el('p', { class: 'state__text', text: text }) : null
    ].concat(extra || []));
    dom.publication.appendChild(box);
    dom.pubNav.hidden = true;
    clear(dom.pubNav);
  }

  function renderEmpty() {
    var msgs = state.config.messages;
    var upcoming = state.all.filter(function (p) { return p.published && p.date > state.today; });
    if (upcoming.length) {
      var first = upcoming[0].date;
      var when = formatDate(first, 'dayMonth');
      renderState(msgs.beforeFirstTitle, msgs.beforeFirst.replace('{date}', when));
    } else {
      renderState(msgs.emptyTitle, msgs.empty);
    }
    document.title = state.config.site.title;
    state.currentId = null;
    renderToc(null);
  }

  function renderError(error) {
    var msgs = state.config.messages;
    var extra = [];
    if (window.location.protocol === 'file:') {
      extra.push(el('p', { class: 'state__hint', text: 'Похоже, страница открыта как файл. Запустите локальный HTTP-сервер — инструкция в README.md.' }));
    } else if (state.preview && error) {
      extra.push(el('p', { class: 'state__hint', text: String(error.message || error) }));
    }
    var retry = el('button', { class: 'button', type: 'button', text: 'Повторить' });
    retry.addEventListener('click', function () { window.location.reload(); });
    extra.push(el('p', null, [retry]));
    renderState(msgs.loadErrorTitle, msgs.loadError, extra);
    renderToc(null);
  }

  function rubricOrnament(name) {
    var r = state.rubrics[name];
    if (r && r.ornament) return r.ornament;
    return state.config.ornaments.rubricDefault;
  }

  function renderPublication(pub) {
    var ornament = rubricOrnament(pub.rubric);
    var badges = [];
    if (state.preview) {
      if (!pub.published) badges.push(el('span', { class: 'badge', text: 'черновик' }));
      if (pub.date > state.today) badges.push(el('span', { class: 'badge', text: 'выйдет ' + formatDate(pub.date, 'dayMonth') }));
    }

    var meta = el('div', { class: 'pub-meta' }, [
      ornament ? ornamentImage(ornament, 'pub-meta__ornament') : null,
      el('div', { class: 'pub-meta__text' }, [
        pub.rubric ? el('p', { class: 'pub-rubric', text: pub.rubric }) : null,
        el('p', { class: 'pub-dateline' }, [
          pub.number !== null ? el('span', { class: 'pub-number', text: 'Страница ' + pub.number }) : null,
          pub.number !== null ? el('span', { class: 'pub-dateline__sep', 'aria-hidden': 'true', text: ' · ' }) : null,
          el('time', { datetime: pub.date, text: formatDate(pub.date, 'full') })
        ].concat(badges))
      ])
    ]);

    var head = el('header', { class: 'pub-head' }, [
      meta,
      el('h2', { class: 'pub-title', id: 'pub-title', tabindex: '-1', text: pub.title }),
      pub.subtitle ? el('p', { class: 'pub-subtitle', text: pub.subtitle }) : null,
      pub.epigraph ? renderEpigraph(pub.epigraph, 'pub-epigraph') : null
    ]);

    state.renderingId = pub.id;
    var bodyNodes = renderBlocks(pub.blocks, 0);
    state.renderingId = null;
    var body = el('div', { class: 'pub-body' }, bodyNodes);
    var firstBlock = bodyNodes[0];
    if (pub.dropcap && firstBlock && firstBlock.classList && firstBlock.classList.contains('b-paragraph')) {
      firstBlock.classList.add('has-dropcap');
    }

    var anonymous = !pub.author || pub.author.anonymous;
    var signature = el('footer', { class: 'pub-signature' }, [
      el('p', { class: 'pub-signature__name' + (anonymous ? ' is-anonymous' : ''), text: anonymous ? state.config.messages.anonymous : pub.author.name }),
      (!anonymous && pub.author.note) ? el('p', { class: 'pub-signature__note', text: pub.author.note }) : null,
      ornamentImage(state.config.ornaments.end, 'pub-signature__ornament')
    ]);

    var article = el('article', { class: 'publication', 'aria-labelledby': 'pub-title', 'data-id': pub.id }, [
      head,
      bodyNodes.length ? body : null,
      signature
    ]);

    clear(dom.publication);
    dom.publication.appendChild(article);
    if (state.loaded && !prefersReducedMotion()) {
      article.classList.add('is-entering');
      article.addEventListener('animationend', function () { article.classList.remove('is-entering'); }, { once: true });
    }
  }

  function navLink(pub, dir) {
    var label = dir === 'prev' ? 'Предыдущая' : 'Следующая';
    return el('a', { class: 'pub-nav__link pub-nav__link--' + dir, href: '#' + pub.id, rel: dir }, [
      el('span', { class: 'pub-nav__dir', text: label }),
      el('span', { class: 'pub-nav__title', text: pub.title })
    ]);
  }

  function renderPubNav(pub) {
    var list = state.available;
    var index = list.indexOf(pub);
    var prev = index > 0 ? list[index - 1] : null;
    var next = index < list.length - 1 ? list[index + 1] : null;
    var latest = list[list.length - 1];
    clear(dom.pubNav);

    var row = el('div', { class: 'pub-nav__row' }, [
      prev ? navLink(prev, 'prev') : el('span', { class: 'pub-nav__spacer', 'aria-hidden': 'true' }),
      next ? navLink(next, 'next') : el('span', { class: 'pub-nav__spacer', 'aria-hidden': 'true' })
    ]);
    if (prev || next) dom.pubNav.appendChild(row);

    var tools = el('div', { class: 'pub-nav__tools' });
    if (pub !== latest) {
      tools.appendChild(el('a', { class: 'pub-nav__latest', href: '#' + latest.id, text: 'К последней публикации' }));
    }
    var print = el('button', { class: 'pub-nav__print', type: 'button', text: 'Напечатать публикацию' });
    print.addEventListener('click', function () { window.print(); });
    tools.appendChild(print);
    dom.pubNav.appendChild(tools);
    dom.pubNav.hidden = false;
  }

  function renderToc(current) {
    var body = dom.tocBody;
    clear(body);
    var list = state.available;
    if (!list.length) {
      body.appendChild(el('p', { class: 'toc__empty', text: 'Оглавление появится вместе с первой публикацией.' }));
      return;
    }
    var latest = list[list.length - 1];
    var ol = el('ol', { class: 'toc__list' });
    list.forEach(function (pub) {
      var flags = [];
      if (pub === latest) flags.push('свежий');
      if (state.preview && !pub.published) flags.push('черновик');
      if (state.preview && pub.date > state.today) flags.push('не вышло');
      var a = el('a', {
        class: 'toc__link',
        href: '#' + pub.id,
        'aria-current': pub === current ? 'page' : null
      }, [
        el('span', { class: 'toc__meta' }, [
          el('time', { datetime: pub.date, text: formatDate(pub.date, 'short') }),
          pub.rubric ? el('span', { class: 'toc__rubric', text: pub.rubric }) : null
        ]),
        el('span', { class: 'toc__title', text: pub.title }),
        flags.length ? el('span', { class: 'toc__flags', text: flags.join(' · ') }) : null
      ]);
      ol.appendChild(el('li', { class: 'toc__item' + (pub === current ? ' is-current' : '') }, [a]));
    });
    body.appendChild(ol);
  }

  /* ------------------------------------------------------------------ *
   * Навигация по hash
   * ------------------------------------------------------------------ */

  function currentHash() {
    var raw = window.location.hash.slice(1);
    var decoded;
    try { decoded = decodeURIComponent(raw); } catch (e) { decoded = raw; }
    var sealed = /^chapter-13~([A-Za-z0-9_-]{43})$/.exec(decoded);
    if (sealed) {
      letterKey = sealed[1];
      return 'chapter-13';
    }
    return decoded;
  }

  function focusPublication() {
    var target = document.getElementById('pub-title') || document.getElementById('state-title');
    var slot = dom.publication;
    var behavior = prefersReducedMotion() ? 'auto' : 'smooth';
    if (target) {
      try { target.focus({ preventScroll: true }); } catch (e) { target.focus(); }
    }
    var top = slot.getBoundingClientRect().top + window.pageYOffset - 16;
    if (Math.abs(window.pageYOffset - top) > 4) {
      try { window.scrollTo({ top: top, behavior: behavior }); } catch (e) { window.scrollTo(0, top); }
    }
  }

  function route(options) {
    var initial = options && options.initial;
    var list = state.available;
    var hash = currentHash();

    if (!list.length) {
      showNotice('');
      renderEmpty();
      return;
    }

    var latest = list[list.length - 1];
    var pub = null;
    var notice = '';

    if (!hash) {
      pub = latest;
    } else {
      for (var i = 0; i < list.length; i++) {
        if (list[i].id === hash) { pub = list[i]; break; }
      }
      if (!pub) {
        // Обычный якорь страницы (например, #toc) — не трогаем публикацию.
        var anchor = document.getElementById(hash);
        if (anchor && state.currentId) return;
        pub = latest;
        if (!anchor) notice = state.config.messages.notFound;
      }
    }

    showNotice(notice);
    renderPublication(pub);
    renderPubNav(pub);
    renderToc(pub);
    state.currentId = pub.id;
    document.title = pub.title + ' — ' + state.config.site.title;

    if (!initial || (hash && pub.id === hash)) focusPublication();
  }

  /* ------------------------------------------------------------------ *
   * Запуск
   * ------------------------------------------------------------------ */

  // В режиме preview заранее проверяем блоки всех записей, чтобы редактор видел замечания сразу.
  function precheckAll() {
    state.dryRun = true;
    state.all.forEach(function (pub) {
      state.renderingId = pub.id;
      renderBlocks(pub.blocks, 0);
    });
    state.renderingId = null;
    state.dryRun = false;
  }

  function readParams() {
    var params;
    try { params = new URLSearchParams(window.location.search); } catch (e) { params = null; }
    if (!params) return;
    state.preview = params.get('preview') === '1';
    var date = params.get('date');
    if (state.preview && date) {
      if (isValidIsoDate(date)) state.simulatedDate = date;
      else warn('Параметр date=' + date + ' проигнорирован: нужен формат ГГГГ-ММ-ДД.');
    }
  }

  function init() {
    dom.publication = document.getElementById('publication');
    dom.pubNav = document.getElementById('pub-nav');
    dom.tocBody = document.getElementById('toc-body');
    dom.notice = document.getElementById('notice');
    dom.previewBanner = document.getElementById('preview-banner');
    dom.editorial = document.getElementById('editorial');
    dom.editorialText = document.getElementById('editorial-text');
    dom.colophon = document.getElementById('colophon');

    readParams();
    document.documentElement.classList.add('js');
    if (state.preview) document.documentElement.classList.add('is-preview');

    var skip = document.querySelector('.skip-link');
    if (skip) {
      skip.addEventListener('click', function (event) {
        event.preventDefault();
        focusPublication();
      });
    }

    if (typeof fetch !== 'function' || typeof Promise !== 'function') {
      renderError(new Error('Браузер не поддерживает fetch.'));
      return;
    }

    var configPromise = loadJson(CONFIG_URL).catch(function (error) {
      warn('config.json не загружен (' + error.message + '), используются значения по умолчанию.');
      return null;
    });

    Promise.all([configPromise, loadJson(PUBLICATIONS_URL).then(function (data) {
      return { ok: true, data: data };
    }, function (error) {
      return { ok: false, error: error };
    })]).then(function (results) {
      state.config = normalizeConfig(results[0]);
      state.today = state.simulatedDate || todayIn(state.config.site.timeZone);
      bindConfigText();
      bindFeedback();

      var pubResult = results[1];
      if (!pubResult.ok) {
        if (window.console) console.error('[Между строк]', pubResult.error);
        warn(String(pubResult.error.message || pubResult.error));
        renderPreviewBanner();
        renderError(pubResult.error);
        return;
      }

      try {
        state.all = normalizePublications(pubResult.data);
      } catch (error) {
        if (window.console) console.error('[Между строк]', error);
        warn(error.message);
        renderPreviewBanner();
        renderError(error);
        return;
      }

      state.available = state.all.filter(isAvailable);
      if (state.preview) precheckAll();
      route({ initial: true });
      state.loaded = true;
      renderPreviewBanner();
      window.addEventListener('hashchange', function () { route({ initial: false }); });
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();

