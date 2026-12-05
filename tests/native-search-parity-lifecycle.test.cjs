const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createLoader } = require('./helpers/load-typescript.cjs');

const SRC = path.resolve(__dirname, '../src');

function setup(fetchWithFallback, extraMocks = {}) {
  const proxyService = {
    fetchWithFallback,
    ensureInitialized: async () => {},
    isEnabled: () => false,
    getWorkerUrl: () => '',
  };
  const load = createLoader(
    {
      './proxyService': { proxyService },
      '../services/proxyService': { proxyService },
      './storage': {
        StorageService: {
          getBlacklistedTags: async () => [],
          getRedGifsTokenCache: async () => null,
          setRedGifsTokenCache: async () => {},
        },
      },
      'react-native': { Platform: { OS: 'web' } },
      ...extraMocks,
    },
    { console: { log() {}, warn() {}, error() {} } }
  );
  const src = (file) => load(path.join(SRC, file));
  const { BooruApiService } = src('services/booruApi.ts');
  const { DEFAULT_FILTER_CONFIG } = src('types/booru.ts');
  const { AVAILABLE_SOURCES } = src('services/sources.ts');
  const api = new BooruApiService();
  return {
    api,
    src,
    load,
    source: (id) => AVAILABLE_SOURCES.find((s) => s.id === id),
    filter: (tags, patch = {}) => ({ ...DEFAULT_FILTER_CONFIG, tags, includeBlacklisted: true, ...patch }),
  };
}

test('Danbooru emits order:id_desc for sortBy id and classic boorus normalize quoted tags', () => {
  const { api, source, filter } = setup(async () => new Response('[]'));
  const danbooruQuery = api.buildQueryTags(filter([], { sortBy: 'id' }), source('danbooru'));
  assert.ok(danbooruQuery.split(/\s+/).includes('order:id_desc'), danbooruQuery);
  assert.ok(!danbooruQuery.split(/\s+/).includes('order:id'), danbooruQuery);

  for (const id of ['danbooru', 'gelbooru', 'yandere', 'realbooru']) {
    const q = api.buildQueryTags(filter(['"blue eyes"', '-"red hair"']), source(id));
    assert.ok(q.includes('blue_eyes'), `${id}: ${q}`);
    assert.ok(q.includes('-red_hair'), `${id}: ${q}`);
    assert.ok(!q.includes('"blue eyes"'), `${id}: ${q}`);
  }
});

test('Rule34 autocomplete uses ac.rule34.xxx, maps type category, decodes HTML entities, and falls back to api.rule34.xxx', async () => {
  const seenUrls = [];
  const { api, source } = setup(async (url) => {
    seenUrls.push(String(url));
    if (String(url).startsWith('https://ac.rule34.xxx/')) {
      return Response.json([
        { label: 'frieren (sousou_no_frieren) (123)', value: 'frieren_(sousou_no_frieren)', type: 'character' },
        { label: 'artist&#039;s_name (45)', value: 'artist&#039;s_name', type: 'artist' },
      ]);
    }
    return Response.json([]);
  });

  const tags = await api.searchTags('frier', 10, source('rule34'));
  assert.ok(seenUrls[0].startsWith('https://ac.rule34.xxx/autocomplete.php?q=frier'));
  assert.equal(tags[0].category, 'character');
  assert.equal(tags[1].category, 'artist');
  assert.equal(tags[1].name, "artist's_name");
  assert.ok(!tags[1].name.includes('&#039;'));

  const fallbackUrls = [];
  const fallbackCtx = setup(async (url) => {
    fallbackUrls.push(String(url));
    if (String(url).startsWith('https://ac.rule34.xxx/')) {
      return new Response('err', { status: 500 });
    }
    return Response.json([{ label: 'test&amp;tag (1)', value: 'test&amp;tag', type: 'copyright' }]);
  });
  const fbTags = await fallbackCtx.api.searchTags('test', 10, fallbackCtx.source('rule34'));
  assert.equal(fallbackUrls.length, 2);
  assert.ok(fallbackUrls[1].startsWith('https://api.rule34.xxx/autocomplete.php'));
  assert.equal(fbTags[0].category, 'copyright');
  assert.equal(fbTags[0].name, 'test&tag');
});

test('Yande.re autocomplete maps numeric type values to Booru categories', async () => {
  const { api, source } = setup(async () =>
    Response.json([
      { name: 'frieren', count: 500, type: 4 },
      { name: 'sousou_no_frieren', count: 600, type: 3 },
      { name: 'some_artist', count: 50, type: 1 },
      { name: 'highres', count: 1000, type: 6 },
      { name: 'blue_eyes', count: 2000, type: 0 },
    ])
  );
  const tags = await api.searchTags('frier', 10, source('yandere'));
  assert.deepEqual(
    Array.from(tags, (t) => [t.name, t.category]),
    [
      ['frieren', 'character'],
      ['sousou_no_frieren', 'copyright'],
      ['some_artist', 'artist'],
      ['highres', 'meta'],
      ['blue_eyes', 'general'],
    ]
  );
});

