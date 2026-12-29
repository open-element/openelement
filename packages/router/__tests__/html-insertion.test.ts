import { expect, test } from 'vitest';
import { insertAfterHead } from '../src/vite/internal/ssg/html-insertion.ts';

test('insertAfterHead keeps the leading charset and viewport ahead of inserted content', () => {
  const html =
    '<!DOCTYPE html><html><head>\n  <meta charset="UTF-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1.0">\n  <title>T</title></head><body></body></html>';
  expect(insertAfterHead(html, '<link rel="stylesheet" href="/v.css" />')).toBe(
    '<!DOCTYPE html><html><head>\n  <meta charset="UTF-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1.0">\n  <link rel="stylesheet" href="/v.css" />\n  <title>T</title></head><body></body></html>',
  );
});

test('insertAfterHead inserts after a leading charset when no viewport follows', () => {
  const html = '<html><head><meta charset="utf-8"><title>T</title></head><body></body></html>';
  expect(insertAfterHead(html, '<meta name="x" content="y">')).toBe(
    '<html><head><meta charset="utf-8">\n  <meta name="x" content="y"><title>T</title></head><body></body></html>',
  );
});

test('insertAfterHead keeps the legacy post-head position without a leading charset', () => {
  const html = '<html><head data-note="x > y"><title>T</title></head><body></body></html>';
  expect(insertAfterHead(html, '<meta name="x" content="y">')).toBe(
    '<html><head data-note="x > y">\n  <meta name="x" content="y"><title>T</title></head><body></body></html>',
  );
});

test('insertAfterHead only treats a directly following viewport as the same metadata run', () => {
  const html =
    '<html><head><meta charset="utf-8"><meta name="color-scheme" content="dark"><meta name="viewport" content="width=device-width"></head><body></body></html>';
  expect(insertAfterHead(html, '<link rel="stylesheet" href="/v.css" />')).toBe(
    '<html><head><meta charset="utf-8">\n  <link rel="stylesheet" href="/v.css" /><meta name="color-scheme" content="dark"><meta name="viewport" content="width=device-width"></head><body></body></html>',
  );
});
