#!/usr/bin/env node
'use strict';

/**
 * hreflang-forge — scan a Next.js project (Pages or App Router), detect
 * routes + i18n locales, generate an XML sitemap with hreflang alternates.
 * Zero dependencies. Node.js >= 14.
 */

const fs = require('fs');
const path = require('path');

const PAGE_FILE_RE = /^page\.(js|jsx|ts|tsx)$/;
const IGNORED_PAGE_FILES = new Set(['_app', '_document', '_error', '_middleware']);

// ---------- CLI ----------

function parseArgs(argv) {
  const args = {
    dir: process.cwd(),
    out: 'public/sitemap.xml',
    baseUrl: null,
    dryRun: false,
    defaultLocalePrefix: false,
    priority: true,
    lastmod: false,
    changefreq: null,
    params: null,
    exclude: [],
    chunkSize: 50000,
    robotsTxt: null,
    help: false,
    version: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    switch (a) {
      case '--dry-run':
        args.dryRun = true;
        break;
      case '--dir':
        args.dir = path.resolve(argv[++i]);
        break;
      case '--out':
        args.out = argv[++i];
        break;
      case '--base-url':
        args.baseUrl = argv[++i];
        break;
      case '--default-locale-prefix':
        args.defaultLocalePrefix = true;
        break;
      case '--no-priority':
        args.priority = false;
        break;
      case '--lastmod':
        args.lastmod = true;
        break;
      case '--changefreq':
        args.changefreq = argv[++i];
        break;
      case '--params':
        args.params = argv[++i];
        break;
      case '--exclude':
        args.exclude.push(...argv[++i].split(',').map((s) => s.trim()).filter(Boolean));
        break;
      case '--chunk-size':
        args.chunkSize = parseInt(argv[++i], 10);
        break;
      case '--robots-txt':
        args.robotsTxt = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : 'robots.txt';
        break;
      case '-h':
      case '--help':
        args.help = true;
        break;
      case '-v':
      case '--version':
        args.version = true;
        break;
      default:
        if (a.startsWith('--base-url=')) args.baseUrl = a.slice('--base-url='.length);
        else if (a.startsWith('--out=')) args.out = a.slice('--out='.length);
        else if (a.startsWith('--dir=')) args.dir = path.resolve(a.slice('--dir='.length));
        else if (a.startsWith('--changefreq=')) args.changefreq = a.slice('--changefreq='.length);
        else if (a.startsWith('--params=')) args.params = a.slice('--params='.length);
        else if (a.startsWith('--exclude=')) args.exclude.push(...a.slice('--exclude='.length).split(',').map((s) => s.trim()).filter(Boolean));
        else if (a.startsWith('--chunk-size=')) args.chunkSize = parseInt(a.slice('--chunk-size='.length), 10);
        else if (a.startsWith('--robots-txt=')) args.robotsTxt = a.slice('--robots-txt='.length);
    }
  }
  return args;
}

const VALID_CHANGEFREQ = new Set(['always', 'hourly', 'daily', 'weekly', 'monthly', 'yearly', 'never']);

function printHelp() {
  console.log(`hreflang-forge — generate an i18n-aware sitemap.xml for Next.js

Usage:
  hreflang-forge --base-url https://example.com [options]

Options:
  --base-url <url>          Site base URL (required)
  --dir <path>              Project root (default: cwd)
  --out <path>              Output file, relative to --dir (default: public/sitemap.xml)
  --dry-run                 Print XML to stdout, don't write a file
  --default-locale-prefix   Assume defaultLocale is also prefixed in URLs (default: not prefixed)
  --lastmod                 Include <lastmod> from each page file's mtime
  --changefreq <value>      Include <changefreq> on every URL (always|hourly|daily|weekly|monthly|yearly|never)
  --no-priority             Omit <priority> (default: on, computed from route depth)
  --params <file.json>      JSON file mapping dynamic route templates to param values,
                             used to expand [slug]-style routes (see README)
  --exclude <glob[,glob]>   Exclude URLs matching a glob (* = one segment, ** = any depth).
                             Repeatable, or comma-separated in one flag
  --chunk-size <n>          Max URLs per sitemap file before splitting into a
                             sitemap index (default: 50000, the sitemaps.org limit)
  --robots-txt [path]       Append/update a "Sitemap:" line in robots.txt
                             (default path: robots.txt, relative to --dir)
  -h, --help                Show this help
  -v, --version             Show the installed version
`);
}

