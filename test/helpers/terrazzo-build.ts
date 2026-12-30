import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const pkg = createRequire(import.meta.url).resolve('@terrazzo/cli/package.json');
const cli = join(dirname(pkg), JSON.parse(readFileSync(pkg, 'utf8')).bin.tz);
const repoRoot = join(dirname(pkg), '..', '..', '..');

// The config imports the plugins, so the project has to sit where node_modules is visible.
const CONFIG = `import { defineConfig } from "@terrazzo/cli";
import css from "@terrazzo/plugin-css";
export default defineConfig({ tokens: ["./tokens.json"], outDir: "./styles/", plugins: [css({ filename: "tokens.css" })] });
`;

/** Runs the real Terrazzo command over an exported token file and returns its CSS variables. */
export function terrazzo(tokens: object): Record<string, string> {
  const dir = mkdtempSync(join(repoRoot, '.terrazzo-build-'));
  try {
    writeFileSync(join(dir, 'package.json'), '{"type":"module"}');
    writeFileSync(join(dir, 'terrazzo.config.js'), CONFIG);
    writeFileSync(join(dir, 'tokens.json'), JSON.stringify(tokens));
    try {
      execFileSync(process.execPath, [cli, 'build'], { cwd: dir, stdio: 'pipe' });
    } catch (err) {
      const { stdout, stderr } = err as { stdout?: Buffer; stderr?: Buffer };
      throw new Error(`Terrazzo rejected the token file:\n${stdout}${stderr}`, { cause: err });
    }
    const css = readFileSync(join(dir, 'styles', 'tokens.css'), 'utf8');
    return Object.fromEntries([...css.matchAll(/^\s*(--[\w-]+):\s*([^;]+);/gm)].map(([, name, value]) => [name, value]));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
