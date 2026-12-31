import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

// The package does not export its command or its package.json.
const modules = createRequire(import.meta.url).resolve.paths('style-dictionary')!.find((dir) => existsSync(join(dir, 'style-dictionary')))!;
const pkg = join(modules, 'style-dictionary');
const cli = join(pkg, JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8')).bin['style-dictionary']);
const repoRoot = dirname(modules);

/** Runs the real Style Dictionary command with the config from the docs and returns the file of each platform. */
export function styleDictionary(tokens: object): { css: string; swift: string; kotlin: string } {
  const dir = mkdtempSync(join(repoRoot, '.style-dictionary-build-'));
  try {
    copyFileSync(join(repoRoot, 'docs', 'style-dictionary.config.mjs'), join(dir, 'config.mjs'));
    writeFileSync(join(dir, 'tokens.json'), JSON.stringify(tokens));
    execFileSync(process.execPath, [cli, 'build', '--config', 'config.mjs'], { cwd: dir, stdio: 'pipe' });
    const read = (file: string) => readFileSync(join(dir, 'build', file), 'utf8');
    return { css: read('tokens.css'), swift: read('Tokens.swift'), kotlin: read('Tokens.kt') };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
