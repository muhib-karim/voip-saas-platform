import { createDialPlanRouter } from '../utils/nativeAccel.js';

/**
 * Default international E.164 dial-plan entries (country & mobile prefixes).
 * Longer prefixes automatically override shorter ones via longest-prefix match.
 */
export const DEFAULT_DIAL_PLAN = [
    { prefix: '+1', countryCode: 'US', numberType: 'landline', ratePerMinute: 0.01, connectionFee: 0, billingIncrement: 60 },
    { prefix: '+1416', countryCode: 'CA', numberType: 'landline', ratePerMinute: 0.01, connectionFee: 0, billingIncrement: 60 },
    { prefix: '+1514', countryCode: 'CA', numberType: 'landline', ratePerMinute: 0.01, connectionFee: 0, billingIncrement: 60 },
    { prefix: '+1604', countryCode: 'CA', numberType: 'landline', ratePerMinute: 0.01, connectionFee: 0, billingIncrement: 60 },
    { prefix: '+44', countryCode: 'GB', numberType: 'landline', ratePerMinute: 0.02, connectionFee: 0, billingIncrement: 60 },
    { prefix: '+447', countryCode: 'GB', numberType: 'mobile', ratePerMinute: 0.05, connectionFee: 0, billingIncrement: 60 },
    { prefix: '+49', countryCode: 'DE', numberType: 'landline', ratePerMinute: 0.02, connectionFee: 0, billingIncrement: 60 },
    { prefix: '+4915', countryCode: 'DE', numberType: 'mobile', ratePerMinute: 0.06, connectionFee: 0, billingIncrement: 60 },
    { prefix: '+4916', countryCode: 'DE', numberType: 'mobile', ratePerMinute: 0.06, connectionFee: 0, billingIncrement: 60 },
    { prefix: '+4917', countryCode: 'DE', numberType: 'mobile', ratePerMinute: 0.06, connectionFee: 0, billingIncrement: 60 },
    { prefix: '+33', countryCode: 'FR', numberType: 'landline', ratePerMinute: 0.02, connectionFee: 0, billingIncrement: 60 },
    { prefix: '+336', countryCode: 'FR', numberType: 'mobile', ratePerMinute: 0.05, connectionFee: 0, billingIncrement: 60 },
    { prefix: '+337', countryCode: 'FR', numberType: 'mobile', ratePerMinute: 0.05, connectionFee: 0, billingIncrement: 60 },
    { prefix: '+91', countryCode: 'IN', numberType: 'landline', ratePerMinute: 0.02, connectionFee: 0, billingIncrement: 60 },
    { prefix: '+919', countryCode: 'IN', numberType: 'mobile', ratePerMinute: 0.03, connectionFee: 0, billingIncrement: 60 },
    { prefix: '+61', countryCode: 'AU', numberType: 'landline', ratePerMinute: 0.02, connectionFee: 0, billingIncrement: 60 },
    { prefix: '+614', countryCode: 'AU', numberType: 'mobile', ratePerMinute: 0.08, connectionFee: 0, billingIncrement: 60 },
    { prefix: '+81', countryCode: 'JP', numberType: 'landline', ratePerMinute: 0.03, connectionFee: 0, billingIncrement: 60 },
    { prefix: '+8190', countryCode: 'JP', numberType: 'mobile', ratePerMinute: 0.10, connectionFee: 0, billingIncrement: 60 },
    { prefix: '+86', countryCode: 'CN', numberType: 'landline', ratePerMinute: 0.02, connectionFee: 0, billingIncrement: 60 },
    { prefix: '+861', countryCode: 'CN', numberType: 'mobile', ratePerMinute: 0.03, connectionFee: 0, billingIncrement: 60 },
    { prefix: '+55', countryCode: 'BR', numberType: 'landline', ratePerMinute: 0.03, connectionFee: 0, billingIncrement: 60 },
    { prefix: '+55119', countryCode: 'BR', numberType: 'mobile', ratePerMinute: 0.12, connectionFee: 0, billingIncrement: 60 }
];

export class DialPlanService {
    constructor(routes = DEFAULT_DIAL_PLAN) {
        this.routes = routes;
        this.router = createDialPlanRouter(routes.map((r) => r.prefix));
    }

    /** Resolve the longest-matching dial-plan route for one E.164 phone number. */
    resolve(phoneNumber) {
        const idx = this.router.resolve(phoneNumber);
        return idx >= 0 ? this.routes[idx] : null;
    }

    /** Resolve routes for an array of E.164 numbers in one call. */
    resolveBatch(phoneNumbers) {
        const indices = this.router.resolveBatch(phoneNumbers);
        const out = new Array(indices.length);
        for (let i = 0; i < indices.length; i++) {
            const idx = indices[i];
            out[i] = idx >= 0 ? this.routes[idx] : null;
        }
        return out;
    }

    /** Return the ISO 2-letter country code for an E.164 number, or null if unknown. */
    countryForNumber(phoneNumber) {
        return this.resolve(phoneNumber)?.countryCode || null;
    }
}

export default new DialPlanService();
