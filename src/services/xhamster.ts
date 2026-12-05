import type { BooruPost, BooruSource, BooruTagGroups } from '../types/booru';

/**
 * XHamster (https://xhamster.com) integration — pure helpers.
 *
 * Search and pagination structure (verified live):
 * - Search: GET /search/<slug>?quality=720p[&sort=views|newest|best|longest][&date=latest|weekly|monthly|yearly][&page=N]
 * - Keywordless list: GET /newest[/<page>] or /best[/<page>]
 * - Cards: `div.video-thumb[data-video-id]`
 *   - a[data-role="thumb-link"] -> href, data-previewvideo mp4, aria-label title
 *   - img[data-role="thumb-preview-img"] -> src thumbnail
 *   - [data-role="video-duration"] -> duration text
 *   - [data-role="video-uploader-link"] / video-uploader__name -> uploader
 *   - video-thumb-views -> view count
 * - Detail: script#initials-script (window.initials) JSON + xplayerSettings.sources.hls
 *   (regex fallback: _TPL_.(h264|av1).mp4.m3u8) + noscript/standard mp4 fields.
 *
 * No React import — pure standalone functions.
 */

export const XHAMSTER_BASE = 'https://xhamster.com';

export const XHAMSTER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15';

export type XHamsterSort = 'views' | 'newest' | 'best' | 'longest' | 'relevance';
export type XHamsterDate = 'latest' | 'weekly' | 'monthly' | 'yearly';

/**
 * App's TimeRangeOption equivalent:
 * 1d -> latest, 1w -> weekly, 1m -> monthly, 1y -> yearly
 */
export function xhamsterDateForTimeRange(timeRange: string | undefined): XHamsterDate | undefined {
  if (timeRange === '1d') return 'latest';
  if (timeRange === '1w') return 'weekly';
  if (timeRange === '1m') return 'monthly';
  if (timeRange === '1y') return 'yearly';
  return undefined;
}

export function buildXhamsterProfileCandidates(
  kind: 'channel' | 'creator' | 'pornstar' | 'user',
  slug: string,
  page: number,
  sortBy?: string
): string[] {
  const cleanSlug = encodeURIComponent(slug.trim());
  const pageNum = Math.max(1, Math.floor(page || 1));
  const sortSeg = sortBy === 'id' ? '/newest' : sortBy === 'rating' ? '/best' : '';
  const pageSeg = pageNum > 1 ? `/${pageNum}` : '';
  const segments =
    kind === 'channel'
      ? ['channels']
      : kind === 'creator'
      ? ['creators']
      : kind === 'pornstar'
      ? ['pornstars']
      : ['creators', 'pornstars', 'channels'];
  return segments.map((seg) => `${XHAMSTER_BASE}/${seg}/${cleanSlug}${sortSeg}${pageSeg}`);
}

export function buildXhamsterSearchUrl(
  baseUrl: string,
  page: number,
  query: string,
  sort?: XHamsterSort,
  date?: XHamsterDate
): string {
  return buildXhamsterSearchCandidates(baseUrl, page, query, sort, date)[0];
}

/**
 * Candidate search/browse URLs to try in order.
 * First non-empty result wins, a 404 triggers the next candidate.
 */
