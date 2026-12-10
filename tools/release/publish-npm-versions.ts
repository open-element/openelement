import { NpmViewError, npmView } from './npm-release-verifier.ts';

/** A strict npm version list for hard-dependency resolution before publication. */
export async function npmViewVersions(name: string): Promise<string[]> {
  try {
    const raw = await npmView(name, 'versions');
    // npmView decodes a scalar version and preserves arrays as JSON.
    if (!raw.startsWith('[')) return [raw];
    const versions = JSON.parse(raw) as unknown[];
    if (versions.some((version) => typeof version !== 'string')) {
      throw new Error(`registry did not return a list of versions for ${name}`);
    }
    return versions as string[];
  } catch (error) {
    if (error instanceof NpmViewError && /\bE404\b/u.test(error.message)) return [];
    throw error;
  }
}