// ---------- Router detection ----------

function findRouterRoot(dir) {
  const candidates = [
    ['app', path.join(dir, 'app')],
    ['app', path.join(dir, 'src', 'app')],
    ['pages', path.join(dir, 'pages')],
    ['pages', path.join(dir, 'src', 'pages')],
  ];
  const found = [];
  for (const [type, p] of candidates) {
    if (fs.existsSync(p) && fs.statSync(p).isDirectory()) found.push({ type, root: p });
  }
  return found;
}

// ---------- App Router scan ----------

function scanAppRouter(root) {
  const routes = [];

  function walk(dir, segments) {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    const pageFile = entries.find((e) => e.isFile() && PAGE_FILE_RE.test(e.name));
    if (pageFile) {
      routes.push(buildAppRoute(segments, path.join(dir, pageFile.name)));
    }

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const name = entry.name;
      // parallel route slots (@slot) and private folders (_lib) aren't routable
      if (name.startsWith('@') || name.startsWith('_')) continue;
      if (name === 'api') continue; // API routes aren't pages

      let nextSegments = segments;
      if (name.startsWith('(') && name.endsWith(')')) {
        // route group — doesn't add a URL segment
        nextSegments = segments;
      } else {
        nextSegments = segments.concat(name);
      }
      walk(path.join(dir, name), nextSegments);
    }
  }

  function buildAppRoute(segments, filePath) {
    const isDynamic = segments.some((s) => s.startsWith('['));
    const urlPath = '/' + segments.join('/');
    return {
      path: urlPath === '/' ? '/' : urlPath,
      segments,
      dynamic: isDynamic,
      filePath,
    };
  }

  walk(root, []);
  return routes;
}

// ---------- Pages Router scan ----------

function scanPagesRouter(root) {
  const routes = [];

  function walk(dir, segments) {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (entry.name === 'api') continue;
        if (entry.name.startsWith('_')) continue;
        walk(path.join(dir, entry.name), segments.concat(entry.name));
        continue;
      }
      if (!entry.isFile()) continue;
      const m = entry.name.match(/^(.*)\.(js|jsx|ts|tsx)$/);
      if (!m) continue;
      const base = m[1];
      if (IGNORED_PAGE_FILES.has(base)) continue;
      if (base.startsWith('_')) continue; // _app, _document, _error, _middleware etc.

      let segs = segments;
      if (base !== 'index') segs = segments.concat(base);
      const urlPath = '/' + segs.join('/');
      const isDynamic = segs.some((s) => s.startsWith('['));
      routes.push({
        path: urlPath === '/' ? '/' : urlPath,
        segments: segs,
        dynamic: isDynamic,
        filePath: path.join(dir, entry.name),
      });
    }
  }

  walk(root, []);
  return routes;
}

// ---------- i18n locale detection ----------

// Finds `keyRegex` (must end just before the opening '{') and returns the
// contents of its brace-balanced block. A naive non-greedy regex would stop
// at the first '}', which breaks on configs with a nested object/array
// inside (e.g. i18n's `domains: [{ domain: '...', defaultLocale: '...' }]`).
function extractBracedBlock(src, keyRegex) {
  const m = src.match(keyRegex);
  if (!m) return null;
  let depth = 1;
  let i = m.index + m[0].length;
  const start = i;
  for (; i < src.length && depth > 0; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') depth--;
  }
  if (depth !== 0) return null;
  return src.slice(start, i - 1);
}

// Finds `keyRegex` (must end just before the opening '[') and returns the
// contents of its bracket-balanced array, same rationale as
// extractBracedBlock but for `domains: [...]`-style arrays of objects.
function extractBracketedArray(src, keyRegex) {
  const m = src.match(keyRegex);
  if (!m) return null;
  let depth = 1;
  let i = m.index + m[0].length;
  const start = i;
  for (; i < src.length && depth > 0; i++) {
    if (src[i] === '[') depth++;
    else if (src[i] === ']') depth--;
  }
  if (depth !== 0) return null;
  return src.slice(start, i - 1);
}

