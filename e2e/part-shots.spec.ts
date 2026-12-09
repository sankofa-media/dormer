import {test, expect} from '@playwright/test';
import {mkdir} from 'node:fs/promises';

/** Screenshots of the hall theme for review: the top, a score sheet and the darkened end with the composer. */
for (const [name, width, height] of [['desktop', 1440, 900], ['phone', 390, 844]] as const)
 for (const lang of ['ru', 'en'] as const)
  test(`part screenshots, ${name}, ${lang}`, async ({browser}) => {
   test.setTimeout(90000);
   const dir = 'test-results/part-shots';await mkdir(dir, {recursive: true});
   const page = await browser.newPage({viewport: {width, height}, deviceScaleFactor: name === 'phone' ? 2 : 1});
   const prefix = lang === 'ru' ? '/ru' : '';
   await page.goto(`${prefix}/projects/part/`);
   await page.evaluate(() => document.fonts.ready);
   await page.waitForTimeout(1200);
   await page.screenshot({path: `${dir}/part-${name}-${lang}-1-top.png`});
   const sheet = page.locator('[data-score]').first();
   await sheet.evaluate(el => el.scrollIntoView({block: 'center'}));
   await expect(sheet).toHaveClass(/is-engraved/, {timeout: 20000});
   await page.waitForTimeout(3800);
   await page.screenshot({path: `${dir}/part-${name}-${lang}-2-score.png`});
   const composer = page.locator('[data-composer]');
   await composer.evaluate(el => el.scrollIntoView({block: 'start'}));
   await composer.locator('input[name=name]').fill(lang === 'ru' ? 'Алине' : 'Alina');
   await composer.locator('input[name=title]').fill(lang === 'ru' ? 'Свет над тихой водой' : 'Light over still water');
   await composer.locator('button.composer-go').click();
   await expect(composer.locator('.composer-sheet')).toHaveClass(/is-engraved/, {timeout: 20000});
   await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
   await page.waitForTimeout(4200);
   await composer.locator('.composer-sheet').evaluate(el => el.scrollIntoView({block: 'center'}));
   await page.waitForTimeout(3800);
   await page.screenshot({path: `${dir}/part-${name}-${lang}-3-end.png`});
   await page.close();
  });
