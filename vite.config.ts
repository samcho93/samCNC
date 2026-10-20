/// <reference types="vitest/config" />
import { defineConfig } from 'vite';

export default defineConfig({
  // GitHub Pages 등 하위 경로 정적 호스팅을 위해 상대 경로로 빌드
  base: './',
  build: {
    // Three.js 를 포함하면 번들이 500kB 를 넘는다 (예상된 크기). 오프라인 동작을 위해 한 번에 받는다.
    chunkSizeWarningLimit: 800,
  },
  test: {
    include: ['tests/**/*.test.ts', 'src/**/*.test.ts'],
    environment: 'node',
  },
});
