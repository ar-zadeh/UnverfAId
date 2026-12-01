// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { mountShell, SHELL_ROOT_PARTS } from '../../src/client/shell.js';
import { CONFIG_LIMITS } from '../../src/shared/protocol.js';

// import.meta.url is an http URL under happy-dom, so resolve from the Node-provided directory.
const INDEX_HTML_PATH = path.join(import.meta.dirname, '..', '..', 'src', 'client', 'index.html');

const EXPECTED_TITLE = 'unverifAId';
const EXPECTED_VIEWPORT = 'width=device-width, initial-scale=1';
const ROOT_ID = 'app';

// Attributes that make the browser request a resource.
const RESOURCE_ATTRIBUTES = ['src', 'href', 'data', 'poster', 'srcset'] as const;
const STYLESHEET_PATTERN = /(^|\/)styles\.css$/;
const ICON_HREF = './assets/logo-icon.png';
const MAIN_MODULE_PATTERN = /(^|\/)main\.ts$/;

// The game typography (Cinzel and Pirata One, plus the Crimson and Phosphor faces of build/13 section 5.1)
// comes from Google Fonts: two preconnect hints and one stylesheet. They are the only external references
// the shell may make.
const FONTS_HOST = 'https://fonts.googleapis.com';
const FONTS_STATIC_HOST = 'https://fonts.gstatic.com';
const FONTS_STYLESHEET_HREF =
  'https://fonts.googleapis.com/css2?family=Cinzel:wght@400;500;600;700&family=Inter:wght@400;500;600;700;800&family=Montserrat:wght@600;700;800&family=Pirata+One&family=Share+Tech+Mono&family=VT323&display=swap';
const FONT_HREFS = [FONTS_HOST, FONTS_STATIC_HOST, FONTS_STYLESHEET_HREF];

/**
 * Returns one message per way the document breaks FND-SHELL-01 and FND-SHELL-05 or FND-ASSET-05.
 * An empty array means the document passes.
 */
function shellProblems(html: string): string[] {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const problems: string[] = [];

  if (doc.documentElement.getAttribute('lang') !== 'en') {
    problems.push('root element lang is not "en"');
  }

  const viewports = doc.querySelectorAll('meta[name="viewport"]');
  if (viewports.length !== 1 || viewports[0]?.getAttribute('content') !== EXPECTED_VIEWPORT) {
    problems.push('expected exactly one viewport meta with the exact content');
  }

  const titles = doc.querySelectorAll('title');
  if (titles.length !== 1 || titles[0]?.textContent !== EXPECTED_TITLE) {
    problems.push('expected exactly one title with the exact text');
  }

  const stylesheets = Array.from(doc.querySelectorAll('link[rel="stylesheet"]'));
  const localStylesheets = stylesheets.filter((link) => link.getAttribute('href') !== FONTS_STYLESHEET_HREF);
  const stylesheetHref = localStylesheets[0]?.getAttribute('href') ?? '';
  if (localStylesheets.length !== 1 || !STYLESHEET_PATTERN.test(stylesheetHref)) {
    problems.push('expected exactly one stylesheet link to styles.css');
  }
  if (stylesheets.length - localStylesheets.length !== 1) {
    problems.push('expected exactly one Google Fonts stylesheet for the game typography');
  }

  const modules = doc.querySelectorAll('script[type="module"]');
  const moduleSrc = modules[0]?.getAttribute('src') ?? '';
  if (modules.length !== 1 || !MAIN_MODULE_PATTERN.test(moduleSrc)) {
    problems.push('expected exactly one module script that references main.ts');
  }

  if (doc.querySelectorAll('#' + ROOT_ID).length !== 1) {
    problems.push('expected exactly one #app element');
  }

  // 06-scene-and-audio: the one supplied favicon (logo-icon.png, the square unverifAId stamp) is the only other link.
  const icons = doc.querySelectorAll('link[rel~="icon"]');
  if (icons.length !== 1 || icons[0]?.getAttribute('href') !== ICON_HREF) {
    problems.push('expected exactly one favicon link to the supplied logo-icon.png');
  }

  const preconnects = Array.from(doc.querySelectorAll('link[rel="preconnect"]')).map((link) => link.getAttribute('href'));
  if (preconnects.length !== 2 || !preconnects.includes(FONTS_HOST) || !preconnects.includes(FONTS_STATIC_HOST)) {
    problems.push('expected preconnect hints for exactly the two Google Fonts hosts');
  }

  if (doc.querySelectorAll('link').length !== 5) {
    problems.push(
      'expected exactly five link elements: the favicon, the two font hints, the font stylesheet and styles.css',
    );
  }

  if (doc.querySelectorAll('script').length !== 1) {
    problems.push('expected exactly one script element');
  }

  if (doc.querySelectorAll('[style]').length !== 0) {
    problems.push('inline style attribute present');
  }

  const resourceValues = Array.from(doc.querySelectorAll('*')).flatMap((element) =>
    RESOURCE_ATTRIBUTES.filter((name) => element.hasAttribute(name)).map(
      (name) => `${name}=${element.getAttribute(name) ?? ''}`,
    ),
  );
  const allowedResources = [
    `href=${stylesheetHref}`,
    `src=${moduleSrc}`,
    `href=${ICON_HREF}`,
    ...FONT_HREFS.map((href) => `href=${href}`),
  ];
  for (const value of resourceValues) {
    if (!allowedResources.includes(value)) {
      problems.push(`unexpected resource reference: ${value}`);
    }
  }

  return problems;
}

