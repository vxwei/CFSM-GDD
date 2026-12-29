// 提供商网站图标代理：主题卡片在系统图标前显示提供商 favicon，
// 但面板 CSP 的 img-src 只放行同源等少数域名，浏览器直连商家域名取图标会被拦。
// 这里由 Worker 按 apple 大图标 -> PWA 清单 -> 首页声明 -> 常见路径 -> favicon
// -> 第三方图标服务的顺序代取
// 并以同源返回，主题用 /api/provider-icon?host=<域名> 加载。
//
// 安全边界：只接受裸主机名（拒绝 IP、localhost、内网后缀），
// 只请求固定路径，响应必须是图片且不超过 256KB，结果缓存 1 天。

const MAX_ICON_BYTES = 256 * 1024;
const CACHE_TTL_SECONDS = 86400;

export function normalizeProviderHost(raw) {
  const host = String(raw || '').trim().toLowerCase();
  if (!host || host.length > 253) return '';
  // 只收裸主机名：字母/数字/连字符的标签 + 字母 TLD，不收端口、路径、IP。
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,}$/.test(host)) {
    return '';
  }
  if (host === 'localhost' || /\.(local|internal|lan|home|corp|intranet)$/.test(host)) {
    return '';
  }
  return host;
}

function iconResponse(body, contentType) {
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Cache-Control': `public, max-age=${CACHE_TTL_SECONDS}`,
      'X-Content-Type-Options': 'nosniff',
      // 图标以 <img> 加载时脚本本就不执行；直开这个地址时再兜一层。
      'Content-Security-Policy': 'sandbox'
    }
  });
}

function notFound() {
  return new Response('Provider icon not found', {
    status: 404,
    headers: {
      'Content-Type': 'text/plain;charset=UTF-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    }
  });
}


const BROWSER_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Accept': 'image/avif,image/webp,image/png,image/svg+xml,image/*,*/*;q=0.8',
  'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8'
};