test('Realbooru uses desktop User-Agent and pid pagination', async () => {
  const calls = [];
  const { api, source, filter } = setup(async (url, opts) => {
    calls.push({ url: new URL(url), headers: opts?.headers || {} });
    return new Response(
      '<div class="thumb" id="s99"><a href="/index.php?page=post&amp;s=view&amp;id=99">' +
        '<img src="/thumbnails/ab/cd/thumbnail_99.jpg" title="solo"></a></div>'
    );
  });
  const posts = await api.fetchPostsWithFilter(filter([]), 3, 24, source('realbooru'));
  assert.equal(posts.length, 1);
  assert.equal(calls[0].url.searchParams.get('pid'), '84');
  const ua = calls[0].headers['User-Agent'] || '';
  assert.ok(ua.includes('Mozilla/5.0') && ua.includes('Chrome/'), `Unexpected UA: ${ua}`);
});

test('RedGifs normalizes @username to user:, maps creator sortBy, and passes order=latest for niche id sort', async () => {
  const requests = [];
  const { api, source, filter } = setup(async () => new Response('{}'));
  api.fetchRedGifsApi = async (url) => {
    const str = String(url);
    requests.push(str);
    if (str.includes('/auth/temporary')) {
      return Response.json({ token: 'tok-1' });
    }
    return Response.json({
      gifs: [{ id: 'g1', tags: ['cute'], userName: 'te55', urls: { hd: 'https://x/1.mp4', thumbnail: 'https://x/1.jpg' } }],
    });
  };

  const rg = source('redgifs');
  await api.fetchPostsWithFilter(filter(['@te55'], { sortBy: 'score' }), 1, 20, rg);
  assert.ok(requests.some((u) => u.includes('/v2/users/te55/search') && u.includes('order=top')), requests.join('\n'));

  requests.length = 0;
  await api.fetchPostsWithFilter(filter(['user:te55'], { sortBy: 'id' }), 1, 20, rg);
  assert.ok(requests.some((u) => u.includes('/v2/users/te55/search') && u.includes('order=latest')), requests.join('\n'));

  requests.length = 0;
  await api.fetchPostsWithFilter(filter(['niche:blowjobs'], { sortBy: 'id' }), 1, 20, rg);
  assert.ok(requests.some((u) => u.includes('/v2/niches/blowjobs/gifs') && u.includes('order=latest')), requests.join('\n'));
});

test('Cum.st preserves service filter on popular, appends service param, uses tag: in suggestions, and maps artist to creator:', async () => {
  const calls = [];
  const { api, src, source, filter } = setup(async (url) => {
    const parsed = new URL(url);
    calls.push(parsed);
    if (parsed.pathname === '/api/v1/tags') {
      return Response.json({ tags: [{ slug: 'cosplay', label: 'Cosplay', posts: 42 }] });
    }
    if (parsed.pathname === '/api/v1/creators') {
      return Response.json({ creators: [] });
    }
    return Response.json({
      posts: [{ id: 'p1', creatorName: 'alice', service: 'onlyfans', tags: ['cosplay'], attachments: [{ sha256: 'abc', kind: 'image' }] }],
    });
  });

  const { getSourceQuickFilters, applyQuickFilter } = src('utils/sourceQuickFilters.ts');
  const { sourceTagQuery } = src('utils/tagSearch.ts');
  const { DEFAULT_FILTER_CONFIG } = src('types/booru.ts');
  const cumst = source('cumst');

  const opts = getSourceQuickFilters(cumst, 'search', false);
  let state = applyQuickFilter(opts.find((o) => o.id === 'onlyfans'), DEFAULT_FILTER_CONFIG);
  state = applyQuickFilter(opts.find((o) => o.id === 'week'), state);
  assert.equal(state.cumstService, 'onlyfans');
  assert.equal(state.sortBy, 'score');
  assert.equal(state.timeRange, '1w');

  await api.fetchPostsWithFilter(filter([], { sortBy: 'score', timeRange: '1w', cumstService: 'onlyfans' }), 1, 20, cumst);
  const popCall = calls.find((u) => u.pathname === '/api/v1/posts/popular');
  assert.ok(popCall, 'Expected /api/v1/posts/popular call');
  assert.equal(popCall.searchParams.get('service'), 'onlyfans');

  const suggestions = await api.searchTags('cosplay', 10, cumst);
  assert.equal(suggestions[0].query, 'tag:cosplay');
  assert.equal(sourceTagQuery('cumst', 'belledelphine', 'artist'), 'creator:belledelphine');
});

