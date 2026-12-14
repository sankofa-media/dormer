import {test, expect, type Page} from '@playwright/test';
import {mkdir, readFile} from 'node:fs/promises';

/** Review screenshots for the second engine brief: inline play, glossary cards, figures, composer forms, shared link. */
const dir = 'test-results/engine2';
async function stubYouTube(page: Page) {
 await page.addInitScript(() => {
  class Player {constructor(_e: HTMLElement, o: {events: {onReady?: (e: object) => void; onStateChange?: (e: {data: number}) => void}}) {setTimeout(() => {o.events.onReady?.({target: this});o.events.onStateChange?.({data: 1})}, 30)} playVideo() {} pauseVideo() {} seekTo() {} destroy() {}}
  (window as unknown as {YT: unknown}).YT = {Player};
 });
}
const settle = (page: Page) => page.evaluate(async () => {document.body.classList.add('calm');document.querySelectorAll('.hall-fade').forEach(e => e.classList.add('is-seen'));await document.fonts.ready});

test('engine2 screenshots', async ({browser}) => {
 test.setTimeout(180000);
 await mkdir(dir, {recursive: true});
 for (const [name, width, height] of [['desktop', 1440, 900], ['phone', 375, 812]] as const) {
  const page = await browser.newPage({viewport: {width, height}, deviceScaleFactor: 2});
  await stubYouTube(page);
  await page.goto('/ru/projects/part/');await settle(page);
  if (name === 'desktop') {
   const play = page.locator('#credo .play-inline').first();
   await play.evaluate(el => el.scrollIntoView({block: 'center'}));await page.waitForTimeout(500);
   await play.click();await expect(play).toHaveAttribute('aria-pressed', 'true');
   await page.screenshot({path: `${dir}/engine2-inline-play.png`});
  }
  const term = page.locator('.gloss-ref[data-pop="gloss-tintinnabuli"]').first();
  await term.evaluate(el => el.scrollIntoView({block: 'center'}));await page.waitForTimeout(400);
  await term.click();await expect(page.locator('.pop-card')).toBeVisible();
  await page.screenshot({path: `${dir}/engine2-glossary-${name}.png`});
  await page.keyboard.press('Escape');
  const cite = page.locator('.cite-ref button').first();
  await cite.evaluate(el => el.scrollIntoView({block: 'center'}));await page.waitForTimeout(400);
  await cite.click();await expect(page.locator('.pop-card')).toBeVisible();
  await page.screenshot({path: `${dir}/engine2-source-${name}.png`});
  await page.keyboard.press('Escape');
  // A figure pair as the text renders it (the part page has no photos yet; two images of other stories stand in).
  const media = Object.values(JSON.parse(await readFile('src/generated.json', 'utf8')).media as Record<string, {src: string; width: number; height: number}>).slice(0, 2);
  await page.locator('#credo .text-block').first().evaluate((el, m) => {
   const fig = (x: {src: string; width: number; height: number}, i: number) => `<figure class="text-figure"><img src="${x.src}" alt="" width="${x.width}" height="${x.height}"><figcaption><span class="fig-caption">Подпись к снимку ${i + 1}</span><span class="fig-credit">Фото: архив</span></figcaption></figure>`;
   el.querySelector('p')!.insertAdjacentHTML('afterend', `<div class="figure-row">${m.map(fig).join('')}</div>`);
  }, media);
  const row = page.locator('.figure-row');
  await row.evaluate(el => el.scrollIntoView({block: 'center'}));await page.waitForTimeout(800);
  await page.screenshot({path: `${dir}/engine2-figures-${name}.png`});
  // Composer, both forms.
  const composer = page.locator('[data-composer]');
  await composer.evaluate(el => el.scrollIntoView({block: 'start'}));
  await composer.locator('input[name=name]').fill('Алине');
  await composer.locator('input[name=title]').fill('Свет над тихой водой');
  await composer.locator('select[name=length]').selectOption('2');
  await composer.locator('button.composer-go').click();
  await expect(composer.locator('.composer-sheet')).toHaveClass(/is-engraved/, {timeout: 20000});
  await composer.locator('.composer-form').evaluate(el => el.scrollIntoView({block: 'start'}));await page.waitForTimeout(600);
  await page.screenshot({path: `${dir}/engine2-composer-free-${name}.png`, fullPage: false});
  await composer.locator('.composer-sheet').evaluate(el => el.scrollIntoView({block: 'start'}));await page.waitForTimeout(600);
  await page.screenshot({path: `${dir}/engine2-composer-free-sheet-${name}.png`});
  await composer.locator('.composer-switch label', {hasText: 'По словам'}).click();
  await composer.locator('textarea[name=text]').fill('Свет над водой, тишина. Господи, помилуй.');
  await composer.locator('button.composer-go').click();
  await expect(composer.locator('.composer-sheet .abcjs-lyric').first()).toBeAttached({timeout: 20000});
  await composer.locator('.composer-form').evaluate(el => el.scrollIntoView({block: 'start'}));await page.waitForTimeout(600);
  await page.screenshot({path: `${dir}/engine2-composer-words-${name}.png`});
  await composer.locator('.composer-sheet').evaluate(el => el.scrollIntoView({block: 'start'}));await page.waitForTimeout(600);
  await page.screenshot({path: `${dir}/engine2-composer-words-sheet-${name}.png`});
  const hash = await page.evaluate(() => location.hash);
  const shared = await browser.newPage({viewport: {width, height}, deviceScaleFactor: 2});
  await shared.goto(`/ru/projects/part/${hash}`);await settle(shared);
  await expect(shared.locator('.composer-sheet')).toHaveClass(/is-engraved/, {timeout: 20000});
  await shared.locator('.composer-intro').evaluate(el => el.scrollIntoView({block: 'start'}));await shared.waitForTimeout(800);
  await shared.screenshot({path: `${dir}/engine2-shared-${name}.png`});
  await shared.close();await page.close();
 }
});
