const { test, expect } = require('@playwright/test');
const path = require('path');

const videoFile = (info) => path.join(__dirname, 'fixtures', info.project.metadata?.video === 'mp4' ? 'sample.mp4' : 'sample.webm');
const luminance = async (page) => page.evaluate(() => {
  // a tela inicial NÃO pode estar "toda escura sem conteúdo": texto e botões precisam estar visíveis
  const h = document.querySelector('#tag-num'); const r = h.getBoundingClientRect();
  return { visible: r.width > 0 && r.height > 0 && r.top >= 0 && r.top < innerHeight, color: getComputedStyle(h).color };
});

const passaBoasVindas = () => { try { if (!localStorage.getItem('ts.settings')) localStorage.setItem('ts.settings', '{"started":true}'); } catch { } };
test.beforeEach(async ({ page }, info) => {
  if (!info.title.includes('primeira abertura')) await page.addInitScript(passaBoasVindas);
  page.on('pageerror', e => { throw new Error('Erro de JS: ' + e.message); });
});

test('tela inicial aparece com título e botões', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('h1')).toContainText('TucuraScan');
  await expect(page.locator('#btn-new')).toBeVisible(); await page.click('#btn-new');
  await expect(page.locator('#btn-live')).toBeVisible();
  await expect(page.locator('#btn-upload')).toBeVisible(); await page.click('#btn-new-back');
  const l = await luminance(page); expect(l.visible).toBe(true);
  // nada fora da tela na horizontal (layout quebrado)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});

test('manifest e service worker válidos', async ({ page, request }) => {
  const m = await (await request.get('/manifest.webmanifest')).json();
  expect(m.display).toBe('standalone'); expect(m.icons.length).toBeGreaterThanOrEqual(3);
  for (const i of m.icons) expect((await request.get('/' + i.src)).ok()).toBe(true);
  await page.goto('/'); await page.evaluate(() => navigator.serviceWorker?.ready.then(() => 1));
});

test('enviar vídeo: IA carrega, analisa e abre o relatório', async ({ page }, info) => {
  await page.goto('/');
  await page.setInputFiles('#file-input', videoFile(info));
  await expect(page.locator('#view-scan')).toHaveClass(/active/);
  await expect(page.locator('#loading')).toBeHidden({ timeout: 90_000 });   // IA + vídeo prontos
  await expect(page.locator('#view-report')).toHaveClass(/active/, { timeout: 120_000 });   // análise automática, sem linha
  await expect(page.locator('#r-total')).toHaveText('0');                  // vídeo de teste não tem gado
  await page.click('#r-plus'); await expect(page.locator('#r-total')).toHaveText('1');
  await page.fill('#r-lot', 'Pasto Sul'); await page.click('#btn-report-back');
  await expect(page.locator('#recent li')).toHaveCount(1); await page.reload(); await expect(page.locator('#recent li')).toContainText('Pasto Sul');
});

test('vídeo inválido mostra erro na tela (não fica escuro)', async ({ page }) => {
  await page.goto('/');
  await page.setInputFiles('#file-input', { name: 'ruim.mp4', mimeType: 'video/mp4', buffer: Buffer.from('isto nao e um video') });
  await expect(page.locator('.err-msg')).toBeVisible({ timeout: 90_000 });
  await page.click('#err-back');
  await expect(page.locator('#view-new')).toHaveClass(/active/);
});

test('ao vivo: câmera abre e contagem inicia/finaliza', async ({ page }, info) => {
  test.skip(!!info.project.metadata?.noCamera, 'WebKit sem câmera falsa');
  await page.goto('/');
  await page.click('#nav-go'); await page.click('#btn-live'); await page.click('#tips-ok');
  await expect(page.locator('#loading')).toBeHidden({ timeout: 90_000 });
  const dims = await page.$eval('#video', v => [v.videoWidth, v.videoHeight]);
  expect(dims[0]).toBeGreaterThan(0);
  await page.click('#btn-start'); await page.waitForTimeout(2500);
  await page.click('#btn-start');
  await expect(page.locator('#view-report')).toHaveClass(/active/);
  await expect(page.locator('#r-video')).toBeVisible();                    // vídeo filmado pode ser salvo
  await page.evaluate(() => { navigator.canShare = () => false; });
  const [d] = await Promise.all([page.waitForEvent('download'), page.click('#r-video-save')]);
  expect(d.suggestedFilename()).toMatch(/\.(mp4|webm)$/); const saved = path.join(require('os').tmpdir(), `ts-${process.pid}-${d.suggestedFilename()}`); await d.saveAs(saved);
  await page.click('#btn-report-back'); await page.setInputFiles('#file-input', saved);   // e abre de novo no app
  await expect(page.locator('#view-report')).toHaveClass(/active/, { timeout: 90_000 });
});

