declare module 'wavedrom' {
  const wavedrom: { waveSkin: Record<string, [string, ...unknown[]]>; renderAny(index: number, source: unknown, skins: unknown): unknown; onml: { stringify(tree: unknown): string } }
  export default wavedrom
}
declare module 'wavedrom/skins/*' {
  const skins: Record<string, [string, ...unknown[]]>
  export default skins
}
declare module 'tspan' {
  const tspan: { parse(text: unknown): unknown[] }
  export default tspan
}
