// ioBroker oxfmt configuration, see https://github.com/ioBroker/ox-config
import config from '@iobroker/ox-config/oxfmt.config.mjs';

export default {
    ...config,
    ignorePatterns: [...config.ignorePatterns, '.dev-server/', 'admin/', 'build/', 'test/', '**/adapter-config.d.ts'],
};