test('Video platforms route profile queries, extract tagQueries, support artist sourceTagQuery, and use Pornhub native HTML search', async () => {
  const requests = [];
  const xvChannelJson = JSON.stringify({
    videos: [{ id: 101, u: '/video.abcd/clip', i: 'https://img.test/xv.jpg', t: 'Clip', n: 'Brazzers', d: '10 min' }],
  });
  const xvHtml = '<div id="video_abcd" data-id="101"><a href="/video.abcd/clip"></a><img src="https://img.test/xv.jpg"><span class="name">Brazzers</span></div>';
  const xhHtml = '<div data-video-id="42"><a href="/videos/test-42" data-role="thumb-link"></a><img src="https://img.test/xh.jpg"><a data-role="uploader" href="/channels/brazzers">Brazzers</a></div>';
  const phHtml = '<li class="pcVideoListItem js-pop videoblock" data-video-vkey="ph123"><a href="/view_video.php?viewkey=ph123" title="Cosplay Clip"><img src="https://img.test/ph.jpg"></a><div class="usernameWrap"><a href="/channels/brazzers">Brazzers</a></div></li>';
  const sexHtml = '<a href="/en/video/888-clip"><img src="https://img.test/sc.jpg"></a>';

  const { api, src, source, filter } = setup(async (url) => {
    const parsed = new URL(url);
    requests.push(parsed);
    if (parsed.hostname.includes('xvideos')) {
      return new Response(parsed.pathname.includes('/videos/') ? xvChannelJson : xvHtml);
    }
    if (parsed.hostname.includes('xhamster')) {
      return new Response(xhHtml);
    }
    if (parsed.hostname.includes('pornhub')) {
      if (parsed.pathname.startsWith('/webmasters/')) return Response.json({ videos: [] });
      return new Response(phHtml);
    }
    if (parsed.hostname.includes('sex.com')) {
      return new Response(sexHtml);
    }
    return new Response('');
  });

  const { sourceTagQuery, getTagCompletion } = src('utils/tagSearch.ts');
  for (const type of ['xvideos', 'xhamster', 'pornhub', 'sexcom']) {
    assert.equal(sourceTagQuery(type, 'Brazzers', 'artist'), 'channel:Brazzers');
  }
  const completion = getTagCompletion('channel:br', [{ name: 'brazzers', category: 'artist', postCount: 10 }]);
  assert.ok(completion !== null, 'getTagCompletion should recognize channel: prefix');

  // XVideos channel routing
  const xvPosts = await api.fetchPostsWithFilter(filter(['channel:brazzers']), 1, 20, source('xvideos'));
  assert.ok(xvPosts.length >= 1);
  assert.ok(requests.some((u) => u.hostname.includes('xvideos') && u.pathname.includes('/channels/brazzers')));

  // XHamster channel & pornstar routing
  await api.fetchPostsWithFilter(filter(['channel:brazzers']), 1, 20, source('xhamster'));
  await api.fetchPostsWithFilter(filter(['pornstar:eva-elfie']), 1, 20, source('xhamster'));
  assert.ok(requests.some((u) => u.hostname.includes('xhamster') && u.pathname.startsWith('/channels/brazzers')));
  assert.ok(requests.some((u) => u.hostname.includes('xhamster') && u.pathname.startsWith('/pornstars/eva-elfie')));

  // Pornhub native HTML keyword search + sorted URL + profile routing
  requests.length = 0;
  const phPosts = await api.fetchPostsWithFilter(filter(['cosplay'], { sortBy: 'score', timeRange: '1w' }), 1, 20, source('pornhub'));
  assert.ok(phPosts.length >= 1);
  const phSearchReq = requests.find((u) => u.hostname.includes('pornhub') && u.pathname === '/video/search');
  assert.ok(phSearchReq, 'Pornhub keyword search should hit native /video/search HTML');
  assert.equal(phSearchReq.searchParams.get('search'), 'cosplay');
  assert.equal(phSearchReq.searchParams.get('o'), 'mv');
  assert.equal(phSearchReq.searchParams.get('t'), 'w');
  assert.ok(phPosts[0].tagQueries?.['artist:Brazzers'], 'Pornhub HTML listing should populate artist tagQueries');

  await api.fetchPostsWithFilter(filter(['pornstar:eva-elfie']), 1, 20, source('pornhub'));
  assert.ok(requests.some((u) => u.hostname.includes('pornhub') && u.pathname.startsWith('/pornstar/eva-elfie')));

  // Sex.com channel routing & listing tagQueries
  const { parseSexComListing } = src('services/sexcom.ts');
  const sexListingPosts = parseSexComListing(
    '<div data-testid="video-card" data-analytics-video_id="999">' +
      '<a href="/en/videos/999-clip"><img alt="Clip 999" src="https://images.sxccdn.com/videos/1/999/thumbnail.1.jpg.webp"></a>' +
      '<a data-testid="video-link-to-source-channel" href="/en/channels/8741">Studio8741</a></div>',
    source('sexcom')
  );
  assert.equal(sexListingPosts[0].tagQueries?.['artist:Studio8741'], 'channel:8741');

  await api.fetchPostsWithFilter(filter(['channel:8741']), 1, 20, source('sexcom'));
  assert.ok(requests.some((u) => u.hostname.includes('sex.com') && u.pathname.includes('/channels/8741')));
});

