import { throughTheYears, youTwo } from 'src/memories/kinds/people.js';
import type { CollectionData } from 'src/types.js';

const kindsAboutPerson = new Set<string>([throughTheYears.name, youTwo.name]);

/** A card's data without the person its title names; undefined when the whole card is about them. */
export const withoutPerson = ({ personId: _, ...data }: CollectionData): CollectionData | undefined => {
  const { subtitle, ...rest } = data;
  return kindsAboutPerson.has(data.kind) || !subtitle ? undefined : { ...rest, title: subtitle };
};