export function buildXhamsterSearchCandidates(
  baseUrl: string,
  page: number,
  query: string,
  sort?: XHamsterSort,
  date?: XHamsterDate
): string[] {
  const base = (baseUrl || XHAMSTER_BASE).replace(/\/$/, '');
  const keyword = (query || '').trim();
  const pageNum = Math.max(1, Math.floor(page || 1));

  // Keywordless browsing
  if (!keyword) {
    if (sort === 'best') {
      if (pageNum <= 1) return [`${base}/best`, `${base}/best/1`];
      return [`${base}/best/${pageNum}`, `${base}/best?page=${pageNum}`];
    }
    if (sort === 'views') {
      if (date === 'latest') {
        if (pageNum <= 1) return [`${base}/best/daily`, `${base}/best/daily/1`];
        return [`${base}/best/daily/${pageNum}`, `${base}/best/daily?page=${pageNum}`];
      }
      if (date === 'weekly') {
        if (pageNum <= 1) return [`${base}/best/weekly`, `${base}/best/weekly/1`];
        return [`${base}/best/weekly/${pageNum}`, `${base}/best/weekly?page=${pageNum}`];
      }
      if (date === 'monthly') {
        if (pageNum <= 1) return [`${base}/best/monthly`, `${base}/best/monthly/1`];
        return [`${base}/best/monthly/${pageNum}`, `${base}/best/monthly?page=${pageNum}`];
      }
      if (pageNum <= 1) return [`${base}/best`, `${base}/newest`, base];
      return [`${base}/best/${pageNum}`, `${base}/newest/${pageNum}`, `${base}/${pageNum}`];
    }
    if (sort === 'longest') {
      if (pageNum <= 1) return [`${base}/newest`, base];
      return [`${base}/newest/${pageNum}`, `${base}/${pageNum}`];
    }
    // Default / 'newest' — discover page 1: homepage (daily picks) first
    if (pageNum <= 1) return [base, `${base}/newest`, `${base}/newest/1`];
    return [`${base}/newest/${pageNum}`, `${base}/newest?page=${pageNum}`, `${base}/${pageNum}`];
  }

  // Search URLs
  const qp = new URLSearchParams();
  if (sort && sort !== 'relevance') qp.set('sort', sort);
  if (date) qp.set('date', date);
  if (pageNum > 1) qp.set('page', String(pageNum));

  const qs = qp.toString();
  const slug = encodeURIComponent(keyword);

  const candidates: string[] = [
    `${base}/search/${slug}${qs ? `?${qs}` : ''}`,
    `${base}/search?q=${slug}${qs ? `&${qs}` : ''}`,
  ];

  if (sort || date) {
    const fallbackQp = new URLSearchParams();
    if (pageNum > 1) fallbackQp.set('page', String(pageNum));
    const fallbackQs = fallbackQp.toString();
    candidates.push(`${base}/search/${slug}${fallbackQs ? `?${fallbackQs}` : ''}`);
    candidates.push(`${base}/search?q=${slug}${fallbackQs ? `&${fallbackQs}` : ''}`);
  }

  return candidates;
}

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function decodeScriptValue(s: string): string {
  return s
    .replace(/\\u002f/gi, '/')
    .replace(/\\\//g, '/')
    .replace(/\\u0026/gi, '&')
    .replace(/&amp;/g, '&')
    .trim();
}

function parseViews(v: string | undefined): number {
  if (!v) return 0;
  const clean = v.replace(/views?/i, '').replace(/,/g, '').trim();
  const mult =
    clean.endsWith('K') || clean.endsWith('k')
      ? 1e3
      : clean.endsWith('M') || clean.endsWith('m')
      ? 1e6
      : clean.endsWith('B') || clean.endsWith('b')
      ? 1e9
      : 1;
  const num = parseFloat(clean);
  return Number.isFinite(num) ? Math.round(num * mult) : 0;
}

function readXhamsterInitials(html: string): any {
  const script = html.match(/<script[^>]*id=['"]initials-script['"][^>]*>([\s\S]*?)<\/script>/i)?.[1]
    ?? html.match(/window\.initials\s*=\s*(\{[\s\S]*?\});\s*(?:window\.|<\/script>)/i)?.[1];
  if (!script) return null;
  try {
    return JSON.parse(script.trim().replace(/^window\.initials\s*=\s*/, '').replace(/;\s*$/, ''));
  } catch {
    return null;
  }
}

export function parseXHamsterSearchSuggestions(html: string): string[] {
  const tags = readXhamsterInitials(html)?.searchVideoSuggestions?.tags;
  if (!Array.isArray(tags)) return [];
  return tags.flatMap((tag) => {
    const label = typeof tag?.plainText === 'string' ? tag.plainText : tag?.text;
    return typeof label === 'string' && label.trim() ? [decodeEntities(label).trim()] : [];
  });
}

export function parseXHamsterCategoryNames(html: string): string[] {
  const links = /<a\b(?=[^>]*\bdata-role=['"]tag-link['"])(?=[^>]*\bhref=['"](?:https?:\/\/[^/'"]+)?\/categories\/)[^>]*>([\s\S]*?)<\/a>/gi;
  return [...html.matchAll(links)].map((match) => {
    return decodeEntities(match[1].replace(/<!--[\s\S]*?-->|<[^>]*>/g, '')).trim();
  }).filter(Boolean);
}

/** Extracts posts from XHamster search/list HTML. */
export function parseXhamsterListing(html: string, source: BooruSource): BooruPost[] {
  const posts: BooruPost[] = [];
  const seen = new Set<string>();
  const base = (source.baseUrl || XHAMSTER_BASE).replace(/\/$/, '');

  const initVideoMap = new Map<string, any>();
  const initials = readXhamsterInitials(html);
  if (initials) {
    try {
      const scan = (obj: any) => {
        if (!obj || typeof obj !== 'object') return;
        if (Array.isArray(obj)) {
          for (const item of obj) {
            if (item && typeof item === 'object' && item.id != null && (item.thumbURL || item.imageURL)) {
              initVideoMap.set(String(item.id), item);
            }
          }
          for (const item of obj) scan(item);
        } else {
          for (const k of Object.keys(obj)) scan(obj[k]);
        }
      };
      scan(initials);
    } catch {}
  }

  // Cards are video-thumb nodes containing data-video-id="..."
  const chunks = html.split(/<div[^>]*data-video-id="/);
  for (let i = 1; i < chunks.length; i++) {
    const c = chunks[i];
    const idM = c.match(/^(\d+)"/);
    if (!idM) continue;
    const videoId = idM[1];
    if (seen.has(videoId)) continue;

    // Link (href)
    const hrefM = c.match(/<a[^>]*href="([^"]+)"[^>]*data-role="thumb-link"/i) || c.match(/href="([^"]+)"/);
    let href = hrefM ? decodeEntities(hrefM[1]) : '';
    if (href.startsWith('/')) href = `${base}${href}`;

    // data-previewvideo / trailer mp4
    const initData = initVideoMap.get(videoId);
    let previewVideo = '';
    if (initData?.trailerFallbackUrl && typeof initData.trailerFallbackUrl === 'string') {
      previewVideo = initData.trailerFallbackUrl.replace(/\\/g, '');
    } else if (initData?.trailerURL && typeof initData.trailerURL === 'string') {
      previewVideo = initData.trailerURL.replace(/\\/g, '');
    } else {
      const prevM = c.match(/data-previewvideo="([^"]+)"/i);
      const prevFallbackM = c.match(/data-previewvideo-fallback="([^"]+)"/i);
      if (prevFallbackM && prevFallbackM[1].endsWith('.mp4')) {
        previewVideo = prevFallbackM[1];
      } else if (prevM) {
        previewVideo = prevM[1];
      }
    }
    if (previewVideo) {
      previewVideo = decodeEntities(decodeScriptValue(previewVideo));
      if (previewVideo.startsWith('//')) {
        previewVideo = `https:${previewVideo}`;
      }
      // XHamster CDN produces both av1 and h264. iOS AVPlayer cannot decode av1 (error + freeze).
      // Rewrite the av1 token to h264; a directly matching smooth mp4 always opens.
      previewVideo = previewVideo
        .replace(/([._-])av1([._-])/gi, '$1h264$2')
        .replace(/\.av1\./gi, '.h264.');
    }

    // Thumbnail: initials JSON first (no img in DOM on lazy cards),
    // then the existing srcset/src logic.
    let thumbUrl = '';
    if (initData?.thumbURL && typeof initData.thumbURL === 'string') {
      thumbUrl = initData.thumbURL.replace(/\\\//g, '/');
    } else if (initData?.imageURL && typeof initData.imageURL === 'string') {
      thumbUrl = initData.imageURL.replace(/\\\//g, '/');
    }
    if (!thumbUrl) {
    const roleImgM =
      c.match(/<img[^>]*data-role="thumb-preview-img"[^>]*>/i) || c.match(/<img[^>]*>/i);
    // Lazy-load variants (data-thumb-url / data-src / data-original) first;
    // placeholder data:image/* is rejected; then grid-friendly small srcset, src last.
    const pickAttr = (tag: string): string => {
      const m =
        tag.match(/data-thumb-url="([^"]+)"/i) ||
        tag.match(/data-src="([^"]+)"/i) ||
        tag.match(/data-original="([^"]+)"/i);
      return m ? m[1] : '';
    };
    if (roleImgM) {
      const tag = roleImgM[0];
      // The real lazy-load URL goes first if present (placeholder data:image/* skipped)
      const lazyRaw = pickAttr(tag);
      if (lazyRaw && !lazyRaw.startsWith('data:image/')) {
        thumbUrl = decodeEntities(lazyRaw);
      }
      const srcsetM =
        tag.match(/srcset="([^"]+)"/i) ||
        c.match(/<img[^>]*data-role="thumb-preview-img"[^>]*srcset="([^"]+)"/i);
      if (!thumbUrl && srcsetM) {
        const rawSrcset = decodeEntities(srcsetM[1]);
        const tokens = rawSrcset.trim().split(/\s*,\s*(?=[^,]*\s+\d+w|\s*$)/);
        const pairs = tokens.map((t) => {
          const p = t.trim().split(/\s+/);
          return { u: p[0], w: p[1] ? parseInt(p[1].replace('w', ''), 10) : 0 };
        });
        const good = pairs.find((p) => p.w >= 500) || pairs[pairs.length - 1];
        thumbUrl = (good?.u || tokens[0].trim().split(/\s+/)[0]).replace(/,$/, '');
      }
      if (!thumbUrl || thumbUrl.startsWith('data:image/')) {
        thumbUrl = '';
        const srcM = tag.match(/src="([^"]+)"/i);
        if (srcM) {
          const raw = decodeEntities(srcM[1]);
          if (!raw.startsWith('data:image/')) thumbUrl = raw;
        }
      }
    }
    if (!thumbUrl) {
      const imgM = c.match(/<img[^>]*src="([^"]+)"/i);
      thumbUrl = imgM ? decodeEntities(imgM[1]) : '';
    }
    }
    if (thumbUrl) {
      thumbUrl = decodeEntities(decodeScriptValue(thumbUrl));
      if (thumbUrl.startsWith('//')) {
        thumbUrl = `https:${thumbUrl}`;
      }
    }

    // Title (initData takes priority)
    let title = '';
    if (initData?.title && typeof initData.title === 'string') {
      title = initData.title.trim();
    } else {
      const ariaM = c.match(/aria-label="([^"]+)"/i);
      const titleAttrM = c.match(/title="([^"]+)"/i);
      const altM = c.match(/alt="([^"]+)"/i);
      title = ariaM
        ? decodeEntities(ariaM[1]).trim()
        : titleAttrM
        ? decodeEntities(titleAttrM[1]).trim()
        : altM
        ? decodeEntities(altM[1]).trim()
        : '';
    }

    // Duration ([data-role="video-duration"])
    const durM = c.match(/data-role="video-duration"[^>]*>([\s\S]*?)<\/div>/i);
    const duration = durM
      ? durM[1]
          .replace(/<[^>]+>/g, '')
          .replace(/<!--[\s\S]*?-->/g, '')
          .trim()
      : '';

    // Uploader (video-uploader__name / video-uploader-link)
    const upM = c.match(/class="[^"]*video-uploader__name[^"]*"[^>]*>([\s\S]*?)<\/a>/i);
    const uploader = upM ? decodeEntities(upM[1].replace(/<!--[\s\S]*?-->/g, '').trim()) : '';
    let artist: string[] = [];
    let character: string[] = [];
    let tagQueries: Record<string, string> | undefined;
    if (uploader) {
      const upTagM =
        c.match(/<a\b[^>]*class="[^"]*video-uploader__name[^"]*"[^>]*>/i) ||
        c.match(/<a\b[^>]*data-role="video-uploader-link"[^>]*>/i);
      const upHrefM =
        upTagM?.[0].match(/\bhref="([^"]+)"/i) ||
        c.match(/\bhref="((?:https?:\/\/[^/"]+)?\/(?:channels|creators|pornstars)\/[^/?#"]+)"/i);
      const slugM = upHrefM?.[1].match(/\/(channels|creators|pornstars)\/([^/?#"']+)/i);
      if (slugM) {
        const prefix =
          slugM[1].toLowerCase() === 'channels'
            ? 'channel'
            : slugM[1].toLowerCase() === 'creators'
            ? 'creator'
            : 'pornstar';
        let slug = slugM[2];
        try {
          slug = decodeURIComponent(slug);
        } catch {}
        if (prefix === 'pornstar') {
          character = [uploader];
          if (slug) tagQueries = { [`character:${uploader}`]: `pornstar:${slug}` };
        } else {
          artist = [uploader];
          if (slug) tagQueries = { [`artist:${uploader}`]: `${prefix}:${slug}` };
        }
      } else {
        artist = [uploader];
      }
    }

    // View count (video-thumb-views)
    const viewsM = c.match(/class="[^"]*video-thumb-views[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
    const viewsStr = viewsM ? viewsM[1].replace(/<[^>]+>/g, '').trim() : '';
    const score = parseViews(viewsStr);

    seen.add(videoId);
    posts.push({
      id: `xh_${videoId}`,
      sourceId: source.id,
      sourceName: source.name,
      title: title || undefined,
      previewUrl: thumbUrl || previewVideo,
      previewVideoUrl: previewVideo || undefined,
      previewThumbUrl: undefined,
      previewThumbs: undefined,
      sampleUrl: previewVideo || thumbUrl,
      // Per-card data-previewvideo mp4: instant sampleUrl/originalUrl fallback;
      // the full file is lazily resolved from detail when the viewer opens.
      originalUrl: previewVideo || '',
      width: 1280,
      height: 720,
      aspectRatio: 16 / 9,
      rating: 'e',
      score,
      favCount: score,
      tags: {
        artist,
        character,
        copyright: [],
        general: duration ? [`duration:${duration}`] : [],
        meta: ['video'],
      },
      allTags: [...artist, ...character, ...(duration ? [`duration:${duration}`] : []), 'video'],
      ...(tagQueries ? { tagQueries } : {}),
      sourceLink: href,
      fileExt: 'mp4',
      createdAt: new Date().toISOString(),
    });
  }

  return posts;
}

export interface XHamsterFiles {
  high: string;
  low: string;
  hls: string;
  title?: string;
  tagGroups?: BooruTagGroups;
  tagQueries?: Record<string, string>;
  uploader?: string;
}

/**
 * Extracts playable URLs from an XHamster video detail page HTML:
 * - xplayerSettings.sources.hls / standard mp4 from the window.initials JSON
 * - Regex fallback: _TPL_.(h264|av1).mp4.m3u8
 * - noscript or .mp4 links embedded directly in the HTML
 */
export function parseXhamsterDetail(html: string): XHamsterFiles {
  let high = '';
  let low = '';
  let hls = '';
  let title = '';
  let uploader = '';
  const tags: BooruTagGroups = { artist: [], character: [], copyright: [], general: [], meta: [] };
  const tagQueries: Record<string, string> = {};

  // 1. window.initials JSON extraction
  try {
    const data = readXhamsterInitials(html);
    if (data) {
      if (typeof data.videoTitle === 'string' && data.videoTitle.trim()) {
        title = data.videoTitle.trim();
      } else if (typeof data.videoTitle?.pageTitle === 'string') {
        title = data.videoTitle.pageTitle.trim();
      } else if (typeof data.videoEntity?.title === 'string') {
        title = data.videoEntity.title.trim();
      }

      const tagList = data.videoTagsComponent?.tags ?? data.videoTagsComponent?.models;
      const rawGeneral: string[] = [];
      const addUnique = (arr: string[], val: string) => {
        if (!arr.some((x) => x.toLowerCase() === val.toLowerCase())) arr.push(val);
      };
      const resolveProfile = (item: any): { prefix: 'channel' | 'creator' | 'pornstar'; slug: string } | null => {
        const urlStr = typeof item?.url === 'string' ? item.url : '';
        const urlM = urlStr.match(/\/(channels|creators|pornstars)\/([^/?#"']+)/i);
        if (urlM) {
          const seg = urlM[1].toLowerCase();
          const prefix = seg === 'channels' ? 'channel' : seg === 'creators' ? 'creator' : 'pornstar';
          let slug = urlM[2];
          try {
            slug = decodeURIComponent(slug);
          } catch {}
          if (slug.trim()) return { prefix, slug: slug.trim() };
        }
        const rawSlug = typeof item?.slug === 'string' ? item.slug.trim() : '';
        if (!rawSlug) return null;
        if (item.isPornstar) return { prefix: 'pornstar', slug: rawSlug };
        if (item.isCreator) return { prefix: 'creator', slug: rawSlug };
        if (item.isChannel) return { prefix: 'channel', slug: rawSlug };
        return null;
      };

      if (Array.isArray(tagList)) {
        for (const item of tagList) {
          if (typeof item?.name !== 'string' || !item.name.trim()) continue;
          const name = decodeEntities(item.name).trim();
          const profile = resolveProfile(item);
          if (item.isUploader && !uploader) uploader = name;
          if (item.isPornstar || profile?.prefix === 'pornstar') {
            addUnique(tags.character, name);
            if (profile) tagQueries[`character:${name}`] = `pornstar:${profile.slug}`;
          } else if (item.isUploader || item.isCreator || item.isChannel || item.isUser) {
            addUnique(tags.artist, name);
            if (profile) tagQueries[`artist:${name}`] = `${profile.prefix}:${profile.slug}`;
          } else if (item.isCategory) {
            addUnique(tags.copyright, name);
          } else {
            addUnique(rawGeneral, name);
          }
        }
      }

      if (!uploader && typeof data.videoEntity?.author === 'string') {
        uploader = data.videoEntity.author.trim();
      }
      if (
        uploader &&
        !tags.artist.some((x) => x.toLowerCase() === uploader.toLowerCase()) &&
        !tags.character.some((x) => x.toLowerCase() === uploader.toLowerCase())
      ) {
        tags.artist.push(uploader);
      }
      const excluded = new Set([
        ...tags.artist.map((x) => x.toLowerCase()),
        ...tags.character.map((x) => x.toLowerCase()),
      ]);
      tags.general = rawGeneral.filter((g) => !excluded.has(g.toLowerCase()));

      const sources = data.xplayerSettings?.sources;
      if (sources) {
        const h264Hls = sources.hls?.h264?.url || sources.hls?.h264?.fallback;
        const av1Hls = sources.hls?.av1?.url || sources.hls?.av1?.fallback;
        if (h264Hls && /^https?:\/\//i.test(h264Hls)) {
          hls = h264Hls;
        } else if (av1Hls && /^https?:\/\//i.test(av1Hls)) {
          hls = av1Hls;
        }
        const standardH264 = Array.isArray(sources.standard?.h264) ? sources.standard.h264 : [];
        for (const s of standardH264) {
          const u = s?.url || s?.fallback;
          if (u && /^https?:\/\//i.test(u)) {
            const q = parseInt(s.quality, 10);
            if (q >= 720 && !high) high = u;
            else if (!low) low = u;
          }
        }
      }
    }
  } catch {}

  // 2. Fallback for HLS: regex for _TPL_.(h264|av1).mp4.m3u8 or a direct .m3u8
  if (!hls) {
    const tplM = html.match(/(https?:[^\s"'<>]*(?:_TPL_\.(?:h264|av1)\.mp4\.m3u8)[^\s"'<>]*)/i);
    if (tplM) {
      hls = decodeScriptValue(tplM[1]);
      if (hls.includes('_TPL_.av1.mp4.m3u8')) {
        hls = hls.replace('_TPL_.av1.mp4.m3u8', '_TPL_.h264.mp4.m3u8');
      }
    } else {
      const genM = html.match(/((?:https?:)?\/\/[^\s"'<>]+\.m3u8[^\s"'<>]*)/i);
      if (genM) {
        hls = decodeScriptValue(genM[1]);
        if (hls.startsWith('//')) hls = `https:${hls}`;
      }
    }
  }

  // 3. Fallback for MP4: noscript video element or embedded mp4 links
  if (!high || !low) {
    const noscriptM =
      html.match(/<video[^>]*class="[^"]*player-container__no-script-video[^"]*"[^>]*src="([^"]+)"/i) ||
      html.match(/<video[^>]*src="([^"]+)"[^>]*class="[^"]*player-container__no-script-video[^"]*"/i) ||
      html.match(/<video[^>]*src="([^"]+)"/i);

    if (noscriptM) {
      const noscriptUrl = decodeScriptValue(noscriptM[1]);
      if (!high) high = noscriptUrl;
      else if (!low) low = noscriptUrl;
    }
  }

  // 4. .h264.mp4 URLs with resolution
  if (!high || !low) {
    const allMp4s = [...html.matchAll(/(https?:[^\s"'<>]+\/\d+p\.h264\.mp4[^\s"'<>]*)/gi)].map((m) =>
      decodeScriptValue(m[1])
    );
    for (const u of allMp4s) {
      if (u.includes('720p') || u.includes('1080p') || u.includes('480p')) {
        if (!high) high = u;
      } else {
        if (!low) low = u;
      }
    }
  }

  if (high && !low) low = high;
  if (low && !high) high = low;

  return {
    high,
    low,
    hls,
    title: title || undefined,
    tagGroups:
      tags.artist.length || tags.character.length || tags.copyright.length || tags.general.length
        ? tags
        : undefined,
    tagQueries: Object.keys(tagQueries).length ? tagQueries : undefined,
    uploader: uploader || undefined,
  };
}