test('ao vivo sem câmera/permissão mostra mensagem clara', async ({ browser, baseURL }, info) => {
  const ctx = await browser.newContext({ ...info.project.use, permissions: [] , baseURL });
  const page = await ctx.newPage(); await page.addInitScript(passaBoasVindas);
  await page.addInitScript(() => { navigator.mediaDevices.getUserMedia = () => Promise.reject(Object.assign(new Error('x'), { name: 'NotAllowedError' })); });
  await page.goto('/');
  await page.click('#nav-go'); await page.click('#btn-live'); await page.click('#tips-ok');
  await expect(page.locator('.err-msg')).toContainText('câmera', { timeout: 90_000 });
  await ctx.close();
});

test('vídeo longo (65 s) abre e é analisado até o relatório', async ({ page }, info) => {
  test.skip(!['Pixel 7', 'iPhone 13 (Safari)'].includes(info.project.name), 'só em 2 aparelhos (demora)');
  test.setTimeout(300_000);
  const { execFileSync } = require('child_process'); const fs = require('fs'); const os = require('os');
  const mp4 = info.project.metadata?.video === 'mp4';
  const out = path.join(os.tmpdir(), `longo-${info.project.name.replace(/\W/g, '')}.${mp4 ? 'mp4' : 'webm'}`);
  try {
    if (!fs.existsSync(out)) execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=15:duration=65',
      ...(mp4 ? ['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart'] : ['-c:v', 'libvpx', '-b:v', '500k']), '-an', out]);
  } catch { test.skip(true, 'ffmpeg indisponível'); }
  await page.goto('/');
  await page.setInputFiles('#file-input', out);
  await expect(page.locator('#loading')).toBeHidden({ timeout: 120_000 });
  expect(await page.$eval('#video', v => v.duration)).toBeGreaterThan(60);
  await expect(page.locator('#view-report')).toHaveClass(/active/, { timeout: 280_000 });
});

test('não existe mais linha de contagem na tela', async ({ page }) => {
  await page.goto('/');
  await page.click('#nav-go'); await page.click('#btn-live'); await page.click('#tips-ok');
  await expect(page.locator('#line-pos')).toHaveCount(0);
  await expect(page.locator('#btn-orient')).toHaveCount(0);
});

test('relatório: marcar touro, bezerro e o resto como vaca', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => Store.save({ id: 't1', date: Date.now(), mode: 'file', durMs: 9000, lot: 'Lote 1', note: '', expected: 5, extra: 0, events: [], animals: [1, 2, 3, 4, 5].map(n => ({ n, at: n * 1000, blob: null, species: 'bovino', size: n === 5 ? 'bezerro' : 'adulto', coat: 'clara' })) }));
  await page.reload(); await page.locator('#recent button').first().click();
  await expect(page.locator('#r-diff')).toContainText('Confere');
  await page.locator('#r-seg button', { hasText: 'Touro' }).click(); await page.locator('#r-album button').nth(0).click(); await page.click('#r-rest');
  expect(await page.locator('#r-kinds .k').allInnerTexts().then(a => a.map(x => x.replace(/\s+/g, ' ').trim()))).toEqual(['Vacas 3', 'Touros 1', 'Bezerros 1', 'Pelo claro 5']);
  await page.locator('#r-seg button', { hasText: 'Ver foto' }).click(); await page.locator('#r-album button').nth(1).click(); await page.click('#a-toggle');
  await expect(page.locator('#r-total')).toHaveText('4'); await expect(page.locator('#r-diff')).toContainText('Faltam 1');
});

test('depois de abrir uma vez, funciona sem internet', async ({ page, context }, info) => {
  test.skip(info.project.name !== 'Pixel 7', 'um aparelho basta');
  await page.goto('/'); await expect(page.locator('#ai-state')).toContainText('IA pronta', { timeout: 90_000 });
  await page.reload(); await expect(page.locator('#ai-state')).toContainText('IA pronta', { timeout: 90_000 });
  await context.setOffline(true); await page.reload();
  await expect(page.locator('#ai-state')).toContainText('IA pronta', { timeout: 90_000 });
});

