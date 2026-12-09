/**
 * Writes the latest Facebook posts straight into index.html (between the
 * <!-- FB-STATIC:START --> and <!-- FB-STATIC:END --> markers), using the same
 * markup as js/facebook-feed.js. Runs in the GitHub Action after the data file
 * is updated, so index.html itself always contains the newest posts.
 */
import { readFile, writeFile } from 'node:fs/promises';

const DATA = 'data/facebook-posts.json';
const INDEX = 'index.html';
const START = '<!-- FB-STATIC:START -->';
const END = '<!-- FB-STATIC:END -->';
const LIMIT = Number(process.env.FB_STATIC_LIMIT || 0);

const ICON = {
  fb: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 8h3V4h-3c-2.8 0-5 2.2-5 5v2H6v4h3v7h4v-7h3l1-4h-4V9c0-.6.4-1 1-1z"/></svg>',
  heart: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/></svg>',
  comment: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/></svg>',
  share: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" x2="15.42" y1="13.51" y2="17.49"/><line x1="15.41" x2="8.59" y1="6.51" y2="10.49"/></svg>',
  play: '<svg viewBox="0 0 24 24" aria-hidden="true"><polygon points="6 4 20 12 6 20"/></svg>'
};

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const httpUrl = (u) => (/^https?:\/\//i.test(u || '') ? u : null);
const imgSrc = (u) => (typeof u === 'string' && u.trim() && !/^\s*(javascript|vbscript|data):/i.test(u) ? u.trim() : '');
const compact = (n) => {
  n = Number(n) || 0;
  if (n >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'K';
  return String(n);
};
const dateLabel = (iso) => {
  const t = new Date(String(iso || '').replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
  return isNaN(t) ? '' : t.toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
};

function linkify(text) {
  const re = /(https?:\/\/[^\s]+)|(#[\p{L}\p{N}_]+)/gu;
  let out = '', last = 0, m;
  while ((m = re.exec(text)) !== null) {
    out += esc(text.slice(last, m.index));
    let token = m[0], tail = '';
    if (m[1]) { const t = token.match(/[.,;:!?)\]]+$/); if (t) { tail = t[0]; token = token.slice(0, -tail.length); } }
    const href = m[1] ? token : 'https://www.facebook.com/hashtag/' + encodeURIComponent(token.slice(1));
    out += `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(token)}</a>${esc(tail)}`;
    last = m.index + m[0].length;
  }
  return out + esc(text.slice(last));
}

function mediaHtml(post, link, alt) {
  const video = imgSrc(post.video);
  if (video) {
    return `<a class="fb-video" href="${esc(link)}" target="_blank" rel="noopener noreferrer" aria-label="Watch this video on Facebook"><img src="${esc(video)}" alt="${esc(alt)}" loading="lazy" decoding="async"><span class="fb-play">${ICON.play}</span><span class="fb-video-label">Watch on Facebook</span></a>`;
  }
  const imgs = (Array.isArray(post.images) ? post.images : []).map(imgSrc).filter(Boolean);
  if (!imgs.length) return '';
  const shown = imgs.slice(0, 4);
  const items = shown.map((src, i) =>
    `<a class="fb-media-item" href="${esc(link)}" target="_blank" rel="noopener noreferrer"><img src="${esc(src)}" alt="${esc(alt)}" loading="lazy" decoding="async">${i === 3 && imgs.length > 4 ? `<span class="fb-more-count">+${imgs.length - 4}</span>` : ''}</a>`).join('');
  return `<div class="fb-media fb-media--${shown.length}">${items}</div>`;
}

function build(data, cfg) {
  const page = data.page || {};
  const pageName = page.name || cfg.name || 'Our Facebook Page';
  const cardName = cfg.cardName || pageName;
  const pageLink = httpUrl(page.link) || cfg.pageUrl || 'https://www.facebook.com/';
  const avatar = imgSrc(page.picture) || cfg.avatar || 'css/img/logo.png';
  const all = (data.posts || []).filter((p) => p && typeof p === 'object');
  const posts = all.slice(0, LIMIT || cfg.limit || 9);
  if (!posts.length) return '';

  const sub = page.about || page.category || '';
  const header = `<div class="fb-page-header"><img class="fb-page-avatar" src="${esc(avatar)}" alt="${esc(pageName)} profile picture" width="76" height="76"><div class="fb-page-info"><h3 class="fb-page-name">${esc(pageName)}</h3>${sub ? `<p class="fb-page-about">${esc(sub)}</p>` : ''}${page.followers ? `<p class="fb-page-stats">${compact(page.followers)} followers</p>` : ''}</div><a class="fb-follow" href="${esc(pageLink)}" target="_blank" rel="noopener noreferrer"><span class="fb-ico" style="display:inline-flex">${ICON.fb}</span><span>Follow</span></a></div>`;

  const cards = posts.map((p, i) => {
    const link = httpUrl(p.permalink) || pageLink;
    const date = dateLabel(p.created_time);
    return `<article class="fb-card" style="--i:${i}"><div class="fb-card-head"><img class="fb-avatar" src="${esc(avatar)}" alt="" loading="lazy" width="40" height="40"><div class="fb-meta"><div class="fb-name">${esc(cardName)}</div><a class="fb-time" href="${esc(link)}" target="_blank" rel="noopener noreferrer">${esc(date)}</a></div><span class="fb-badge">${ICON.fb}</span></div>`
      + (p.message ? `<p class="fb-text">${linkify(String(p.message))}</p>` : '')
      + mediaHtml(p, link, `Photo from a ${cardName} Facebook post`)
      + `<div class="fb-stats"><span class="fb-stat fb-stat--like">${ICON.heart}${compact(p.reactions)}</span><span class="fb-stat">${ICON.comment}${compact(p.comments)}</span><span class="fb-stat">${ICON.share}${compact(p.shares)}</span><a class="fb-view" href="${esc(link)}" target="_blank" rel="noopener noreferrer">View post</a></div></article>`;
  }).join('');

  return `${header}<div class="fb-feed">${cards}</div><div class="fb-footer-action"><a class="btn btn-primary" href="${esc(pageLink)}" target="_blank" rel="noopener noreferrer">See more on Facebook</a></div>`;
}

async function main() {
  let html;
  try { html = await readFile(INDEX, 'utf8'); } catch { console.log(`${INDEX} not found - skipped.`); return; }
  const a = html.indexOf(START), b = html.indexOf(END);
  if (a === -1 || b === -1 || b < a) { console.log('FB-STATIC markers not found in index.html - skipped.'); return; }

  let data;
  try { data = JSON.parse(await readFile(DATA, 'utf8')); } catch (e) { console.log(`Could not read ${DATA}: ${e.message} - skipped.`); return; }

  const attr = (name) => (html.match(new RegExp(`data-fb-${name}="([^"]*)"`)) || [])[1];
  const cfg = { cardName: attr('card-name'), pageUrl: attr('page-url'), limit: parseInt(attr('limit'), 10) || 9 };

  const inner = build(data, cfg);
  const next = html.slice(0, a + START.length) + '\n' + inner + '\n' + html.slice(b);
  if (next === html) { console.log('index.html already up to date.'); return; }
  await writeFile(INDEX, next);
  console.log(`index.html updated with ${Math.min((data.posts || []).length, cfg.limit)} posts.`);
}
main().catch((e) => { console.error(e.message); process.exit(1); });