/** Builds a variant of the valid document. Fails if the search text is missing, so the contrast is never vacuous. */
function variantOf(valid: string, search: string, replacement: string): string {
  if (!valid.includes(search)) {
    throw new Error(`fixture search text not found: ${search}`);
  }
  return valid.replace(search, replacement);
}

const VALID_SHELL_HTML = readFileSync(INDEX_HTML_PATH, 'utf8');

function mountFixture(bodyHtml: string): Document {
  const doc = document.implementation.createHTMLDocument('');
  doc.body.innerHTML = bodyHtml;
  return doc;
}

describe('index.html shell document', () => {
  it('FND-SHELL-01: the shell document passes every structural check', () => {
    expect(shellProblems(VALID_SHELL_HTML)).toEqual([]);
  });

  it('FND-SHELL-01: the root element declares lang="en"', () => {
    const doc = new DOMParser().parseFromString(VALID_SHELL_HTML, 'text/html');
    expect(doc.documentElement.getAttribute('lang')).toBe('en');
  });

  it('FND-SHELL-01: exactly one viewport meta tag carries the exact content', () => {
    const doc = new DOMParser().parseFromString(VALID_SHELL_HTML, 'text/html');
    const viewports = doc.querySelectorAll('meta[name="viewport"]');
    expect(viewports).toHaveLength(1);
    expect(viewports[0]?.getAttribute('content')).toBe(EXPECTED_VIEWPORT);
  });

  it('FND-SHELL-01: the title text is exactly the product name', () => {
    const doc = new DOMParser().parseFromString(VALID_SHELL_HTML, 'text/html');
    const titles = doc.querySelectorAll('title');
    expect(titles).toHaveLength(1);
    expect(titles[0]?.textContent).toBe(EXPECTED_TITLE);
  });

  it('FND-SHELL-01: exactly one stylesheet link points at styles.css, next to the one Google Fonts stylesheet', () => {
    const doc = new DOMParser().parseFromString(VALID_SHELL_HTML, 'text/html');
    const hrefs = Array.from(doc.querySelectorAll('link[rel="stylesheet"]')).map((link) => link.getAttribute('href') ?? '');
    expect(hrefs).toHaveLength(2);
    expect(hrefs.filter((href) => STYLESHEET_PATTERN.test(href))).toHaveLength(1);
    expect(hrefs.filter((href) => href === FONTS_STYLESHEET_HREF)).toHaveLength(1);
  });

  it('FND-SHELL-01: exactly one module script references main.ts', () => {
    const doc = new DOMParser().parseFromString(VALID_SHELL_HTML, 'text/html');
    const modules = doc.querySelectorAll('script[type="module"]');
    expect(modules).toHaveLength(1);
    expect(modules[0]?.getAttribute('src')).toMatch(MAIN_MODULE_PATTERN);
  });

  it('FND-SHELL-01: exactly one #app element serves as the Shell_Root', () => {
    const doc = new DOMParser().parseFromString(VALID_SHELL_HTML, 'text/html');
    expect(doc.querySelectorAll('#' + ROOT_ID)).toHaveLength(1);
  });

  it('FND-SHELL-05: the document requests only styles.css, main.ts, the supplied favicon, and the Google Fonts typography', () => {
    const doc = new DOMParser().parseFromString(VALID_SHELL_HTML, 'text/html');
    const resources = Array.from(doc.querySelectorAll('*')).flatMap((element) =>
      RESOURCE_ATTRIBUTES.filter((name) => element.hasAttribute(name)).map(
        (name) => element.getAttribute(name) ?? '',
      ),
    );
    expect(resources).toHaveLength(3 + FONT_HREFS.length);
    expect(resources).toContain(ICON_HREF);
    for (const href of FONT_HREFS) {
      expect(resources).toContain(href);
    }
    expect(resources.some((value) => STYLESHEET_PATTERN.test(value))).toBe(true);
    expect(resources.some((value) => MAIN_MODULE_PATTERN.test(value))).toBe(true);
  });

  it('FND-ASSET-05: the only restored asset the document names is the supplied favicon', () => {
    const doc = new DOMParser().parseFromString(VALID_SHELL_HTML, 'text/html');
    expect(doc.querySelectorAll('link[rel~="icon"]')).toHaveLength(1);
    const references = Array.from(doc.querySelectorAll('*')).flatMap((element) =>
      RESOURCE_ATTRIBUTES.map((name) => element.getAttribute(name) ?? '').filter(Boolean),
    );
    for (const reference of references.filter((r) => r !== ICON_HREF)) {
      expect(reference).not.toMatch(/assets\/|public\/|\.svg$|\.png$|\.mp3$/);
    }
  });

  describe('contrast: the checker rejects documents that break a requirement', () => {
    const contrastCases: Array<{ name: string; html: string }> = [
      {
        name: 'FND-SHELL-01: missing lang on the root element',
        html: variantOf(VALID_SHELL_HTML, '<html lang="en">', '<html>'),
      },
      {
        name: 'FND-SHELL-01: a second viewport meta tag',
        html: variantOf(
          VALID_SHELL_HTML,
          `<title>${EXPECTED_TITLE}</title>`,
          `<title>${EXPECTED_TITLE}</title>\n    <meta name="viewport" content="${EXPECTED_VIEWPORT}">`,
        ),
      },
      {
        name: 'FND-SHELL-01: a wrong title text',
        html: variantOf(VALID_SHELL_HTML, `<title>${EXPECTED_TITLE}</title>`, '<title>unverifaid</title>'),
      },
      {
        name: 'FND-SHELL-01: the #app root is renamed',
        html: variantOf(VALID_SHELL_HTML, '<div id="app"></div>', '<div id="shell"></div>'),
      },
      {
        name: 'FND-SHELL-01: the module script loses type="module"',
        html: variantOf(VALID_SHELL_HTML, '<script type="module" src="./main.ts">', '<script src="./main.ts">'),
      },
      {
        name: 'FND-SHELL-05: an extra module script is added',
        html: variantOf(
          VALID_SHELL_HTML,
          '<script type="module" src="./main.ts"></script>',
          '<script type="module" src="./main.ts"></script>\n    <script type="module" src="./other.ts"></script>',
        ),
      },
      {
        name: 'FND-ASSET-05: a second favicon link is added',
        html: variantOf(
          VALID_SHELL_HTML,
          '<link rel="stylesheet" href="./styles.css">',
          '<link rel="stylesheet" href="./styles.css">\n    <link rel="icon" href="./other.svg">',
        ),
      },
      {
        name: 'FND-SHELL-05: a stylesheet from any other host is rejected',
        html: variantOf(
          VALID_SHELL_HTML,
          '<link rel="stylesheet" href="./styles.css">',
          '<link rel="stylesheet" href="./styles.css">\n    <link rel="stylesheet" href="https://example.com/other.css">',
        ),
      },
      {
        name: 'FND-SHELL-05: the Google Fonts stylesheet asking for another family is rejected',
        html: variantOf(VALID_SHELL_HTML, 'family=Pirata+One', 'family=Other+Font'),
      },
      {
        name: 'FND-SHELL-05: a missing Google Fonts preconnect hint is rejected',
        html: variantOf(VALID_SHELL_HTML, '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>', ''),
      },
      {
        name: 'FND-ASSET-05: the favicon points somewhere else',
        html: variantOf(VALID_SHELL_HTML, 'href="./assets/logo-icon.png"', 'href="./elsewhere.png"'),
      },
      {
        name: 'FND-ASSET-05: an inline style loads a restored background image',
        html: variantOf(
          VALID_SHELL_HTML,
          '<div id="app"></div>',
          '<div id="app" style="background-image: url(menu-room.png)"></div>',
        ),
      },
      {
        name: 'FND-SHELL-05: an image element requests a restored asset',
        html: variantOf(
          VALID_SHELL_HTML,
          '<div id="app"></div>',
          '<div id="app"><img src="./assets/menu-room.png" alt=""></div>',
        ),
      },
    ];

    for (const { name, html } of contrastCases) {
      it(name, () => {
        expect(shellProblems(html).length).toBeGreaterThan(0);
      });
    }
  });
});

