import {test, expect, type Page} from '@playwright/test';

/** A stand-in for the YouTube IFrame API: records which video each player loads and what it is told. */
async function stubYouTube(page: Page) {
 await page.addInitScript(() => {
  type Events = {onReady?: (e: {target: unknown}) => void; onStateChange?: (e: {data: number}) => void};
  const log: {video: string; calls: string[]; state: number; destroyed: boolean}[] = [];
  (window as unknown as {ytLog: typeof log}).ytLog = log;
  class Player {
   entry: (typeof log)[number];events: Events;
   constructor(_el: HTMLElement, o: {videoId: string; events: Events}) {
    this.entry = {video: o.videoId, calls: [], state: -1, destroyed: false};log.push(this.entry);this.events = o.events;
    setTimeout(() => this.events.onReady?.({target: this}), 30);
   }
   private set(state: number) {if (this.entry.destroyed) return;this.entry.state = state;setTimeout(() => this.events.onStateChange?.({data: state}), 10)}
   playVideo() {this.entry.calls.push('play');this.set(1)}
   pauseVideo() {this.entry.calls.push('pause');this.set(2)}
   seekTo(s: number) {this.entry.calls.push(`seek ${s}`)}
   destroy() {this.entry.destroyed = true;this.entry.calls.push('destroy')}
  }
  (window as unknown as {YT: unknown}).YT = {Player};
 });
}
const log = (page: Page) => page.evaluate(() => (window as unknown as {ytLog: {video: string; calls: string[]; state: number; destroyed: boolean}[]}).ytLog);
const playing = async (page: Page) => (await log(page)).filter(p => !p.destroyed && p.state === 1).map(p => p.video);

test('part: a click always plays the clicked recording, even when another one is paused in the player', async ({page}) => {
 await stubYouTube(page);
 await page.goto('/projects/part/');
 const lists = page.locator('section.playlist:not(.playlist-inline)');
 const first = lists.nth(0).locator('[data-dock]').first(), second = lists.nth(1).locator('[data-dock]').first();
 const [a, b] = [await first.getAttribute('data-dock'), await second.getAttribute('data-dock')];
 expect(a).not.toBe(b);
 await first.click();
 await expect.poll(() => playing(page)).toEqual([a]);
 // Pause it from the dock, then pick the first recording of another playlist (same position).
 await page.locator('.dock-toggle').click();
 await expect.poll(async () => (await log(page)).at(-1)!.state).toBe(2);
 await second.click();
 await expect.poll(() => playing(page)).toEqual([b]);
 const entries = await log(page);
 expect(entries.at(-1)!.video).toBe(b);
 expect(entries.at(-1)!.calls).toContain('seek 0');
 expect(entries.filter(e => e.video === a).every(e => e.destroyed && !e.calls.slice(e.calls.indexOf('pause')).includes('play'))).toBe(true);
 await expect(page.locator('.dock-title')).toHaveText((await second.getAttribute('data-title'))!);
 // A second click on the loaded recording pauses it; a third resumes it.
 await second.click();
 await expect.poll(async () => (await log(page)).at(-1)!.state).toBe(2);
 await second.click();
 await expect.poll(() => playing(page)).toEqual([b]);
 // Quick clicks while the API is still loading: only the last one plays.
 const items = lists.nth(1).locator('[data-dock]');
 if (await items.count() > 1) {
  await items.nth(1).click();await first.click();
  await expect.poll(() => playing(page)).toEqual([a]);
 }
});

test('part: an inline ▶ plays its track in the dock and turns into ❚❚ while it plays', async ({page}) => {
 await stubYouTube(page);
 await page.goto('/ru/projects/part/');
 const button = page.locator('#credo .play-inline').first();
 await button.scrollIntoViewIfNeeded();
 await expect(button).toHaveText(/▶/);
 const id = await button.getAttribute('data-dock');
 await button.click();
 await expect.poll(() => playing(page)).toEqual([id]);
 await expect(button).toHaveText('');
 await expect(button).toHaveAttribute('aria-pressed', 'true');
 await expect(page.locator('.dock-title')).toHaveText((await button.getAttribute('data-title'))!);
 await button.click();
 await expect(button).toHaveText(/▶/);
 await expect.poll(async () => (await log(page)).at(-1)!.state).toBe(2);
});

test('part: glossary and source cards open on hover, tap and focus, stay on screen and close', async ({page}, info) => {
 await stubYouTube(page);
 await page.goto('/ru/projects/part/');
 const term = page.locator('.gloss-ref[data-pop="gloss-tintinnabuli"]').first();
 await term.scrollIntoViewIfNeeded();
 const card = page.locator('.pop-card');
 const inView = async () => {const b = (await card.boundingBox())!;const w = page.viewportSize()!.width;expect(b.x).toBeGreaterThanOrEqual(0);expect(b.x + b.width).toBeLessThanOrEqual(w)};
 if (info.project.name === '1440') {
  await term.hover();
  await expect(card).toBeVisible();
  await expect(term).toHaveAttribute('aria-expanded', 'true');
  await page.mouse.move(5, 5);
  await expect(card).toBeHidden();
 }
 // Tap (click) opens it; it holds a play button for its track.
 await term.click();
 await expect(card).toBeVisible();await inView();
 await expect(card.locator('.play-inline')).toHaveCount(1);
 await card.locator('.play-inline').click();
 await expect.poll(() => playing(page)).toHaveLength(1);
 await expect(card.locator('.play-inline')).toHaveAttribute('aria-pressed', 'true');
 await page.keyboard.press('Escape');
 await expect(card).toBeHidden();
 // Only one card at a time; a tap outside closes it.
 const other = page.locator('.gloss-ref[data-pop="gloss-dodecaphony"]').first();
 await other.scrollIntoViewIfNeeded();
 await other.click();await expect(card).toBeVisible();await inView();
 const cite = page.locator('.cite-ref button').first();
 await cite.scrollIntoViewIfNeeded();
 await cite.click();
 await expect(card).toBeVisible();await inView();
 await expect(page.locator('[aria-expanded=true]')).toHaveCount(1);
 await expect(card.locator('.pop-link a')).toHaveAttribute('target', '_blank');
 await expect(card.locator('.pop-link a')).toHaveText(/Источник/);
 await page.mouse.click(5, 300);
 await expect(card).toBeHidden();
 // Keyboard focus opens it as well.
 await other.focus();
 await expect(card).toBeVisible();
});
