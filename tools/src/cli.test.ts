import { expect, test } from 'vitest';
import { runCli } from './cli';

async function run(...argv: string[]) {
  const lines: string[] = [];
  const code = await runCli(argv, (line) => lines.push(line));
  return { code, output: lines.join('\n') };
}

test('--help lists commands and succeeds', async () => {
  const { code, output } = await run('--help');
  expect(code).toBe(0);
  expect(output).toContain('validate');
});

test('an unknown command fails', async () => {
  expect((await run('nope')).code).toBe(2);
  expect((await run('toString')).code).toBe(2);
});

test('a planned command fails instead of pretending to work', async () => {
  const { code, output } = await run('voice');
  expect(code).toBe(1);
  expect(output).toContain('M4');
});
