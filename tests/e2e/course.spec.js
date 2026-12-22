import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { noOverflow } from './helpers.js';

const index = JSON.parse(readFileSync(new URL('../../data/course/index.json', import.meta.url)));
const allModules = index.domains.flatMap((d) => d.modules.map((id) => [d.n, id]));

test('Study links to the Deep Course, which lists all eight domains', async ({ page }) => {
  await page.goto('/#/study');
  await page.locator('#course-link').click();
  await expect(page.getByRole('heading', { level: 2 })).toHaveText('Deep Course');
  await expect(page.locator('[data-course-domain]')).toHaveCount(8);
  await expect(page.locator('[data-course-domain="1"]')).toContainText('0 of 12 mastered');
  await noOverflow(page);
});

test('a domain page shows the big picture, map and every module', async ({ page }) => {
  await page.goto('/#/course/1');
  await expect(page.locator('[data-module-link]')).toHaveCount(12);
  await expect(page.locator('figure.diagram')).toHaveCount(1);
  await noOverflow(page);
});

for (const [n, id] of allModules) {
  test(`module ${id} renders without overflow and its diagrams respond`, async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`/#/course/${n}/${id}`);
    await expect(page.locator(`[data-module="${id}"]`)).toBeVisible();
    const first = page.locator('figure.diagram [data-node]').first();
    await first.click();
    await expect(page.locator('.dg-detail').first()).not.toContainText('Tap');
    const figs = page.locator('figure.diagram');
    for (let i = 1; i < await figs.count(); i++) {
      await figs.nth(i).locator('[data-node]').first().click();
      await expect(figs.nth(i).locator('.dg-detail')).not.toContainText('Tap');
    }
    await noOverflow(page);
    expect(errors).toEqual([]);
  });
}

test('order challenge, recall and Board challenge lead to mastery', async ({ page }) => {
  await page.goto('/#/course/1/1.6');
  await page.locator('[data-sequence]').click();
  const n = await page.locator('[data-seq]').count();
  // A wrong first tap is rejected, then the right order completes.
  await page.locator('[data-seq="1"]').click();
  await expect(page.locator('.seq p').first()).toContainText('Not yet');
  for (let i = 0; i < n; i++) await page.locator(`[data-seq="${i}"]`).click();
  await expect(page.locator('.seq p').first()).toContainText('Done, with 1 slip');

  await page.locator('[data-start-recall]').click();
  while (await page.locator('[data-reveal]').count()) {
    await page.locator('[data-reveal]').click();
    await page.locator('[data-recall="knew"]').click();
  }
  await expect(page.locator('.recall .verdict')).toContainText('6 of 6');

  await page.locator('[data-start-board]').click();
  while (await page.locator('.board-opt').count()) {
    await page.locator('.board-opt[data-verdict-key="best"]').click();
    await expect(page.locator('.board .verdict')).toHaveText('Best answer');
    await page.locator('[data-next-stage]').click();
  }
  await expect(page.locator('[data-ruling]')).toHaveAttribute('data-ruling', 'pass');

  await page.goto('/#/course/1');
  await expect(page.locator('[data-module-link="1.6"]')).toContainText('Mastered');
  await page.goto('/#/course');
  await expect(page.locator('[data-course-domain="1"]')).toContainText('1 of 12 mastered');
});

test('a wrong Board call shows what the Board wanted', async ({ page }) => {
  await page.goto('/#/course/1/1.9');
  await page.locator('[data-start-board]').click();
  await page.locator('.board-opt[data-verdict-key="wrong"]').first().click();
  await expect(page.locator('.board .verdict')).toHaveText('Wrong call');
  await expect(page.locator('.board')).toContainText('The Board wanted:');
});

test('2027-only sections are marked as outside a 2024 target date', async ({ page }) => {
  await page.goto('/#/course/1/1.1');
  await expect(page.locator('.outline-tag.off')).toContainText('New in 2027 outline');
});
