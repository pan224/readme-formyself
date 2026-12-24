/** The length of a text as versions of it are compared: without spaces and line breaks. */
export const countChars = (text: string): number => text.replace(/\s+/g, '').length
