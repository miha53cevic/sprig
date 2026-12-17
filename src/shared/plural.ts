/** "1 branch", "3 branches": the page's words and the main process's results say counts alike. */
export const plural = (count: number, word: string, many = word + 's') => `${count} ${count === 1 ? word : many}`;
