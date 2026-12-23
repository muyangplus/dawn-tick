import test from 'node:test';
import assert from 'node:assert/strict';
import { noteLinks, noteParts } from '../src/lib/note-links.ts';

test('备注链接：http(s):// 与 www. 开头的地址可点，www. 按 https 打开', () => {
  assert.deepEqual(noteParts('课件 https://example.com/a?b=1#c 见群'), [
    { kind: 'text', text: '课件 ' },
    { kind: 'link', text: 'https://example.com/a?b=1#c', href: 'https://example.com/a?b=1#c' },
    { kind: 'text', text: ' 见群' },
  ]);
  assert.deepEqual(noteParts('www.example.com/x'), [
    { kind: 'link', text: 'www.example.com/x', href: 'https://www.example.com/x' },
  ]);
  assert.deepEqual(noteLinks('http://example.com:8080/'), ['http://example.com:8080/']);
  assert.deepEqual(noteLinks('HTTPS://Example.com WWW.Example.org'), ['HTTPS://Example.com', 'https://WWW.Example.org']);
});

test('备注链接：遇到空白、中文或中文标点就结束', () => {
  for (const tail of [' 后文', '\n后文', '\t后文', '后文', '，后文', '。', '）', '；后文', '、后文', '》']) {
    assert.deepEqual(noteLinks(`见https://example.com/a${tail}`), ['https://example.com/a'], JSON.stringify(tail));
  }
});

test('备注链接：句末的英文标点不算，地址中间的保留', () => {
  for (const tail of ['.', ',', '!', '?', ';', ':', '...', ')', '"', '>', '. next']) {
    assert.deepEqual(noteLinks(`https://example.com/a${tail}`), ['https://example.com/a'], tail);
  }
  assert.deepEqual(noteLinks('https://example.com/a.b,c;d!e/'), ['https://example.com/a.b,c;d!e/']);
});

test('备注链接：邮箱、其他协议与不完整的地址不算', () => {
  for (const note of [
    '',
    '第 3 章习题',
    'teacher@example.com',
    'a@www.example.com',
    'mailto:teacher@example.com',
    'javascript:alert(1)',
    'data:text/html,hi',
    'ftp://example.com/a',
    'ftp://www.example.com/a',
    'file:///etc/hosts',
    'example.com',
    'awww.example.com',
    'https://',
    'www.',
  ]) {
    assert.deepEqual(noteLinks(note), [], note);
    assert.deepEqual(noteParts(note), note === '' ? [] : [{ kind: 'text', text: note }], note);
  }
});

test('备注链接：各段文字拼回去等于原文', () => {
  for (const note of [
    'https://a.example.com',
    '  前https://a.example.com/x。中 www.b.example.com, 后\n\n第二行 ',
    'https://a.example.com https://a.example.com',
    '联系 teacher@example.com 或 https://',
  ]) {
    assert.equal(noteParts(note).map((part) => part.text).join(''), note);
  }
});

test('备注链接：重复的地址只列一次，按出现先后', () => {
  assert.deepEqual(
    noteLinks('www.b.example.com https://a.example.com https://www.b.example.com https://a.example.com'),
    ['https://www.b.example.com', 'https://a.example.com'],
  );
});

test('备注链接：成对的括号属于地址，多出来的右括号不算；紧挨着的两个地址分开', () => {
  assert.deepEqual(noteLinks('https://zh.wikipedia.org/wiki/Foo_(bar)'), ['https://zh.wikipedia.org/wiki/Foo_(bar)']);
  assert.deepEqual(noteLinks('(见 https://a.com/x) https://a.com/?q=[1]&x=2'), ['https://a.com/x', 'https://a.com/?q=[1]&x=2']);
  assert.deepEqual(noteLinks('https://a.com,https://b.com'), ['https://a.com', 'https://b.com']);
  assert.deepEqual(noteLinks('mailto:www.a.com view-source:https://a.com'), []);
});
