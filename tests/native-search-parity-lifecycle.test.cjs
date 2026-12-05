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
