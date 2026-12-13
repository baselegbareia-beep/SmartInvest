/**
 * Chapter One of the keeper's journal: a prologue and 28 pages.
 *
 * Rules the plan sets for this text, enforced by tests/unit/meta/content.test.ts:
 *  - `short` is two or three sentences and ends with a question (the curiosity gap).
 *  - `more` is optional extra reading for those who want it; it never answers the question.
 * Pages are personal and in order: the player's Nth lit daily puzzle opens page N, whatever the
 * calendar says, so nobody ever reads the story out of sequence.
 */

export interface JournalPage {
  /** 0 is the prologue, shown at the end of the first-night boards. 1..28 are the chapter. */
  n: number;
  short: string;
  more: string;
}

export const CHAPTER_ONE = {
  id: 'chapter-1',
  title: 'The Last Lantern',
  island: 'Skerry Wick',
  complete:
    'Chapter One is complete. Every house on Skerry Wick is lit and the journal has no more pages. The next chapter is still being written. The nightly puzzle goes on.',
} as const;

export const PROLOGUE: JournalPage = {
  n: 0,
  short:
    'The last lantern went out at three in the morning. The keeper did not return. Those words open the journal on the lamp-room table, in ink older than everything after them, so who wrote the ending first?',
  more:
    'The harbour office gave you a key, a tin of matches and one instruction: light every lantern on Skerry Wick before dark, in a single unbroken walk, and never cross your own path. Nobody could say who made the rule. The journal was already open when you came in, with a pen laid across it, as if someone had stepped out for a moment. Each night you light the island, you may turn one page.',
};

