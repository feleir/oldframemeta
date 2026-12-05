// Whether /about (and /events) show the contact forms: at least one transport of lib/contact-delivery.ts is
// configured (a webhook URL, or Resend + a contact address). Kept out of the route file because
// route modules may only export handlers.
import { deliveryConfig } from "./contact-delivery";

export function suggestionsEnabled(): boolean {
  return deliveryConfig() !== null;
}
