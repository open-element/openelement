/**
 * Counter chunk measurement shared by the homepages and architecture tables.
 * The byte pair comes from one site build and check:doc-figures verifies it
 * against the unique emitted chunk using the same gzip command.
 */
export const DOC_FIGURE_GZIP_ARGS = ['-9', '-c'] as const;
export const DOC_FIGURE_GZIP_COMMAND = ['gzip', ...DOC_FIGURE_GZIP_ARGS].join(' ');

export const HOME_COUNTER_FIGURE = {
  chunk: 'island-open-counter',
  measuredOn: '2026-12-07',
  rawBytes: 6628,
  gzipBytes: 2311,
} as const;

const formatBytes = new Intl.NumberFormat('en-US');
export const HOME_COUNTER_FIGURE_PLACEHOLDERS = {
  '{{HOME_COUNTER_RAW}}': formatBytes.format(HOME_COUNTER_FIGURE.rawBytes),
  '{{HOME_COUNTER_GZIP}}': formatBytes.format(HOME_COUNTER_FIGURE.gzipBytes),
  '{{HOME_COUNTER_DATE}}': HOME_COUNTER_FIGURE.measuredOn,
};

/** Decimal kB, one fraction digit. */
export function homeKilobytes(bytes: number): string {
  return `${(bytes / 1000).toFixed(1)} kB`;
}
