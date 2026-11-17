import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    // The backend (backend/, npm start) serves the API; proxying it keeps both on one origin in development.
    proxy: {
      '/api': 'http://localhost:8080',
    },
  },
})
