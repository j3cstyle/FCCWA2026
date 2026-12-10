/**
 * Downloads the latest posts of your Facebook Page and saves them to
 * data/facebook-posts.json (+ photos into data/fb-images/).
 * Runs inside GitHub Actions - the token stays in GitHub Secrets and is
 * never exposed on the website.
 *
 * Needs Node 18+ and two environment variables:
 *   FB_PAGE_ID     - numeric ID of the Facebook Page
 *   FB_PAGE_TOKEN  - Page Access Token (see SETUP-FACEBOOK.md)
 * Optional:
 *   FB_API_VERSION (default v23.0)   FB_POST_LIMIT (default 15)
 */
import { mkdir, writeFile, readFile, readdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

// Clean values pasted into GitHub Secrets (stray spaces, line breaks, quotes, or a whole
// "access_token": "EAA..." snippet). Real Facebook tokens never contain spaces.
const cleanId = (v) => (v || '').replace(/\D/g, '');
const cleanToken = (v) => {
  const raw = (v || '').trim();
  const m = raw.match(/EA[A-Za-z0-9_-]{20,}/);
  return m ? m[0] : raw.replace(/\s+/g, '').replace(/^["']+|["']+$/g, '');
};
const PAGE_ID = cleanId(process.env.FB_PAGE_ID);
let TOKEN = cleanToken(process.env.FB_PAGE_TOKEN);
const VERSIONS = [...new Set([process.env.FB_API_VERSION, 'v27.0', 'v23.0', 'v21.0'].filter(Boolean))];
let versionIdx = 0;
let versionLocked = false;
const LIMIT = Number(process.env.FB_POST_LIMIT || 15);   // posts kept in the data file (the website shows data-fb-limit of them)
const BASE = process.env.FB_GRAPH_BASE || 'https://graph.facebook.com';

const OUT_JSON = 'data/facebook-posts.json';
const IMG_DIR = 'data/fb-images';

if (!PAGE_ID || !TOKEN) {
  console.error('Missing FB_PAGE_ID or FB_PAGE_TOKEN. Add them under Settings > Secrets and variables > Actions.');
  process.exit(1);
}

// Safe diagnostics (never prints the token itself)
{
  const rawLen = (process.env.FB_PAGE_TOKEN || '').length;
  console.log(`Page ID: ${PAGE_ID.length} digits`);
  console.log(`Token: ${TOKEN.length} characters (secret had ${rawLen}), looks valid: ${/^EA[A-Za-z0-9_-]{20,}$/.test(TOKEN)}`);
  console.log(`Token starts with "${TOKEN.slice(0, 6)}" and ends with "${TOKEN.slice(-4)}"`);
}

async function graph(endpoint, params) {
  for (;;) {
    const version = VERSIONS[versionIdx];
    const url = new URL(`${BASE}/${version}/${endpoint}`);
    Object.entries({ ...params, access_token: TOKEN }).forEach(([k, v]) => url.searchParams.set(k, v));
    const res = await fetch(url);
    const body = await res.json().catch(() => ({}));
    if (res.ok && !body.error) {
      if (!versionLocked) console.log(`Using Graph API ${version}`);
      versionLocked = true;
      return body;
    }
    const e = body.error || {};
    // token rejected: try the next API version once before giving up
    if (e.code === 190 && !versionLocked && versionIdx < VERSIONS.length - 1) {
      console.log(`Graph API ${version} rejected the token ("${e.message}"), trying ${VERSIONS[versionIdx + 1]}...`);
      versionIdx++;
      continue;
    }
    let hint = '';
    if (/malformed|cannot parse|decrypt/i.test(e.message || '')) hint = '\n  -> The FB_PAGE_TOKEN secret is damaged (a character is wrong or missing). Copy the Page token again with the Copy button and paste it into the secret.';
    else if (e.code === 190) hint = '\n  -> The token is invalid or expired. Create a new Page Access Token and update the FB_PAGE_TOKEN secret.';
    if (e.code === 210) hint = '\n  -> A Page token is needed. Use the access_token of your Page from me/accounts (or select the Page in Graph API Explorer).';
    if (e.code === 10 || e.code === 200) hint = '\n  -> Missing permission. Make sure the token has pages_show_list and pages_read_engagement.';
    throw new Error(`Facebook API error (${res.status}) on "${endpoint}": ${e.message || res.statusText}${hint}`);
  }
}

const safeName = (s) => s.replace(/[^A-Za-z0-9_-]/g, '_');

/** Save a remote image locally. Returns the local relative path (or the remote URL if the download fails). */
async function saveImage(url, fileName, { overwrite = false } = {}) {
  const rel = `${IMG_DIR}/${fileName}`;
  try {
    if (!overwrite && existsSync(rel)) return rel;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (existsSync(rel)) {
      const old = await readFile(rel);
      if (old.equals(buf)) return rel;            // unchanged -> no needless git change
    }
    await writeFile(rel, buf);
    return rel;
  } catch (err) {
    console.warn(`  ! could not download ${fileName}: ${err.message} (using remote URL)`);
    return url;
  }
}

function extractMedia(post) {
  const att = post.attachments?.data?.[0];
  let images = [];
  let video = null;
  if (att) {
    const subs = att.subattachments?.data;
    if (subs?.length) images = subs.map((s) => s.media?.image?.src).filter(Boolean);
    else if (att.media?.image?.src) images = [att.media.image.src];
    const isVideo = /video/i.test(`${att.media_type || ''} ${att.type || ''} ${post.status_type || ''}`);
    if (isVideo) { video = images[0] || post.full_picture || null; images = []; }
  }
  if (!images.length && !video && post.full_picture) images = [post.full_picture];
  return { images, video };
}

/** A User token can read the Page but not its posts (#210). If the user is an admin of the Page,
 *  Facebook returns the Page token for it, so swap it in automatically. */
async function ensurePageToken() {
  try {
    const r = await graph(PAGE_ID, { fields: 'access_token' });
    if (r.access_token && r.access_token !== TOKEN) {
      TOKEN = r.access_token;
      console.log('Converted the User token into the Page token.');
    }
  } catch (err) {
    console.log(`(Token conversion skipped: ${err.message})`);
  }
}

async function main() {
  await mkdir(IMG_DIR, { recursive: true });
  const used = new Set();

  console.log('Fetching page info...');
  const info = await graph(PAGE_ID, {
    fields: 'name,about,category,link,followers_count,fan_count,picture.width(200).height(200){url}'
  });
  let pictureLocal = null;
  const pictureUrl = info.picture?.data?.url;
  if (pictureUrl) {
    pictureLocal = await saveImage(pictureUrl, 'page.jpg', { overwrite: true });
    used.add('page.jpg');
  }

  await ensurePageToken();
  console.log(`Fetching latest ${LIMIT} posts...`);
  const fields = [
    'id', 'created_time', 'message', 'permalink_url', 'status_type', 'full_picture',
    'attachments{media_type,type,url,media{image{src}},subattachments{media_type,media{image{src}},url}}',
    'shares',
    'reactions.summary(total_count).limit(0)',
    'comments.summary(total_count).limit(0)'
  ].join(',');

  // Ask Facebook for a few posts at a time (big requests are refused with "reduce the amount of
  // data"), and keep following the "next page" cursor until there are enough (max 8 pages).
  const rawPosts = [];
  let after = null;
  let pageSize = Number(process.env.FB_PAGE_SIZE || 6);
  for (let page = 0; page < 8 && rawPosts.length < LIMIT + 5; ) {
    const params = { limit: String(pageSize), fields };
    if (after) params.after = after;
    let feed;
    try {
      feed = await graph(`${PAGE_ID}/published_posts`, params);
    } catch (err) {
      if (/reduce the amount of data/i.test(err.message) && pageSize > 1) {
        pageSize = Math.max(1, Math.floor(pageSize / 2));
        console.log(`Facebook asked for a smaller request, trying ${pageSize} posts per page...`);
        continue;
      }
      throw err;
    }
    page++;
    rawPosts.push(...(feed.data || []));
    after = feed.paging && feed.paging.next ? feed.paging.cursors && feed.paging.cursors.after : null;
    if (!after) break;
  }
  console.log(`Facebook returned ${rawPosts.length} posts.`);

  const posts = [];
  for (const p of rawPosts) {
    if (posts.length >= LIMIT) break;
    const { images, video } = extractMedia(p);
    if (!p.message && !images.length && !video) continue;     // nothing worth showing

    const id = safeName(p.id);
    const localImages = [];
    for (let i = 0; i < Math.min(images.length, 5); i++) {
      const name = `${id}-${i}.jpg`;
      used.add(name);
      localImages.push(await saveImage(images[i], name));
    }
    let localVideo = null;
    if (video) {
      used.add(`${id}-video.jpg`);
      localVideo = await saveImage(video, `${id}-video.jpg`);
    }

    posts.push({
      id: p.id,
      created_time: p.created_time,
      message: p.message || '',
      permalink: p.permalink_url,
      images: localImages,
      video: localVideo,
      reactions: p.reactions?.summary?.total_count ?? 0,
      comments: p.comments?.summary?.total_count ?? 0,
      shares: p.shares?.count ?? 0
    });
  }

  const content = {
    page: {
      name: info.name,
      about: info.about || info.category || '',
      category: info.category || '',
      link: info.link,
      followers: info.followers_count ?? info.fan_count ?? null,
      picture: pictureLocal
    },
    posts
  };

  // remove photos that no longer belong to any displayed post
  for (const f of await readdir(IMG_DIR)) {
    if (!used.has(f)) await rm(path.join(IMG_DIR, f), { force: true });
  }

  // Only rewrite the JSON when something actually changed.
  // Like/comment/share counts change constantly, so a counts-only change is saved at most once per hour
  // (keeps the repo history clean and stays under the GitHub Pages build limit).
  let previous = null;
  try { previous = JSON.parse(await readFile(OUT_JSON, 'utf8')); } catch { /* first run */ }
  if (previous) {
    const prevUpdated = Date.parse(previous.updated) || 0;
    delete previous.updated;
    const stripCounts = (c) => JSON.stringify({
      page: c.page,
      posts: (c.posts || []).map(({ reactions, comments, shares, ...rest }) => rest)
    });
    if (JSON.stringify(previous) === JSON.stringify(content)) {
      console.log('No changes since last run.');
      return;
    }
    if (stripCounts(previous) === stripCounts(content) && Date.now() - prevUpdated < 60 * 60 * 1000) {
      console.log('Only like/comment counts changed - will refresh them later.');
      return;
    }
  }
  await writeFile(OUT_JSON, JSON.stringify({ updated: new Date().toISOString(), ...content }, null, 2) + '\n');
  console.log(`Saved ${posts.length} posts to ${OUT_JSON}`);
}

main().catch((err) => { console.error(err.message); process.exit(1); });
