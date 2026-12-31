"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isLoginPage = isLoginPage;
/**
 * Check whether the browser is on the Google login. Compares the host name, because other pages can carry the
 * address of the login in a parameter.
 *
 * @param url - address of the current page
 * @returns true if this is a page of the Google login
 */
function isLoginPage(url) {
    try {
        return new URL(url).hostname === 'accounts.google.com';
    }
    catch {
        return false;
    }
}
//# sourceMappingURL=loginPage.js.map