import { defineConfig, searchForWorkspaceRoot } from 'vite';
import react from '@vitejs/plugin-react';
import { liveAssistant } from './packages/agent-runtime/live.ts';

export default defineConfig({
  plugins: [react(), liveAssistant()],
  server: { host: '127.0.0.1', port: 4173, strictPort: true, fs: {
    allow: [searchForWorkspaceRoot(process.cwd())],
    deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/runtime/**', '**/evaluation/**', '**/.agents/**'],
  } },
  preview: { host: '127.0.0.1', port: 4173, strictPort: true },
  build: { target: 'es2023' },
});
