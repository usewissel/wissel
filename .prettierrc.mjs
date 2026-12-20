import config from '@urapps/prettier-config';
import reactConfig from '@urapps/prettier-config/react';

export default {
  ...config,
  overrides: [{ files: 'apps/desktop/src/renderer/**', options: reactConfig }],
};
