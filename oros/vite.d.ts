import type { Plugin } from 'vite';
export function watchContent(paths: string[], build: () => Promise<void>): Plugin;
