/**
 * Check whether the browser is on the Google login. Compares the host name, because other pages can carry the
 * address of the login in a parameter.
 *
 * @param url - address of the current page
 * @returns true if this is a page of the Google login
 */
export function isLoginPage(url: string): boolean {
    try {
        return new URL(url).hostname === 'accounts.google.com';
    } catch {
        return false;
    }
}
