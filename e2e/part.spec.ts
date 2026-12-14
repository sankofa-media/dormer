import {test, expect, type Page} from '@playwright/test';
import {readFile} from 'node:fs/promises';

/** Count what the page asks of Web Audio, so the test can see sound being scheduled. */
async function watchAudio(page: Page) {
 await page.addInitScript(() => {
  const w = window as unknown as {audio: {contexts: AudioContext[]; sources: number}};
  w.audio = {contexts: [], sources: 0};
  const Original = window.AudioContext;
  window.AudioContext = class extends Original {constructor(o?: AudioContextOptions) {super(o);w.audio.contexts.push(this)}} as typeof AudioContext;
  const create = AudioContext.prototype.createBufferSource;
  AudioContext.prototype.createBufferSource = function (this: AudioContext) {w.audio.sources++;return create.call(this)};
 });
}
const audio = (page: Page) => page.evaluate(() => {const a = (window as unknown as {audio: {contexts: AudioContext[]; sources: number}}).audio;return {state: a.contexts[0]?.state, sources: a.sources}});

test('part: a score sheet plays with its voices, and the composer writes, shares and exports a melody', async ({page}, info) => {
 test.setTimeout(120000);
 await watchAudio(page);
 const errors: string[] = [];page.on('pageerror', e => errors.push(e.message));
 await page.goto('/projects/part/');
 await expect(page.locator('main.theme-hall')).toBeVisible();
 // Unlisted: built and reachable, but not indexed by search.
 await expect(page.locator('meta[name=robots][content=noindex]')).toHaveCount(1);
 await expect(page.locator('[data-pagefind-body]')).toHaveCount(0);

 const sheet = page.locator('[data-score]').first();
 await sheet.scrollIntoViewIfNeeded();
 await expect(sheet).toHaveClass(/is-engraved/, {timeout: 20000});
 await expect(sheet.locator('svg .ink-T').first()).toBeAttached();
 await expect(sheet.locator('svg .ink-M').first()).toBeAttached();
 // Buttons are reachable from the keyboard and big enough to hit.
 const play = sheet.locator('.sheet-play');
 const box = (await play.boundingBox())!;expect(box.width).toBeGreaterThanOrEqual(24);expect(box.height).toBeGreaterThanOrEqual(24);
 await play.focus();await page.keyboard.press('Enter');
 await expect(play).toHaveAttribute('data-state', 'playing', {timeout: 30000});
 await expect.poll(async () => (await audio(page)).state).toBe('running');
 expect((await audio(page)).sources).toBeGreaterThan(10);
 await expect(sheet.locator('.is-sounding').first()).toBeAttached({timeout: 10000});
 // The voice toggle: melody only, then together again.
 const melody = sheet.locator('[data-voices=m]');
 await melody.click();
 await expect(melody).toHaveAttribute('aria-pressed', 'true');
 await expect(sheet.locator('[data-voices=all]')).toHaveAttribute('aria-pressed', 'false');
 await expect(sheet).toHaveAttribute('data-mix', 'm');
 await sheet.locator('[data-voices=all]').click();
 await play.click();
 await expect(play).toHaveAttribute('data-state', 'idle');

 // Composer: the words write the music.
 const composer = page.locator('[data-composer]');
 await composer.scrollIntoViewIfNeeded();
 await composer.locator('button.composer-go').click();
 await expect(composer.locator('.composer-status')).toContainText('dedicated');
 await composer.locator('input[name=name]').fill('Alina');
 await composer.locator('input[name=title]').fill('Light over still water');
 await composer.locator('select[name=instrument]').selectOption('bells');
 await composer.locator('select[name=mode]').selectOption('down-to');
 await composer.locator('button.composer-go').click();
 const out = composer.locator('.composer-sheet');
 await expect(out).toHaveClass(/is-engraved/, {timeout: 20000});
 await expect(out.locator('.composer-title')).toHaveText('Light over still water');
 await expect(out.locator('.composer-dedication')).toHaveText('for Alina');
 await expect(out.locator('.sheet-music svg')).not.toContainText('Alina');
 const hash = await page.evaluate(() => location.hash);
 expect(hash).toMatch(/^#melody&/);
 expect(hash).toContain('i=bells');
 const engraving = await out.locator('.sheet-music svg').innerHTML();

 await out.locator('.sheet-play').click();
 await expect(out.locator('.sheet-play')).toHaveAttribute('data-state', 'playing', {timeout: 30000});
 await out.locator('.sheet-play').click();

 const [midi] = await Promise.all([page.waitForEvent('download'), out.locator('[data-action=midi]').click()]);
 expect(midi.suggestedFilename()).toBe('light-over-still-water.mid');
 const bytes = await readFile((await midi.path())!);
 expect(bytes.subarray(0, 4).toString('latin1')).toBe('MThd');
 const [png] = await Promise.all([page.waitForEvent('download'), out.locator('[data-action=png]').click()]);
 const image = await readFile((await png.path())!);
 expect(image.subarray(1, 4).toString('latin1')).toBe('PNG');
 expect(image.length).toBeGreaterThan(20000);

 // The shared link: whoever opens it gets the same melody.
 const second = await page.context().newPage();
 await second.goto(`/projects/part/${hash}`);
 const again = second.locator('.composer-sheet');
 await expect(again).toHaveClass(/is-engraved/, {timeout: 20000});
 await expect(second.locator('select[name=instrument]')).toHaveValue('bells');
 await expect(second.locator('select[name=mode]')).toHaveValue('down-to');
 expect(await again.locator('.sheet-music svg').innerHTML()).toBe(engraving);
 // The shared link opens with an intro that says what this is and links to the chapter on the method.
 const intro = second.locator('.composer-intro');
 await expect(intro).toBeVisible();
 await expect(intro).toContainText('This melody was composed on this page by the rules of tintinnabuli');
 await expect(intro.locator('a[href="#alina"]')).toHaveText('tintinnabuli');
 expect(await intro.evaluate(el => {const r = el.getBoundingClientRect();return r.top >= -2 && r.top < innerHeight})).toBe(true);
 await second.close();
 expect(errors).toEqual([]);
 expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
 void info;
});

test('part: Russian interface strings and the bottom player pauses for a sheet', async ({page}) => {
 test.setTimeout(60000);
 await page.goto('/ru/projects/part/');
 const sheet = page.locator('[data-score]').first();
 await sheet.scrollIntoViewIfNeeded();
 await expect(sheet.locator('[data-voices=m]')).toHaveText('мелодия');
 await expect(sheet.locator('[data-voices=t]')).toHaveText('трезвучие');
 await expect(sheet.locator('[data-voices=all]')).toHaveText('вместе');
 await expect(sheet.locator('.sheet-play')).toHaveText(/Слушать/);
 // A sheet that starts to sound announces itself; the dock listens for this event.
 const heard = page.evaluate(() => new Promise<string>(r => addEventListener('dormer:audio', e => r((e as CustomEvent).detail.source), {once: true})));
 await sheet.locator('.sheet-play').click();
 expect(await heard).toBe('sheet');
 await expect(sheet.locator('.sheet-play')).toHaveAttribute('data-state', 'playing', {timeout: 30000});
 // When the dock starts a recording, the sheet stops.
 await page.evaluate(() => dispatchEvent(new CustomEvent('dormer:audio', {detail: {source: 'dock'}})));
 await expect(sheet.locator('.sheet-play')).toHaveAttribute('data-state', 'idle');
});

test('part: engraved sheets carry no abcjs warnings such as "pitch is undefined"', async ({page}) => {
 test.setTimeout(90000);
 const debug: string[] = [];page.on('console', m => {if (/Debug msg/.test(m.text())) debug.push(m.text())});
 for (const prefix of ['', '/ru']) {
  await page.goto(`${prefix}/projects/part/`);
  for (const sheet of await page.locator('[data-score]').all()) {await sheet.scrollIntoViewIfNeeded();await expect(sheet).toHaveClass(/is-engraved/, {timeout: 20000})}
  // A long composed piece with the slowest breath writes the longest rests.
  const composer = page.locator('[data-composer]');
  await composer.scrollIntoViewIfNeeded();
  await composer.locator('input[name=name]').fill('Alina');
  await composer.locator('input[name=title]').fill('Light over still water');
  await composer.locator('select[name=breath]').selectOption('3');
  await composer.locator('button.composer-go').click();
  await expect(composer.locator('.composer-sheet')).toHaveClass(/is-engraved/, {timeout: 20000});
  expect(await page.locator('main').innerText()).not.toContain('undefined');
  expect(await page.locator('svg text', {hasText: 'undefined'}).count()).toBe(0);
 }
 expect(debug).toEqual([]);
});

test('part: the composer sets the words of the reader one syllable per note, and a shared link reopens them', async ({page}) => {
 test.setTimeout(90000);
 await page.goto('/ru/projects/part/');
 const composer = page.locator('[data-composer]');
 await composer.scrollIntoViewIfNeeded();
 await expect(composer.locator('.composer-switch')).toContainText('Без слов');
 await expect(composer.locator('.composer-length')).toBeVisible();
 await expect(composer.locator('.composer-text')).toBeHidden();
 await composer.locator('.composer-switch label', {hasText: 'По словам'}).click();
 await expect(composer.locator('.composer-text')).toBeVisible();
 await expect(composer.locator('.composer-text > span')).toHaveText('Текст');
 await expect(composer.locator('.composer-length')).toBeHidden();
 await composer.locator('input[name=name]').fill('Алине');
 await composer.locator('input[name=title]').fill('Вечер');
 await composer.locator('textarea[name=text]').fill('Свет над водой, тишина.');
 await composer.locator('button.composer-go').click();
 const out = composer.locator('.composer-sheet');
 await expect(out).toHaveClass(/is-engraved/, {timeout: 20000});
 await expect(out.locator('.composer-title')).toHaveText('Вечер');
 await expect(out.locator('.composer-dedication')).toHaveText('посвящается Алине');
 const lyrics = await out.locator('.sheet-music svg .abcjs-lyric').allTextContents();
 expect(lyrics.map(x => x.replace(/-$/, '')).join(' ')).toBe('Свет над во дой ти ши на');
 await expect(composer.locator('.composer-intro')).toBeHidden();
 const hash = await page.evaluate(() => location.hash);
 expect(hash).toContain('f=words');
 const second = await page.context().newPage();
 await second.goto(`/ru/projects/part/${hash}`);
 await expect(second.locator('.composer-sheet')).toHaveClass(/is-engraved/, {timeout: 20000});
 await expect(second.locator('.composer-intro')).toContainText('Эту мелодию сочинили на этой странице по правилам tintinnabuli');
 await expect(second.locator('textarea[name=text]')).toHaveValue('Свет над водой, тишина.');
 await expect(second.locator('input[name=form][value=words]')).toBeChecked();
 await second.close();
});