test('escolher aves muda a contagem e as categorias do relatório', async ({ page }) => {
  await page.goto('/'); await page.click('#nav-go'); await page.locator('#h-target button', { hasText: 'Aves' }).click();
  expect(await page.evaluate(() => Store.settings().target)).toBe('ave');
  await page.evaluate(() => Store.save({ id: 'a1', date: Date.now(), mode: 'file', target: 'ave', durMs: 9000, lot: 'Galinheiro', note: '', expected: null, extra: 0, events: [], animals: [1, 2, 3].map(n => ({ n, at: n, blob: null, species: 'ave', size: 'adulto', coat: 'clara' })) }));
  await page.reload(); await page.locator('#recent button').first().click();
  await page.locator('#r-seg button', { hasText: 'Galo' }).click(); await page.locator('#r-album button').first().click(); await page.click('#r-rest');
  expect(await page.locator('#r-kinds .k').allInnerTexts().then(a => a.map(x => x.replace(/\s+/g, ' ').trim()))).toEqual(['Galinhas 2', 'Galos 1']);
});

test('triagem do úbere separa vaca, boi e bezerro', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => Store.save({ id: 'u1', date: Date.now(), mode: 'file', durMs: 9000, lot: 'U', note: '', expected: null, extra: 0, low: 3, high: 5, events: [], animals: [1, 2, 3, 4].map(n => ({ n, at: n, blob: null, species: 'bovino', size: 'adulto', coat: 'clara' })) }));
  await page.reload(); await page.locator('#recent button').first().click(); await expect(page.locator('#r-range')).toContainText('de 3 a 5');
  await page.click('#r-sort'); for (const t of ['Tem: vaca', 'Não tem: boi', 'É bezerro', 'Não dá para ver']) await page.locator('#sheet button', { hasText: t }).click();
  await expect(page.locator('#sheet')).toBeHidden();
  expect(await page.locator('#r-kinds .k').allInnerTexts().then(a => a.map(x => x.replace(/\s+/g, ' ').trim()))).toEqual(['Vacas 1', 'Bois 1', 'Bezerros 1', 'Gado adulto 1', 'Pelo claro 4']);
});

test('vídeo que para de tocar no meio ainda chega ao relatório', async ({ page }, info) => {
  await page.goto('/');
  await page.evaluate(() => { const v = document.querySelector('#video'); v.play = () => new Promise(() => { }); });   // celular em economia de energia: nunca toca
  await page.setInputFiles('#file-input', videoFile(info));
  await expect(page.locator('#view-report')).toHaveClass(/active/, { timeout: 100_000 });
});

test('primeira abertura: boas-vindas, criar pasto e ver o relatório dele', async ({ page }, info) => {
  await page.goto('/'); await expect(page.locator('#view-welcome')).toHaveClass(/active/);
  await page.fill('#w-farm', 'Fazenda Boa Vista'); await page.click('#w-go'); await expect(page.locator('#farm')).toHaveText('Fazenda Boa Vista');
  await page.click('#btn-new-lot'); await page.locator('#sheet button', { hasText: 'Pasto' }).click(); await page.fill('#gf-name', 'Pasto Sul'); await page.fill('#gf-exp', '38'); await page.click('#gf-ok');
  await expect(page.locator('#g-name')).toHaveText('Pasto Sul'); await page.click('#g-count'); await expect(page.locator('#n-groups .on')).toHaveText('Pasto Sul');
  await page.setInputFiles('#file-input', videoFile(info)); await expect(page.locator('#view-report')).toHaveClass(/active/, { timeout: 100_000 });
  await expect(page.locator('#r-lot')).toHaveValue('Pasto Sul'); await expect(page.locator('#r-diff')).toContainText('Faltam 38'); await page.click('#btn-report-back');
  await page.locator('.nav [data-nav=history]').click(); await expect(page.locator('#history li')).toHaveCount(1);
  await page.locator('.nav [data-nav=groups]').click(); await expect(page.locator('#groups')).toContainText('Faltam 38'); await page.locator('#groups button').click(); await expect(page.locator('#g-lots li')).toHaveCount(1);
  await page.reload(); await expect(page.locator('#view-home')).toHaveClass(/active/);
});

