// AR-54: a module imports only from its own layer or a layer below it (module-layers.mjs). This rule
// sees one file at a time, so it holds the direction only; the cycles inside a layer, and a module
// without a layer, are test/structural/module-layers.spec.ts.
import { importVisitors, srcPath, targetOf } from './import-target.mjs';

/** @type {import('eslint').Rule.RuleModule} */
export const moduleLayerDirection = {
  meta: {
    type: 'problem',
    docs: { description: 'AR-54: import only from the same layer or a layer below it.' },
    messages: {
      upward:
        "AR-54: '{{self}}' ({{selfLayer}}) must not import '{{module}}' ({{layer}}), which is in a " +
        "layer above it. Let '{{module}}' register with '{{self}}', or implement a port that " +
        "'{{self}}' owns.",
    },
    schema: [
      {
        type: 'object',
        properties: {
          layers: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                modules: { type: 'array', items: { type: 'string' } },
              },
              required: ['name', 'modules'],
              additionalProperties: false,
            },
          },
        },
        required: ['layers'],
        additionalProperties: false,
      },
    ],
  },
  create(context) {
    const { layers } = context.options[0];
    const levelOf = (module) => layers.findIndex((layer) => layer.modules.includes(module));
    const [self] = srcPath(context.filename).split('/');
    const selfLevel = levelOf(self);
    if (selfLevel === -1) return {};

    return importVisitors((node, source) => {
      if (typeof source?.value !== 'string') return;
      const [module] = targetOf(context.filename, source.value)?.split('/') ?? [];
      const level = levelOf(module);
      // A package or a root file of src/ has no layer: its level is -1, never above.
      if (level <= selfLevel) return;
      context.report({
        node,
        messageId: 'upward',
        data: { self, selfLayer: layers[selfLevel].name, module, layer: layers[level].name },
      });
    });
  },
};
