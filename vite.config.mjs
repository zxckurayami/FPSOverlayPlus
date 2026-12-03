import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    watch: { ignored: ['**/artifacts/**', '**/build/**', '**/dist/**', '**/vendor/**'] },
  },
});
