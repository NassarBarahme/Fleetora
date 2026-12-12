import { CompanyLogoLimiter } from '../companies/company-logo.limiter.js';

/**
 * OD-220: 120 header searches a minute per signed-in user (about two a second, which a debounced
 * search box never reaches). The key is the trusted user id from the token. Same bounded,
 * synchronous fixed window as the logo limiter.
 */
export class SearchLimiter extends CompanyLogoLimiter {
  constructor(now: () => number = Date.now) {
    super(120, 60_000, 10_000, now);
  }
}
