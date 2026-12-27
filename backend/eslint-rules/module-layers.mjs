// AR-54: the layer of every module (a top-level folder of src/), lowest layer first. A module
// imports only from its own layer or a layer below it.
//
// The only list of the layers. The lint (module-layer-direction.mjs) reads it for the direction of
// each import; test/structural/module-layers.spec.ts reads it for the cycles, and fails when a
// folder of src/ is missing here. A new module starts with its folder and a line in this file.
export const moduleLayers = [
  { name: 'Shared', modules: ['config', 'common'] },
  {
    name: 'Platform',
    modules: [
      'access',
      'admin-access',
      'users',
      'auth',
      'privacy',
      'email',
      'storage',
      'maintenance',
      'health',
      'migrations',
    ],
  },
  {
    name: 'Features',
    modules: [
      'auctions',
      'payments',
      'coupons',
      'plans',
      'subscriptions',
      'offices',
      'favorites',
      'saved-filters',
      'reminders',
      'notifications',
      'support',
      'ai',
      'admin-accounts',
    ],
  },
];
