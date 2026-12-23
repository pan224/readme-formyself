/**
 * The Explorer passes the root of a drive as `"D:\\"`, where the backslash makes the closing quote part of the text,
 * so that `D:"` arrives.
 */
export const cleanArg = (arg: string): string => arg.replace(/^([a-z]:)"$/i, '$1\\')
