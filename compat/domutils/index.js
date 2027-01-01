// Cheerio-select 2 and css-select 5 still use domutils.isTag, removed in v4.
// Drop this adapter when Cheerio supports domutils 4 directly.
export * from "domutils-v4";
export { isTag } from "domhandler";
