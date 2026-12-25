/*
 * Media scanner. Injected into the current tab only when you press Detect Media,
 * and also loaded by the popup to read a page you entered as a URL.
 * It only reads the DOM: it never changes the page or gets around protections.
 */
(() => {
  const EXT = {
    video: /^(mp4|webm|ogv|mov|m4v)$/,
    audio: /^(mp3|wav|ogg|oga|m4a|aac|flac|opus|webm)$/,
    image: /^(png|jpe?g|webp|gif|avif)$/,
  };
  const MAX_IMAGES = 300;
  const MAX_MEDIA = 60;

  function scan(doc = document, baseUrl) {
    const live = doc === globalThis.document && !baseUrl;
    const declaredBase = doc.querySelector('base[href]')?.getAttribute('href');
    let base = baseUrl || doc.baseURI;
    try { if (baseUrl && declaredBase) base = new URL(declaredBase, baseUrl).href; } catch { /* ignore */ }

    const result = {
      pageUrl: baseUrl || location.href,
      videos: [], audios: [], images: [],
      notes: { streams: 0, protected: 0, frames: 0 },
    };
    const seen = new Set();

    const absolute = (value) => {
      if (!value || !value.trim()) return '';
      try {
        const url = new URL(value.trim(), base);
        url.hash = '';
        return /^https?:$/.test(url.protocol) ? url.href : '';
      } catch {
        return '';
      }
    };
    const extOf = (url) => {
      const u = new URL(url);
      const fromPath = /\.([a-z0-9]{2,5})$/i.exec(u.pathname)?.[1]?.toLowerCase() || '';
      if (Object.values(EXT).some((re) => re.test(fromPath)) || /^(m3u8|mpd)$/.test(fromPath)) return fromPath;
      const q = (u.searchParams.get('format') || u.searchParams.get('fm') || '').toLowerCase();
      return Object.values(EXT).some((re) => re.test(q)) ? q : '';
    };
    const clean = (text) => (text || '').replace(/\s+/g, ' ').trim().slice(0, 120);

    /* ---------- video & audio ---------- */

    function addMedia(category, candidates, title, thumb, duration) {
      const list = category === 'video' ? result.videos : result.audios;
      const variants = [];
      for (const c of candidates) {
        if (c.raw?.startsWith('blob:')) { result.notes.streams++; continue; }
        const url = absolute(c.raw);
        if (!url || seen.has(url)) continue;
        const ext = extOf(url);
        const mime = (c.mime || '').split(';')[0].toLowerCase();
        if (/^(m3u8|mpd)$/.test(ext) || /mpegurl|dash\+xml/.test(mime)) { result.notes.streams++; continue; }
        seen.add(url);
        variants.push({ url, ext, mime, quality: clean(c.quality) });
      }
      if (variants.length && list.length < MAX_MEDIA) {
        list.push({ title: clean(title), thumb: thumb || '', duration: duration || 0, variants });
      }
    }

    const qualityOf = (el) => {
      const value = el.getAttribute('label') || el.getAttribute('data-quality') ||
        el.getAttribute('data-res') || el.getAttribute('res') || el.getAttribute('size') || '';
      return /^\d{3,4}$/.test(value) ? `${value}p` : value;
    };

    for (const el of doc.querySelectorAll('video, audio')) {
      const category = el.tagName === 'VIDEO' ? 'video' : 'audio';
      if (el.mediaKeys) { result.notes.protected++; continue; }
      const candidates = [];
      const sources = [...el.querySelectorAll('source')];
      const current = (live && el.currentSrc) || el.getAttribute('src') || '';
      const currentAbsolute = absolute(current);
      if (current && !sources.some((s) => absolute(s.getAttribute('src')) === currentAbsolute)) {
        const height = category === 'video' && el.videoHeight ? `${el.videoHeight}p` : '';
        candidates.push({ raw: current, quality: height || qualityOf(el) });
      }
      for (const s of sources) {
        let quality = qualityOf(s);
        if (!quality && category === 'video' && el.videoHeight && absolute(s.getAttribute('src')) === currentAbsolute) {
          quality = `${el.videoHeight}p`;
        }
        candidates.push({ raw: s.getAttribute('src'), mime: s.getAttribute('type'), quality });
      }
      addMedia(category, candidates,
        el.getAttribute('title') || el.getAttribute('aria-label') || el.closest('figure')?.querySelector('figcaption')?.textContent,
        absolute(el.getAttribute('poster')),
        Number.isFinite(el.duration) ? el.duration : 0);
    }

    for (const [category, props] of [['video', ['og:video', 'og:video:url', 'og:video:secure_url']], ['audio', ['og:audio', 'og:audio:url', 'og:audio:secure_url']]]) {
      for (const prop of props) {
        for (const meta of doc.querySelectorAll(`meta[property="${prop}"]`)) {
          const raw = meta.getAttribute('content');
          const url = absolute(raw);
          if (url && EXT[category].test(extOf(url))) {
            addMedia(category, [{ raw }], doc.title, absolute(doc.querySelector('meta[property="og:image"]')?.getAttribute('content')));
          }
        }
      }
    }

    /* ---------- images ---------- */

    function addImage(raw, { title = '', width = 0, height = 0, thumb = '' } = {}) {
      const url = absolute(raw);
      if (!url || seen.has(url) || result.images.length >= MAX_IMAGES) return;
      const ext = extOf(url);
      if (ext && !EXT.image.test(ext)) return;
      seen.add(url);
      result.images.push({ url, ext, title: clean(title), width, height, thumb: thumb || url });
    }

    const largestFromSrcset = (srcset) => {
      let best = '';
      let bestScore = 0;
      // Split only on commas that separate candidates, not commas inside URLs.
      for (const part of (srcset || '').split(/,\s+|,(?=\s*https?:)|(?<=\s\d+(?:\.\d+)?[wx]),/)) {
        const [url, descriptor = '1x'] = part.trim().split(/\s+/);
        const score = parseFloat(descriptor) || 1;
        if (url && score > bestScore) { best = url; bestScore = score; }
      }
      return best;
    };

    for (const img of doc.querySelectorAll('img')) {
      const width = img.naturalWidth || Number(img.getAttribute('width')) || 0;
      const height = img.naturalHeight || Number(img.getAttribute('height')) || 0;
      if (width && height && (width < 48 || height < 48)) continue; // icons and tracking pixels
      const shown = (live && img.currentSrc) || img.getAttribute('src') || img.getAttribute('data-src') || '';
      const set = img.getAttribute('srcset') || img.getAttribute('data-srcset') ||
        img.closest('picture')?.querySelector('source[srcset]')?.getAttribute('srcset');
      const large = largestFromSrcset(set);
      const title = img.getAttribute('alt') || img.getAttribute('title');
      if (large && absolute(large) !== absolute(shown)) {
        // One entry per picture: download the largest size, preview the loaded one.
        addImage(large, { title, thumb: absolute(shown) });
        if (absolute(shown)) seen.add(absolute(shown));
      } else {
        addImage(shown, { title, width, height });
      }
    }

    for (const a of doc.querySelectorAll('a[href]')) {
      const url = absolute(a.getAttribute('href'));
      if (!url) continue;
      const ext = extOf(url);
      const title = a.getAttribute('download') || a.getAttribute('title') || a.textContent;
      if (EXT.video.test(ext)) addMedia('video', [{ raw: url }], title);
      else if (EXT.audio.test(ext)) addMedia('audio', [{ raw: url }], title);
      else if (EXT.image.test(ext) && !a.querySelector('img')) addImage(url, { title });
    }

    if (live) {
      const elements = doc.querySelectorAll('body *');
      for (let i = 0; i < Math.min(elements.length, 4000); i++) {
        const bg = getComputedStyle(elements[i]).backgroundImage;
        if (!bg || bg === 'none') continue;
        const { width, height } = elements[i].getBoundingClientRect();
        if (width < 100 || height < 100) continue;
        for (const match of bg.matchAll(/url\(["']?(.*?)["']?\)/g)) addImage(match[1]);
      }
    }
    addImage(doc.querySelector('meta[property="og:image"]')?.getAttribute('content'), { title: doc.title });

    result.title = clean(doc.title);
    result.notes.frames = doc.querySelectorAll('iframe[src]').length;
    return result;
  }

  globalThis.AquaFlowScan = scan;
})();