test('HentaiHaven populates post_authors tagQueries and sorts tagged searches by score; nhentai supports popular-today page>1 and artist+group autocomplete', async () => {
  const { load } = setup(async () => new Response(''));

  // HentaiHaven
  const hhSource = { id: 'hentaihaven', name: 'HentaiHaven', baseUrl: 'https://hentaihaven.xxx', type: 'hentaihaven' };
  const hhHandler = async (url) => {
    const s = String(url);
    if (s.includes('/warden')) {
      return Response.json({ success: true, data: { token: 'mock-token' } });
    }
    if (s.includes('genre/all')) {
      return Response.json({ success: true, data: [] });
    }
    if (s.includes('search?q=')) {
      return Response.json({
        success: true,
        data: [
          { post_ID: 1, post_name: 'low-score', post_title: 'Low Score', post_rating: 3.0, post_views: 100, thumbnail: 'https://img.hentaihaven.xxx/low.jpg' },
          { post_ID: 2, post_name: 'high-score', post_title: 'High Score', post_rating: 4.9, post_views: 50000, thumbnail: 'https://img.hentaihaven.xxx/high.jpg' },
        ],
      });
    }
    if (s.includes('/hentai/2')) {
      return Response.json({
        success: true,
        data: {
          post_ID: 2,
          post_name: 'high-score',
          post_title: 'High Score',
          post_authors: [{ name: 'Studio X', slug: 'studio-x' }],
          episodes: [],
        },
      });
    }
    return new Response('');
  };
  const hhLoader = createLoader(
    {
      './proxyService': { proxyService: { fetchWithFallback: hhHandler } },
    },
    { fetch: hhHandler, console: { log() {}, warn() {}, error() {} } }
  );
  const hhMod = hhLoader(path.join(SRC, 'services/hentaihavens.ts'));
  const sortedPosts = await hhMod.fetchHentaiHavenPosts(hhSource, 1, 'big-boobs', { sortBy: 'score' });
  assert.equal(sortedPosts.length, 2);
  assert.equal(sortedPosts[0].id, 'hh_2');
  assert.ok(sortedPosts[0].score >= sortedPosts[1].score, 'HentaiHaven should sort by score descending when sortBy=score');

  const detail = await hhMod.resolveHentaiHavenGalleryDetail({ id: 'hh_2' });
  assert.ok(detail.tagQueries?.['artist:Studio X'], 'HentaiHaven detail should populate tagQueries for post_authors');

  // nhentai
  let capturedBody = null;
  const nhFetch = async (_url, opts) => {
    capturedBody = JSON.parse(opts.body);
    return {
      ok: true,
      json: async () => [
        { id: 1, type: 'artist', name: 'artist_one', count: 10 },
        { id: 2, type: 'group', name: 'group_one', count: 20 },
        { id: 3, type: 'tag', name: 'tag_ignored', count: 30 },
      ],
    };
  };
  const nhLoader = createLoader(
    {
      './proxyService': { proxyService: { fetchWithFallback: nhFetch } },
    },
    {
      fetch: nhFetch,
      console: { log() {}, warn() {}, error() {} },
    }
  );
  const nh = nhLoader(path.join(SRC, 'services/nhentai.ts'));
  assert.equal(nh.buildNHentaiApiCandidates(2, '', 'popular-today')[0], 'https://nhentai.net/api/v2/search?query=*&sort=popular-today&page=2');

  const nhArtistTags = await nh.searchNHentaiTags('one', 10, 'artist');
  assert.equal(capturedBody.type, undefined, 'artist autocomplete should omit type to include group');
  assert.deepEqual(
    Array.from(nhArtistTags, (t) => [t.name, t.query]),
    [
      ['artist_one', 'artist:"artist_one"'],
      ['group_one', 'group:"group_one"'],
    ]
  );
});

test('Pornhub Webmasters places pornstars in tags.character (GREEN) with pornstar: tagQueries and never tags.artist', () => {
  const { src, source } = setup(async () => new Response(''));
  const { mapPornhubVideoToPost, parsePornhubVideoTags } = src('services/pornhub.ts');
  const { sourceTagQuery } = src('utils/tagSearch.ts');
  const ph = source('pornhub');

  const video = {
    video_id: 'ph_wm_1',
    title: 'Webmasters Test',
    url: 'https://www.pornhub.com/view_video.php?viewkey=ph_wm_1',
    thumb: 'https://img.test/ph.jpg',
    pornstars: [{ pornstar_name: 'Eva Elfie' }, { pornstar_name: 'Leya Desantis' }],
    tags: [{ tag_name: 'Eva Elfie' }, { tag_name: 'Cosplay' }],
    categories: [{ category: 'Amateur' }],
  };

  const parsed = parsePornhubVideoTags(video);
  assert.deepEqual(Array.from(parsed.artist), []);
  assert.deepEqual(Array.from(parsed.character), ['eva_elfie', 'leya_desantis']);
  assert.ok(!parsed.general.includes('eva_elfie'), 'pornstar should not be duplicated in general');
  assert.ok(parsed.general.includes('cosplay'));

  const post = mapPornhubVideoToPost(video, ph);
  assert.deepEqual(Array.from(post.tags.artist), []);
  assert.deepEqual(Array.from(post.tags.character), ['eva_elfie', 'leya_desantis']);
  assert.equal(post.tagQueries['character:eva_elfie'], 'pornstar:eva-elfie');
  assert.equal(post.tagQueries['character:leya_desantis'], 'pornstar:leya-desantis');
  assert.ok(!post.tags.general.includes('eva_elfie'));

  const charQuery = sourceTagQuery('pornhub', 'Eva Elfie', 'character');
  assert.ok(charQuery.startsWith('pornstar:'), `Expected pornstar: prefix, got ${charQuery}`);
  assert.ok(!charQuery.startsWith('channel:'));
});

