import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { buildBundle } from './build';
import { type Content, loadContent } from './content';
import { countWords, mainMarkdown, plainMarkdown } from './lesson';
import { renderMarkdown, termMatcher } from './markdown';

const REPO = resolve(import.meta.dirname, '../..');
const DEFAULT_OUT = resolve(REPO, 'app/public/content/bundle.json');

type Log = (line: string) => void;

interface Command {
  summary: string;
  /** Returns the process exit code. Absent until the command's milestone is built. */
  run?: (args: string[], log: Log) => Promise<number>;
  milestone: string;
}

const commands: Record<string, Command> = {
  validate: {
    summary: 'Check lessons, quizzes, labs and glossary',
    milestone: 'M1',
    run: validate,
  },
  'link-glossary': {
    summary: 'Show which glossary terms each lesson links',
    milestone: 'M1',
    run: linkGlossary,
  },
  build: {
    summary: 'Build the JSON bundle for the PWA (--drafts includes drafts)',
    milestone: 'M1',
    run: build,
  },
  voice: { summary: 'Generate narration audio', milestone: 'M4' },
  'check-videos': {
    summary: 'Check that YouTube videos exist and can be embedded (needs the network)',
    milestone: 'M4',
    run: checkVideos,
  },
};

export function usage(): string {
  const lines = Object.entries(commands).map(([name, c]) => `  ${name.padEnd(14)} ${c.summary}`);
  return ['Usage: tools <command> [--content <dir>]', '', ...lines].join('\n');
}

export async function runCli(argv: string[], log: Log): Promise<number> {
  const [name, ...args] = argv;
  if (!name || name === '--help') {
    log(usage());
    return name ? 0 : 2;
  }
  const command = Object.hasOwn(commands, name) ? commands[name] : undefined;
  if (!command) {
    log(`Unknown command: ${name}\n\n${usage()}`);
    return 2;
  }
  if (!command.run) {
    log(`"${name}" is not implemented yet (planned for ${command.milestone})`);
    return 1;
  }
  return command.run(args, log);
}

function options(args: string[]) {
  return parseArgs({
    args,
    options: {
      content: { type: 'string', default: resolve(REPO, 'content') },
      out: { type: 'string', default: DEFAULT_OUT },
      drafts: { type: 'boolean', default: false },
    },
  }).values;
}

/** Loads content and reports problems. Returns undefined if there are errors. */
async function loadValid(dir: string, log: Log): Promise<Content | undefined> {
  const { content, problems } = await loadContent(dir);
  for (const p of problems) log(`error: ${p.file}: ${p.message}`);
  const errors = problems.length;
  if (errors === 0) return content;
  log(`${errors} error(s)`);
}

async function validate(args: string[], log: Log): Promise<number> {
  const content = await loadValid(options(args).content, log);
  if (!content) return 1;
  for (const l of content.lessons) {
    const words = `${countWords(mainMarkdown(l.source))} + ${countWords(plainMarkdown(l.source))}`;
    log(`${l.meta.id} [${l.meta.status}]: ${words} words, ${l.questions.length} questions`);
  }
  for (const l of content.labs) log(`${l.id} [${l.status}]: ${l.rubric.length} criteria`);
  for (const p of content.placements) log(`placement ${p.phase}: ${p.questions.length} questions`);
  log(
    `OK: ${content.lessons.length} lessons, ${content.labs.length} labs, ${content.glossary.length} terms`,
  );
  return 0;
}

async function linkGlossary(args: string[], log: Log): Promise<number> {
  const content = await loadValid(options(args).content, log);
  if (!content) return 1;
  const match = termMatcher(content.glossary);
  for (const l of content.lessons)
    log(`${l.meta.id}: ${renderMarkdown(mainMarkdown(l.source), match).terms.join(', ')}`);
  return 0;
}

/** Owners delete videos and forbid embedding, and the lesson would show an empty player. */
async function checkVideos(args: string[], log: Log): Promise<number> {
  const content = await loadValid(options(args).content, log);
  if (!content) return 1;
  const checks = content.lessons.flatMap(({ meta: { id, video } }) =>
    video ? [videoProblem(video.youtube_id).then((problem) => ({ id, video, problem }))] : [],
  );
  const results = await Promise.all(checks);
  for (const { id, video, problem } of results)
    log(`${problem ? 'error' : 'ok'}: ${id}: ${video.youtube_id} ${problem ?? video.title}`);
  return results.some((r) => r.problem) ? 1 : 0;
}

async function videoProblem(id: string): Promise<string | undefined> {
  const url = new URL('https://www.youtube.com/oembed?format=json');
  url.searchParams.set('url', `https://www.youtube.com/watch?v=${id}`);
  try {
    const { status } = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (status === 200) return;
    if (status === 401) return 'cannot be embedded';
    return status === 400 || status === 404 ? 'does not exist' : `could not check: HTTP ${status}`;
  } catch (error) {
    return `could not check: ${String(error)}`;
  }
}

async function build(args: string[], log: Log): Promise<number> {
  const { content: dir, out, drafts } = options(args);
  const content = await loadValid(dir, log);
  if (!content) return 1;
  const bundle = buildBundle(content, { drafts });
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, JSON.stringify(bundle));
  log(
    `${out}: version ${bundle.version}, ${bundle.lessons.length} lessons, ${bundle.labs.length} labs`,
  );
  return 0;
}
