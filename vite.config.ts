import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5004,
    strictPort: true,
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          const normalizedId = id.replace(/\\/g, '/');
          if (normalizedId.includes('node_modules/vexflow')) return 'vendor-vexflow';
          if (normalizedId.includes('node_modules/framer-motion')) return 'vendor-motion';
          if (normalizedId.includes('node_modules/@phosphor-icons/react')) return 'vendor-icons-phosphor';
          if (
            normalizedId.endsWith('/src/engine/PianoNotionEngine.ts') ||
            normalizedId.endsWith('/src/engine/GardnerReadManual.ts')
          ) {
            return 'piano-study-data';
          }
        },
      },
    },
  },
});