test('Pornhub HTML listing, detail metadata, and resolvePornhubTags separate channels (artist) and pornstars/models (character)', async () => {
  const detailHtml = `
    <div class="userInfoBlock">
      <div class="usernameWrap"><a href="/channels/horny-hostel">Horny Hostel</a></div>
    </div>
    <div class="userActions"></div>
    <div class="pornstarsWrapper">
      <a href="/pornstar/leya-desantis">Leya Desantis</a>
      <a href="/model/sumiko-smile">Sumiko Smile</a>
    </div>
    <div class="tagsWrapper">
      <a href="/video?c=1" data-label="tag">Horny Hostel</a>
      <a href="/video?c=2" data-label="tag">Leya Desantis</a>
      <a href="/video?c=3" data-label="tag">Amateur</a>
    </div>
    <div class="categoriesWrapper">
      <a href="/video?c=4" data-label="category">HD Porn</a>
    </div>
  `;

  const { src, source } = setup(async (url) => {
    if (String(url).includes('view_video.php')) {
      return new Response(detailHtml);
    }
    return new Response('');
  }, {
    '../services/storage': { ImageQuality: {} },
    '../services/siteSession': { getSiteCookieHeader: () => '' },
  });

  const { parsePornhubHtmlListing, parsePornhubDetailMetadata } = src('services/pornhub.ts');
  const { resolvePornhubTags } = src('utils/media.ts');
  const ph = source('pornhub');

  const listingHtml = `
    <ul>
      <li class="pcVideoListItem js-pop videoblock" data-video-vkey="ph_c1">
        <a href="/view_video.php?viewkey=ph_c1" title="Channel Vid"><img src="https://img.test/1.jpg"></a>
        <div class="usernameWrap"><a href="/channels/mom-comes-first">Mom Comes First</a></div>
      </li>
      <li class="pcVideoListItem js-pop videoblock" data-video-vkey="ph_p1">
        <a href="/view_video.php?viewkey=ph_p1" title="Pornstar Vid"><img src="https://img.test/2.jpg"></a>
        <div class="usernameWrap"><a href="/pornstar/eva-elfie">Eva Elfie</a></div>
      </li>
      <li class="pcVideoListItem js-pop videoblock" data-video-vkey="ph_m1">
        <a href="/view_video.php?viewkey=ph_m1" title="Model Vid"><img src="https://img.test/3.jpg"></a>
        <div class="usernameWrap"><a href="/model/sumiko-smile">Sumiko Smile</a></div>
      </li>
    </ul>
  `;

  const listing = parsePornhubHtmlListing(listingHtml, ph);
  assert.equal(listing.length, 3);
  assert.deepEqual(Array.from(listing[0].tags.artist), ['Mom Comes First']);
  assert.deepEqual(Array.from(listing[0].tags.character), []);
  assert.equal(listing[0].tagQueries['artist:Mom Comes First'], 'channel:mom-comes-first');
  assert.ok(!listing[0].tags.general.includes('Mom Comes First'));

  assert.deepEqual(Array.from(listing[1].tags.artist), []);
  assert.deepEqual(Array.from(listing[1].tags.character), ['Eva Elfie']);
  assert.equal(listing[1].tagQueries['character:Eva Elfie'], 'pornstar:eva-elfie');
  assert.ok(!listing[1].tags.general.includes('Eva Elfie'));

  assert.deepEqual(Array.from(listing[2].tags.artist), []);
  assert.deepEqual(Array.from(listing[2].tags.character), ['Sumiko Smile']);
  assert.equal(listing[2].tagQueries['character:Sumiko Smile'], 'model:sumiko-smile');
  assert.ok(!listing[2].tags.general.includes('Sumiko Smile'));

  const meta = parsePornhubDetailMetadata(detailHtml);
  assert.equal(meta.channels[0].name, 'Horny Hostel');
  assert.equal(meta.channels[0].kind, 'channel');
  assert.equal(meta.pornstars.length, 2);

  const resolved = await resolvePornhubTags(
    { id: 'ph_d1', sourceId: 'pornhub', sourceLink: 'https://www.pornhub.com/view_video.php?viewkey=ph_d1' },
    new AbortController().signal
  );
  assert.deepEqual(Array.from(resolved.artist), ['Horny Hostel']);
  assert.deepEqual(Array.from(resolved.character), ['Leya Desantis', 'Sumiko Smile']);
  assert.equal(resolved.tagQueries['artist:Horny Hostel'], 'channel:horny-hostel');
  assert.equal(resolved.tagQueries['character:Leya Desantis'], 'pornstar:leya-desantis');
  assert.equal(resolved.tagQueries['character:Sumiko Smile'], 'model:sumiko-smile');
  assert.ok(!resolved.general.includes('Horny Hostel'));
  assert.ok(!resolved.general.includes('Leya Desantis'));
  assert.ok(resolved.general.includes('amateur'));
  assert.ok(resolved.general.includes('hd_porn'));
});

