'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

/**
 * Guard for the rule "text reaches the page through textContent, never as markup".
 *
 * Every `innerHTML` assignment in the app's own scripts must be a plain string literal, or markup whose only
 * computed parts are on the allow-list below (fixed icons, numbers, the board pictures made of numbers).
 * `outerHTML`, `insertAdjacentHTML`, `document.write` and `innerHTML +=` are not used at all.
 * A GitHub token can be kept in the browser, so an injection bug would matter; this keeps one from creeping in.
 * To add markup with a computed part, put the text in with `textContent` afterwards (see fileManager.js), or, if
 * the part is markup the app builds from numbers or constants only, add it to the allow-list with a reason.
 *
 * `app/vendor/` is checked in web-kit, where those modules live.
 */
const ROOT = path.resolve(__dirname, '..');

/** Computed parts allowed in markup, per file: `${...}` expressions, or a whole right-hand side that is not a literal. */
const ALLOWED = {
    // The board pictures: SVG built from numbers (toFixed) and fixed class names.
    'app/js/boardPicker.js': ['markupFor(current.value, choice)', 'markupFor(shape.value, choice)'],
    // A number constant in the name dialog's maxlength.
    'app/js/fileManager.js': ['ProjectLibrary.MAX_NAME_LENGTH'],
    // Fixed SVG icons, and a fixed label.
    'app/js/themeEditor.js': ["ICON_PLUS + (tiles ? 'Add terrain' : 'Add item')", 'ICON_IMAGE', 'ICON_CLOSE']
};

function scripts() {
    const out = ['landing.js'];
    const walk = (dir) => {
        for (const entry of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
            const rel = `${dir}/${entry.name}`;
            if (entry.isDirectory()) { if (rel !== 'app/vendor') walk(rel); }
            else if (/\.(m?js)$/.test(entry.name)) out.push(rel);
        }
    };
    walk('app');
    return out;
}

/** The `${...}` expressions of a template literal body (no nested templates are used in these). */
function interpolations(body) {
    const found = [];
    let i = body.indexOf('${');
    while (i !== -1) {
        let depth = 1;
        let j = i + 2;
        while (j < body.length && depth) {
            if (body[j] === '{') depth++;
            else if (body[j] === '}') depth--;
            j++;
        }
        found.push(body.slice(i + 2, j - 1).trim());
        i = body.indexOf('${', j);
    }
    return found;
}

/** Every computed part of every innerHTML assignment in a source, with its line. */
function computedParts(source) {
    const parts = [];
    const upTo = (from, char) => { const end = source.indexOf(char, from); return source.slice(from, end === -1 ? source.length : end).trim(); };
    const assign = /\.innerHTML\s*(\+?=)\s*/g;
    let m;
    while ((m = assign.exec(source))) {
        const line = source.slice(0, m.index).split('\n').length;
        if (m[1] === '+=') { parts.push({ line, expr: 'innerHTML +=' }); continue; }
        const start = assign.lastIndex;
        const first = source[start];
        if (first === '`') {
            const end = source.indexOf('`', start + 1);
            interpolations(source.slice(start + 1, end)).forEach((expr) => parts.push({ line, expr }));
        } else if (first === "'" || first === '"') {
            const literal = new RegExp(`^${first}(?:[^${first}\\\\\\n]|\\\\.)*${first}\\s*;`);
            if (!literal.test(source.slice(start))) parts.push({ line, expr: upTo(start, ';') });
        } else {
            parts.push({ line, expr: upTo(start, ';') });
        }
    }
    return parts;
}

test('the guard sees a computed part in markup', () => {
    assert.deepEqual(computedParts('a.innerHTML = `<b>${name}</b>`;').map((p) => p.expr), ['name']);
    assert.deepEqual(computedParts("a.innerHTML = '<b>' + name;").map((p) => p.expr), ["'<b>' + name"]);
    assert.deepEqual(computedParts('a.innerHTML = html;').map((p) => p.expr), ['html']);
    assert.deepEqual(computedParts('a.innerHTML += "x";').map((p) => p.expr), ['innerHTML +=']);
    assert.deepEqual(computedParts("a.innerHTML = '<svg></svg>';\nb.innerHTML = `\n  <p></p>\n`;"), []);
});

test('app scripts put text into the page as text, not as markup', () => {
    const problems = [];
    const used = new Set();
    for (const file of scripts()) {
        const source = fs.readFileSync(path.join(ROOT, file), 'utf8');
        for (const sink of ['outerHTML', 'insertAdjacentHTML', 'document.write', 'createContextualFragment']) {
            if (source.includes(sink)) problems.push(`${file}: uses ${sink}`);
        }
        for (const { line, expr } of computedParts(source)) {
            if ((ALLOWED[file] || []).includes(expr)) used.add(`${file}|${expr}`);
            else problems.push(`${file}:${line}: innerHTML with a computed part: ${expr}`);
        }
    }
    assert.deepEqual(problems, [], 'Set text with textContent instead (see the comment at the top of this test).');
    const stale = Object.entries(ALLOWED).flatMap(([file, list]) => list.filter((e) => !used.has(`${file}|${e}`)).map((e) => `${file}: ${e}`));
    assert.deepEqual(stale, [], 'An allow-list entry is no longer used: remove it.');
});
