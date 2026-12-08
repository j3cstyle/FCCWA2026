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
 *   FB_API_VERSION (default v23.0)   FB_POST_LIMIT (default 12)
 */
import { mkdir, writeFile, readFile, readdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

const PAGE_ID = process.env.FB_PAGE_ID;
const TOKEN = process.env.FB_PAGE_TOKEN;
const VERSION = process.env.FB_API_VERSION || 'v23.0';
const LIMIT = Number(process.env.FB_POST_LIMIT || 12);
const BASE = process.env.FB_GRAPH_BASE || 'https://graph.facebook.com';

const OUT_JSON = 'data/facebook-posts.json';
const IMG_DIR = 'data/fb-images';

if (!PAGE_ID || !TOKEN) {
  console.error('Missing FB_PAGE_ID or FB_PAGE_TOKEN. Add them under Settings > Secrets and variables > Actions.');
  process.exit(1);
}

async function graph(endpoint, params) {
  const url = new URL(`${BASE}/${VERSION}/${endpoint}`);
  Object.entries({ ...params, access_token: TOKEN }).forEach(([k, v]) => url.searchParams.set(k, v));
  const res = await fetch(url);
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.error) {
    const e = body.error || {};
    let hint = '';
    if (e.code === 190) hint = '\n  -> The token is invalid or expired. Create a new Page Access Token and update the FB_PAGE_TOKEN secret.';
    if (e.code === 10 || e.code === 200) hint = '\n  -> Missing permission. Make sure the token has pages_show_list and pages_read_engagement.';
    throw new Error(`Facebook API error (${res.status}) on "${endpoint}": ${e.message || res.statusText}${hint}`);
  }
  return body;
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

  console.log(`Fetching latest ${LIMIT} posts...`);
  const feed = await graph(`${PAGE_ID}/published_posts`, {
    limit: String(LIMIT),
    fields: [
      'id', 'created_time', 'message', 'permalink_url', 'status_type', 'full_picture',
      'attachments{media_type,type,url,media{image{src}},subattachments{media_type,media{image{src}},url}}',
      'shares',
      'reactions.summary(total_count).limit(0)',
      'comments.summary(total_count).limit(0)'
    ].join(',')
  });

  const posts = [];
  for (const p of feed.data || []) {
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

  // only rewrite the JSON when something actually changed
  let previous = null;
  try { previous = JSON.parse(await readFile(OUT_JSON, 'utf8')); delete previous.updated; } catch { /* first run */ }
  if (JSON.stringify(previous) === JSON.stringify(content)) {
    console.log('No changes since last run.');
    return;
  }
  await writeFile(OUT_JSON, JSON.stringify({ updated: new Date().toISOString(), ...content }, null, 2) + '\n');
  console.log(`Saved ${posts.length} posts to ${OUT_JSON}`);
}

main().catch((err) => { console.error(err.message); process.exit(1); });
