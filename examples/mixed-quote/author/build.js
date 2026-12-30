import { compileGeneratedElementIfAdmitted } from '@openelement/element/vite';
import { readFile, writeFile } from 'node:fs/promises';

for (const name of ['editor', 'quantity']) {
  const file = name + '.tsx';
  const result = compileGeneratedElementIfAdmitted(await readFile(file, 'utf8'), file, {
    site: { tag: 'order-' + name, root: 'shadow' },
    clientBundle: true,
  });
  if (!result?.ssrHostExport) throw new Error('Expected a shadow component in ' + file);
  await writeFile(
    '../app/' + name + '.js',
    result.code + '\nexport { ' + result.ssrHostExport + ' as renderHost };\n',
  );
}
