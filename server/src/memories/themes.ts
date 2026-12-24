/** What a whole day of a theme is called; only for themes checked by eye on such days. */
export type Activity = { name: string; weekend: string };

export type Theme = {
  title: string;
  prompt: string;
  /** what the theme gets mixed up with */
  confusers: string[];
  /** how much closer a photo must be to the prompt than to every confuser, in cosine similarity */
  margin: number;
  activity?: Activity;
};

/** Tuned by eye on photos embedded with `MEMORY_MODEL`; another model needs prompts, confusers and margins of its own. */
export const themes: Theme[] = [
  {
    title: 'Beach days',
    prompt: 'sandy beach',
    confusers: ['a close-up of sand'],
    margin: 0,
  },
  {
    title: 'Sunsets',
    prompt: 'orange sky at sunset',
    confusers: ['a cloudy grey sky', 'a sunny day'],
    margin: 0.025,
  },
  {
    title: 'Snow days',
    prompt: 'deep snow',
    confusers: ['rocks'],
    margin: 0.055,
    activity: { name: 'snow', weekend: 'Snow weekend' },
  },
  {
    title: 'Skiing',
    prompt: 'skiing',
    confusers: ['hiking', 'green hills'],
    margin: 0.04,
    activity: { name: 'skiing', weekend: 'Ski weekend' },
  },
  {
    title: 'Mountains',
    prompt: 'mountains',
    confusers: ['a black photo'],
    margin: 0,
  },
  {
    title: 'Waterfalls',
    prompt: 'waterfall',
    confusers: ['a calm river'],
    margin: 0.045,
  },
  {
    title: 'Lakes and rivers',
    prompt: 'a lake with hills behind it',
    confusers: ['a road'],
    margin: 0.06,
  },
  {
    title: 'Under canvas',
    prompt: 'tent',
    confusers: ['a car park'],
    margin: 0.055,
    activity: { name: 'camping', weekend: 'Camping weekend' },
  },
  {
    title: 'Night skies',
    prompt: 'milky way',
    confusers: ['a blank wall'],
    margin: 0.045,
  },
  {
    title: 'Dogs',
    prompt: 'a photo of a dog',
    confusers: ['a blurry photo'],
    margin: 0.025,
  },
  {
    title: 'Cats',
    prompt: 'cat',
    confusers: ['a black dog', 'a cup of coffee'],
    margin: 0.05,
  },
  {
    title: 'Boats',
    prompt: 'boat',
    confusers: ['a beach'],
    margin: 0.05,
  },
  {
    title: 'Window seat',
    prompt: 'airplane window',
    confusers: ['a car window'],
    margin: 0.04,
  },
  {
    title: 'Aircraft',
    prompt: 'a plane at an air show',
    confusers: ['a boat'],
    margin: 0.055,
  },
  {
    title: 'Trains',
    prompt: 'railway train',
    confusers: ['a road', 'the inside of a train carriage'],
    margin: 0.04,
  },
  {
    title: 'Good food',
    prompt: 'a plate of food',
    confusers: ['a blurry photo'],
    margin: 0.015,
  },
  {
    title: 'Coffee stops',
    prompt: 'coffee',
    confusers: ['a bag of coffee beans', 'a blurry photo'],
    margin: 0.035,
  },
  {
    title: 'Open road',
    prompt: 'a long straight road through the landscape',
    confusers: ['a field', 'a gravel surface'],
    margin: 0.025,
  },
  {
    title: 'Hikes',
    prompt: 'a hiker with a backpack on a trail',
    confusers: ['a rock face'],
    margin: 0.04,
    activity: { name: 'hiking', weekend: 'Hiking weekend' },
  },
  {
    title: 'Forest walks',
    prompt: 'forest path',
    confusers: ['a blurry photo'],
    margin: 0.03,
  },
  {
    title: 'In the workshop',
    prompt: 'a workbench with tools',
    confusers: ['an office desk', 'a storage room'],
    margin: 0.055,
    activity: { name: 'DIY', weekend: 'DIY weekend' },
  },
  {
    title: 'City lights',
    prompt: 'illuminated buildings at night',
    confusers: ['a house at night'],
    margin: 0.02,
  },
  {
    title: 'Misty mornings',
    prompt: 'misty morning',
    confusers: ['a grassy field', 'a sunset', 'a car'],
    margin: 0.045,
  },
  {
    title: 'Group photos',
    prompt: 'a group of friends posing for a photo',
    confusers: ['one person'],
    margin: 0.03,
  },
  {
    title: 'Desert',
    prompt: 'sand dunes in a desert',
    confusers: ['a beach', 'green fields'],
    margin: 0.01,
  },
];
