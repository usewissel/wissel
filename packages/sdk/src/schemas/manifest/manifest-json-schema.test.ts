import { expect, it } from 'vitest';
import * as z from 'zod';

import { manifestSchema } from './manifest.js';

it('publishes the JSON Schema of the manifest as it is generated from the zod schema', async () => {
  const jsonSchema = z.toJSONSchema(manifestSchema, { io: 'input' });

  await expect(`${JSON.stringify(jsonSchema, null, 2)}\n`).toMatchFileSnapshot('../../../manifest.schema.json');
});
