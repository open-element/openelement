import { expect, test, expectTypeOf } from 'vitest';
import { fail, json, type ActionData, type PageProps } from '../src/index.ts';

function loader() {
  return Promise.resolve({ title: 'Post' });
}
function save() {
  return Promise.resolve(Math.random() ? fail(400, { error: 'required' }) : json({ ok: true }));
}
const actions = {
  save,
  remove: () => ({ removed: true }),
};

test('page data infers loader and named action failure payloads', () => {
  expectTypeOf<PageProps<typeof loader, typeof save>['data']>().toEqualTypeOf<{ title: string }>();
  expectTypeOf<ActionData<typeof save>>().toEqualTypeOf<{ error: string }>();
  expectTypeOf<ActionData<typeof actions>>().toEqualTypeOf<
    { error: string } | { removed: boolean }
  >();
  expect(json({ ok: true }, { status: 201 }).status).toBe(201);
});
