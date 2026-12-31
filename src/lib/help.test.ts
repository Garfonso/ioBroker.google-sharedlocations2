import { expect } from 'chai';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { COMMANDS, HELP } from './help';

describe('help', () => {
    it('lists exactly the commands onMessage answers', () => {
        const source = readFileSync(path.join(__dirname, '../main.ts'), 'utf8');
        const start = source.indexOf('private async onMessage(');
        const handler = source.slice(start, source.indexOf('\n    }', start));
        const handled = [...handler.matchAll(/case '([^']+)':/g)].map(match => match[1]);
        expect(COMMANDS.map(c => c.command)).to.have.members(handled);
    });

    it('names every command', () => {
        for (const { command } of COMMANDS) {
            expect(HELP).to.contain(command);
        }
    });

    it('keeps the lines short', () => {
        for (const line of HELP.split('\n')) {
            expect(line.length, line).to.be.at.most(120);
        }
    });
});
