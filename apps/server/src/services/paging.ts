/** How many rows a page of a long list has. */
export const PAGE_SIZE = 50;

/** The rows to skip to reach a page, counted from 1. */
export const pageStart = (page = 1) => (Math.max(1, page) - 1) * PAGE_SIZE;
