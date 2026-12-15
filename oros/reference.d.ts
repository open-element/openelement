interface Link {
  label: string;
  href: string;
}

export interface ApiExport {
  name: string;
  anchor: string;
  signature?: string;
  summary?: string;
  preview?: string;
  link?: Link;
  tags?: string;
  source?: { path: string; line: number };
  options?: readonly { name: string; type: string; required: boolean; description?: string }[];
}

export interface ApiPackage {
  id: string;
  name: string;
  subpaths: readonly { label: string; exports: readonly ApiExport[] }[];
}

export function renderApiReference(
  packages: readonly ApiPackage[],
  options?: {
    lang?: string;
    sourceLang?: string;
    requiredLabel?: string;
    optionalLabel?: string;
    sourceLabel?: string;
    optionsLabel?: string;
    unit?: string;
    regionLabel?: string;
    rootLabel?: string;
    fullReference?: (entry: string) => string;
    inline?: (text: string) => readonly (string | Link)[];
    /** Optional controls stay hidden until the host enhances the list. */
    controls?: {
      hintId: string;
      browse: string;
      more: string;
      top: string;
      hint: string;
      buttonClass?: string;
      hintClass?: string;
    };
  },
): string;

export interface Diagnostic {
  code: string;
  message: string;
  messageLabel?: string;
  messageLang?: string;
  sourceLabel?: { lang: string; label: string };
  family?: string;
  nextStep: string;
  guide?: Link;
  checkId?: string;
  declaration?: Link & { code?: boolean };
  details?: {
    label: string;
    variants: string;
    lang?: string;
    locationsLabel: string;
    locations: readonly { path: string; line: number }[];
  };
}

export function renderDiagnostics(
  records: readonly Diagnostic[],
  options?: {
    heading?: { id: string; title: string; help: string };
    nextStepLabel?: string;
    checks?: { id: string; title: string };
    back?: Link;
  },
): string;
