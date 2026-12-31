import { expect } from 'chai';
import { getHealthFindings } from './health';

describe('getHealthFindings', () => {
    const checks = (login: Partial<Parameters<typeof getHealthFindings>[0]>): string[] =>
        getHealthFindings({
            loggedIn: false,
            canLogin: true,
            passwordLoginStopped: false,
            failedLogins: 0,
            ...login,
        }).map(finding => finding.check);

    it('reports nothing while the login works or the adapter still tries', () => {
        expect(checks({ loggedIn: true, canLogin: false, failedLogins: 2 })).to.deep.equal([]);
        expect(checks({ failedLogins: 2 })).to.deep.equal([]);
        expect(checks({ canLogin: false })).to.deep.equal([]);
    });

    it('reports what only the user can repair', () => {
        expect(checks({ passwordLoginStopped: true, failedLogins: 4 })).to.deep.equal(['loginStopped']);
        expect(checks({ canLogin: false, failedLogins: 1 })).to.deep.equal(['cookieExpired']);
    });
});
