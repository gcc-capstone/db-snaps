/*
Vite's development server settings. The browser uses one origin: Drive and sign-in calls go to the Java server on port 7070, and every other /api call goes to the Node snapshot server on port 8080.
*/

import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    // One origin in development. Drive and OAuth stay on the Java server; snapshot storage is the Node server.
    proxy: {
      '/oauth2': 'http://localhost:7070',
      '/api/drive': 'http://localhost:7070',
      '/api': 'http://localhost:8080',
    },
  },
})