// 取一个图标地址：成功返回 {body, contentType}，失败返回 null 并记 debug。
async function fetchIcon(target, debug) {
  let origin;
  try {
    origin = await fetch(target, {
      headers: BROWSER_HEADERS,
      redirect: 'follow',
      signal: AbortSignal.timeout(5000)
    });
  } catch (e) {
    debug.push(`${new URL(target).hostname}:fetch-error:${e && e.name}`);
    return null;
  }
  debug.push(`${new URL(target).hostname}:${origin.status}:${origin.headers.get('Content-Type') || '-'}`);
  if (!origin.ok) return null;
  const contentType = (origin.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
  if (!contentType.startsWith('image/') && contentType !== 'application/octet-stream') return null;
  const body = await origin.arrayBuffer().catch(() => null);
  if (!body || body.byteLength === 0 || body.byteLength > MAX_ICON_BYTES) return null;
  return { body, contentType: contentType === 'application/octet-stream' ? 'image/x-icon' : contentType };
}

// 有些站根目录没有 favicon.ico（回 SPA 首页），图标只写在首页 <link rel="icon"> 里。
async function discoverHomepageIcon(host, debug) {
  let page;
  try {
    page = await fetch(`https://${host}/`, {
      headers: { ...BROWSER_HEADERS, 'Accept': 'text/html,application/xhtml+xml' },
      redirect: 'follow',
      signal: AbortSignal.timeout(5000)
    });
  } catch (e) {
    debug.push(`homepage:fetch-error:${e && e.name}`);
    return null;
  }
  if (!page.ok) { debug.push(`homepage:${page.status}`); return null; }
  const html = (await page.text().catch(() => '')).slice(0, 512 * 1024);
  const hrefs = [];
  for (const tag of html.match(/<link\b[^>]*>/gi) || []) {
    if (!/rel\s*=\s*["'][^"']*icon[^"']*["']/i.test(tag)) continue;
    const m = tag.match(/href\s*=\s*["']([^"']+)["']/i);
    if (m) hrefs.push(m[1]);
  }
  for (const href of hrefs.slice(0, 4)) {
    let target;
    try {
      target = new URL(href, `https://${host}/`);
    } catch (_) { continue; }
    if (target.protocol !== 'https:' || !normalizeProviderHost(target.hostname)) continue;
    const icon = await fetchIcon(target.toString(), debug);
    if (icon) return icon;
  }
  debug.push(`homepage:icons-${hrefs.length}`);
  return null;
}


// PWA 清单（manifest.json / site.webmanifest）里声明的图标通常是 192/512 大图，
// 质量最好；挑尺寸最大但不超过 512 的（再大没必要且容易超体积上限）。
async function discoverManifestIcon(host, debug) {
  for (const path of ['/manifest.json', '/site.webmanifest']) {
    let res;
    try {
      res = await fetch(`https://${host}${path}`, {
        headers: { ...BROWSER_HEADERS, 'Accept': 'application/json,application/manifest+json' },
        redirect: 'follow',
        signal: AbortSignal.timeout(5000)
      });
    } catch (e) {
      debug.push(`manifest:fetch-error:${e && e.name}`);
      continue;
    }
    if (!res.ok) { debug.push(`manifest:${res.status}`); continue; }
    const manifest = await res.json().catch(() => null);
    const icons = Array.isArray(manifest?.icons) ? manifest.icons : [];
    const sized = icons
      .filter((i) => i && typeof i.src === 'string')
      .map((i) => {
        const m = String(i.sizes || '').match(/(\d+)x(\d+)/);
        return { src: i.src, size: m ? Number(m[1]) : 0, purpose: String(i.purpose || 'any') };
      })
      .filter((i) => i.size === 0 || i.size <= 512)
      .sort((a, b) => (b.purpose.includes('any') - a.purpose.includes('any')) || (b.size - a.size));
    for (const entry of sized.slice(0, 3)) {
      let target;
      try {
        target = new URL(entry.src, `https://${host}/`);
      } catch (_) { continue; }
      if (target.protocol !== 'https:' || !normalizeProviderHost(target.hostname)) continue;
      const icon = await fetchIcon(target.toString(), debug);
      if (icon) return icon;
    }
    debug.push(`manifest:icons-${icons.length}`);
  }
  return null;
}

export async function handleProviderIcon(request) {
  const url = new URL(request.url);
  const host = normalizeProviderHost(url.searchParams.get('host'));
  if (!host) return notFound();

  const cache = typeof caches !== 'undefined' ? caches.default : null;
  const cacheKey = new Request(`https://cfsm-provider-icon.local/v3/${host}`, { method: 'GET' });
  if (cache) {
    const cached = await cache.match(cacheKey).catch(() => null);
    if (cached) return cached;
  }

  const debug = [];
  // 商家站常开机器人防护，Worker 直连取 favicon 会吃 403（如 DMIT）；
  // 有些站根目录没有 favicon.ico（如 HKCloudX 回 SPA 首页）。
  // 顺序（2026-12-29 GDD 定）：apple 大图标 -> PWA 清单图标 -> 首页声明图标
  // -> 常见路径 -> favicon（自家来源的最后兜底）-> DuckDuckGo / Google（全网最后兜底）。
  // 图标最终都由本 Worker 同源下发，浏览器侧不直连第三方。
  let icon = null;
  for (const target of [
    `https://${host}/apple-touch-icon.png`,
    `https://${host}/apple-touch-icon-precomposed.png`
  ]) {
    icon = await fetchIcon(target, debug);
    if (icon) break;
  }
  if (!icon) icon = await discoverManifestIcon(host, debug);
  if (!icon) icon = await discoverHomepageIcon(host, debug);
  if (!icon) {
    for (const target of [
      `https://${host}/favicon.svg`,
      `https://${host}/icon.png`,
      `https://${host}/favicon.ico`,
      `https://${host}/favicon.png`
    ]) {
      icon = await fetchIcon(target, debug);
      if (icon) break;
    }
  }
  if (!icon) {
    for (const target of [
      `https://icons.duckduckgo.com/ip3/${host}.ico`,
      `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=64`
    ]) {
      icon = await fetchIcon(target, debug);
      if (icon) break;
    }
  }
  if (icon) {
    const response = iconResponse(icon.body, icon.contentType);
    if (cache) {
      await cache.put(cacheKey, response.clone()).catch(() => {});
    }
    return response;
  }

  const miss = new Response('Provider icon not found', {
    status: 404,
    headers: {
      'Content-Type': 'text/plain;charset=UTF-8',
      'Cache-Control': 'public, max-age=600',
      'X-Content-Type-Options': 'nosniff'
    }
  });
  if (cache) {
    await cache.put(cacheKey, miss.clone()).catch(() => {});
  }
  return miss;
}
