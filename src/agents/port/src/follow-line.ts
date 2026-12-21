/** One whole transcript line the reader helper delivered: the byte range it holds in the file, and its text without the newline. */
export type FollowLine = { start: number; end: number; text: string };
