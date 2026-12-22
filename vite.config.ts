import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig(({ mode }) => ({
  plugins: [react()],
  base: mode === 'android' ? './' : '/Quench/',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
  },
}))
