import { readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Wrangler loads *.txt files as text; do the same in the tests.
  plugins: [{
    name: 'text-files',
    enforce: 'pre',
    load(id) {
      if (id.endsWith('.txt')) return `export default ${JSON.stringify(readFileSync(id, 'utf8'))};`;
      return null;
    },
  }],
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
  },
});
