import { reactLiveView } from '@react-live-view/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [
    reactLiveView({
      entry: './src/App.tsx',
    }),
  ],
});