test('apagar contagens: escolher uma e depois todas', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => { for (const i of [1, 2, 3]) await Store.save({ id: 'x' + i, date: Date.now() - i * 1000, mode: 'file', durMs: 9000, lot: 'Lote ' + i, note: '', expected: null, extra: 10 + i, events: [], animals: [] }); });
  await page.reload(); await page.locator('.nav [data-nav=history]').click(); await expect(page.locator('#history li')).toHaveCount(3);
  await page.click('#btn-pick'); await page.locator('#history button', { hasText: 'Lote 2' }).click(); await expect(page.locator('#h-del')).toHaveText('Apagar 1');
  if (process.env.FOTO) await page.screenshot({ path: process.env.FOTO });
  await page.click('#h-del'); await page.click('#h-yes'); await expect(page.locator('#history li')).toHaveCount(2); await expect(page.locator('#history')).not.toContainText('Lote 2');
  await page.click('#btn-pick'); await page.click('#h-all'); await page.click('#h-del'); await page.click('#h-yes'); await expect(page.locator('#history li')).toHaveCount(0);
  await page.reload(); await expect(page.locator('#recent-wrap')).toBeHidden();
});

test('ajustes: não abre o teclado e fecha no X, puxando e tocando fora', async ({ page }) => {
  await page.goto('/'); const dlg = page.locator('#sheet'), open = () => page.click('#btn-settings');
  await open(); await expect(dlg).toBeVisible(); await expect(page.locator('#sheet-title')).toHaveText('Ajustes');
  expect(await page.evaluate(() => document.activeElement.tagName)).not.toBe('INPUT');
  await page.waitForTimeout(350); if (process.env.FOTO) await page.screenshot({ path: process.env.FOTO });
  await page.click('#sheet-x'); await expect(dlg).toBeHidden();
  await open(); await page.waitForTimeout(350); const b = await page.locator('#sheet-top').boundingBox();
  await page.mouse.move(b.x + 150, b.y + 12); await page.mouse.down(); await page.mouse.move(b.x + 150, b.y + 130, { steps: 5 }); await page.mouse.up(); await expect(dlg).toBeHidden();
  await open(); await page.waitForTimeout(350); await page.mouse.click(150, 20); await expect(dlg).toBeHidden();
  expect(await page.evaluate(() => [document.documentElement.classList.contains('locked'), getComputedStyle(document.querySelector('#btn-settings')).touchAction])).toEqual([false, 'manipulation']);
});

test('conferir fotos: vaca com bezerro vira 2, repetido sai, e a IA aprende', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => {
    // 3 animais andando soltos por 6 s, como a IA teria visto
    const frames = Array.from({ length: 30 }, (_, i) => ({ t: i * 200, a: 1, s: [0, 0], lum: 100, wh: [720, 720], p: [], d: [0, 1, 2].map(k => [.05 + k * .32, .4, .2, .16, .9, [200, 200, 200], [0, 0, 0, 0, .9, 0, 0, 0, 0, 0]]) }));
    const f = [[.4, 1, .85, 1], [0, 1.8, .7, .7], [0, 1, .9, 1]];
    return Store.save({ id: 'c1', date: Date.now(), mode: 'file', target: 'auto', durMs: 6000, lot: 'C', note: '', expected: null, extra: 0, low: 3, high: 3, events: [], diag: JSON.stringify({ frames }), animals: [1, 2, 3].map(n => ({ n, at: n, blob: null, species: 'bovino', size: 'adulto', coat: 'clara', f: f[n - 1] })) });
  });
  await page.reload(); await page.locator('#recent button').first().click(); const sh = t => page.locator('#sheet button', { hasText: t }).click();
  await expect(page.locator('#r-review')).toHaveText('Conferir 2 fotos'); await page.click('#r-review');
  await sh('Vaca e bezerro'); await sh('Repetido'); await expect(page.locator('#sheet-title')).toHaveText('Conferido'); await expect(page.locator('#r-total')).toHaveText('3');
  await expect(page.locator('#r-kinds')).toContainText('Bezerros'); await sh('Está certo');
  await expect(page.locator('#r-ok')).toHaveText('A IA aprendeu com os 3', { timeout: 20000 });
  const m = await page.evaluate(() => Store.memory()); expect(m.lots).toEqual([{ id: 'c1', mode: 'file', want: 2, counts: [3, 3, 3, 3, 3] }]); expect(m.samples.map(s => s.a)).toEqual(['dois', 'rep']);
  // continua depois de fechar; tirar o bezerro volta a 1 naquela foto
  await page.reload(); await page.locator('#recent button').first().click(); await expect(page.locator('#r-total')).toHaveText('3');
  await page.getByRole('button', { name: 'Animal 1b' }).click(); await page.click('#a-toggle'); await expect(page.locator('#r-total')).toHaveText('2'); await expect(page.locator('#r-ok')).toHaveText('O certo é 2: ensinar a IA');
  await page.click('#btn-report-back'); await page.click('#btn-settings'); await expect(page.locator('#sheet')).toContainText('A IA aprendeu com 1 contagem e 2 fotos');
  await page.click('#ai-forget'); await page.click('#ai-forget'); expect(await page.evaluate(() => Store.memory().lots.length)).toBe(0);
});

