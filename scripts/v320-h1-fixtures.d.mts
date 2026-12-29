export interface H1StyleSpan {
  readonly start: number;
  readonly end: number;
  readonly tone: string;
  readonly bold: boolean;
  readonly role: string;
}
export interface H1StyleRow {
  readonly row: number;
  readonly text: string;
  readonly spans: readonly H1StyleSpan[];
}
export const TOKENS: {
  readonly fixture: boolean;
  readonly icons: Readonly<Record<string, unknown>>;
  readonly status: Readonly<Record<string, unknown>>;
  readonly sizes: { readonly widths: readonly number[]; readonly hudWidthSegments: readonly (readonly number[])[] };
  readonly uiIconSchema: { readonly defaultKey: string; readonly rejectUnknownFields: boolean };
  readonly spacing: { readonly selectedPrefixCells: number; readonly statusGlyphCells: number };
};
export function renderFixture(fixture: unknown, scenario: unknown, tokens?: unknown): string[];
export function styleRows(lines: readonly string[], fixture: unknown, scenario?: unknown, tokens?: unknown): H1StyleRow[];
