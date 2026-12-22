export interface Command {
  summary: string;
  /** Returns the process exit code. Absent until the command's milestone is built. */
  run?: (args: string[]) => Promise<number>;
  milestone: string;
}

export const commands: Record<string, Command> = {
  validate: { summary: 'Check lessons, quizzes, labs and glossary', milestone: 'M1' },
  'link-glossary': { summary: 'Mark glossary terms in lessons', milestone: 'M1' },
  build: { summary: 'Build JSON bundles for the PWA', milestone: 'M1' },
  voice: { summary: 'Generate narration audio', milestone: 'M4' },
  'check-videos': { summary: 'Check that YouTube videos can be embedded', milestone: 'M4' },
};

export function usage(): string {
  const lines = Object.entries(commands).map(([name, c]) => `  ${name.padEnd(14)} ${c.summary}`);
  return ['Usage: tools <command>', '', ...lines].join('\n');
}

export async function runCli(argv: string[], log: (line: string) => void): Promise<number> {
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
  return command.run(args);
}
