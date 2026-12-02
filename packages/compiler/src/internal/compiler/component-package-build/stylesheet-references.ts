import {
  isTokenWhiteSpaceOrComment,
  mirrorVariantType,
  tokenize,
  TokenType,
} from '@csstools/css-tokenizer';
import { buildFail, COMPONENT_PACKAGE_BUILD_DIAGNOSTIC } from './diagnostics.ts';

const STRING_IMAGE_FUNCTIONS = new Set(['image', 'image-set', '-webkit-image-set']);

function isPortableUrl(value: string): boolean {
  // Empty CSS URLs do not fetch a resource. Literal fragments are tree-scoped.
  if (value === '' || value.startsWith('#')) return true;
  const url = value.replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, '');
  if (url.startsWith('//')) return URL.canParse(`https:${url}`);
  // These assets are owned by the consuming site and resolve from its origin.
  if (url.startsWith('/')) return true;
  // A network URL needs an explicit authority. In particular, `https:icon.svg`
  // can still resolve relative to the stylesheet when the schemes match.
  return (
    !/^file:/i.test(url) && /^(?:[a-z][a-z\d+.-]+:\/\/|data:|blob:)/i.test(url) && URL.canParse(url)
  );
}

/** Validate only resource references. The producer ships the authored CSS bytes. */
export function validateStylesheetReferences(css: string, file: string): void {
  const tokens = tokenize({ css }).filter((token) => !isTokenWhiteSpaceOrComment(token));
  const blocks: { close: TokenType; name: string }[] = [];
  for (const [index, token] of tokens.entries()) {
    const kind = token[0];
    const name = kind === TokenType.Function ? token[4].value.toLowerCase() : '';
    if (kind === TokenType.URL) checkUrl(token[4].value);

    if (kind === TokenType.AtKeyword && token[4].value.toLowerCase() === 'import') {
      const target = tokens[index + 1];
      if (target?.[0] === TokenType.String) checkUrl(target[4].value);
    }

    if (name === 'url' || name === 'src') {
      const target = tokens[index + 1];
      if (target?.[0] !== TokenType.String) {
        invalid(`the ${name}() reference must have a literal URL`);
      }
      checkUrl(target[4].value);
    }

    if (kind === TokenType.BadURL) invalid(`the CSS URL ${JSON.stringify(token[1])} is malformed`);

    const block = blocks.at(-1);
    if (kind === TokenType.String && block && STRING_IMAGE_FUNCTIONS.has(block.name)) {
      checkUrl(token[4].value);
    }
    if (kind === block?.close) {
      blocks.pop();
    } else if (kind === TokenType.Function) {
      blocks.push({ close: TokenType.CloseParen, name });
    } else if (
      kind === TokenType.OpenParen ||
      kind === TokenType.OpenSquare ||
      kind === TokenType.OpenCurly
    ) {
      blocks.push({ close: mirrorVariantType(kind)!, name });
    }
  }

  function checkUrl(value: string): void {
    if (!isPortableUrl(value)) {
      invalid(`the CSS resource ${JSON.stringify(value)} depends on a local or relative URL`);
    }
  }

  function invalid(message: string): never {
    buildFail(
      COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.STYLE_INVALID,
      `${message}. Use an embedded data URL, a fragment, a site-root URL or a remote URL. ` +
        'Declare additional local sheets as side-effect imports in the component module.',
      { file },
    );
  }
}
