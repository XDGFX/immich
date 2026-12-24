/** The model the wording, confusers and margins below belong to. */
export const THEME_MODEL = 'ViT-B-32__openai';

export type Theme = {
  title: string;
  prompt: string;
  /** what the theme gets mixed up with */
  confusers: string[];
  /** how much closer a photo must be to the prompt than to every confuser, in cosine similarity */
  margin: number;
};

/**
Tuned by eye on photos embedded with `THEME_MODEL`. Another CLIP model scores photos differently, so it needs the
prompts, confusers and margins chosen again. Until then a server on another model gets no themes.
*/
export const themes: Theme[] = [
  {
    title: 'Beach days',
    prompt: 'a sandy beach with waves and blue sea',
    confusers: ['open sea', 'sand dunes in a desert'],
    margin: 0,
  },
  {
    title: 'Sunsets',
    prompt: 'sunset',
    confusers: ['a cloudy grey sky', 'a window'],
    margin: 0,
  },
  {
    title: 'Snow days',
    prompt: 'snow',
    confusers: ['clouds from an aeroplane', 'a white wall'],
    margin: 0,
  },
  {
    title: 'Skiing',
    prompt: 'a photo of people skiing',
    confusers: ['a snowy mountain with nobody on it', 'a helicopter in a blue sky', 'a white wall', 'green hills'],
    margin: 0.0075,
  },
  {
    title: 'Mountains',
    prompt: 'a mountain range with rocky peaks',
    confusers: ['clouds', 'a flat field', 'a city street'],
    margin: 0,
  },
  {
    title: 'Waterfalls',
    prompt: 'a photo of a waterfall',
    confusers: ['a rock face', 'a dry rocky stream', 'trees in a forest'],
    margin: 0.01,
  },
  {
    title: 'Lakes and rivers',
    prompt: 'a photo of a calm lake',
    confusers: ['open sea', 'fog', 'night'],
    margin: 0,
  },
  {
    title: 'Under canvas',
    prompt: 'a photo of a tent',
    confusers: ['a car', 'people standing in a field', 'the inside of a van'],
    margin: 0,
  },
  {
    title: 'Night skies',
    prompt: 'the milky way over a dark landscape',
    confusers: ['a black photo', 'a sunset'],
    margin: 0.0425,
  },
  {
    title: 'Dogs',
    prompt: 'a pet dog looking at the camera',
    confusers: ['a cat', 'a statue', 'an empty sofa', 'a field'],
    margin: 0.0025,
  },
  {
    title: 'Cats',
    prompt: 'a photo of a cat',
    confusers: ['a dog', 'an empty sofa', 'a wooden floor', 'a garden', 'a cup of coffee'],
    margin: 0.01,
  },
  {
    title: 'Boats',
    prompt: 'a photo of a boat',
    confusers: ['the inside of a van', 'a car', 'a metal panel', 'a city at night'],
    margin: 0.0575,
  },
  {
    title: 'Window seat',
    prompt: 'airplane window',
    confusers: ['the inside of a van', 'a tent window', 'a house window', 'a metal panel'],
    margin: 0.0225,
  },
  {
    title: 'Aircraft',
    prompt: 'aircraft',
    confusers: ['the sky', 'the inside of an aeroplane cabin', 'a wind turbine'],
    margin: 0,
  },
  {
    title: 'Trains',
    prompt: 'a train at a railway station platform',
    confusers: ['a road', 'a path between trees', 'a car', 'a bridge'],
    margin: 0.0325,
  },
  {
    title: 'Good food',
    prompt: 'a photo of a meal',
    confusers: ['a dark photo', 'cutlery', 'a river'],
    margin: 0,
  },
  {
    title: 'Coffee stops',
    prompt: 'a photo of a cup of coffee',
    confusers: ['a cat', 'a landscape', 'kitchen equipment'],
    margin: 0,
  },
  {
    title: 'Open road',
    prompt: 'a photo of a long empty road',
    confusers: ['a gravel surface', 'a footpath in a park', 'a parked car'],
    margin: 0.0175,
  },
  {
    title: 'Hikes',
    prompt: 'a photo of people hiking',
    confusers: ['a rock face', 'a car', 'a crowd of people', 'an empty landscape'],
    margin: 0.0025,
  },
  {
    title: 'Forest walks',
    prompt: 'a path through tall trees in the woods',
    confusers: ['a single tree', 'a road'],
    margin: 0,
  },
  {
    title: 'Autumn leaves',
    prompt: 'trees with orange and red autumn leaves',
    confusers: ['green trees', 'a grassy field', 'trees against a blue sky', 'grey clouds'],
    margin: 0.0025,
  },
  {
    title: 'In the workshop',
    prompt: 'a photo of a person using tools',
    confusers: ['a kitchen', 'a hand holding something', 'a pile of sticks'],
    margin: 0,
  },
  {
    title: 'City lights',
    prompt: 'a photo of a city at night',
    confusers: ['a black photo', 'stars in the night sky', 'a dark building', 'a car dashboard at night'],
    margin: 0,
  },
  {
    title: 'Misty mornings',
    prompt: 'a photo of a misty landscape',
    confusers: ['a cloudy sky', 'a clear blue sky over fields', 'a dark photo', 'a river'],
    margin: 0.025,
  },
  {
    title: 'Group photos',
    prompt: 'a group selfie',
    confusers: ['one person', 'a dog', 'a cow', 'a cocktail'],
    margin: 0.0225,
  },
  {
    title: 'Desert',
    prompt: 'a photo of a desert',
    confusers: ['the night sky', 'a rocky cliff', 'green fields'],
    margin: 0,
  },
];
