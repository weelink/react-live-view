import { reactLiveView } from '@react-live-view/vite';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  ssr: {
    external: ['@react-live-view/runtime'],
  },
  plugins: [
    tailwindcss(),
    reactLiveView({
      entry: './src/App.tsx',
      // The demo intentionally treats all visitors as one demo user.
      // Real applications should resolve this from their trusted auth layer.
      resolveUser: () => 'demo-user',
    }),
  ],
});
