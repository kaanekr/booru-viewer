import type { BooruPost, BooruSource, BooruTagGroups } from '../types/booru';

/**
 * Pornhub integration — pure helpers.
 *
 * Source: the official Webmasters API used by Derfirm/pornhub-api
 * (https://www.pornhub.com/webmasters), verified live:
 * - Search: GET /webmasters/search?search=<word>&page=<N>&thumbsize=medium
 *   [&ordering=featured|newest|mostviewed|rating][&period=weekly|monthly|alltime]
 *   [&tags[]=<a,b>][&category=<name>]
 * - Per-card video meta (title, duration, views, rating, thumb, tags,
 *   categories, pornstars) comes as JSON; NO playable file.
 * - Playback: HLS master URLs are extracted from the `mediaDefinitions`
 *   JSON on the detail page (view_video.php); resolved fresh when the
 *   viewer opens (URLs carry time-limited tokens, never cached).
 *
 * No React import — pure standalone functions.
 */

export const PORNHUB_BASE = 'https://www.pornhub.com';
export const PORNHUB_API_BASE = 'https://www.pornhub.com/webmasters';

export const PORNHUB_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';

export type PornhubOrdering = 'featured' | 'newest' | 'mostviewed' | 'rating';
export type PornhubPeriod = 'daily' | 'weekly' | 'monthly' | 'alltime';

export interface PornhubThumb {
  size?: string;
  width?: string;
  height?: string;
  src?: string;
}

export interface PornhubVideo {
  video_id: string;
  title?: string;
  url?: string;
  duration?: string;
  views?: number;
  rating?: number;
  ratings?: number;
  default_thumb?: string;
  thumb?: string;
  publish_date?: string;
  thumbs?: PornhubThumb[];
  tags?: { tag_name?: string }[];
  categories?: { category?: string }[];
  pornstars?: { pornstar_name?: string }[];
}

/** App's TimeRangeOption equivalent: 1w->weekly, 1m->monthly, 1y/1d->alltime */
export function pornhubPeriodForTimeRange(timeRange: string | undefined): PornhubPeriod {
  if (timeRange === '1d') return 'daily';
  if (timeRange === '1w') return 'weekly';
  if (timeRange === '1m') return 'monthly';
  return 'alltime';
}

export function buildPornhubSearchUrl(
  query: string,
  page: number,
  opts?: { sortBy?: string; timeRange?: string }
): string {
  const qp = new URLSearchParams();
  qp.set('search', (query || '').trim());
  const o =
    opts?.sortBy === 'id'
      ? 'mr'
      : opts?.sortBy === 'score'
      ? 'mv'
      : opts?.sortBy === 'rating'
      ? 'tr'
      : '';
  if (o) {
    qp.set('o', o);
    if (o === 'mv' || o === 'tr') {
      const t =
        opts?.timeRange === '1w'
          ? 'w'
          : opts?.timeRange === '1m'
          ? 'm'
          : opts?.timeRange === 'all'
          ? 'a'
          : '';
      if (t) qp.set('t', t);
    }
  }
  qp.set('page', String(Math.max(1, Math.floor(page || 1))));
  return `${PORNHUB_BASE}/video/search?${qp.toString()}`;
}

export function buildPornhubProfileCandidates(
  kind: 'channel' | 'pornstar' | 'model' | 'user',
  slug: string,
  page: number,
  sortBy?: string
): string[] {
  const cleanSlug = encodeURIComponent(slug.trim());
  const pageNum = Math.max(1, Math.floor(page || 1));
  const o =
    sortBy === 'id' ? 'mr' : sortBy === 'score' ? 'mv' : sortBy === 'rating' ? 'tr' : '';
  const qp = new URLSearchParams();
  if (pageNum > 1) qp.set('page', String(pageNum));
  if (o) qp.set('o', o);
  const qs = qp.toString() ? `?${qp.toString()}` : '';

  const pornstarUrls = [
    `${PORNHUB_BASE}/pornstar/${cleanSlug}/videos/upload${qs}`,
    `${PORNHUB_BASE}/pornstar/${cleanSlug}${qs}`,
  ];
  const modelUrls = [
    `${PORNHUB_BASE}/model/${cleanSlug}/videos${qs}`,
    `${PORNHUB_BASE}/model/${cleanSlug}${qs}`,
  ];
  const channelUrls = [
    `${PORNHUB_BASE}/channels/${cleanSlug}/videos${qs}`,
    `${PORNHUB_BASE}/channels/${cleanSlug}${qs}`,
  ];

  if (kind === 'channel') return channelUrls;
  if (kind === 'pornstar') return pornstarUrls;
  if (kind === 'model') return modelUrls;
  return [...pornstarUrls, ...modelUrls, ...channelUrls];
}