test('XVideos & XHamster route channels/creators to artist (RED), pornstars/models to character (GREEN), and exclude them from general', () => {
  const { src, source } = setup(async () => new Response(''));
  const { parseXVideosListing, parseXVideosDetailMetadata } = src('services/xvideos.ts');
  const { parseXhamsterListing, parseXhamsterDetail } = src('services/xhamster.ts');

  const xvListingHtml = `
    <div id="video_1" data-id="1">
      <a href="/video.kmb1/clip1"><img src="https://img.test/xv1.jpg"></a>
      <a href="/channels/life-selector"><span class="name">Life Selector</span></a>
    </div>
    <div id="video_2" data-id="2">
      <a href="/video.kmb2/clip2"><img src="https://img.test/xv2.jpg"></a>
      <a href="/pornstars/eva_elfie-model"><span class="name">Eva Elfie</span></a>
    </div>
  `;
  const xvPosts = parseXVideosListing(xvListingHtml, source('xvideos'));
  assert.deepEqual(Array.from(xvPosts[0].tags.artist), ['Life Selector']);
  assert.equal(xvPosts[0].tagQueries['artist:Life Selector'], 'channel:life-selector');
  assert.deepEqual(Array.from(xvPosts[1].tags.character), ['Eva Elfie']);
  assert.equal(xvPosts[1].tagQueries['character:Eva Elfie'], 'pornstar:eva_elfie-model');

  const xvDetailHtml = `
    <div class="video-metadata">
      <ul>
        <li class="main-uploader"><a href="/channels/life-selector"><span class="name">Life Selector</span><span class="count">1.2M</span></a></li>
        <li><a href="/pornstars/eva_elfie-model"><span class="name">Eva Elfie</span><span class="navbadge">900K</span></a></li>
        <li><a href="/models/sumiko-smile"><span class="name">Sumiko Smile</span></a></li>
      </ul>
      <div class="video-tags-list">
        <a href="/tags/life-selector">Life Selector</a>
        <a href="/tags/eva-elfie">Eva Elfie</a>
        <a href="/tags/blonde">Blonde</a>
      </div>
    </div>
  `;
  const xvMeta = parseXVideosDetailMetadata(xvDetailHtml);
  assert.deepEqual(Array.from(xvMeta.artist), ['Life Selector']);
  assert.deepEqual(Array.from(xvMeta.character), ['Eva Elfie', 'Sumiko Smile']);
  assert.equal(xvMeta.tagQueries['artist:Life Selector'], 'channel:life-selector');
  assert.equal(xvMeta.tagQueries['character:Eva Elfie'], 'pornstar:eva_elfie-model');
  assert.equal(xvMeta.tagQueries['character:Sumiko Smile'], 'model:sumiko-smile');
  assert.ok(!xvMeta.general.includes('Life Selector'));
  assert.ok(!xvMeta.general.includes('Eva Elfie'));
  assert.ok(xvMeta.general.includes('Blonde'));

  const xhListingHtml = `
    <div data-video-id="101"><a href="/videos/v-101" data-role="thumb-link"></a><img src="https://img.test/101.jpg"><a class="video-uploader__name" href="/creators/only-tarts">Only Tarts</a></div>
    <div data-video-id="102"><a href="/videos/v-102" data-role="thumb-link"></a><img src="https://img.test/102.jpg"><a class="video-uploader__name" href="/pornstars/eva-elfie">Eva Elfie</a></div>
  `;
  const xhPosts = parseXhamsterListing(xhListingHtml, source('xhamster'));
  assert.deepEqual(Array.from(xhPosts[0].tags.artist), ['Only Tarts']);
  assert.equal(xhPosts[0].tagQueries['artist:Only Tarts'], 'creator:only-tarts');
  assert.deepEqual(Array.from(xhPosts[1].tags.character), ['Eva Elfie']);
  assert.equal(xhPosts[1].tagQueries['character:Eva Elfie'], 'pornstar:eva-elfie');

  const xhDetailHtml = `
    <script id="initials-script">window.initials=${JSON.stringify({
      videoModel: {
        mp4File: 'https://cdn.test/v.mp4',
      },
      videoTagsComponent: {
        tags: [
          { name: 'Only Tarts', url: 'https://xhamster.com/channels/only-tarts', isChannel: true },
          { name: 'Eva Elfie', url: 'https://xhamster.com/pornstars/eva-elfie', isPornstar: true },
          { name: 'Only Tarts' },
          { name: 'Eva Elfie' },
          { name: 'POV' },
        ],
      },
    })};</script>
  `;
  const xhDetail = parseXhamsterDetail(xhDetailHtml);
  assert.deepEqual(Array.from(xhDetail.tagGroups.artist), ['Only Tarts']);
  assert.deepEqual(Array.from(xhDetail.tagGroups.character), ['Eva Elfie']);
  assert.equal(xhDetail.tagQueries['artist:Only Tarts'], 'channel:only-tarts');
  assert.equal(xhDetail.tagQueries['character:Eva Elfie'], 'pornstar:eva-elfie');
  assert.ok(!xhDetail.tagGroups.general.includes('Only Tarts'));
  assert.ok(!xhDetail.tagGroups.general.includes('Eva Elfie'));
  assert.ok(xhDetail.tagGroups.general.includes('POV'));
});

