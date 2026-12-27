/** The 50 states and the District of Columbia, as USPS two-letter codes. */
export const US_STATES = [
  "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "DC", "FL", "GA", "HI", "ID", "IL", "IN", "IA", "KS",
  "KY", "LA", "ME", "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ", "NM", "NY", "NC",
  "ND", "OH", "OK", "OR", "PA", "RI", "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY",
] as const;

/** A club's legal form; 501(c) status is a separate tax status. */
export const ENTITY_TYPES = ["unincorporatedAssociation", "nonprofitCorporation"] as const;

/** Logo types the installer and branding accept. SVG is left out, since it can carry scripts. */
export const LOGO_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
export const LOGO_MAX_BYTES = 256 * 1024;

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
/** The names src/lib/uploads gives files: <club id>/<kind>-<uuid>.<ext>. */
export const UPLOAD_FILE = new RegExp(`^(${UUID})/[a-z]+-${UUID}\\.(png|jpg|webp)$`);
