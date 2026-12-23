/** Native diagnostics join the current build when Vite loads the adapter. */
import { clearCompilerDiagnostics, takeCompilerDiagnostics } from '@openelement/compiler';
import { attachCompilerRecord } from './build-records.ts';

attachCompilerRecord({ clear: clearCompilerDiagnostics, take: takeCompilerDiagnostics });

export * from './build-records.ts';
