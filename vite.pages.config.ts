import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: './',
  plugins: [react()],
  define: { __PUBLIC_LAB__: true },
  build: { target: 'es2023' },
});