test('Sex.com, RedGifs, Cum.st, HentaiHaven, and nhentai place creators/studios in tags.artist (RED) without general duplicates', async () => {
  const { api, src, source, filter } = setup(async (url) => {
    const s = String(url);
    if (s.includes('cum.st')) {
      return Response.json({
        posts: [
          {
            id: 'c1',
            creatorName: 'AliceCreator',
            service: 'onlyfans',
            tags: ['AliceCreator', 'cosplay'],
            attachments: [{ sha256: 'abc', kind: 'image' }],
          },
        ],
      });
    }
    return new Response('{}');
  });

  // RedGifs
  api.fetchRedGifsApi = async (url) => {
    if (String(url).includes('/auth/temporary')) return Response.json({ token: 'tok' });
    return Response.json({
      gifs: [{ id: 'rg1', userName: 'te55', tags: ['te55', 'cosplay'], urls: { hd: 'https://x/1.mp4', thumbnail: 'https://x/1.jpg' } }],
    });
  };
  const rgPosts = await api.fetchPostsWithFilter(filter([]), 1, 20, source('redgifs'));
  assert.deepEqual(Array.from(rgPosts[0].tags.artist), ['te55']);
  assert.ok(!rgPosts[0].tags.general.includes('te55'), 'RedGifs should not duplicate artist in general');
  assert.ok(rgPosts[0].tags.general.includes('cosplay'));

  // Cum.st
  const { sourceTagQuery } = src('utils/tagSearch.ts');
  const cumPosts = await api.fetchPostsWithFilter(filter([]), 1, 20, source('cumst'));
  assert.deepEqual(Array.from(cumPosts[0].tags.artist), ['AliceCreator']);
  assert.equal(sourceTagQuery('cumst', 'AliceCreator', 'artist'), 'creator:AliceCreator');
  assert.ok(!cumPosts[0].tags.general.includes('AliceCreator'), 'Cum.st should not duplicate creator in general');
  assert.ok(cumPosts[0].tags.general.includes('cosplay'));

  // Sex.com
  const { parseSexComListing } = src('services/sexcom.ts');
  const sexPosts = parseSexComListing(
    '<div data-testid="video-card" data-analytics-video_id="77">' +
      '<a href="/en/videos/77-clip"><img alt="Clip 77" src="https://images.sxccdn.com/videos/1/77/thumbnail.1.jpg.webp"></a>' +
      '<a data-testid="video-link-to-source-channel" href="/en/channels/8741">Studio8741</a></div>',
    source('sexcom')
  );
  assert.deepEqual(Array.from(sexPosts[0].tags.artist), ['Studio8741']);
  assert.equal(sexPosts[0].tagQueries['artist:Studio8741'], 'channel:8741');
  assert.ok(!sexPosts[0].tags.general.includes('Studio8741'));

  // HentaiHaven
  const hhHandler = async (url) => {
    const s = String(url);
    if (s.includes('/warden')) return Response.json({ success: true, data: { token: 't' } });
    if (s.includes('/hentai/9')) {
      return Response.json({
        success: true,
        data: {
          post_ID: 9,
          post_name: 'hh-test',
          post_title: 'HH Test',
          post_authors: [{ name: 'Bunnywalker', slug: 'bunnywalker' }],
          post_genres: [{ name: 'Bunnywalker', slug: 'bunnywalker' }, { name: 'Uncensored', slug: 'uncensored' }],
          episodes: [],
        },
      });
    }
    return new Response('');
  };
  const hhLoader = createLoader(
    { './proxyService': { proxyService: { fetchWithFallback: hhHandler } } },
    { fetch: hhHandler, console: { log() {}, warn() {}, error() {} } }
  );
  const { resolveHentaiHavenGalleryDetail } = hhLoader(path.join(SRC, 'services/hentaihavens.ts'));
  const hhDetail = await resolveHentaiHavenGalleryDetail({ id: 'hh_9' });
  assert.deepEqual(Array.from(hhDetail.tags.artist), ['Bunnywalker']);
  assert.equal(hhDetail.tagQueries['artist:Bunnywalker'], 'artist:bunnywalker');
  assert.ok(!hhDetail.tags.general.includes('Bunnywalker'), 'HentaiHaven should exclude studio from general');
  assert.ok(hhDetail.tags.general.includes('Uncensored'));

  // nhentai
  const { parseNHentaiV2DetailTags } = src('services/nhentai.ts');
  const nhGrouped = parseNHentaiV2DetailTags(
    JSON.stringify({
      tags: [
        { type: 'artist', name: 'alp' },
        { type: 'group', name: 'circle_a' },
        { type: 'character', name: 'frieren' },
        { type: 'tag', name: 'sole_female' },
      ],
    })
  );
  assert.deepEqual(Array.from(nhGrouped.tags.artist), ['alp', 'circle_a']);
  assert.deepEqual(Array.from(nhGrouped.tags.character), ['frieren']);
  assert.equal(nhGrouped.tagQueries['artist:alp'], 'artist:"alp"');
  assert.equal(nhGrouped.tagQueries['artist:circle_a'], 'group:"circle_a"');
  assert.equal(nhGrouped.tagQueries['character:frieren'], 'character:"frieren"');
  assert.ok(!nhGrouped.tags.general.includes('alp'));
  assert.ok(!nhGrouped.tags.general.includes('circle_a'));
  assert.ok(nhGrouped.tags.general.includes('sole_female'));
});

