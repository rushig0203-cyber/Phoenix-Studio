import type { BookScene } from "./bookAdaptation";

export type AutomaticBookStory = {
  id: string;
  title: string;
  scenes: BookScene[];
  sourceUrl: string;
  /** Trusted bundled basenames under public/book-story-art, in scene order. */
  artwork: string[];
  /** Authored moving shots of the story action, in the same order as narration. */
  motionClips?: string[];
};

// Original retellings of traditional Aesop fables. Illustrations were generated
// for Phoenix and reviewed before bundling; runtime uses these files offline.
const stories: AutomaticBookStory[] = [{
  id: "crow-pitcher",
  title: "The Crow and the Pitcher",
  sourceUrl: "https://read.gov/aesop/012.html",
  artwork: ["crow-pitcher-1.jpg", "crow-pitcher-2.jpg", "crow-pitcher-3.jpg", "crow-pitcher-4.jpg", "crow-pitcher-5.jpg"],
  scenes: [
    { title: "Water beyond reach", narration: "A thirsty crow found a clay pitcher beneath an olive tree. A little water waited at the bottom, too far down for its beak to reach.", visualPrompt: "One blue-black crow inspects a tall ochre clay pitcher beneath an olive tree. A small amount of water is deep inside; the complete bird and pitcher stand on dry golden ground.", motion: "push" },
    { title: "A small idea", narration: "The crow looked around instead of giving up. On the dry ground, it noticed some smooth pebbles and picked one up.", visualPrompt: "The same blue-black crow bends down to pick up one small grey pebble with its beak. The ochre pitcher stands behind it with a deep, nearly empty opening.", motion: "pan-left" },
    { title: "The first pebble", narration: "It carried the pebble to the pitcher and dropped it inside. The stone sank into the water, taking up a little of the space below.", visualPrompt: "The crow balances on the rim of the tall ochre pitcher and releases one grey pebble into its deep opening. The falling pebble is distinct below the open beak.", motion: "push" },
    { title: "Little by little", narration: "The crow brought more pebbles, one after another. As the stones gathered at the bottom, the water rose closer and closer to the rim.", visualPrompt: "An elevated close view shows many grey pebbles under clear, raised water in the same terracotta pitcher. Beside it, the crow holds another pebble in its beak.", motion: "pull" },
    { title: "A well-earned drink", narration: "At last, the crow could reach the water and take a long drink. Patient work and a clever idea had turned a few small stones into a solution.", visualPrompt: "The crow finally drinks from the pitcher, its beak touching ripples in water now almost level with the rim. Pebbles are visible beneath the water in the warm olive grove.", motion: "pull" },
  ],
}, {
  id: "lion-mouse",
  title: "The Lion and the Mouse",
  sourceUrl: "https://read.gov/aesop/007",
  artwork: [
    "lion-mouse-1.jpg",
    "lion-mouse-2.jpg",
    "lion-mouse-3.jpg",
    "lion-mouse-4.jpg",
    "lion-mouse-5.jpg"
  ],
  scenes: [
    {
      title: "An interrupted nap",
      narration: "A mouse slipped through the grass beneath a great acacia. Just as it passed the paws of a sleeping lion, the lion stirred.",
      visualPrompt: "A large tawny lion with a rust mane lies asleep beneath an acacia tree. One tiny brown mouse with pink ears slips past his great forepaws across the grass.",
      motion: "pull"
    },
    {
      title: "An unexpected promise",
      narration: "The lion lifted his enormous paw. The mouse begged to be let go and promised to help him one day. The lion was amused, but let the mouse go.",
      visualPrompt: "The tawny lion is awake and calmly lifts one front paw above a tiny brown mouse standing upright beside him. Warm acacia shade frames both animals.",
      motion: "push"
    },
    {
      title: "The net pulls tight",
      narration: "Days later, a hunter's net caught the lion. The harder he pulled, the tighter the rope held. His roar carried across the grass.",
      visualPrompt: "The tawny lion crouches and struggles beneath the taut tan rope net stretched over his body. The rope is clearly visible against his mane and forelegs.",
      motion: "pan-right"
    },
    {
      title: "A strand at a time",
      narration: "The mouse knew the sound and hurried back. It gripped one of the ropes with its small teeth and gnawed until the strands parted.",
      visualPrompt: "Close to the ground, show the small brown mouse biting through fraying rope fibers with the lion still trapped behind it, clearly distinct animal silhouettes.",
      motion: "push"
    },
    {
      title: "Free at last",
      narration: "The net fell loose, and the lion stepped free. He lowered his head to the mouse, who had kept its promise just when he needed it.",
      visualPrompt: "The lion stands free with his head lowered to the little mouse, which looks up from a rock. The empty broken tan net lies collapsed in the foreground.",
      motion: "pull"
    }
  ]
}, {
  id: "lion-mouse-animated",
  title: "The Lion and the Mouse",
  sourceUrl: "https://read.gov/aesop/007",
  artwork: ["lion-mouse-3.jpg", "lion-mouse-1.jpg", "lion-mouse-2.jpg", "lion-mouse-4.jpg", "lion-mouse-5.jpg"],
  motionClips: ["lion-lunge.mp4", "mouse-scurries.mp4", "lion-lifts-paw.mp4", "mouse-breaks-rope.mp4", "lion-bows.mp4"],
  scenes: [
    { title: "The net tightens", narration: "The lion lunged, and the ropes pulled tight.", visualPrompt: "A tawny lion in a rope net lunges and plants his paw as the ropes tighten." },
    { title: "Earlier beneath the tree", narration: "Days earlier, a mouse had dashed past that same enormous paw.", visualPrompt: "The little mouse runs through the grass past the paws of the sleeping lion." },
    { title: "A small kindness", narration: "The lion lifted his paw. He let the mouse go, and the mouse promised to return.", visualPrompt: "The lion lifts one paw over the tiny mouse, then lowers it as he lets the mouse leave." },
    { title: "Teeth against rope", narration: "The mouse came back and gnawed until a rope snapped.", visualPrompt: "The small mouse bites at the rope, and its frayed ends pull apart." },
    { title: "A bow of thanks", narration: "Free of the net, the lion bowed to his tiny rescuer.", visualPrompt: "The freed lion bends his head toward the tiny mouse above the loose net." },
  ]
}];

function copy(story: AutomaticBookStory): AutomaticBookStory {
  return { ...story, artwork: [...story.artwork], motionClips: story.motionClips && [...story.motionClips], scenes: story.scenes.map(scene => ({ ...scene })) };
}

export function automaticBookStory(id: string): AutomaticBookStory | undefined {
  const story = stories.find(value => value.id === id);
  return story ? copy(story) : undefined;
}

/** Prefer an unused story, then the least-used one; unknown IDs cannot select files. */
export function pickAutomaticBookStory(usedIds: string[]): AutomaticBookStory {
  const counts = new Map<string, number>();
  for (const id of usedIds) counts.set(id, (counts.get(id) || 0) + 1);
  const eligible = stories.filter(story => story.id !== "lion-mouse");
  const story = eligible.reduce((best, value) => (counts.get(value.id) || 0) < (counts.get(best.id) || 0) ? value : best);
  return copy(story);
}