function normalizeTag(s: string): string {
  return s.trim().toLowerCase().replace(/\s+/g, '_');
}

function slugifyPornhubName(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function decodeUriComponentSafe(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

function stripDuplicatedPeopleTags(tags: string[], names: Iterable<string>): string[] {
  const blocked = new Set<string>();
  for (const name of names) {
    const trimmed = name.trim().toLowerCase();
    if (!trimmed) continue;
    blocked.add(trimmed);
    blocked.add(normalizeTag(trimmed));
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of tags) {
    const lower = t.trim().toLowerCase();
    if (!lower || blocked.has(lower) || blocked.has(normalizeTag(lower)) || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
  }
  return out;
}

export function parsePornhubVideoTags(video: PornhubVideo): BooruTagGroups {
  const character = Array.isArray(video.pornstars)
    ? Array.from(
        new Set(video.pornstars.map((p) => normalizeTag(String(p?.pornstar_name || ''))).filter(Boolean))
      )
    : [];
  const copyright = Array.isArray(video.categories)
    ? Array.from(
        new Set(video.categories.map((c) => normalizeTag(String(c?.category || ''))).filter(Boolean))
      )
    : [];
  const rawGeneral = Array.isArray(video.tags)
    ? video.tags.map((t) => normalizeTag(String(t?.tag_name || ''))).filter(Boolean)
    : [];
  const general = stripDuplicatedPeopleTags(rawGeneral, character);

  return {
    artist: [],
    character,
    copyright,
    general,
    meta: ['video', `duration:${parseDurationToSeconds(video.duration)}s`],
  };
}

function parseDurationToSeconds(duration: string | undefined): number {
  if (typeof duration !== 'string' || !duration) return 0;
  const parts = duration.split(':').map((p) => parseInt(p, 10));
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  let total = 0;
  for (const n of parts) total = total * 60 + n;
  return total;
}

/**
 * Builds 8 sequential timeline frames (1..15) from a Pornhub cover URL.
 * The Pornhub CDN produces 16 sequential frames per video from start to end.
 * The filename in the URL (e.g. "(m=...)(mh=...)1_medium.jpg", "(m=...)1.jpg",
 * "default.jpg", "medium.jpg", "1_small.webp") is resolved to derive frames
 * 1, 3, 5, 7, 9, 11, 13, 15.
 */
export function generatePornhubSequentialThumbs(url: string | undefined): string[] | undefined {
  if (!url || typeof url !== 'string') return undefined;
  const cleanUrl = url.replace(/&amp;/g, '&').trim();
  if (!cleanUrl || cleanUrl.includes('blank.gif')) return undefined;

  const queryIdx = cleanUrl.indexOf('?');
  const urlWithoutQuery = queryIdx !== -1 ? cleanUrl.slice(0, queryIdx) : cleanUrl;
  const suffix = queryIdx !== -1 ? cleanUrl.slice(queryIdx) : '';

  const lastSlash = urlWithoutQuery.lastIndexOf('/');
  if (lastSlash === -1) return undefined;

  const dir = urlWithoutQuery.slice(0, lastSlash + 1);
  const file = urlWithoutQuery.slice(lastSlash + 1);

  const extMatch = file.match(/\.(jpg|jpeg|webp)$/i);
  if (!extMatch) return undefined;
  const ext = extMatch[1];
  const fileBase = file.slice(0, -extMatch[0].length);

  // 1. Split off the size suffix at the end of the file (_small, _medium, _large or standalone small, medium, large)
  let sizeSuffix = '';
  let baseWithoutSize = fileBase;
  const sizeMatch = fileBase.match(/^(.*?)(_small|_medium|_large)$/i);
  if (sizeMatch) {
    baseWithoutSize = sizeMatch[1];
    sizeSuffix = sizeMatch[2];
  } else {
    const bareSizeMatch = fileBase.match(/^(.*?)(small|medium|large)$/i);
    if (
      bareSizeMatch &&
      (bareSizeMatch[1] === '' ||
        bareSizeMatch[1].endsWith(')') ||
        bareSizeMatch[1].endsWith('/') ||
        bareSizeMatch[1].endsWith('_'))
    ) {
      baseWithoutSize = bareSizeMatch[1];
      sizeSuffix = `_${bareSizeMatch[2]}`;
    }
  }

  // 2. Does the rest contain a number or "default" / "original"?
  let filePrefix = '';
  const numMatch = baseWithoutSize.match(/^(.*?)(\d+)$/);
  if (numMatch) {
    filePrefix = numMatch[1];
  } else {
    const defMatch = baseWithoutSize.match(/^(.*?)(default|original)$/i);
    if (defMatch) {
      filePrefix = defMatch[1];
    } else {
      filePrefix = baseWithoutSize;
    }
  }

  // Pornhub CDN produces 16 sequential frames per video from start to end.
  // Frames 1, 3, 5, 7, 9, 11, 13, 15 are returned (8 evenly spaced timeline frames).
  return [1, 3, 5, 7, 9, 11, 13, 15].map((n) => `${dir}${filePrefix}${n}${sizeSuffix}.${ext}${suffix}`);
}

/**
 * Converts a Webmasters API video into a BooruPost. The site is all video;
 * the playable URL is time-tokened so it is not embedded at list time —
 * it is freshly resolved from the detail when the viewer opens (same pattern as xvideos).
 */
export function mapPornhubVideoToPost(v: PornhubVideo, source: BooruSource): BooruPost | null {
  if (!v || !v.video_id) return null;
  const thumbRaw = typeof v.thumb === 'string' ? v.thumb : typeof v.default_thumb === 'string' ? v.default_thumb : '';
  const thumb = thumbRaw.trim();
  if (!thumb) return null;

  let width = 640;
  let height = 360;
  const firstThumb = Array.isArray(v.thumbs) ? v.thumbs[0] : undefined;
  if (firstThumb) {
    const w = parseInt(String(firstThumb.width || ''), 10);
    const h = parseInt(String(firstThumb.height || ''), 10);
    if (Number.isFinite(w) && w > 0 && Number.isFinite(h) && h > 0 && w < 8000 && h < 8000) {
      width = w;
      height = h;
    }
  }

  const tags = parsePornhubVideoTags(v);
  const tagQueries: Record<string, string> = {};
  for (const tagName of tags.character) {
    const slug = slugifyPornhubName(tagName);
    if (slug) tagQueries[`character:${tagName}`] = `pornstar:${slug}`;
  }

  const rating = typeof v.rating === 'number' ? v.rating : 0;
  const views = typeof v.views === 'number' ? v.views : 0;

  let createdAt = new Date().toISOString();
  if (v.publish_date) {
    // "2025-11-10 20:09:26" -> ISO
    const iso = v.publish_date.replace(' ', 'T') + 'Z';
    const d = new Date(iso);
    if (!Number.isNaN(d.getTime())) createdAt = d.toISOString();
  }

  // Different scene frames from the thumbs list
  let previewThumbs: string[] | undefined = generatePornhubSequentialThumbs(thumb);
  if (!previewThumbs || previewThumbs.length <= 1) {
    if (Array.isArray(v.thumbs) && v.thumbs.length > 0) {
      const srcs = v.thumbs
        .map((t) => (typeof t?.src === 'string' ? t.src.trim() : ''))
        .filter(Boolean);
      for (const s of srcs) {
        const seq = generatePornhubSequentialThumbs(s);
        if (seq && seq.length > 1) {
          previewThumbs = seq;
          break;
        }
      }
      if (!previewThumbs || previewThumbs.length <= 1) {
        const filenames = new Set(srcs.map((s) => s.split('?')[0].split('/').pop()));
        if (filenames.size > 1) {
          previewThumbs = Array.from(new Set(srcs));
        }
      }
    }
  }

  return {
    id: `ph_${v.video_id}`,
    sourceId: source.id,
    sourceName: source.name,
    title: (v.title || '').trim() || undefined,
    previewUrl: thumb,
    previewThumbUrl: previewThumbs ? previewThumbs[previewThumbs.length - 1] : undefined,
    previewThumbs: previewThumbs && previewThumbs.length > 1 ? previewThumbs : undefined,
    sampleUrl: thumb,
    originalUrl: '',
    width,
    height,
    aspectRatio: width > 0 && height > 0 ? width / height : 16 / 9,
    rating: 'e',
    score: Math.round(rating * 100),
    favCount: typeof v.ratings === 'number' ? v.ratings : views,
    tags,
    allTags: [...tags.artist, ...tags.character, ...tags.copyright, ...tags.general],
    ...(Object.keys(tagQueries).length > 0 ? { tagQueries } : {}),
    sourceLink: (v.url || '').trim() || `${PORNHUB_BASE}/view_video.php?viewkey=${v.video_id}`,
    fileExt: 'mp4',
    createdAt,
  };
}

export interface PornhubFiles {
  high: string;
  low: string;
  hls: string;
}

function decodeScriptValue(s: string): string {
  return s
    .replace(/\\\//g, '/')
    .replace(/\\u0026/gi, '&')
    .replace(/\\u002f/gi, '/')
    .replace(/&amp;/g, '&')
    .trim();
}

/**
 * Extracts playable HLS URLs from the `mediaDefinitions` JSON in the detail
 * page HTML (priority: defaultQuality → highest quality).
 */
export function parsePornhubDetail(html: string): PornhubFiles {
  const out: PornhubFiles = { high: '', low: '', hls: '' };
  if (!html || !html.includes('mediaDefinitions')) return out;

  // The detail page embeds mediaDefinitions inside a double-escaped JS string
  // (\"group\"...); normalize it to the single-escaped variant.
  let src = html;
  if (src.includes('mediaDefinitions\\":')) {
    src = src.replace(/\\"/g, '"');
  }

  const re =
    /\{"group":\d+,"height":(\d+),"width":(\d+),"defaultQuality":(true|false),"format":"(hls|mp4)","videoUrl":"((?:[^"\\]|\\.)*)","quality":"?([^",}]*)/g;
  let m: RegExpExecArray | null;
  const streams: { url: string; quality: number; isDefault: boolean; format: string }[] = [];
  while ((m = re.exec(src)) !== null) {
    const format = m[4];
    const url = decodeScriptValue(m[5]);
    if (!url || !/^https?:\/\//i.test(url)) continue;
    const q = parseInt(m[6], 10);
    streams.push({
      url,
      quality: Number.isFinite(q) ? q : 0,
      isDefault: m[3] === 'true',
      format,
    });
  }
  if (streams.length === 0) return out;

  const hls = streams.filter((s) => s.format === 'hls');
  const targetStreams = hls.length > 0 ? hls : streams;

  targetStreams.sort((a, b) => b.quality - a.quality);
  const def = targetStreams.find((h) => h.isDefault);
  out.high = targetStreams[0].url;
  out.low = targetStreams[targetStreams.length - 1].url;
  if (hls.length > 0) {
    out.hls = def ? def.url : targetStreams[0].url;
  }
  return out;
}

export interface PornhubDetailChannel {
  name: string;
  slug: string;
  kind: 'channel' | 'user';
}

export interface PornhubDetailPornstar {
  name: string;
  slug: string;
  kind: 'pornstar' | 'model';
}

export interface PornhubDetailMetadata {
  channels: PornhubDetailChannel[];
  pornstars: PornhubDetailPornstar[];
  tags: string[];
  categories: string[];
}

const PROFILE_LINK_RE =
  /<a\b[^>]*\bhref=["'](?:https?:\/\/[^/'"]+)?\/(channels|users|pornstar|model)\/([^/?#"']+)[^"']*["'][^>]*>([\s\S]*?)<\/a>/gi;

function extractProfileLinks(
  fragment: string,
  onMatch: (seg: 'channels' | 'users' | 'pornstar' | 'model', slug: string, name: string) => void
): void {
  if (!fragment) return;
  PROFILE_LINK_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = PROFILE_LINK_RE.exec(fragment)) !== null) {
    const seg = m[1].toLowerCase() as 'channels' | 'users' | 'pornstar' | 'model';
    const slug = decodeUriComponentSafe(m[2]).trim();
    const name = decodeHtmlEntities(m[3].replace(/<[^>]*>/g, '')).trim();
    if (!name || !slug) continue;
    onMatch(seg, slug, name);
  }
}

/**
 * Extracts channel/user uploader, pornstars/models, tags, and categories from
 * a Pornhub video detail page HTML (supports both desktop and mobile layouts).
 */
export function parsePornhubDetailMetadata(html: string): PornhubDetailMetadata {
  const channels: PornhubDetailChannel[] = [];
  const pornstars: PornhubDetailPornstar[] = [];
  if (!html) return { channels, pornstars, tags: [], categories: [] };

  const seenChannels = new Set<string>();
  const seenPornstars = new Set<string>();

  const pushProfile = (seg: 'channels' | 'users' | 'pornstar' | 'model', slug: string, name: string) => {
    if (seg === 'channels' || seg === 'users') {
      const kind: 'channel' | 'user' = seg === 'channels' ? 'channel' : 'user';
      const key = `${kind}:${slug.toLowerCase()}`;
      if (!seenChannels.has(key)) {
        seenChannels.add(key);
        channels.push({ name, slug, kind });
      }
      return;
    }
    const kind: 'pornstar' | 'model' = seg;
    const key = `${kind}:${slug.toLowerCase()}`;
    if (!seenPornstars.has(key)) {
      seenPornstars.add(key);
      pornstars.push({ name, slug, kind });
    }
  };

  // 1. Uploader / channel (desktop: userInfoBlock -> usernameWrap; mobile: userInfoContainer -> usernameWrapper)
  const desktopBlockM = html.match(
    /<div[^>]*class="[^"]*\buserInfoBlock\b[^"]*"[^>]*>[\s\S]{0,2500}?(?=<div[^>]*class="[^"]*\bvideo-info-row\b|<div[^>]*class="[^"]*\buserActions\b)/i
  );
  const mobileWrapM = html.match(
    /<div[^>]*class="[^"]*\buserInfoContainer\b[^"]*"[^>]*>[\s\S]{0,600}?(<span[^>]*class="[^"]*\busernameWrapper\b[^"]*"[^>]*>[\s\S]*?<\/span>)/i
  );

  if (desktopBlockM) {
    const block = desktopBlockM[0];
    const wrapM = block.match(/<div[^>]*class="[^"]*\busernameWrap\b[^"]*"[^>]*>[\s\S]*?<\/div>/i);
    extractProfileLinks(wrapM ? wrapM[0] : block, pushProfile);
  } else if (mobileWrapM) {
    extractProfileLinks(mobileWrapM[1], pushProfile);
  }

  // 2. Pornstars / models (.pornstarsWrapper on both desktop and mobile)
  const pornstarsBlockM = html.match(
    /<div[^>]*class="[^"]*\bpornstarsWrapper\b[^"]*"[^>]*>[\s\S]{0,6000}?(?=<div[^>]*class="[^"]*\b(?:video-info-row|mostPopularComment|categoriesWrapper|tagsWrapper)\b|<\/section>)/i
  );
  if (pornstarsBlockM) {
    extractProfileLinks(pornstarsBlockM[0], pushProfile);
  }

  // 3. Tags (desktop: .tagsWrapper; mobile/fallback: data-label="tag")
  const tagsBlockM = html.match(/<div[^>]*class="[^"]*\btagsWrapper\b[^"]*"[^>]*>[\s\S]*?<\/div>/i);
  const tagSource = tagsBlockM ? tagsBlockM[0] : html;
  const rawTags: string[] = [];
  const tagRe = /<a\b[^>]*\bdata-label=["']tag["'][^>]*>([\s\S]*?)<\/a>/gi;
  let tm: RegExpExecArray | null;
  while ((tm = tagRe.exec(tagSource)) !== null) {
    const val = normalizeTag(decodeHtmlEntities(tm[1].replace(/<[^>]*>/g, '')));
    if (val) rawTags.push(val);
  }

  // 4. Categories (desktop: .categoriesWrapper; mobile/fallback: data-label="category")
  const catBlockM = html.match(/<div[^>]*class="[^"]*\bcategoriesWrapper\b[^"]*"[^>]*>[\s\S]*?<\/div>/i);
  const catSource = catBlockM ? catBlockM[0] : html;
  const categories: string[] = [];
  const seenCats = new Set<string>();
  const catRe = /<a\b[^>]*\bdata-label=["']category["'][^>]*>([\s\S]*?)<\/a>/gi;
  let cm: RegExpExecArray | null;
  while ((cm = catRe.exec(catSource)) !== null) {
    const val = normalizeTag(decodeHtmlEntities(cm[1].replace(/<[^>]*>/g, '')));
    if (val && !seenCats.has(val)) {
      seenCats.add(val);
      categories.push(val);
    }
  }

  const tags = stripDuplicatedPeopleTags(rawTags, [
    ...channels.map((c) => c.name),
    ...pornstars.map((p) => p.name),
  ]);

  return { channels, pornstars, tags, categories };
}

/**
 * Parses video cards from a Pornhub HTML search or browse page.
 * Each card yields a hover preview video (the anchor's `data-webm` flipbook mp4,
 * playable on iOS) plus poster/thumb.
 *
 * Note (2026): the old `data-mediabook` (.webm) attribute is gone from the site;
 * it was replaced by `data-webm="..._fb.mp4"` + `data-poster` + `data-path`.
 * Duration lives in `<span class="bgEffect time">`, views in `<div class="videoViews">`,
 * title in `<a class="thumbnailTitle">`.
 */
export function parsePornhubHtmlListing(html: string, source: BooruSource): BooruPost[] {
  const posts: BooruPost[] = [];
  if (!html) return posts;

  const chunks = html.split(/(?:<li|<div)[^>]*data-video-vkey=["']/);
  const seen = new Set<string>();

  for (let i = 1; i < chunks.length; i++) {
    const rawChunk = chunks[i];
    const endLi = rawChunk.indexOf('</li>');
    const c = endLi !== -1 ? rawChunk.slice(0, endLi) : rawChunk.slice(0, 8000);
    const quoteEnd = c.search(/["']/);
    if (quoteEnd === -1) continue;
    const vkey = c.slice(0, quoteEnd).trim();
    if (!vkey || seen.has(vkey)) continue;

    // Preview video: new data-webm (mp4 flipbook) first, then data-previewvideo, then data-mediabook
    const webmM =
      c.match(/data-webm="([^"]+)"/i) ||
      c.match(/data-previewvideo="([^"]+)"/i) ||
      c.match(/data-mediabook="([^"]+)"/i);
    const previewVideo = webmM ? webmM[1].replace(/&amp;/g, '&').trim() : undefined;

    const normalizeImageUrl = (raw: string, allowTemplate: boolean): string => {
      let val = raw.replace(/&amp;/g, '&').trim();
      if (!val) return '';
      if (val.startsWith('//')) val = `https:${val}`;
      if (!/^https?:\/\//i.test(val)) return '';
      const lower = val.toLowerCase();
      if (lower.includes('blank.gif') || lower.includes('placeholder') || lower.startsWith('data:')) {
        return '';
      }
      if (/\{index\}|%7bindex%7d/i.test(val)) {
        return allowTemplate ? val.replace(/\{index\}|%7bindex%7d/gi, '1') : '';
      }
      return val;
    };

    const pickAttr = (allowTemplate: boolean, ...names: string[]): string => {
      for (const name of names) {
        const m = c.match(new RegExp(`${name}="([^"]+)"`, 'i'));
        if (m) {
          const normalized = normalizeImageUrl(m[1], allowTemplate);
          if (normalized) return normalized;
        }
      }
      return '';
    };

    // Real poster/thumb attributes first; Pornhub's `data-path` is often a `{index}` frame
    // template that 404s when passed raw to expo-image.
    const poster = pickAttr(false, 'data-poster', 'data-thumb_url', 'data-mediumthumb', 'data-image', 'data-src');
    const dataPathDirect = pickAttr(false, 'data-path');
    const dataPathResolved = dataPathDirect || pickAttr(true, 'data-path');
    const imgM =
      c.match(/<img[^>]*class="[^"]*videoThumb[^"]*"[^>]*src="([^"]+)"/i) ||
      c.match(/<img[^>]*src="([^"]+)"/i);
    const imgSrc = imgM ? normalizeImageUrl(imgM[1], false) : '';

    const thumb = poster || imgSrc || dataPathResolved;
    if (!thumb) continue;

    const previewFallbackUrl =
      [dataPathDirect, imgSrc, dataPathResolved, pickAttr(false, 'data-mediumthumb', 'data-src', 'data-image')]
        .find((u) => !!u && u !== thumb);

    const titleM =
      c.match(/<a[^>]*class="thumbnailTitle"[^>]*>([^<]+)<\/a>/i) ||
      c.match(/<img[^>]*alt="([^"]+)"/i) ||
      c.match(/title="([^"]+)"/i);
    const title = titleM ? decodeHtmlEntities(titleM[1]).trim() || undefined : undefined;

    const durM = c.match(/<span[^>]*class="bgEffect time"[^>]*>([^<]+)<\/span>/i);
    const viewsM = c.match(/<div[^>]*class="videoViews"[^>]*>.*?([\d.,]+[KMB]?)/is);

    const generalTags: string[] = [];
    if (durM) generalTags.push(`duration:${durM[1].trim()}`);
    if (viewsM) generalTags.push(`views:${viewsM[1].trim()}`);

    const artist: string[] = [];
    const character: string[] = [];
    const seenArtist = new Set<string>();
    const seenCharacter = new Set<string>();
    const tagQueries: Record<string, string> = {};

    extractProfileLinks(c, (seg, slug, name) => {
      if (seg === 'channels' || seg === 'users') {
        const prefix = seg === 'channels' ? 'channel' : 'user';
        const key = name.toLowerCase();
        if (!seenArtist.has(key)) {
          seenArtist.add(key);
          artist.push(name);
        }
        tagQueries[`artist:${name}`] = `${prefix}:${slug}`;
      } else {
        const prefix = seg;
        const key = name.toLowerCase();
        if (!seenCharacter.has(key)) {
          seenCharacter.add(key);
          character.push(name);
        }
        tagQueries[`character:${name}`] = `${prefix}:${slug}`;
      }
    });

    const cleanGeneralTags = stripDuplicatedPeopleTags(generalTags, [...artist, ...character]);

    const previewThumbs =
      generatePornhubSequentialThumbs(poster) ||
      generatePornhubSequentialThumbs(thumb) ||
      generatePornhubSequentialThumbs(pickAttr(true, 'data-thumb_url', 'data-mediumthumb', 'data-src', 'data-path', 'data-image'));

    seen.add(vkey);
    posts.push({
      id: `ph_${vkey}`,
      sourceId: source.id,
      sourceName: source.name,
      title,
      previewUrl: thumb,
      previewFallbackUrl,
      previewVideoUrl: previewVideo,
      previewThumbUrl: previewThumbs ? previewThumbs[previewThumbs.length - 1] : (poster || undefined),
      previewThumbs: previewThumbs && previewThumbs.length > 1 ? previewThumbs : undefined,
      sampleUrl: previewVideo || thumb,
      originalUrl: '',
      width: 640,
      height: 360,
      aspectRatio: 16 / 9,
      score: 0,
      favCount: 0,
      rating: 'e',
      tags: {
        artist,
        character,
        copyright: [],
        general: cleanGeneralTags,
        meta: ['video'],
      },
      allTags: [...artist, ...character, ...cleanGeneralTags],
      ...(Object.keys(tagQueries).length > 0 ? { tagQueries } : {}),
      sourceLink: `${PORNHUB_BASE}/view_video.php?viewkey=${vkey}`,
      fileExt: 'mp4',
      createdAt: new Date().toISOString(),
    });
  }

  return posts;
}

/** Decodes HTML entities in title text (&#039;, &amp; ...). */
function decodeHtmlEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n) => {
      const cp = parseInt(n, 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : _;
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => {
      const cp = parseInt(n, 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : _;
    })
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}
