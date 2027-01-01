import { existsSync } from 'node:fs'
import { defineConfig } from '@playwright/test'

// Use CHROME_PATH or the local Chrome install when present; otherwise let Playwright pick its managed browser.
const chrome = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const executablePath = existsSync(chrome) ? chrome : undefined

export default defineConfig({
  testDir: './e2e',
  timeout: 120000,
  expect: { timeout: 15000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:3066/static/',
    browserName: 'chromium',
    headless: true,
    ...(executablePath ? { launchOptions: { executablePath } } : {}),
    viewport: { width: 1440, height: 1000 },
  },
  webServer: {
    command: 'npm run dev -- --host 127.0.0.1 --port 3066 --bypass-lock',
    url: 'http://127.0.0.1:3066/static/main.js',
    reuseExistingServer: true,
    timeout: 120000,
    stdout: 'ignore',
    stderr: 'pipe',
  },
})
