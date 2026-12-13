import type { Mechanic } from '../config/game';

/**
 * Discoveries: the first time a mechanic is on a player's board, the keeper's note about it is
 * shown before the board and then kept in the journal. `text` is the keeper's voice; `rule` says
 * the same thing plainly in one sentence, so nobody has to decode the story to play.
 * `inSentence` is the mechanic's name as it stands inside a sentence ("for trying mirrors").
 */
export interface Discovery {
  id: Mechanic;
  title: string;
  inSentence: string;
  text: string;
  rule: string;
}

export const DISCOVERIES: Record<Mechanic, Discovery> = {
  mirror: {
    id: 'mirror',
    title: 'Mirrors',
    inSentence: 'mirrors',
    text:
      'Someone has set sheets of polished tin on posts along the north path, each turned at an angle. The line of light will not pass through them. It bends, always the same way, and I have stopped arguing with it.',
    rule: 'A mirror turns your line. You cannot go straight across one: you leave by the side it reflects you to.',
  },
  fog: {
    id: 'fog',
    title: 'Fog',
    inSentence: 'fog',
    text:
      'The fog came up off the water before I had the second lantern lit, and I could not make myself walk into it. It draws back from a lit lantern, about the width of one house all round. So: light first, then walk.',
    rule: 'You cannot step into fog. Lighting a lantern clears the fog on the tiles around it.',
  },
  bridge: {
    id: 'bridge',
    title: 'Bridges',
    inSentence: 'bridges',
    text:
      'Planks have been laid over the channels. They carry you across and nowhere else: on at one end, off at the other, no turning halfway. The sea is patient with people who try.',
    rule: 'A bridge is crossed in a straight line: step on at one end and leave by the other.',
  },
};

/** The order discoveries are listed in the journal. */
export const DISCOVERY_ORDER: Mechanic[] = ['mirror', 'fog', 'bridge'];
