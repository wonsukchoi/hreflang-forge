#!/usr/bin/env node
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const CLI = path.join(__dirname, '..', 'bin', 'hreflang-forge.js');
const FIXTURES = path.join(__dirname, 'fixtures');

let pass = 0;
let fail = 0;

function test(name, fn) {
  try {
    fn();
    pass++;
    console.log(`ok - ${name}`);
  } catch (e) {
    fail++;
    console.error(`not ok - ${name}`);
    console.error(`  ${e.message}`);
  }
}

function run(args) {
  const result = spawnSync('node', [CLI, ...args], { encoding: 'utf8' });
  return { stdout: result.stdout, stderr: result.stderr, status: result.status };
}

function locCount(xml, needle) {
  const re = new RegExp(`<loc>${escapeRe(needle)}</loc>`);
  return re.test(xml);
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// ---------- App Router + [locale] segment ----------

test('app router: locale-prefixed URLs generated for static routes', () => {
  const { stdout } = run(['--dir', path.join(FIXTURES, 'app-locale'), '--base-url', 'https://example.com', '--dry-run']);
  for (const p of ['https://example.com/en', 'https://example.com/ko', 'https://example.com/ja',
                    'https://example.com/en/about', 'https://example.com/ko/about', 'https://example.com/ja/about']) {
    assert.ok(locCount(stdout, p), `expected ${p} in output`);
  }
});

test('app router: dynamic [slug] route skipped without --params', () => {
  const { stdout, stderr } = run(['--dir', path.join(FIXTURES, 'app-locale'), '--base-url', 'https://example.com', '--dry-run']);
  assert.ok(!stdout.includes('/blog/'), 'blog route should not appear without params');
  assert.ok(/1 dynamic template\(s\) skipped/.test(stderr), 'stderr should report 1 skipped template');
});

test('app router: hreflang alternates + x-default present', () => {
  const { stdout } = run(['--dir', path.join(FIXTURES, 'app-locale'), '--base-url', 'https://example.com', '--dry-run']);
  assert.ok(stdout.includes('hreflang="ko" href="https://example.com/ko/about"'));
  assert.ok(stdout.includes('hreflang="x-default" href="https://example.com/en/about"'));
});

test('app router: --params expands [locale]/blog/[slug] per locale', () => {
  const { stdout, stderr } = run([
    '--dir', path.join(FIXTURES, 'app-locale'),
    '--base-url', 'https://example.com',
    '--dry-run',
    '--params', path.join(FIXTURES, 'app-locale', 'params.json'),
  ]);
  assert.ok(/0 dynamic template\(s\) skipped/.test(stderr));
  for (const locale of ['en', 'ko', 'ja']) {
    for (const slug of ['hello-world', 'second-post']) {
      const url = `https://example.com/${locale}/blog/${slug}`;
      assert.ok(locCount(stdout, url), `expected ${url} in output`);
    }
  }
});

test('app router: priority reflects route depth', () => {
  const { stdout } = run(['--dir', path.join(FIXTURES, 'app-locale'), '--base-url', 'https://example.com', '--dry-run']);
  const homeBlock = stdout.split('<url>').find((b) => b.includes('<loc>https://example.com/en</loc>'));
  const aboutBlock = stdout.split('<url>').find((b) => b.includes('<loc>https://example.com/en/about</loc>'));
  assert.ok(homeBlock.includes('<priority>1.0</priority>'), 'home should be priority 1.0');
  assert.ok(aboutBlock.includes('<priority>0.9</priority>'), 'about should be priority 0.9');
});

// ---------- App Router + other names for the locale segment ----------

// Copies the app-locale fixture with its [locale] folder renamed.
function withLocaleFolder(name, fn) {
  const src = path.join(FIXTURES, 'app-locale');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hreflang-forge-'));
  try {
    for (const rel of ['page.tsx', 'about/page.tsx', 'blog/[slug]/page.tsx']) {
      const dest = path.join(dir, 'app', name, rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(path.join(src, 'app', '[locale]', rel), dest);
    }
    fs.copyFileSync(path.join(src, 'i18n.ts'), path.join(dir, 'i18n.ts'));
    fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

for (const name of ['[lang]', '[language]', '[lng]']) {
  test(`app router: ${name} gives the same sitemap as [locale]`, () => {
    withLocaleFolder(name, (dir) => {
      const common = ['--base-url', 'https://example.com', '--dry-run', '--params', path.join(FIXTURES, 'app-locale', 'params.json')];
      const expected = run(['--dir', path.join(FIXTURES, 'app-locale'), ...common]);
      const actual = run(['--dir', dir, ...common]);
      assert.ok(locCount(actual.stdout, 'https://example.com/ko/blog/hello-world'));
      assert.strictEqual(actual.stdout, expected.stdout);
    });
  });
}

test('app router: [lang] stays an ordinary dynamic segment when no locales are detected', () => {
  withLocaleFolder('[lang]', (dir) => {
    fs.unlinkSync(path.join(dir, 'i18n.ts'));
    const { stdout, stderr } = run(['--dir', dir, '--base-url', 'https://example.com', '--dry-run']);
    assert.ok(!stdout.includes('<loc>'), 'no URL should be generated');
    assert.ok(/3 dynamic template\(s\) skipped/.test(stderr));
  });
});

test('app router: a leading segment that is not a locale name stays dynamic', () => {
  withLocaleFolder('[tenant]', (dir) => {
    const { stdout } = run(['--dir', dir, '--base-url', 'https://example.com', '--dry-run']);
    assert.ok(!stdout.includes('<loc>'), 'no URL should be generated');
  });
});

// ---------- Pages Router + legacy next.config i18n ----------

test('pages router: default locale unprefixed, other locale prefixed', () => {
  const { stdout } = run(['--dir', path.join(FIXTURES, 'pages-i18n'), '--base-url', 'https://example.com', '--dry-run']);
  assert.ok(locCount(stdout, 'https://example.com/about'));
  assert.ok(locCount(stdout, 'https://example.com/fr/about'));
  assert.ok(locCount(stdout, 'https://example.com/'));
  assert.ok(locCount(stdout, 'https://example.com/fr'));
});

test('pages router: --default-locale-prefix prefixes every locale', () => {
  const { stdout } = run(['--dir', path.join(FIXTURES, 'pages-i18n'), '--base-url', 'https://example.com', '--dry-run', '--default-locale-prefix']);
  assert.ok(locCount(stdout, 'https://example.com/en/about'));
  assert.ok(!locCount(stdout, 'https://example.com/about'), 'unprefixed default should not appear');
});

test('pages router: dynamic [id] route skipped, reported to stderr', () => {
  const { stderr } = run(['--dir', path.join(FIXTURES, 'pages-i18n'), '--base-url', 'https://example.com', '--dry-run']);
  assert.ok(/1 dynamic template\(s\) skipped/.test(stderr));
});

test('pages router: locales detected despite a nested `domains` array in the i18n block', () => {
  const { stdout, stderr } = run(['--dir', path.join(FIXTURES, 'pages-i18n-domains'), '--base-url', 'https://example.com', '--dry-run']);
  assert.ok(/Locales: en, de/.test(stderr), 'nested domains array should not truncate i18n block parsing');
  assert.ok(locCount(stdout, 'https://example.com/'));
  assert.ok(locCount(stdout, 'https://example.de/'), 'domains config should route de to its own domain, not a /de prefix');
});

test('domain-based i18n: each locale gets its own domain, hreflang alternates cross-reference all domains', () => {
  const { stdout, stderr } = run(['--dir', path.join(FIXTURES, 'pages-i18n-domains'), '--base-url', 'https://example.com', '--dry-run']);
  assert.ok(/Domain-based routing: example\.com \(en\), example\.de \(de\)/.test(stderr));
  assert.ok(!locCount(stdout, 'https://example.com/de'), 'de should not appear as a path prefix on the en domain');
  assert.ok(stdout.includes('hreflang="de" href="https://example.de/"'));
  assert.ok(stdout.includes('hreflang="en" href="https://example.com/"'));
});

test('domain-based i18n: a locale not claimed by any restricted domain falls back to the unrestricted domain, prefixed', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hreflang-forge-domains-catchall-'));
  fs.mkdirSync(path.join(tmpDir, 'pages'), { recursive: true });
  fs.writeFileSync(path.join(tmpDir, 'pages', 'index.js'), 'export default function Home(){return null}\n');
  fs.writeFileSync(path.join(tmpDir, 'next.config.js'), `module.exports = {
    i18n: {
      locales: ['en', 'de', 'fr'],
      defaultLocale: 'en',
      domains: [
        { domain: 'example.com', defaultLocale: 'en' },
        { domain: 'example.de', defaultLocale: 'de', locales: ['de'] },
      ],
    },
  };`);

  const { stdout } = run(['--dir', tmpDir, '--base-url', 'https://example.com', '--dry-run']);
  assert.ok(locCount(stdout, 'https://example.com/fr'), 'fr is unclaimed, should fall back to prefixed path on the unrestricted domain');
  assert.ok(locCount(stdout, 'https://example.de/'));
  assert.ok(!locCount(stdout, 'https://example.de/fr'), 'fr should not appear on the restricted de-only domain');

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('app router: locales detected from a next-intl middleware.ts (no separate i18n config file)', () => {
  const { stdout, stderr } = run(['--dir', path.join(FIXTURES, 'app-middleware-i18n'), '--base-url', 'https://example.com', '--dry-run']);
  assert.ok(/Locales: en, es, pt \(from middleware\.ts\)/.test(stderr));
  assert.ok(locCount(stdout, 'https://example.com/'));
  assert.ok(locCount(stdout, 'https://example.com/es'));
  assert.ok(locCount(stdout, 'https://example.com/pt'));
});

// ---------- No i18n ----------

test('single-locale project: no hreflang, no locale prefix', () => {
  const { stdout, stderr } = run(['--dir', path.join(FIXTURES, 'single'), '--base-url', 'https://example.com', '--dry-run']);
  assert.ok(locCount(stdout, 'https://example.com/about'));
  assert.ok(!stdout.includes('hreflang'), 'no hreflang should be emitted without i18n config');
  assert.ok(/Locales: none detected/.test(stderr));
});

test('single-locale project: --lastmod adds a date, --no-priority omits priority', () => {
  const { stdout } = run(['--dir', path.join(FIXTURES, 'single'), '--base-url', 'https://example.com', '--dry-run', '--lastmod', '--no-priority']);
  assert.ok(/<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/.test(stdout));
  assert.ok(!stdout.includes('<priority>'));
});

test('single-locale project: --changefreq applied to every URL', () => {
  const { stdout } = run(['--dir', path.join(FIXTURES, 'single'), '--base-url', 'https://example.com', '--dry-run', '--changefreq', 'weekly']);
  const urlBlocks = stdout.split('<url>').slice(1);
  assert.strictEqual(urlBlocks.length, 2);
  for (const block of urlBlocks) assert.ok(block.includes('<changefreq>weekly</changefreq>'));
});

// ---------- Multi-segment / catch-all params ----------

test('multi-dynamic: object-keyed params expand [category]/[id]', () => {
  const { stdout } = run([
    '--dir', path.join(FIXTURES, 'multi-dynamic'),
    '--base-url', 'https://example.com',
    '--dry-run',
    '--params', path.join(FIXTURES, 'multi-dynamic', 'params.json'),
  ]);
  assert.ok(locCount(stdout, 'https://example.com/products/shoes/123'));
  assert.ok(locCount(stdout, 'https://example.com/products/hats/456'));
});

test('multi-dynamic: catch-all accepts string and array param forms', () => {
  const { stdout } = run([
    '--dir', path.join(FIXTURES, 'multi-dynamic'),
    '--base-url', 'https://example.com',
    '--dry-run',
    '--params', path.join(FIXTURES, 'multi-dynamic', 'params.json'),
  ]);
  assert.ok(locCount(stdout, 'https://example.com/docs/getting-started'));
  assert.ok(locCount(stdout, 'https://example.com/docs/guides/advanced/auth'));
});

test('multi-dynamic: optional catch-all resolves base path without a trailing slash', () => {
  const { stdout } = run([
    '--dir', path.join(FIXTURES, 'multi-dynamic'),
    '--base-url', 'https://example.com',
    '--dry-run',
    '--params', path.join(FIXTURES, 'multi-dynamic', 'params.json'),
  ]);
  assert.ok(locCount(stdout, 'https://example.com/shop'), 'empty param value should resolve to /shop, not /shop/');
  assert.ok(!stdout.includes('https://example.com/shop/</loc>'), 'should not produce a trailing-slash URL');
  assert.ok(locCount(stdout, 'https://example.com/shop/winter-sale'));
});

test('multi-dynamic: templates absent from params.json are skipped, not crashed', () => {
  const { status, stderr } = run(['--dir', path.join(FIXTURES, 'multi-dynamic'), '--base-url', 'https://example.com', '--dry-run']);
  assert.strictEqual(status, 0);
  assert.ok(/3 dynamic template\(s\) skipped/.test(stderr));
});

// ---------- basePath / trailingSlash ----------

test('next.config basePath + trailingSlash are applied to every URL', () => {
  const { stdout, stderr } = run(['--dir', path.join(FIXTURES, 'basepath-trailing'), '--base-url', 'https://example.com', '--dry-run']);
  assert.ok(/next\.config: basePath=\/docs, trailingSlash=true/.test(stderr));
  assert.ok(locCount(stdout, 'https://example.com/docs/'), 'home should be basePath with trailing slash, no double slash');
  assert.ok(locCount(stdout, 'https://example.com/docs/about/'));
  const urls = (stdout.match(/https?:\/\/[^\s"<]+/g) || []).map((u) => new URL(u));
  assert.ok(urls.length > 0, 'expected URLs in the sitemap output');
  assert.ok(!urls.some((u) => u.hostname === 'example.com' && u.pathname.startsWith('/about')), 'unprefixed path should not appear');
});

test('--robots-txt and sitemap index URLs are prefixed with basePath too', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hreflang-forge-basepath-'));
  fs.mkdirSync(path.join(tmpDir, 'pages'), { recursive: true });
  fs.writeFileSync(path.join(tmpDir, 'pages', 'index.js'), 'export default function Home(){return null}\n');
  fs.writeFileSync(path.join(tmpDir, 'next.config.js'), "module.exports = { basePath: '/docs' };\n");

  const { stderr } = run(['--dir', tmpDir, '--base-url', 'https://example.com', '--robots-txt']);
  assert.ok(/Written to/.test(stderr));
  const robots = fs.readFileSync(path.join(tmpDir, 'robots.txt'), 'utf8');
  assert.ok(robots.includes('Sitemap: https://example.com/docs/sitemap.xml'));

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

// ---------- Exclude ----------

test('--exclude drops matching URLs (comma-separated globs)', () => {
  const { stdout, stderr } = run(['--dir', path.join(FIXTURES, 'pages-i18n'), '--base-url', 'https://example.com', '--dry-run', '--exclude', '/about,/fr/about']);
  assert.ok(!locCount(stdout, 'https://example.com/about'));
  assert.ok(!locCount(stdout, 'https://example.com/fr/about'));
  assert.ok(locCount(stdout, 'https://example.com/'));
  assert.ok(/Excluded: 2 URL\(s\)/.test(stderr));
});

test('--exclude supports ** wildcard', () => {
  const { stdout } = run(['--dir', path.join(FIXTURES, 'pages-i18n'), '--base-url', 'https://example.com', '--dry-run', '--exclude', '/**about']);
  assert.ok(!stdout.includes('/about'));
});

// ---------- Chunking / sitemap index ----------

test('--chunk-size 1 splits into per-URL files plus a sitemap index', () => {
  const { stdout, stderr } = run(['--dir', path.join(FIXTURES, 'pages-i18n'), '--base-url', 'https://example.com', '--dry-run', '--chunk-size', '1']);
  assert.ok(/Chunking: 4 URLs > 1\/file, writing 4 files/.test(stderr));
  assert.ok(stdout.includes('<!-- sitemap-1.xml -->'));
  assert.ok(stdout.includes('<!-- sitemap-4.xml -->'));
  assert.ok(stdout.includes('<sitemapindex'));
  assert.ok(stdout.includes('<loc>https://example.com/sitemap-1.xml</loc>'));
});

test('under chunk-size threshold, a single sitemap.xml is produced (no index)', () => {
  const { stdout } = run(['--dir', path.join(FIXTURES, 'pages-i18n'), '--base-url', 'https://example.com', '--dry-run']);
  assert.ok(!stdout.includes('<sitemapindex'));
  assert.ok(stdout.includes('<urlset'));
});

test('errors on invalid --chunk-size', () => {
  const { status, stderr } = run(['--dir', path.join(FIXTURES, 'single'), '--base-url', 'https://example.com', '--dry-run', '--chunk-size', '0']);
  assert.notStrictEqual(status, 0);
  assert.ok(/--chunk-size must be a positive integer/.test(stderr));
});

// ---------- robots.txt ----------

test('--robots-txt writes a Sitemap line and is idempotent on re-run', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hreflang-forge-robots-'));
  fs.mkdirSync(path.join(tmpDir, 'pages'), { recursive: true });
  fs.writeFileSync(path.join(tmpDir, 'pages', 'index.js'), 'export default function Home(){return null}\n');

  run(['--dir', tmpDir, '--base-url', 'https://example.com', '--robots-txt']);
  const first = fs.readFileSync(path.join(tmpDir, 'robots.txt'), 'utf8');
  assert.ok(first.includes('Sitemap: https://example.com/sitemap.xml'));

  run(['--dir', tmpDir, '--base-url', 'https://example.com', '--robots-txt']);
  const second = fs.readFileSync(path.join(tmpDir, 'robots.txt'), 'utf8');
  const occurrences = (second.match(/Sitemap:/g) || []).length;
  assert.strictEqual(occurrences, 1, 'robots.txt should not accumulate duplicate Sitemap lines');

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

// ---------- --version ----------

test('--version prints the installed version and exits 0, no --base-url needed', () => {
  const pkgVersion = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8')).version;
  const { status, stdout } = run(['--version']);
  assert.strictEqual(status, 0);
  assert.strictEqual(stdout.trim(), pkgVersion);
});

test('-v is a shorthand for --version', () => {
  const { status, stdout } = run(['-v']);
  assert.strictEqual(status, 0);
  assert.ok(/^\d+\.\d+\.\d+$/.test(stdout.trim()));
});

// ---------- CLI validation ----------

test('errors without --base-url', () => {
  const { status, stderr } = run(['--dir', path.join(FIXTURES, 'single'), '--dry-run']);
  assert.notStrictEqual(status, 0);
  assert.ok(/--base-url is required/.test(stderr));
});

test('errors on invalid --changefreq value', () => {
  const { status, stderr } = run(['--dir', path.join(FIXTURES, 'single'), '--base-url', 'https://example.com', '--dry-run', '--changefreq', 'bogus']);
  assert.notStrictEqual(status, 0);
  assert.ok(/--changefreq must be one of/.test(stderr));
});

test('errors on missing --params file', () => {
  const { status, stderr } = run(['--dir', path.join(FIXTURES, 'single'), '--base-url', 'https://example.com', '--dry-run', '--params', 'does-not-exist.json']);
  assert.notStrictEqual(status, 0);
  assert.ok(/params file not found/.test(stderr));
});

test('errors when no app/pages directory found', () => {
  const { status, stderr } = run(['--dir', __dirname, '--base-url', 'https://example.com', '--dry-run']);
  assert.notStrictEqual(status, 0);
  assert.ok(/no "app" or "pages" directory found/.test(stderr));
});

test('errors on a malformed --base-url', () => {
  const { status, stderr } = run(['--dir', path.join(FIXTURES, 'single'), '--base-url', 'not-a-url', '--dry-run']);
  assert.notStrictEqual(status, 0);
  assert.ok(/is not a valid URL/.test(stderr));
});

test('errors on a --base-url with a non-http(s) protocol', () => {
  const { status, stderr } = run(['--dir', path.join(FIXTURES, 'single'), '--base-url', 'ftp://example.com', '--dry-run']);
  assert.notStrictEqual(status, 0);
  assert.ok(/must use http:\/\/ or https:\/\//.test(stderr));
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
