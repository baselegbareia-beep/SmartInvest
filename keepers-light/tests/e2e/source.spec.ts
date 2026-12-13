import { expect, test } from './helpers/fixtures';
import { eventsNamed, openGame, pinNight, reload } from './helpers/game';

/**
 * Where a visit came from (DESIGN.md section 10): `?source=` (or `utm_source`, `ref`) is read
 * once, reported with session_start, kept as the player's first source on their first visit,
 * and taken out of the address so that a reload is not counted as another arrival.
 */

test.beforeEach(async ({ context }) => {
  await pinNight(context, 3);
});

test('?source=reddit is reported, remembered as the first source, and leaves the address', async ({ page }) => {
  await openGame(page, { query: { source: 'reddit' } });
  const [first] = await eventsNamed(page, 'session_start');
  expect(first?.props).toMatchObject({ source: 'reddit', first_source: 'reddit' });
  await page.waitForFunction(() => location.search === '?e2e=1');

  await reload(page);
  const starts = await eventsNamed(page, 'session_start');
  expect(starts).toHaveLength(2);
  expect(starts[1]!.props).toMatchObject({ source: 'direct', first_source: 'reddit' });
});

test('an unsafe source arrives as direct', async ({ page }) => {
  await openGame(page, { query: { source: '<script>' } });
  const [first] = await eventsNamed(page, 'session_start');
  expect(first?.props).toMatchObject({ source: 'direct', first_source: 'direct' });
});
