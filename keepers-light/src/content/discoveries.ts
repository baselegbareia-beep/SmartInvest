import type { Mechanic } from '../config/game';

/**
 * Discoveries: the first time a mechanic is on a player's board, the board teaches it in one line
 * under it (`teach`), and the keeper's note about it waits in the journal. `text` is the keeper's
 * voice; `rule` says the same thing plainly in one sentence, so nobody has to decode the story to
 * play. `teach` is shorter still: what to do on the board in front of you.
 */
export interface Discovery {
  id: Mechanic;
  title: string;
  text: string;
  rule: string;
  teach: string;
}

export const DISCOVERIES: Record<Mechanic, Discovery> = {
  mirror: {
    id: 'mirror',
    title: 'Mirrors',
    text:
      'Someone has set sheets of polished tin on posts along the north path, each turned at an angle. The line of light will not pass through them. It bends, always the same way, and I have stopped arguing with it.',
    rule: 'A mirror turns your line. You cannot go straight across one: you leave by the side it reflects you to.',
    teach: 'A mirror turns your line: leave it by the side it reflects you to.',
  },
  fog: {
    id: 'fog',
    title: 'Fog',
    text:
      'The fog came up off the water before I had the second lantern lit, and I could not make myself walk into it. It draws back from a lit lantern, about the width of one house all round. So: light first, then walk.',
    rule: 'You cannot step into fog. Lighting a lantern clears the fog on the tiles around it.',
    teach: 'Fog: you cannot step into it. A lit lantern clears the fog around it.',
  },
  bridge: {
    id: 'bridge',
    title: 'Bridges',
    text:
      'Planks have been laid over the channels. They carry you across and nowhere else: on at one end, off at the other, no turning halfway. The sea is patient with people who try.',
    rule: 'A bridge is crossed in a straight line: step on at one end and leave by the other.',
    teach: 'A bridge is crossed straight: on at one end, off at the other.',
  },
};

/**
 * The order the mechanics first appear in (GAME.mechanicDebutNight: fog, then mirrors, then
 * bridges): the journal lists the notes in it, and "How to play" the rules.
 */
export const DISCOVERY_ORDER: Mechanic[] = ['fog', 'mirror', 'bridge'];