describe('mountShell', () => {
  it('FND-SHELL-03: a document without #app throws an error naming the root id', () => {
    const doc = mountFixture('<main id="shell"><p>existing</p></main>');
    expect(() => mountShell(doc)).toThrow(ROOT_ID);
  });

  it('FND-SHELL-03: a document without #app gains no elements and keeps its body unchanged', () => {
    const doc = mountFixture('<main id="shell"><p>existing</p></main>');
    const elementCountBefore = doc.getElementsByTagName('*').length;
    const bodyBefore = doc.body.innerHTML;

    expect(() => mountShell(doc)).toThrow();

    expect(doc.getElementsByTagName('*').length).toBe(elementCountBefore);
    expect(doc.body.innerHTML).toBe(bodyBefore);
  });

  it('FND-SHELL-02: an empty root receives the screens, starts hidden and inert, and gets the gate before it', () => {
    const doc = mountFixture('<div id="app"></div>');
    const root = mountShell(doc);

    expect(Array.from(root.children).map((child) => child.id)).toEqual([...SHELL_ROOT_PARTS]);
    expect(root.hidden).toBe(true);
    expect(root.hasAttribute('inert')).toBe(true);
    expect(doc.getElementById('access-gate')?.compareDocumentPosition(root)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(doc.getElementById('access-title')?.textContent).toBe('Checking your access…');
    // The main-menu title is the stamp logo; its accessible name is the product name, exact case.
    const logo = doc.querySelector<HTMLImageElement>('#landing h1 img.room-logo');
    expect(logo?.getAttribute('alt')).toBe('unverifAId');
    expect(logo?.getAttribute('src')).toMatch(/logo\.png(?:[?#].*)?$/);
    expect(doc.querySelector('#access-gate .eyebrow')?.textContent).toBe('unverifAId');
    expect(doc.querySelector<HTMLImageElement>('#topbar img.hud-mark')?.getAttribute('alt')).toBe('unverifAId');
  });

  it('FND-SHELL-02: existing element and text children are replaced by the screens', () => {
    const doc = mountFixture('<div id="app"><p>old</p>stale text</div>');
    const root = mountShell(doc);

    expect(root.querySelector('p')?.textContent).not.toBe('old');
    expect(root.textContent).not.toContain('stale text');
    expect(Array.from(root.childNodes).every((node) => node.nodeType === Node.ELEMENT_NODE)).toBe(true);
    expect(Array.from(root.children).map((child) => child.id)).toEqual([...SHELL_ROOT_PARTS]);
  });

  it('FND-SHELL-02: number inputs take their min and max from CONFIG_LIMITS', () => {
    const doc = mountFixture('<div id="app"></div>');
    mountShell(doc);
    const inputs = Array.from(doc.querySelectorAll<HTMLInputElement>('#config input[type="number"]'));
    expect(inputs.length).toBeGreaterThan(5);
    for (const input of inputs) {
      const limits = CONFIG_LIMITS[input.name as keyof typeof CONFIG_LIMITS] as { min: number; max: number };
      expect([input.name, input.min, input.max]).toEqual([input.name, String(limits.min), String(limits.max)]);
    }
  });

  it('FND-SHELL-02: returns the Shell_Root element itself', () => {
    const doc = mountFixture('<div id="app"></div>');
    const root = doc.getElementById(ROOT_ID);
    expect(mountShell(doc)).toBe(root);
  });

  it('FND-SHELL-02: sibling nodes outside the Shell_Root are left unchanged', () => {
    const doc = mountFixture('<div id="app"><p>old</p></div><aside id="side">keep <b>me</b></aside>');
    const sideBefore = doc.getElementById('side');
    const sideHtmlBefore = sideBefore?.outerHTML;

    mountShell(doc);

    expect(doc.getElementById('side')).toBe(sideBefore);
    expect(doc.getElementById('side')?.outerHTML).toBe(sideHtmlBefore);
  });
});
