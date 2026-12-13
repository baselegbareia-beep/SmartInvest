import { describe, expect, it } from 'vitest';
import { MORE } from '../../../src/content/strings';
import type { MoreVM } from '../../../src/app/state';
import { licencesVM } from '../../../src/app/viewModels';
import { createWorld, LICENCES_TEXT, veteran, type World, type WorldOptions } from './helpers';

/**
 * platform-10: the licence notices can be read in the game. Every build carries `licenses.txt`
 * next to its index.html; More shows it under About, in a block that is closed until the player
 * opens it. The file is read on the first opening, never before.
 */

function inMore(options: WorldOptions = {}): World {
  const world = createWorld({ seed: veteran, ...options });
  world.dispatch({ type: 'tab', tab: 'more' });
  return world;
}

const licences = (world: World): MoreVM['licences'] => world.state().more.licences;
const toggle = (world: World): void => world.dispatch({ type: 'licences' });

describe('the licence notices in More', () => {
  it('are closed by default, and nothing is read until they are opened', async () => {
    const world = inMore();
    await world.settle();
    expect(licences(world)).toEqual({ state: 'closed', text: '' });
    expect(world.port.readPaths).toEqual([]);
  });

  it('the first opening reads the file beside the game: one quiet line, then the notices as they are', async () => {
    const world = inMore({ prepare: (fakes) => (fakes.port.hold = true) });
    toggle(world);
    expect(licences(world)).toEqual({ state: 'loading', text: 'Opening the licence notices.' });
    expect(world.port.readPaths).toEqual(['licenses.txt']);

    world.port.release();
    await world.settle();
    expect(licences(world)).toEqual({ state: 'ready', text: LICENCES_TEXT });
    expect(licences(world).text).toContain('Phaser');
    expect(licences(world).text).toContain('SIL Open Font License');
  });

  it('closed and opened again, they are shown at once: the file is read once in a visit', async () => {
    const world = inMore();
    toggle(world);
    await world.settle();
    toggle(world);
    expect(licences(world)).toEqual({ state: 'closed', text: '' });
    toggle(world);
    expect(licences(world)).toEqual({ state: 'ready', text: LICENCES_TEXT });
    expect(world.port.readPaths).toHaveLength(1);
  });

  it('a file that cannot be read gives one sentence saying where the notices are, and is asked for again next time', async () => {
    const world = inMore({ prepare: (fakes) => (fakes.port.files = {}) });
    toggle(world);
    await world.settle();
    expect(licences(world)).toEqual({ state: 'missing', text: MORE.licencesMissing });
    expect(MORE.licencesMissing).toBe('The notices could not be opened here; they are in the file licenses.txt, beside the game.');

    // The file is there after all (the network came back): closing and opening the block finds it.
    world.port.files = { 'licenses.txt': LICENCES_TEXT };
    toggle(world);
    toggle(world);
    expect(licences(world).state).toBe('loading');
    await world.settle();
    expect(licences(world)).toEqual({ state: 'ready', text: LICENCES_TEXT });
    expect(world.port.readPaths).toHaveLength(2);
  });

  it('a file with nothing in it is no notice', async () => {
    const world = inMore({ prepare: (fakes) => (fakes.port.files = { 'licenses.txt': ' \n' }) });
    toggle(world);
    await world.settle();
    expect(licences(world).state).toBe('missing');
  });

  it('closed while the file is still being read, the block stays closed and has the notices when it is opened', async () => {
    const world = inMore({ prepare: (fakes) => (fakes.port.hold = true) });
    toggle(world);
    toggle(world);
    expect(licences(world).state).toBe('closed');
    // Opened again before the answer: still the one request.
    toggle(world);
    expect(licences(world).state).toBe('loading');
    toggle(world);
    world.port.release();
    await world.settle();
    expect(licences(world)).toEqual({ state: 'closed', text: '' });
    toggle(world);
    expect(licences(world)).toEqual({ state: 'ready', text: LICENCES_TEXT });
    expect(world.port.readPaths).toHaveLength(1);
  });

  it('licencesVM: the four states', () => {
    expect(licencesVM(false, 'notices')).toEqual({ state: 'closed', text: '' });
    expect(licencesVM(true, undefined)).toEqual({ state: 'loading', text: MORE.licencesLoading });
    expect(licencesVM(true, null)).toEqual({ state: 'missing', text: MORE.licencesMissing });
    expect(licencesVM(true, 'notices')).toEqual({ state: 'ready', text: 'notices' });
  });
});