// Splits a `[{...}, {...}]` array body into its top-level `{...}` object
// substrings (brace-balanced, so nested objects inside each entry don't
// confuse the split).
function splitTopLevelObjects(arrayBody) {
  const objects = [];
  let depth = 0;
  let start = -1;
  for (let i = 0; i < arrayBody.length; i++) {
    if (arrayBody[i] === '{') {
      if (depth === 0) start = i;
      depth++;
    } else if (arrayBody[i] === '}') {
      depth--;
      if (depth === 0 && start !== -1) {
        objects.push(arrayBody.slice(start, i + 1));
        start = -1;
      }
    }
  }
  return objects;
}

// Parses next.config.js's i18n `domains: [{ domain, defaultLocale, locales? }]`
// — Next.js's domain-based i18n routing, where each locale (or subset of
// locales) is served from its own hostname instead of a path prefix.
function parseDomainsConfig(block) {
  const arrayBody = extractBracketedArray(block, /domains\s*:\s*\[/);
  if (arrayBody === null) return null;
  const domains = splitTopLevelObjects(arrayBody).map((obj) => {
    const domainMatch = obj.match(/domain\s*:\s*['"]([^'"]+)['"]/);
    const defaultLocaleMatch = obj.match(/defaultLocale\s*:\s*['"]([^'"]+)['"]/);
    const localesMatch = obj.match(/locales\s*:\s*\[([^\]]*)\]/);
    if (!domainMatch || !defaultLocaleMatch) return null;
    return {
      domain: domainMatch[1],
      defaultLocale: defaultLocaleMatch[1],
      locales: localesMatch ? extractStringList(localesMatch[1]) : null,
    };
  }).filter(Boolean);
  return domains.length ? domains : null;
}

function detectLocales(dir) {
  // 1. Legacy Pages Router i18n block in next.config.{js,mjs,ts,cjs}
  const configNames = ['next.config.js', 'next.config.mjs', 'next.config.ts', 'next.config.cjs'];
  for (const name of configNames) {
    const p = path.join(dir, name);
    if (!fs.existsSync(p)) continue;
    const src = fs.readFileSync(p, 'utf8');
    const block = extractBracedBlock(src, /i18n\s*:\s*\{/);
    if (block !== null) {
      const localesMatch = block.match(/locales\s*:\s*\[([^\]]*)\]/);
      const defaultMatch = block.match(/defaultLocale\s*:\s*['"]([^'"]+)['"]/);
      if (localesMatch) {
        const locales = extractStringList(localesMatch[1]);
        const defaultLocale = defaultMatch ? defaultMatch[1] : locales[0];
        const domains = parseDomainsConfig(block);
        return { locales, defaultLocale, source: name, domains };
      }
    }
  }

  // 2. next-intl / custom i18n config files with a `locales` array —
  // covers next-intl's `i18n.ts` config, the newer `routing.ts` /
  // `defineRouting()` convention, and locales declared straight in
  // `middleware.ts` (createMiddleware({ locales: [...] })).
  const i18nConfigNames = [
    'i18n.ts', 'i18n.js', 'i18n/config.ts', 'i18n/config.js',
    'src/i18n.ts', 'src/i18n.js', 'src/i18n/config.ts', 'src/i18n/config.js',
    'config/i18n.ts', 'config/i18n.js',
    'routing.ts', 'routing.js', 'src/routing.ts', 'src/routing.js',
    'i18n/routing.ts', 'i18n/routing.js', 'src/i18n/routing.ts', 'src/i18n/routing.js',
    'middleware.ts', 'middleware.js', 'src/middleware.ts', 'src/middleware.js',
  ];
  for (const rel of i18nConfigNames) {
    const p = path.join(dir, rel);
    if (!fs.existsSync(p)) continue;
    const src = fs.readFileSync(p, 'utf8');
    const localesMatch = src.match(/locales\s*[:=]\s*\[([^\]]*)\]/);
    if (localesMatch) {
      const locales = extractStringList(localesMatch[1]);
      const defaultMatch = src.match(/defaultLocale\s*[:=]\s*['"]([^'"]+)['"]/);
      const defaultLocale = defaultMatch ? defaultMatch[1] : locales[0];
      return { locales, defaultLocale, source: rel };
    }
  }

  // 3. messages/ or locales/ directory with one subfolder or file per locale
  for (const rel of ['messages', 'locales', 'src/messages', 'src/locales']) {
    const p = path.join(dir, rel);
    if (!fs.existsSync(p) || !fs.statSync(p).isDirectory()) continue;
    const entries = fs.readdirSync(p, { withFileTypes: true });
    const locales = entries
      .map((e) => (e.isDirectory() ? e.name : path.basename(e.name, path.extname(e.name))))
      .filter((n) => /^[a-z]{2}(-[A-Z]{2})?$/.test(n));
    if (locales.length) {
      return { locales: [...new Set(locales)], defaultLocale: locales[0], source: rel };
    }
  }

  return null;
}

