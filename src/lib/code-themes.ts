/** Shiki themes tuned to the site palette: indigo ink, persimmon keywords, teal strings. */
interface Palette { fg: string; bg: string; comment: string; keyword: string; string: string; fn: string; number: string; punct: string; prop: string }

const theme = (name: string, type: 'light' | 'dark', p: Palette) => ({
  name,
  type,
  colors: { 'editor.background': p.bg, 'editor.foreground': p.fg },
  tokenColors: [
    { settings: { foreground: p.fg } },
    { scope: ['comment', 'punctuation.definition.comment'], settings: { foreground: p.comment, fontStyle: 'italic' } },
    { scope: ['keyword', 'storage', 'storage.type', 'keyword.control', 'keyword.operator.logical', 'keyword.operator.new', 'meta.decorator', 'entity.name.function.decorator', 'punctuation.definition.decorator'], settings: { foreground: p.keyword } },
    { scope: ['string', 'string.quoted', 'punctuation.definition.string'], settings: { foreground: p.string } },
    { scope: ['entity.name.function', 'support.function', 'meta.function-call.generic', 'variable.function'], settings: { foreground: p.fn } },
    { scope: ['constant.numeric', 'constant.language', 'support.constant', 'constant.other'], settings: { foreground: p.number } },
    { scope: ['punctuation', 'keyword.operator', 'meta.brace'], settings: { foreground: p.punct } },
    { scope: ['variable.parameter', 'meta.function-call.arguments variable.parameter', 'support.type.property-name', 'meta.object-literal.key', 'variable.other.property'], settings: { foreground: p.prop } },
    { scope: ['entity.name.type', 'entity.name.class', 'support.class', 'support.type'], settings: { foreground: p.fn } },
  ],
});

export const codeLight = theme('runbooks-light', 'light', {
  fg: '#2b2668', bg: '#f4f2fb', comment: '#6f6b8a', keyword: '#b5401c', string: '#0b7068', fn: '#4434c8', number: '#8a2bc2', punct: '#6b6789', prop: '#7a3e9d',
});

export const codeDark = theme('runbooks-dark', 'dark', {
  fg: '#e3dfff', bg: '#1a1930', comment: '#8a86ad', keyword: '#ff9372', string: '#6fe0c4', fn: '#b8aeff', number: '#e4a8ff', punct: '#a19dc4', prop: '#d7b4ff',
});
