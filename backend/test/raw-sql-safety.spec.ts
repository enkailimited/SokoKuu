import './test-env.setup';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return entry.isFile() && path.endsWith('.ts') ? [path] : [];
  });
}

describe('raw SQL safety', () => {
  it('does not use Prisma unsafe raw-query APIs or raw SQL fragments', () => {
    const forbidden = [/\$queryRawUnsafe\b/, /\$executeRawUnsafe\b/, /Prisma\.raw\s*\(/];
    const files = sourceFiles(join(__dirname, '..', 'src'));
    const violations = files.flatMap((file) => {
      const content = readFileSync(file, 'utf8');
      return forbidden
        .filter((pattern) => pattern.test(content))
        .map((pattern) => `${file}: ${pattern}`);
    });

    expect(violations).toEqual([]);
  });
});
