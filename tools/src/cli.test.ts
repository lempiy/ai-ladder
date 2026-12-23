import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Bundle } from './bundle';
import { runCli } from './cli';

const REAL = resolve(import.meta.dirname, '../../content');
const LESSON = 'lessons/1/p1-l01-tokens.md';
const QUIZ = 'quizzes/p1-l01-tokens.yaml';
const LAB = 'labs/p1-lab1-local-model.yaml';
const BOSS = 'labs/p1-boss-provider-choice.yaml';
const PLACEMENT = 'placement/1.yaml';
let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'content-'));
  await cp(REAL, dir, { recursive: true });
});
afterEach(() => rm(dir, { recursive: true }));

async function run(...argv: string[]) {
  const lines: string[] = [];
  const code = await runCli(argv, (line) => lines.push(line));
  return { code, output: lines.join('\n') };
}
async function edit(file: string, from: string | RegExp, to: string) {
  const before = await readFile(join(dir, file), 'utf8');
  const after = before.replace(from, to);
  expect(after, 'the edit must change the file').not.toBe(before);
  await writeFile(join(dir, file), after);
}

test('--help succeeds; unknown and unfinished commands fail', async () => {
  expect((await run('--help')).code).toBe(0);
  expect((await run('toString')).code).toBe(2);
  expect(await run('voice')).toMatchObject({ code: 1, output: expect.stringContaining('M4') });
});

test('the real content is valid', async () => {
  const { code, output } = await run('validate', '--content', dir);
  expect(output).toContain('OK:');
  expect(code).toBe(0);
});

describe('validate rejects', () => {
  const cases: [string, string, string | RegExp, string, string][] = [
    [
      'a lesson without sources',
      LESSON,
      /sources:\n[\s\S]*?(?=analogy_hint)/,
      'sources: []\n',
      'sources',
    ],
    [
      'a missing plain-words section',
      LESSON,
      '## Простими словами',
      '## Просто',
      'sections must be',
    ],
    [
      'a plain version without its limits block',
      LESSON,
      '### Де аналогія не працює',
      '',
      'must end with the blocks',
    ],
    [
      'a lesson that is too short',
      LESSON,
      /## Суть\n[\s\S]*?\n## Аналогія/,
      '## Суть\n\nКоротко.\n\n## Аналогія',
      'words, need 250–450',
    ],
    [
      'a concept missing from the glossary',
      LESSON,
      'concepts: [token,',
      'concepts: [nope, token,',
      '"nope" is not in the glossary',
    ],
    [
      'a prerequisite that comes later',
      LESSON,
      'prerequisites: []',
      'prerequisites: [p1-l03-transformer]',
      'comes later',
    ],
    [
      'an unknown interactive',
      LESSON,
      'minutes: 5',
      'minutes: 5\ninteractive: nope',
      'interactive: Invalid option',
    ],
    ['a video link instead of its id', LESSON, 'youtube_id: "', 'youtube_id: "https://', '11 char'],
    ['a video fragment that is too long', LESSON, /end: \d+/, 'end: 9999', 'at most 240 seconds'],
    ['a typo in a field name', LESSON, 'minutes:', 'minuts:', 'minuts'],
    ['an answer outside the options', QUIZ, 'answer: 0', 'answer: 9', 'missing option'],
    [
      'a quiz with four main questions',
      QUIZ,
      '- id: q1\n',
      '- id: q1\n  reserve: true\n',
      'exactly 5 main questions',
    ],
    ['a lab after an unknown lesson', LAB, 'after: p1-l12', 'after: p1-l99', 'no lesson "p1-l99'],
    [
      'a lab whose file has another name',
      LAB,
      'id: p1-lab1',
      'id: p1-lab9',
      'file name must match',
    ],
    ['a criterion defined twice', LAB, '- id: method', '- id: data', 'criterion "data"'],
    ['a boss with the XP of a lab', BOSS, 'xp: 500', 'xp: 200', 'a boss earns 500'],
    ['a lab with the XP of a boss', LAB, 'xp: 150', 'xp: 500', 'a lab earns 100–200'],
    [
      'a placement test that forgets a lesson',
      PLACEMENT,
      '[p1-l08-kv-cache]',
      '[p1-l05-gpu-memory]',
      'no question checks lesson "p1-l08-kv-cache"',
    ],
    [
      'a placement test for a lesson of another phase',
      PLACEMENT,
      '[p1-l08-kv-cache]',
      '[p1-l08-kv-cache, p2-l01-nope]',
      'no lesson "p2-l01-nope" in phase 1',
    ],
    ['a placement question defined twice', PLACEMENT, 'id: weights', 'id: tokens', '"tokens"'],
    ['a term defined twice', 'glossary.yaml', '- id: tokenizer', '- id: token', 'defined twice'],
  ];
  test.each(cases)('%s', async (_name, file, from, to, message) => {
    await edit(file, from, to);
    const { code, output } = await run('validate', '--content', dir);
    expect(output).toContain(message);
    expect(code).toBe(1);
  });
});

test('check-videos names videos that are gone or cannot be embedded', async () => {
  const status = new Map([
    ['zduSFxRajkE', 401],
    ['eMlx5fFNoYc', 404],
    ['zjkBMFhNj_g', 503],
  ]);
  const answer = (url: URL) => {
    const id = url.searchParams.get('url')?.split('v=')[1] ?? '';
    return Promise.resolve(new Response('{}', { status: status.get(id) ?? 200 }));
  };
  vi.stubGlobal('fetch', vi.fn(answer));
  const { code, output } = await run('check-videos', '--content', dir);
  expect(code).toBe(1);
  expect(output).toContain('p1-l01-tokens: zduSFxRajkE cannot be embedded');
  expect(output).toContain('p1-l02-attention: eMlx5fFNoYc does not exist');
  expect(output).toContain('p1-l03-transformer: zjkBMFhNj_g could not check: HTTP 503');
  expect(output).toContain('ok: p1-l04-sampling');
  status.clear();
  expect((await run('check-videos', '--content', dir)).code).toBe(0);
  vi.unstubAllGlobals();
});

test('build leaves drafts out unless asked, and versions follow content', async () => {
  const out = join(dir, 'out/bundle.json');
  const build = async (...flags: string[]) => {
    expect((await run('build', '--content', dir, '--out', out, ...flags)).code).toBe(0);
    return JSON.parse(await readFile(out, 'utf8')) as Bundle;
  };
  await edit(LESSON, 'status: draft', 'status: ready');
  expect(await build()).toMatchObject({
    lessons: [{ id: 'p1-l01-tokens' }],
    labs: [],
    placements: [],
  });

  const first = await build('--drafts');
  expect(first.lessons.length).toBeGreaterThan(1);
  expect(first.labs[0]?.html).toContain('<pre role="group"');
  expect(first.labs.map((l) => l.kind)).toEqual(['lab', 'boss']);
  expect(first.placements[0]?.questions).toHaveLength(15);
  expect((await build('--drafts')).version).toBe(first.version);
  await edit(QUIZ, 'answer: 0', 'answer: 1');
  expect((await build('--drafts')).version).not.toBe(first.version);
});