test('foto mostra o número de cada animal e esconde o de quem saiu da conta', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const c = new OffscreenCanvas(320, 320); c.getContext('2d').fillRect(0, 0, 320, 320); const blob = await c.convertToBlob({ type: 'image/jpeg' });
    await Store.save({ id: 'm1', date: Date.now(), mode: 'file', durMs: 9000, lot: 'M', note: '', expected: null, extra: 0, events: [], animals: [1, 2].map(n => ({ n, at: n, blob, species: 'bovino', size: 'adulto', coat: 'clara', f: [0, 1, .9, 1], marks: n === 1 ? [[1, .05, .05, .9, .9], [2, .5, .5, .4, .4]] : [[2, .1, .1, .8, .8]] })) });
  });
  await page.reload(); await page.locator('#recent button').first().click(); const open = n => page.getByRole('button', { name: 'Animal ' + n, exact: true }).click();
  await open(1); await expect(page.locator('.big-ph b')).toHaveText(['1', '2']); await page.click('#sheet-x');
  await open(2); await page.click('#a-toggle'); await open(1); await expect(page.locator('.big-ph b')).toHaveCount(0);
});

test('mesmo vídeo, mesmo número: relatório igual à tela e segunda contagem idêntica', async ({ page }, info) => {
  await page.goto('/'); await expect(page.locator('#btn-plus')).toHaveCount(0); const R = [];
  for (let i = 0; i < 2; i++) {
    await page.setInputFiles('#file-input', videoFile(info)); await expect(page.locator('#view-report')).toHaveClass(/active/, { timeout: 40_000 });
    R.push(await page.evaluate(async () => { const l = (await Store.all())[0], g = JSON.parse(l.diag); return { total: Store.total(l), tela: g.live, quadros: JSON.stringify(g.frames) }; })); await page.click('#btn-report-back'); await page.waitForTimeout(400);
  }
  expect(R[0].total).toBe(R[0].tela); expect(R[1]).toEqual(R[0]);
});

test('relatório: bicho errado se corrige para o lote todo com um toque', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => Store.save({ id: 'b1', date: Date.now(), mode: 'live', durMs: 9000, lot: 'B', note: '', expected: null, extra: 0, events: [], animals: [1, 2, 3].map(n => ({ n, at: n, blob: null, species: 'bovino', size: 'adulto', coat: 'clara' })) }));
  await page.reload(); await page.locator('#recent button').first().click(); await expect(page.locator('#r-species .on')).toHaveText('Gado');
  await page.locator('#r-species button', { hasText: 'Carneiro' }).click(); await expect(page.locator('#r-kinds')).toContainText('Carneiros e ovelhas'); await expect(page.locator('#r-seg')).toContainText('Ovelha');
  await page.waitForTimeout(500); expect(await page.evaluate(async () => (await Store.all())[0].animals.every(a => a.species === 'ovino'))).toBe(true);
});

test('câmera pede permissão uma vez só: a segunda contagem usa a mesma câmera', async ({ page }, info) => {
  test.skip(!/Chromium|Pixel/.test(info.project.name), 'câmera simulada só no Chromium');
  await page.addInitScript(() => { window.asked = 0; const g = async () => { window.asked++; const c = document.createElement('canvas'); c.width = 720; c.height = 1280; const x = c.getContext('2d'); setInterval(() => { x.fillStyle = '#' + (Date.now() % 900 + 100); x.fillRect(0, 0, 720, 1280); }, 60); return window.cam = c.captureStream(15); }; Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: g }, configurable: true }); });
  await page.goto('/'); await page.evaluate(() => Store.set({ started: true, seenTips: true })); await page.reload();
  for (let i = 0; i < 2; i++) { await page.click('#nav-go'); await page.click('#btn-live'); await expect(page.locator('#loading')).toBeHidden({ timeout: 30_000 }); expect(await page.evaluate(() => document.querySelector('#video').srcObject?.active)).toBe(true); await page.click('#btn-back'); await page.waitForTimeout(300); }
  expect(await page.evaluate(() => window.asked)).toBe(1);
  await page.evaluate(() => window.cam.getTracks().forEach(t => t.stop())); await page.click('#nav-go'); await page.click('#btn-live'); await expect(page.locator('#loading')).toBeHidden(); expect(await page.evaluate(() => window.asked)).toBe(2);   // câmera caiu: pede de novo em vez de tela preta
});
