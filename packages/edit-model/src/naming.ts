// An edit's name: its preset's, otherwise its film and the date, otherwise the date
// ("Portra 400 · 4 Dec 2026"). The date is the local one, in British order.

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const day = (date: Date) => `${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`;

export const editName = ({ preset, film, date }: { preset?: string; film?: string; date: Date }) =>
  preset ?? (film ? `${film} · ${day(date)}` : day(date));