test('PostInfoModal suppresses general duplicate when the same tag name exists in artist or character', () => {
  const React = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    Fragment: 'Fragment',
    memo: (fn) => fn,
    useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
    useEffect: () => {},
    useRef: (init) => ({ current: init }),
    useMemo: (fn) => fn(),
    useCallback: (fn) => fn,
  };
  const stub = (name) => name;
  const loader = createLoader({
    react: {
      __esModule: true,
      default: React,
      ...React,
    },
    'react-native': {
      Animated: { Value: function () { return { interpolate: () => 0 }; }, timing: () => ({ start: () => {} }), spring: () => ({ start: () => {} }), View: 'AnimatedView' },
      Linking: { openURL: async () => {} },
      Modal: 'Modal',
      PanResponder: { create: () => ({ panHandlers: {} }) },
      ScrollView: 'ScrollView',
      StyleSheet: { create: (s) => s, hairlineWidth: 1 },
      Text: 'Text',
      TouchableOpacity: 'TouchableOpacity',
      TouchableWithoutFeedback: 'TouchableWithoutFeedback',
      useWindowDimensions: () => ({ width: 400, height: 800 }),
      View: 'View',
    },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) },
    'lucide-react-native': new Proxy({}, { get: (_, k) => stub(String(k)) }),
    'expo-haptics': { impactAsync: async () => {}, ImpactFeedbackStyle: { Medium: 'Medium' } },
    'expo-clipboard': { setStringAsync: async () => {} },
    '../services/storage': { StorageService: { getImageQuality: async () => 'high' }, ImageQuality: {} },
    '../services/hentaihavens': { isHentaiHavenOfficialGenre: () => false },
    '../utils/tagSearch': { sourceTagQuery: (_src, name) => name },
    '../utils/media': { resolveRealDimensions: async () => null },
  });

  const { PostInfoModal } = loader(path.join(SRC, 'components/PostInfoModal.tsx'));
  const tree = PostInfoModal({
    visible: true,
    post: {
      id: 'ph_1',
      sourceId: 'pornhub',
      tags: {
        copyright: [],
        character: ['Eva Elfie'],
        artist: ['Only Tarts'],
        general: ['Only Tarts', 'Eva Elfie', 'Cosplay'],
        meta: ['video'],
      },
      allTags: ['Only Tarts', 'Eva Elfie', 'Cosplay'],
      tagQueries: {
        'artist:Only Tarts': 'channel:only-tarts',
        'character:Eva Elfie': 'pornstar:eva-elfie',
      },
    },
    onClose: () => {},
    onTagPress: () => {},
    onExcludeTag: () => {},
    onWhitelistTag: () => {},
    onBlacklistTag: () => {},
    blacklistedTags: [],
    whitelistedTags: [],
    excludedTags: [],
  });

  const renderedTags = [];
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (node.type === 'Text' && Array.isArray(node.props?.style)) {
      const colorObj = node.props.style.find((s) => s && typeof s === 'object' && 'color' in s);
      if (colorObj && typeof node.children?.[0] === 'string') {
        renderedTags.push({ name: node.children[0], color: colorObj.color });
      }
    }
    if (node.children) walk(node.children);
  };
  walk(tree);

  assert.deepEqual(
    renderedTags.filter((t) => ['Eva Elfie', 'Only Tarts', 'Cosplay'].includes(t.name)),
    [
      { name: 'Eva Elfie', color: '#7EE787' },
      { name: 'Only Tarts', color: '#FF7B72' },
      { name: 'Cosplay', color: '#58A6FF' },
    ]
  );
});
