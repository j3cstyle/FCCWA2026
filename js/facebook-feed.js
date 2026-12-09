/* =========================================================
   Facebook feed renderer
   Reads data/facebook-posts.json (kept fresh by the GitHub
   Action in .github/workflows/update-facebook.yml) and draws
   the posts as cards. No Facebook token is ever used here.
   ========================================================= */
(() => {
    'use strict';

    const section = document.getElementById('facebook');
    const root = document.getElementById('fb-root');
    if (!section || !root) return;

    const SRC = section.dataset.fbSrc || 'data/facebook-posts.json';
    const LIMIT = parseInt(section.dataset.fbLimit, 10) || 9;
    /* Read the posts straight from GitHub (raw.githubusercontent.com) so a new post shows up
       without waiting for a GitHub Pages deployment.
       data-fb-raw-base="auto"  -> work it out from the website address (USERNAME.github.io/REPO)
       data-fb-raw-base="https://raw.githubusercontent.com/USER/REPO/main/"  -> use this address
       data-fb-raw-base=""      -> off (use only the copy that is published with the website) */
    const detectRawBases = () => {
        const attr = (section.dataset.fbRawBase || '').trim();
        if (attr && attr.toLowerCase() !== 'auto') return [attr.endsWith('/') ? attr : attr + '/'];
        if (!attr || !/\.github\.io$/i.test(location.hostname)) return [];
        const user = location.hostname.split('.')[0];
        const first = location.pathname.split('/').filter(Boolean)[0] || '';
        const repo = first && !first.includes('.') ? first : user + '.github.io';
        return ['main', 'master'].map((br) => 'https://raw.githubusercontent.com/' + user + '/' + repo + '/' + br + '/');
    };
    const RAW_BASES = detectRawBases();
    let rawIdx = 0;
    const REFRESH_MS = 60 * 1000;                          // look for new posts every minute
    const FALLBACK_URL = section.dataset.fbPageUrl || 'https://www.facebook.com/';
    const FALLBACK_NAME = section.dataset.fbName || 'Our Facebook Page';
    const CARD_NAME = section.dataset.fbCardName || '';   // short name shown on each card (optional)
    const FALLBACK_AVATAR = section.dataset.fbAvatar || 'css/img/logo.png';

    const ICON = {
        fb: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 8h3V4h-3c-2.8 0-5 2.2-5 5v2H6v4h3v7h4v-7h3l1-4h-4V9c0-.6.4-1 1-1z"/></svg>',
        heart: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/></svg>',
        comment: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/></svg>',
        share: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" x2="15.42" y1="13.51" y2="17.49"/><line x1="15.41" x2="8.59" y1="6.51" y2="10.49"/></svg>',
        play: '<svg viewBox="0 0 24 24" aria-hidden="true"><polygon points="6 4 20 12 6 20"/></svg>'
    };

    /* ---------- small helpers ---------- */
    const el = (tag, cls, text) => {
        const n = document.createElement(tag);
        if (cls) n.className = cls;
        if (text != null) n.textContent = text;
        return n;
    };
    const icon = (html) => {           // icons are static strings defined above
        const s = el('span', 'fb-ico');
        s.style.display = 'inline-flex';
        s.innerHTML = html;
        return s;
    };
    const safeUrl = (u) => (/^https?:\/\//i.test(u || '') ? u : null);

    const compact = (n) => {
        n = Number(n) || 0;
        if (n >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
        if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'K';
        return String(n);
    };

    const parseDate = (iso) => new Date(String(iso || '').replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));

    const timeAgo = (iso) => {
        const t = parseDate(iso);
        if (isNaN(t)) return '';
        const s = Math.max(0, (Date.now() - t.getTime()) / 1000);
        const plural = (v, w) => v + ' ' + w + (v === 1 ? '' : 's') + ' ago';
        if (s < 60) return 'Just now';
        if (s < 3600) return plural(Math.floor(s / 60), 'minute');
        if (s < 86400) return plural(Math.floor(s / 3600), 'hour');
        if (s < 7 * 86400) return plural(Math.floor(s / 86400), 'day');
        return t.toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' });
    };

    /* Turn plain text into text + clickable links / hashtags (no innerHTML) */
    const richText = (text) => {
        const frag = document.createDocumentFragment();
        const re = /(https?:\/\/[^\s]+)|(#[\p{L}\p{N}_]+)/gu;
        let last = 0, m;
        while ((m = re.exec(text)) !== null) {
            if (m.index > last) frag.append(text.slice(last, m.index));
            let token = m[0], tail = '';
            if (m[1]) {                              // keep trailing punctuation out of the link
                const t = token.match(/[.,;:!?)\]]+$/);
                if (t) { tail = t[0]; token = token.slice(0, -tail.length); }
            }
            const a = el('a', '', token);
            a.href = m[1] ? token : 'https://www.facebook.com/hashtag/' + encodeURIComponent(token.slice(1));
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
            frag.append(a);
            if (tail) frag.append(tail);
            last = m.index + m[0].length;
        }
        if (last < text.length) frag.append(text.slice(last));
        return frag;
    };

    const image = (src, alt) => {
        const img = el('img');
        img.src = src;
        img.alt = alt;
        img.loading = 'lazy';
        img.decoding = 'async';
        img.addEventListener('error', () => { img.style.visibility = 'hidden'; });
        return img;
    };

    const externalLink = (cls, href) => {
        const a = el('a', cls);
        a.href = safeUrl(href) || FALLBACK_URL;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        return a;
    };

    /* ---------- page header ---------- */
    const buildHeader = (page) => {
        const wrap = el('div', 'fb-page-header');
        const avatar = image(page.picture || FALLBACK_AVATAR, (page.name || FALLBACK_NAME) + ' profile picture');
        avatar.className = 'fb-page-avatar';
        avatar.loading = 'eager';

        const info = el('div', 'fb-page-info');
        info.append(el('h3', 'fb-page-name', page.name || FALLBACK_NAME));
        const sub = page.about || page.category;
        if (sub) info.append(el('p', 'fb-page-about', sub));
        if (page.followers) info.append(el('p', 'fb-page-stats', compact(page.followers) + ' followers'));

        const follow = externalLink('fb-follow', page.link || FALLBACK_URL);
        follow.append(icon(ICON.fb), el('span', '', 'Follow'));

        wrap.append(avatar, info, follow);
        return wrap;
    };

    /* ---------- one post card ---------- */
    const buildMedia = (post, alt) => {
        if (post.video) {
            const v = externalLink('fb-video', post.permalink);
            v.setAttribute('aria-label', 'Watch this video on Facebook');
            v.append(image(post.video, alt));
            const play = el('span', 'fb-play');
            play.innerHTML = ICON.play;
            v.append(play, el('span', 'fb-video-label', 'Watch on Facebook'));
            return v;
        }
        const imgs = (post.images || []).filter(Boolean);
        if (!imgs.length) return null;
        const shown = imgs.slice(0, 4);
        const grid = el('div', 'fb-media fb-media--' + shown.length);
        shown.forEach((src, i) => {
            const a = externalLink('fb-media-item', post.permalink);
            a.append(image(src, alt));
            if (i === 3 && imgs.length > 4) a.append(el('span', 'fb-more-count', '+' + (imgs.length - 4)));
            grid.append(a);
        });
        return grid;
    };

    const buildCard = (post, page, index) => {
        const name = CARD_NAME || page.name || FALLBACK_NAME;
        const card = el('article', 'fb-card');
        card.style.setProperty('--i', index);

        const head = el('div', 'fb-card-head');
        const av = image(page.picture || FALLBACK_AVATAR, '');
        av.className = 'fb-avatar';
        const meta = el('div', 'fb-meta');
        meta.append(el('div', 'fb-name', name));
        const time = externalLink('fb-time', post.permalink);
        time.textContent = timeAgo(post.created_time);
        time.title = post.created_time && !isNaN(parseDate(post.created_time)) ? parseDate(post.created_time).toLocaleString('en-AU') : '';
        meta.append(time);
        const badge = el('span', 'fb-badge');
        badge.innerHTML = ICON.fb;
        head.append(av, meta, badge);
        card.append(head);

        if (post.message) {
            const text = el('p', 'fb-text');
            text.append(richText(String(post.message)));
            card.append(text);
        }

        const media = buildMedia(post, 'Photo from a ' + name + ' Facebook post');
        if (media) card.append(media);

        const stats = el('div', 'fb-stats');
        [['like', ICON.heart, post.reactions], ['', ICON.comment, post.comments], ['', ICON.share, post.shares]]
            .forEach(([mod, svg, n]) => {
                const s = el('span', 'fb-stat' + (mod ? ' fb-stat--' + mod : ''));
                s.innerHTML = svg;
                s.append(String(compact(n)));
                stats.append(s);
            });
        const view = externalLink('fb-view', post.permalink);
        view.textContent = 'View post';
        stats.append(view);
        card.append(stats);
        return card;
    };

    /* "See more" for long posts */
    const addSeeMore = (scope) => {
        scope.querySelectorAll('.fb-text').forEach((t) => {
            if (t.scrollHeight <= t.clientHeight + 2) return;
            const b = el('button', 'fb-more', 'See more');
            b.type = 'button';
            b.setAttribute('aria-expanded', 'false');
            b.addEventListener('click', () => {
                const open = t.classList.toggle('is-open');
                b.textContent = open ? 'See less' : 'See more';
                b.setAttribute('aria-expanded', open);
            });
            t.after(b);
        });
    };

    /* ---------- states ---------- */
    const showSkeleton = () => {
        root.replaceChildren();
        const feed = el('div', 'fb-feed');
        for (let i = 0; i < 6; i++) feed.append(el('div', 'fb-skel'));
        root.append(feed);
    };

    const showMessage = (msg, url) => {
        root.replaceChildren();
        const box = el('div', 'fb-state');
        box.append(el('p', '', msg));
        const a = el('a', 'btn btn-primary', 'Visit our Facebook Page');
        a.href = url || FALLBACK_URL;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        box.append(a);
        root.append(box);
    };

    /* ---------- go ---------- */
    const render = (data) => {
        const page = data.page || {};
        const posts = (data.posts || []).filter((p) => p && typeof p === 'object').slice(0, LIMIT);
        if (!posts.length) return showMessage('No posts to show yet. Please check our Facebook page for the latest updates.', page.link);

        root.replaceChildren();
        root.append(buildHeader(page));
        const feed = el('div', 'fb-feed');
        posts.forEach((p, i) => {
            try { feed.append(buildCard(p || {}, page, i)); }
            catch (err) { console.error('[FB feed] skipped a post that could not be drawn:', p && p.id, err); }
        });
        console.info('[FB feed] showing ' + feed.children.length + ' of ' + (data.posts || []).length + ' posts, data updated ' + (data.updated || 'unknown'));
        root.append(feed);

        const more = el('div', 'fb-footer-action');
        const a = externalLink('btn btn-primary', page.link || FALLBACK_URL);
        a.textContent = 'See more on Facebook';
        more.append(a);
        root.append(more);

        requestAnimationFrame(() => addSeeMore(feed));
    };

    let lastSig = '';
    const signature = (d) => JSON.stringify([d.page, d.posts]);

    /* The ?v= value changes every minute, so no cache can serve an old copy */
    const fetchJson = (url) => {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 10000);
        const full = url + (url.includes('?') ? '&' : '?') + 'v=' + Math.floor(Date.now() / 60000);
        return fetch(full, { cache: 'no-store', signal: ctrl.signal })
            .then((r) => { clearTimeout(timer); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
    };

    /* when the data comes from GitHub, image paths like data/fb-images/x.jpg must point to GitHub too */
    const absolutize = (d, base) => {
        const fix = (u) => (typeof u === 'string' && u && !/^(https?:)?\/\/|^data:/i.test(u) ? base + u.replace(/^\//, '') : u);
        if (d.page) d.page.picture = fix(d.page.picture);
        (d.posts || []).forEach((p) => {
            if (!p || typeof p !== 'object') return;
            if (Array.isArray(p.images)) p.images = p.images.map(fix);
            p.video = fix(p.video);
        });
        return d;
    };

    const loadFromGitHub = async () => {
        let lastErr = new Error('no GitHub address');
        for (let i = 0; i < RAW_BASES.length; i++) {
            const idx = (rawIdx + i) % RAW_BASES.length;
            const base = RAW_BASES[idx];
            try {
                const d = absolutize(await fetchJson(base + SRC.replace(/^\//, '')), base);
                if (!d || !Array.isArray(d.posts)) throw new Error('bad data');
                rawIdx = idx;
                console.info('[FB feed] data source: GitHub (' + base + ')');
                return d;
            } catch (err) { lastErr = err; }
        }
        throw lastErr;
    };

    const loadData = () => {
        if (!RAW_BASES.length) return fetchJson(SRC);
        return loadFromGitHub().catch((err) => {
            console.warn('[FB feed] GitHub data not available, using the website copy:', err.message);
            return fetchJson(SRC);
        });
    };

    if (root.children.length) root.classList.add('fb-no-anim');   // posts already written into index.html
    else showSkeleton();
    loadData()
        .then((d) => { lastSig = signature(d); render(d); })
        .catch((err) => {
            console.error('Facebook feed could not be loaded:', err);
            showMessage('Our latest posts could not be loaded right now.');
        });

    /* auto-refresh: redraw only when the data file really changed */
    setInterval(() => {
        if (document.hidden) return;
        loadData().then((d) => {
            const sig = signature(d);
            if (sig !== lastSig) { lastSig = sig; render(d); }
        }).catch(() => { /* keep showing what we have */ });
    }, REFRESH_MS);
})();
