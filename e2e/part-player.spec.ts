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
