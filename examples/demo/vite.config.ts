import { reactLiveView } from '@react-live-view/vite';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  resolve: {
    dedupe: ['react', 'react-dom'],
  },
  optimizeDeps: {
    exclude: ['react-hook-form'],
  },
  ssr: {
    external: ['@react-live-view/runtime'],
  },
  plugins: [
    tailwindcss(),
    reactLiveView({
      entry: './src/App.tsx',
      // All demo visitors use one example account. Real apps should resolve
      // their stable user ID from a trusted authentication session.
      resolveUser: () => 'demo-user',
    }),
  ],
});
