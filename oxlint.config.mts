// ioBroker oxlint configuration, see https://github.com/ioBroker/ox-config
import config from '@iobroker/ox-config';

export default {
    ...config,
    ignorePatterns: ['.dev-server/', '.vscode/', 'admin/', 'build/', 'test/', '**/*.test.ts', '**/adapter-config.d.ts'],
};