function extractStringList(raw) {
  return raw
    .split(',')
    .map((s) => s.trim().replace(/^['"]|['"]$/g, ''))
    .filter(Boolean);
}

// Reads `basePath`/`trailingSlash` straight out of next.config.{js,mjs,ts,cjs}
// via regex (never `require()`d or evaluated) — same read-only, no-exec
// approach as detectLocales. Both affect every served URL, including
// public/ static files, so they change what the sitemap should contain.
function detectNextConfigOptions(dir) {
  const configNames = ['next.config.js', 'next.config.mjs', 'next.config.ts', 'next.config.cjs'];
  for (const name of configNames) {
    const p = path.join(dir, name);
    if (!fs.existsSync(p)) continue;
    const src = fs.readFileSync(p, 'utf8');
    const basePathMatch = src.match(/basePath\s*:\s*['"]([^'"]*)['"]/);
    const trailingSlashMatch = src.match(/trailingSlash\s*:\s*(true|false)/);
    const basePath = basePathMatch ? basePathMatch[1].replace(/\/+$/, '') : null;
    const trailingSlash = trailingSlashMatch ? trailingSlashMatch[1] === 'true' : false;
    if (basePath || trailingSlash) return { basePath: basePath || null, trailingSlash };
  }
  return { basePath: null, trailingSlash: false };
}

function applyPathOptions(urlPath, { basePath, trailingSlash }) {
  let p = urlPath;
  if (trailingSlash && !p.endsWith('/')) p += '/';
  if (basePath) p = p === '/' ? basePath + (trailingSlash ? '/' : '') : basePath + p;
  return p;
}

// ---------- Route -> URL expansion ----------

// Names projects commonly give the top-level locale folder: app/[locale],
// app/[lang] (used in the Next.js docs), and so on.
const LOCALE_SEGMENTS = new Set(['[locale]', '[lang]', '[language]', '[lng]']);

// Renames a route's leading locale segment to the canonical [locale], so the
// rest of the tool only has to know one name. Only called when locales were
// detected: without them, [lang] is an ordinary dynamic segment.
function normalizeLocaleSegment(route) {
  if (!LOCALE_SEGMENTS.has(route.segments[0])) return route;
  const segments = ['[locale]', ...route.segments.slice(1)];
  return { ...route, segments, path: '/' + segments.join('/') };
}

function localizeAppRoute(route, locales, defaultLocale, useLocalePrefixSegment) {
  // If the app router already encodes locale via a [locale] top-level segment,
  // substitute it per-locale instead of prefixing the URL.
  if (useLocalePrefixSegment) {
    return locales.map((locale) => {
      const segs = route.segments.map((s) => (s === '[locale]' ? locale : s));
      const stillDynamic = segs.some((s) => s.startsWith('['));
      const urlPath = '/' + segs.join('/');
      return {
        locale,
        path: urlPath === '/' ? '/' : urlPath,
        dynamic: stillDynamic,
        filePath: route.filePath,
      };
    });
  }
  return null;
}

// Assigns each locale to exactly one domain, so a locale isn't listed on
// multiple domains at once (Next.js lets an unrestricted domain serve every
// locale via prefix, but a sitemap wants one canonical URL per locale, not
// duplicate near-identical URLs across domains). Priority: a domain that
// explicitly restricts to a `locales` list claiming this locale wins, then
// whichever domain has it as its own defaultLocale, then the first domain
// that doesn't restrict its locales (implicitly "supports everything").
function assignLocalesToDomains(domains, allLocales) {
  const ownerOf = new Map();
  for (const d of domains) {
    if (!d.locales) continue;
    for (const locale of d.locales) {
      if (!ownerOf.has(locale)) ownerOf.set(locale, d);
    }
  }
  for (const d of domains) {
    if (!ownerOf.has(d.defaultLocale)) ownerOf.set(d.defaultLocale, d);
  }
  const catchAll = domains.find((d) => !d.locales) || domains[0];
  for (const locale of allLocales) {
    if (!ownerOf.has(locale)) ownerOf.set(locale, catchAll);
  }
  return ownerOf;
}

function buildUrlEntries(routes, i18n, opts) {
  const entries = [];

  const usesLocaleSegment =
    i18n && routes.some((r) => r.segments[0] === '[locale]');
  const domainOwner = i18n && i18n.domains && i18n.domains.length
    ? assignLocalesToDomains(i18n.domains, i18n.locales)
    : null;

  for (const route of routes) {
    if (!i18n) {
      entries.push({ path: route.path, alternates: null, filePath: route.filePath, depth: routeDepth(route.path) });
      continue;
    }

    if (usesLocaleSegment && route.segments[0] === '[locale]') {
      const perLocale = localizeAppRoute(route, i18n.locales, i18n.defaultLocale, true);
      const group = perLocale.filter((p) => !p.dynamic);
      for (const p of group) {
        entries.push({
          path: p.path,
          locale: p.locale,
          alternates: group,
          filePath: p.filePath,
          depth: Math.max(0, routeDepth(p.path) - 1), // exclude the [locale] segment itself
        });
      }
      continue;
    }

    // Prefix-based locale routing (Pages Router legacy i18n, or app router
    // without an explicit [locale] segment — assume path-prefix convention),
    // OR domain-based routing if next.config.js's i18n.domains is set: each
    // domain gets its own origin instead of every locale sharing one.
    const suffix = route.path === '/' ? '' : route.path;
    let group;
    if (domainOwner) {
      const scheme = urlScheme(opts.baseUrl);
      group = i18n.locales.map((locale) => {
        const d = domainOwner.get(locale);
        const prefix = locale === d.defaultLocale && !opts.defaultLocalePrefix ? '' : `/${locale}`;
        return { locale, path: (prefix + suffix) || '/', origin: scheme + d.domain };
      });
    } else {
      group = i18n.locales.map((locale) => {
        const prefix = locale === i18n.defaultLocale && !opts.defaultLocalePrefix ? '' : `/${locale}`;
        return { locale, path: (prefix + suffix) || '/' };
      });
    }
    for (const g of group) {
      entries.push({
        path: g.path,
        locale: g.locale,
        origin: g.origin,
        alternates: group,
        filePath: route.filePath,
        depth: routeDepth(route.path),
      });
    }
  }

  return entries;
}

function routeDepth(urlPath) {
  if (urlPath === '/') return 0;
  return urlPath.split('/').filter(Boolean).length;
}

function computePriority(depth) {
  return Math.max(0.5, 1 - depth * 0.1);
}

function urlScheme(baseUrl) {
  const m = (baseUrl || '').match(/^https?:\/\//);
  return m ? m[0] : 'https://';
}

// ---------- Exclude globs ----------

function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        re += '.*';
        i++;
      } else {
        re += '[^/]*';
      }
    } else if (c === '?') {
      re += '[^/]';
    } else {
      re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${re}$`);
}

function makeExcludeMatcher(patterns) {
  if (!patterns.length) return () => false;
  const regexes = patterns.map(globToRegExp);
  return (urlPath) => regexes.some((re) => re.test(urlPath));
}

// ---------- XML generation ----------

function escapeXml(s) {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function fileLastmod(filePath) {
  if (!filePath) return null;
  try {
    const stat = fs.statSync(filePath);
    return stat.mtime.toISOString().slice(0, 10);
  } catch {
    return null;
  }
}

function buildSitemapXml(entries, baseUrl, opts) {
  const base = baseUrl.replace(/\/$/, '');
  const pathOpts = { basePath: opts.basePath, trailingSlash: opts.trailingSlash };
  // Domain-based i18n gives each locale its own origin (item.origin);
  // everything else shares the single --base-url origin.
  const url = (item) => (item.origin || base) + applyPathOptions(item.path, pathOpts);
  const lines = [];
  lines.push('<?xml version="1.0" encoding="UTF-8"?>');
  lines.push('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"');
  lines.push('        xmlns:xhtml="http://www.w3.org/1999/xhtml">');

  for (const entry of entries) {
    lines.push('  <url>');
    lines.push(`    <loc>${escapeXml(url(entry))}</loc>`);
    if (opts.lastmod) {
      const lastmod = fileLastmod(entry.filePath);
      if (lastmod) lines.push(`    <lastmod>${lastmod}</lastmod>`);
    }
    if (opts.changefreq) {
      lines.push(`    <changefreq>${opts.changefreq}</changefreq>`);
    }
    if (opts.priority) {
      lines.push(`    <priority>${computePriority(entry.depth).toFixed(1)}</priority>`);
    }
    if (entry.alternates) {
      for (const alt of entry.alternates) {
        lines.push(
          `    <xhtml:link rel="alternate" hreflang="${escapeXml(alt.locale)}" href="${escapeXml(url(alt))}"/>`
        );
      }
      // x-default points at the default locale entry
      lines.push(`    <xhtml:link rel="alternate" hreflang="x-default" href="${escapeXml(url(entry.alternates[0]))}"/>`);
    }
    lines.push('  </url>');
  }

  lines.push('</urlset>');
  return lines.join('\n') + '\n';
}

function chunkArray(arr, size) {
  const chunks = [];
  for (let i = 0; i < arr.length; i += size) chunks.push(arr.slice(i, i + size));
  return chunks;
}

// sitemaps.org caps each file at 50MB uncompressed, independent of the
// 50,000-URL cap --chunk-size already enforces (a file can stay under the
// URL count and still blow past the byte limit if URLs/alternates are long).
const SITEMAP_MAX_BYTES = 52428800;

function warnIfOversized(label, xml) {
  const bytes = Buffer.byteLength(xml, 'utf8');
  if (bytes > SITEMAP_MAX_BYTES) {
    const mb = (bytes / 1024 / 1024).toFixed(1);
    console.error(`Warning: ${label} is ${mb}MB, over the sitemaps.org 50MB-per-file limit — lower --chunk-size`);
  }
}

function buildSitemapIndexXml(fileUrls) {
  const lines = [];
  lines.push('<?xml version="1.0" encoding="UTF-8"?>');
  lines.push('<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');
  for (const url of fileUrls) {
    lines.push('  <sitemap>');
    lines.push(`    <loc>${escapeXml(url)}</loc>`);
    lines.push('  </sitemap>');
  }
  lines.push('</sitemapindex>');
  return lines.join('\n') + '\n';
}

// Writes/updates a "Sitemap: <url>" line in robots.txt, replacing any
// existing sitemap line pointing at the same output rather than duplicating.
function upsertRobotsTxt(robotsPath, sitemapUrl) {
  let content = '';
  try {
    content = fs.readFileSync(robotsPath, 'utf8');
  } catch {
    content = 'User-agent: *\nAllow: /\n';
  }
  const lines = content.split('\n').filter((l) => !/^Sitemap:/i.test(l.trim()));
  while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();
  lines.push('', `Sitemap: ${sitemapUrl}`);
  fs.mkdirSync(path.dirname(robotsPath), { recursive: true });
  fs.writeFileSync(robotsPath, lines.join('\n').replace(/^\n+/, '') + '\n', 'utf8');
}

// ---------- Dynamic route expansion ----------

function loadParams(file) {
  const p = path.resolve(file);
  if (!fs.existsSync(p)) {
    console.error(`Error: params file not found: ${p}`);
    process.exit(1);
  }
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch (e) {
    console.error(`Error: invalid JSON in params file "${p}": ${e.message}`);
    process.exit(1);
  }
}

function segmentName(seg) {
  let s = seg;
  while (s.startsWith('[') && s.endsWith(']')) s = s.slice(1, -1);
  if (s.startsWith('...')) s = s.slice(3);
  return s;
}

// contentSegments excludes any leading [locale] shell segment — templates are
// keyed on the route's content path only, regardless of i18n strategy.
function routeTemplate(contentSegments) {
  return '/' + contentSegments.join('/');
}

function substituteSegments(segments, paramSet) {
  const dynamicCount = segments.filter((s) => s.startsWith('[')).length;
  return segments.map((seg) => {
    if (!seg.startsWith('[')) return seg;
    const name = segmentName(seg);
    let value;
    if (typeof paramSet === 'string' || Array.isArray(paramSet)) {
      if (dynamicCount !== 1) {
        throw new Error(`expected an object keyed by segment name (route has ${dynamicCount} dynamic segments)`);
      }
      value = paramSet;
    } else {
      value = paramSet[name];
    }
    if (value === undefined || value === null) {
      throw new Error(`missing value for segment "${name}"`);
    }
    if (Array.isArray(value)) value = value.join('/');
    return String(value).replace(/^\/+|\/+$/g, '');
  });
}

// Expands routes with dynamic segments (other than a [locale] shell) using a
// params map of { "/template/[with]/[segments]": [...values] }. Routes with
// no matching template entry are dropped and counted as skipped.
function expandDynamicRoutes(routes, i18n, params) {
  const expanded = [];
  let skipped = 0;

  for (const route of routes) {
    const isLocaleShell = i18n && route.segments[0] === '[locale]';
    const contentSegments = isLocaleShell ? route.segments.slice(1) : route.segments;
    const isDynamic = contentSegments.some((s) => s.startsWith('['));

    if (!isDynamic) {
      expanded.push(route);
      continue;
    }

    const template = routeTemplate(contentSegments);
    const paramSets = params && params[template];
    if (!paramSets || !paramSets.length) {
      skipped++;
      continue;
    }

    for (const paramSet of paramSets) {
      try {
        // filter(Boolean) drops empty segments produced by an optional
        // catch-all ([[...slug]]) resolving to its base path (e.g. "").
        const concreteContent = substituteSegments(contentSegments, paramSet).filter(Boolean);
        const concreteSegments = isLocaleShell ? ['[locale]', ...concreteContent] : concreteContent;
        const urlPath = '/' + concreteSegments.join('/');
        expanded.push({
          path: urlPath === '/' ? '/' : urlPath,
          segments: concreteSegments,
          dynamic: false,
          filePath: route.filePath,
        });
      } catch (e) {
        console.error(`Warning: skipping a params entry for ${template}: ${e.message}`);
      }
    }
  }

  return { routes: expanded, skipped };
}

// ---------- Main ----------

function main() {
  const args = parseArgs(process.argv.slice(2));

  if (args.help) {
    printHelp();
    return;
  }

  if (args.version) {
    console.log(require('../package.json').version);
    return;
  }

  if (!args.baseUrl) {
    console.error('Error: --base-url is required (e.g. --base-url https://example.com)');
    process.exit(1);
  }

  let baseUrlObj;
  try {
    baseUrlObj = new URL(args.baseUrl);
  } catch {
    console.error(`Error: --base-url "${args.baseUrl}" is not a valid URL (e.g. --base-url https://example.com)`);
    process.exit(1);
  }
  if (baseUrlObj.protocol !== 'http:' && baseUrlObj.protocol !== 'https:') {
    console.error(`Error: --base-url must use http:// or https://, got "${baseUrlObj.protocol}"`);
    process.exit(1);
  }

  if (args.changefreq && !VALID_CHANGEFREQ.has(args.changefreq)) {
    console.error(`Error: --changefreq must be one of: ${[...VALID_CHANGEFREQ].join(', ')}`);
    process.exit(1);
  }

  if (!Number.isInteger(args.chunkSize) || args.chunkSize < 1) {
    console.error('Error: --chunk-size must be a positive integer');
    process.exit(1);
  }

  const routerDirs = findRouterRoot(args.dir);
  if (routerDirs.length === 0) {
    console.error(`Error: no "app" or "pages" directory found under ${args.dir}`);
    process.exit(1);
  }

  let routes = [];
  let skippedDynamic = 0;

  for (const { type, root } of routerDirs) {
    const found = type === 'app' ? scanAppRouter(root) : scanPagesRouter(root);
    routes = routes.concat(found);
  }

  // dedupe by path (app + pages could both exist during migration)
  const seen = new Set();
  routes = routes.filter((r) => {
    if (seen.has(r.path)) return false;
    seen.add(r.path);
    return true;
  });

  const i18n = detectLocales(args.dir);
  if (i18n) routes = routes.map(normalizeLocaleSegment);
  const nextConfig = detectNextConfigOptions(args.dir);
  const params = args.params ? loadParams(args.params) : null;

  const { routes: staticRoutes, skipped } = expandDynamicRoutes(routes, i18n, params);
  skippedDynamic = skipped;

  let entries = buildUrlEntries(staticRoutes, i18n, { defaultLocalePrefix: args.defaultLocalePrefix, baseUrl: args.baseUrl });

  const isExcluded = makeExcludeMatcher(args.exclude);
  const beforeExclude = entries.length;
  entries = entries.filter((e) => !isExcluded(e.path));
  const excludedCount = beforeExclude - entries.length;

  const xmlOpts = {
    priority: args.priority,
    lastmod: args.lastmod,
    changefreq: args.changefreq,
    basePath: nextConfig.basePath,
    trailingSlash: nextConfig.trailingSlash,
  };

  console.error(`Router(s): ${routerDirs.map((r) => r.type).join(', ')}`);
  console.error(`Route templates found: ${routes.length} (resolved to ${staticRoutes.length} URLs, ${skippedDynamic} dynamic template(s) skipped)`);
  console.error(i18n ? `Locales: ${i18n.locales.join(', ')} (from ${i18n.source})` : 'Locales: none detected (single-language sitemap)');
  if (i18n && i18n.domains && i18n.domains.length) {
    console.error(`Domain-based routing: ${i18n.domains.map((d) => `${d.domain} (${d.defaultLocale})`).join(', ')}`);
  }
  if (nextConfig.basePath || nextConfig.trailingSlash) {
    console.error(`next.config: basePath=${nextConfig.basePath || '(none)'}, trailingSlash=${nextConfig.trailingSlash}`);
  }
  if (args.exclude.length) console.error(`Excluded: ${excludedCount} URL(s) matched --exclude`);
  console.error(`URLs generated: ${entries.length}`);

  const base = args.baseUrl.replace(/\/$/, '');
  const fileUrlBase = base + (nextConfig.basePath || '');
  const outPath = path.isAbsolute(args.out) ? args.out : path.join(args.dir, args.out);
  const chunks = chunkArray(entries, args.chunkSize);
  const needsIndex = chunks.length > 1;

  if (needsIndex) {
    const outDir = path.dirname(outPath);
    const outExt = path.extname(outPath) || '.xml';
    const outBase = path.basename(outPath, outExt);
    const chunkFiles = chunks.map((_, i) => `${outBase}-${i + 1}${outExt}`);
    console.error(`Chunking: ${entries.length} URLs > ${args.chunkSize}/file, writing ${chunks.length} files + a sitemap index`);

    const chunkXmls = chunks.map((chunk, i) => {
      const xml = buildSitemapXml(chunk, args.baseUrl, xmlOpts);
      warnIfOversized(chunkFiles[i], xml);
      return xml;
    });

    if (args.dryRun) {
      chunkXmls.forEach((xml, i) => {
        console.log(`<!-- ${chunkFiles[i]} -->`);
        console.log(xml);
      });
      console.log(`<!-- ${path.basename(outPath)} (index) -->`);
      console.log(buildSitemapIndexXml(chunkFiles.map((f) => `${fileUrlBase}/${f}`)));
    } else {
      fs.mkdirSync(outDir, { recursive: true });
      chunkXmls.forEach((xml, i) => {
        fs.writeFileSync(path.join(outDir, chunkFiles[i]), xml, 'utf8');
      });
      fs.writeFileSync(outPath, buildSitemapIndexXml(chunkFiles.map((f) => `${fileUrlBase}/${f}`)), 'utf8');
      console.error(`Written ${chunks.length} sitemap file(s) + index to ${outPath}`);
    }
  } else {
    const xml = buildSitemapXml(entries, args.baseUrl, xmlOpts);
    warnIfOversized(path.basename(outPath), xml);
    if (args.dryRun) {
      console.log(xml);
    } else {
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, xml, 'utf8');
      console.error(`Written to ${outPath}`);
    }
  }

  if (args.robotsTxt) {
    const robotsPath = path.isAbsolute(args.robotsTxt) ? args.robotsTxt : path.join(args.dir, args.robotsTxt);
    const sitemapUrl = `${fileUrlBase}/${path.basename(outPath)}`;
    if (args.dryRun) {
      console.error(`(dry-run) Would upsert "Sitemap: ${sitemapUrl}" in ${robotsPath}`);
    } else {
      upsertRobotsTxt(robotsPath, sitemapUrl);
      console.error(`Updated ${robotsPath}`);
    }
  }
}

main();