export const PAGES: JournalPage[] = [
  {
    n: 1,
    short:
      'The supply boat left me on the quay at dusk, and nobody came down to meet it. Every lantern on the island was cold, yet every wick was freshly trimmed. If the last keeper is gone, who trimmed them?',
    more:
      'I carried my trunk up myself. The cottage door was unlocked, the kettle full, the bed made with the blanket folded back. On the table lay this journal with one line already written at the top of the first page, and I have left it where it was. I lit the lanterns in the order the standing orders give, one long walk from the quay to the tower, and slept with my boots on.',
  },
  {
    n: 2,
    short:
      'I lit them all again tonight and counted my steps home. Forty-one going down to the harbour, forty-three coming back. Where did the path find two more steps?',
    more:
      "I am not a careless counter. I was a surveyor's chainman for six years before the Board took me on, and I can pace a hundred yards to within a hand. I walked it a third time by daylight: forty-one, both ways. Whatever lengthens the path does it after dark, and only on the way home.",
  },
  {
    n: 3,
    short:
      'The boat that brought me has not come back, and the harbour office does not answer my lamp. Tonight a light blinked far out on the water, three long and one short, where no chart puts anything. What is burning out there?',
    more:
      "I checked all four charts in the drawer and the big one pinned over the desk. Open water for eleven miles, then the Sisters, which are bare rock and carry no light. This one sat low, close to the sea, and the colour was wrong for a ship's lamp: too white, and steady between its flashes, like something that had been burning a long time.",
  },
  {
    n: 4,
    short:
      'I answered the far light with my own lamp: three long, one short. It replied before I had finished. How did it know what I was going to say?',
    more:
      'I tried again an hour later with a pattern of my own invention: two short, a long, two short. The reply began on my second flash and matched me to the end. I tried a third time and stopped halfway. The light out there finished the pattern for me, the way a friend finishes your sentence.',
  },
  {
    n: 5,
    short:
      'There are wet footprints on the gallery, eighty feet above the sea. Bare feet, small, and they lead to the lamp and stop, with none leading away. Who climbs a lighthouse and does not climb down?',
    more:
      'The gallery door bolts from the inside, and the bolt was shot. I measured a print against my hand: it would fit inside my palm. The water in them was salt. By the time I came back with a cloth they had dried, and each one had left a faint ring of white on the iron, which I cannot scrub off.',
  },
  {
    n: 6,
    short:
      'Marta at the chapel house says the keeper before me kept a journal like this one. She would not say what became of it, and she looked at the floor the whole time. What is she afraid I will read?',
    more:
      'She is the only neighbour who opens her door. The rest of the houses show a light at dusk and nothing else: no smoke, no washing, no voices. Marta gave me tea and asked how many nights I had been here. When I said six she nodded as if I had confirmed something, and counted on her fingers under the table, where she thought I could not see.',
  },
  {
    n: 7,
    short:
      'The lanterns only stay lit when I walk the whole island in one unbroken line. If I cross my own path, they gutter and die behind me. I did not make this rule, so who did?',
    more:
      'I tested it tonight, deliberately. I lit the harbour row, doubled back over my own steps to fetch a forgotten glove, and watched nine flames sink to nothing one after another, as if a hand were passing down the row. Lit in a single walk, start to finish, they burn until morning. The standing orders say only: one line. They do not say why.',
  },
  {
    n: 8,
    short:
      'Under the boards beneath my cot there is a tin box, and in it a journal in a hand I do not know. Its first line is the first line of this one, word for word, and I wrote neither. How can two books begin with the same ending?',
    more:
      "The tin is a ship's biscuit tin, soldered shut and cut open again more than once. The journal inside is the same make as mine, with the same Board stamp on the cover, but the paper has gone brown. I read ten pages by the stove. His supply boat was late too. He counted his steps too. I have stopped reading for tonight, because I would like to believe I am the first to notice any of this.",
  },
  {
    n: 9,
    short:
      'The old journal counts twenty-eight houses. I count twenty-seven, and I have walked the island twice today. Which house am I failing to see?',
    more:
      'I made a list on the back of a chart, with a tick for every door: the harbour row, the two by the net sheds, the chapel house, the four on the north stair, and so on. Twenty-seven ticks. Then I counted the lights from the gallery after dusk, slowly, pointing at each. Twenty-eight. I counted again with my other hand and got twenty-eight again.',
  },
  {
    n: 10,
    short:
      'Fog came in tonight like a closing door. Inside it the light on the water looked near enough to touch, and I heard oars the whole night through. Why did nobody land?',
    more:
      'It was the thick kind, that beads on your sleeve and muffles your own footsteps. Each lantern kept a small clear room around itself, a few paces wide, and past that there was nothing. The oars went back and forth beyond the harbour mouth, steady and unhurried, a patient stroke. At dawn the fog lifted all at once, and the bay was empty and flat.',
  },
  {
    n: 11,
    short:
      'The old journal says the far light is a second tower, lit on the same night as mine, by two brothers. The Board has no record of it. Why would anyone strike a lighthouse from the books?',
    more:
      "He copied out an inscription he found scratched under the lamp-room sill: two names, one date, and the words 'so that each may see the other home'. I went and looked. The sill has been planed smooth and repainted, but if you lay a sheet over it and rub with charcoal, a few letters come up. One of the names begins with the same letter as mine.",
  },
  {
    n: 12,
    short:
      'A lantern by the north stair was burning blue when I reached it. I have never owned blue glass, and I had not lit it. I left it burning, because I am not sure I could have put it out, so whose flame is it?',
    more:
      'The glass was cold to the touch, although the flame stood an inch high. It gave a light like deep water, and things looked further away inside it. I walked on and finished the line. When I looked back from the tower, mine were all amber, a long warm thread, and in the middle of it that one blue stitch.',
  },
  {
    n: 13,
    short:
      'Marta brought bread and a warning: do not answer the far light on the twenty-eighth night. I asked what happens then. She asked me what night I thought it was, and why could I not tell her?',
    more:
      'I said thirteen, and then I was not sure. I have written a page each night, and there are thirteen pages, so it must be thirteen. Marta said the journal is a good clock and a poor witness. She would not come past the gate. She set the loaf on the wall, still warm, and told me the last keeper liked the crust and left the rest for the gulls.',
  },
  {
    n: 14,
    short:
      "By my count this is the fourteenth night, and the season is half gone. By the old journal's count its keeper was a night ahead of me by now. I have slept through every one of my nights, so where did the lost one go?",
    more:
      'I laid the two books side by side and matched them entry for entry. The late boat. The steps. The far light. The footprints. They agree until the ninth night, and then his runs on one ahead, as though he had lived a night I skipped. There is a page in mine, between the ninth and the tenth, that I do not remember leaving blank.',
  },
  {
    n: 15,
    short:
      'The footprints came again, and this time they left: down the stair, across the yard, into the sea. I followed them to the tide line, and the water was warm. What swims in warm water this far north?',
    more:
      "I put my hand in up to the wrist. Warm as a bath, in a patch no wider than a rowing boat, and cold as iron all around it. The warmth drifted slowly out towards the harbour mouth while I watched, the way a lamp's light moves over a wall when someone carries it past, and then I could not find it any more.",
  },
  {
    n: 16,
    short:
      'I rowed towards the far light at slack tide. After an hour of pulling, the island behind me had not grown any smaller. What kind of sea keeps you where you are?',
    more:
      'I am a fair hand in a boat, and there was no current to speak of. I picked a mark on shore, the chapel roof, and pulled straight away from it for a count of six hundred strokes. The roof stood exactly as large as when I began. The far light stood exactly as small. When I turned for home I was on the beach in forty strokes.',
  },
  {
    n: 17,
    short:
      "The old journal ends on its twenty-seventh night, in the middle of a sentence: 'Tonight I will leave the last lantern dark and see who comes to'. The next page has been cut out cleanly. Who needed that page more than I do?",
    more:
      'A razor did it, close to the binding, and carefully: the page behind is not even scored. Everything after it is blank. I held the blank pages up to the lamp one at a time, looking for the press of a pen, and on the very last there is a single dent, small and round, as if someone had set the nib down to begin and then thought better of it.',
  },
  {
    n: 18,
    short:
      'I found the twenty-eighth house. It stands behind the chapel, where I have walked a hundred times, and the brass plate on its door is green with age. Why does it carry my name?',
    more:
      "I would swear there was a wall there yesterday, and nettles. Tonight there is a path of swept flags and a door painted the Board's grey. The plate is fixed with four screws and the slots are filled with verdigris, so it has not been touched in years. It is my name, spelled the way only my mother spelled it.",
  },
  {
    n: 19,
    short:
      'Inside the twenty-eighth house there is a table laid for two and a lamp of blue glass. The dust on one chair is years deep, and the other chair is clean. Who has been sitting here?',
    more:
      'Two plates, two cups, a loaf gone to stone. The clean chair faces the window, the window faces the sea, and from that seat the far light sits exactly in the middle pane. On the sill there is a row of burnt matches laid side by side like tally marks. I counted them twice. Twenty-seven.',
  },
  {
    n: 20,
    short:
      'The far light has changed its signal to two short, two long. There is a code sheet tucked into the spine of the old journal. The message reads: are you the new one?',
    more:
      'The sheet is in a third hand, older than either journal, and soft as cloth along the folds. Someone has added signals in the margin over the years, in different inks. Most are plain work: boat late, send oil, all well. Near the bottom, in pencil, there are four that no harbour ever needed, and this is the first of them.',
  },
  {
    n: 21,
    short:
      'I signalled back to ask who was there, and the answer took the whole night, one letter an hour: K, E, E, P, E, R. Then dawn took the rest. Keeper of what?',
    more:
      'I sat on the gallery with a blanket and the code sheet and wrote each letter on my cuff as it came. Between letters the far light burned steady, and I had the feeling of being looked at kindly, as you look at someone who is learning to do a thing you have done all your life. When the sun came up the cuff said KEEPER, and a stroke that might have begun an O.',
  },
  {
    n: 22,
    short:
      "Marta admits it: every keeper finds the tin box, and every keeper's journal opens with the same line. 'The island writes the first page,' she said, 'and you write the others.' Then who wrote hers?",
    more:
      'She showed me a shelf in the chapel vestry. Eleven journals, the Board stamp on every cover, and the oldest bound in sailcloth. She has read them all. She says the nights match until the ninth or tenth, and then each keeper goes a little differently, and that the difference is the only part worth reading. Her own journal was not on the shelf, and I did not ask twice.',
  },
  {
    n: 23,
    short:
      'There are blue lanterns all along the north shore tonight, and none of them are mine. They make a line that points out to sea. A line here is a path, and what is a path for?',
    more:
      'I counted nine, set at even paces down the shingle and out onto the reef, the last one standing in a foot of water and burning all the same. From the tower the two threads are plain: mine, amber, closed up safe around the island, and the blue one leaving it. They meet at the north stair, at the lantern I did not light.',
  },
  {
    n: 24,
    short:
      'The tide went out tonight farther than tides go. There are stepping stones under the bay, set by hand, leading towards the far light. How long have they been waiting?',
    more:
      'Flat-topped, each a long stride from the next, and worn in the middle as doorsteps are worn. The weed on them has been scraped back, recently, with something like a spade. I stood on the first and it did not rock. The harbour bell rang once, by itself, as it does when the wind is in the south, though there was no wind.',
  },
  {
    n: 25,
    short:
      'I walked a quarter of a mile along the sea floor before the water turned. On the last stone I reached, someone had left a lantern, and its glass was still warm. Who lit it, and for whom?',
    more:
      'It was a Board lantern like my own, with the same pattern of vents, only older, the brass worn thin where a thumb goes. I did not dare carry it back. I trimmed its wick, since that is my trade, and set it down again facing the way I had come. Walking home I could see it over my shoulder the whole way, and I did not feel followed. I felt lit.',
  },
  {
    n: 26,
    short:
      "Tonight's message was long: light all of yours, leave one of mine, come on the twenty-eighth. Marta's warning says do not answer. But I already have, haven't I?",
    more:
      'I went down and told her. She was not angry. She said every keeper answers, sooner or later, and that the warning is not meant to stop you, only to make certain you have thought about it. Then she gave me a jar of lamp oil, the good kind, and a scarf, and said the stones are cold even when the water is warm.',
  },
  {
    n: 27,
    short:
      'Tomorrow is the twenty-eighth night. I have trimmed every wick and walked the line twice, and the stones are showing in the bay again. If I go, who will keep the lights?',
    more:
      'I have set the cottage in order. The kettle is full and the blanket is folded back. I sharpened the pen and laid it across the journal, open at a clean page. It came to me, doing these things, that I was not tidying up after myself. I was doing what somebody did for me, the night before I stepped off the boat.',
  },
  {
    n: 28,
    short:
      "The page cut from the old journal was folded inside the blue lamp: 'Tonight I will leave the last lantern dark and see who comes to light it.' So I am leaving mine dark at three, and walking out on the stones. You came, didn't you?",
    more:
      'If you are reading this, then the last lantern went out at three in the morning and the keeper did not return, and the island has written its line at the top of a new first page. It is yours now. Light them in one walk and do not cross your path. Count your steps. Be kind to Marta. And when a light blinks far out on the water, three long and one short, you will know who is asking after you.',
  },
];

/** Page n (0 = prologue), or undefined past the end of the chapter. */
export function journalPage(n: number): JournalPage | undefined {
  return n === 0 ? PROLOGUE : PAGES[n - 1];
}
