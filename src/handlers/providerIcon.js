// 提供商网站图标代理：主题卡片在系统图标前显示提供商 favicon，
// 但面板 CSP 的 img-src 只放行同源等少数域名，浏览器直连商家域名取图标会被拦。
// 这里由 Worker 代取 https://<host>/favicon.ico（失败再试 favicon.png）
// 并以同源返回，主题用 /api/provider-icon?host=<域名> 加载。
//
// 安全边界：只接受裸主机名（拒绝 IP、localhost、内网后缀），
// 只请求固定路径，响应必须是图片且不超过 256KB，结果缓存 1 天。

const ICON_PATHS = ['/favicon.ico', '/favicon.png'];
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

export async function handleProviderIcon(request) {
  const url = new URL(request.url);
  const host = normalizeProviderHost(url.searchParams.get('host'));
  if (!host) return notFound();

  const cache = typeof caches !== 'undefined' ? caches.default : null;
  const cacheKey = new Request(`https://cfsm-provider-icon.local/${host}`, { method: 'GET' });
  if (cache) {
    const cached = await cache.match(cacheKey).catch(() => null);
    if (cached) return cached;
  }

  for (const path of ICON_PATHS) {
    let origin;
    try {
      origin = await fetch(`https://${host}${path}`, {
        headers: { 'User-Agent': 'CFSM-Provider-Icon' },
        redirect: 'follow',
        signal: AbortSignal.timeout(5000)
      });
    } catch (_) {
      continue;
    }
    if (!origin.ok) continue;
    const contentType = (origin.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
    if (!contentType.startsWith('image/') && contentType !== 'application/octet-stream') {
      continue;
    }
    const body = await origin.arrayBuffer().catch(() => null);
    if (!body || body.byteLength === 0 || body.byteLength > MAX_ICON_BYTES) continue;

    const response = iconResponse(body, contentType === 'application/octet-stream' ? 'image/x-icon' : contentType);
    if (cache) {
      await cache.put(cacheKey, response.clone()).catch(() => {});
    }
    return response;
  }

  return notFound();
}
