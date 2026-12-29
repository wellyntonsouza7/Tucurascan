// Testes em vários "aparelhos". Rodar tudo: npm test
// Local (só Chromium instalado): npm test -- --project="Pixel 7" --project="iPhone 13 (Chromium)"
const { defineConfig, devices } = require('@playwright/test');

const chromiumPath = process.env.CHROMIUM_PATH;          // opcional
const chromeFlags = ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'];
const chromium = { launchOptions: { args: chromeFlags, ...(chromiumPath ? { executablePath: chromiumPath } : {}) } };
const common = { permissions: ['camera'] };

module.exports = defineConfig({
  testDir: './tests',
  timeout: 120_000,
  expect: { timeout: 20_000 },
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  webServer: { command: 'npx http-server -p 8080 -c-1 -s', url: 'http://localhost:8080', reuseExistingServer: true, stdout: 'ignore', stderr: 'ignore' },
  use: { baseURL: 'http://localhost:8080', trace: 'off', screenshot: 'only-on-failure' },
  projects: [
    // Android
    { name: 'Pixel 7', use: { ...devices['Pixel 7'], ...common, ...chromium } },
    { name: 'Galaxy S9+', use: { ...devices['Galaxy S9+'], ...common, ...chromium } },
    { name: 'Galaxy Tab S4', use: { ...devices['Galaxy Tab S4'], ...common, ...chromium } },
    // tela de iPhone/iPad no Chromium (layout)
    { name: 'iPhone 13 (Chromium)', use: { ...devices['iPhone 13'], defaultBrowserType: 'chromium', ...common, ...chromium } },
    { name: 'iPad Pro 11 (Chromium)', use: { ...devices['iPad Pro 11'], defaultBrowserType: 'chromium', ...common, ...chromium } },
    // Safari de verdade (WebKit): sem câmera falsa, testa tela e vídeo enviado
    { name: 'iPhone 13 (Safari)', use: { ...devices['iPhone 13'] }, metadata: { noCamera: true, video: 'mp4' } },
    { name: 'iPhone SE (Safari)', use: { ...devices['iPhone SE'] }, metadata: { noCamera: true, video: 'mp4' } },
    // Firefox
    { name: 'Firefox desktop', use: { ...devices['Desktop Firefox'], launchOptions: { firefoxUserPrefs: { 'media.navigator.streams.fake': true, 'media.navigator.permission.disabled': true } } }, metadata: { video: 'webm' } },
  ],
});
