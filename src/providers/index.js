import bkash from './bkash.js';
import nagad from './nagad.js';
import sslcommerz from './sslcommerz.js';
import aamarpay from './aamarpay.js';
import shurjopay from './shurjopay.js';
import manual from './manual.js';

export const PROVIDERS = { bkash, nagad, sslcommerz, aamarpay, shurjopay, manual };

// International rails: shown in the dashboard as "coming" until a Bangladeshi bank launches PayPal/Stripe
// under Bangladesh Bank's bank-intermediated framework (July 2026), or a merchant has an eligible foreign entity.
export const UPCOMING = [
  { id: 'paypal', name: 'PayPal', note: 'বাংলাদেশি ব্যাংক PayPal সার্ভিস চালু করলেই যোগ হবে' },
  { id: 'stripe', name: 'Stripe', note: 'বাংলাদেশি কোম্পানির জন্য Stripe এখনো চালু নয়' },
  { id: 'payoneer', name: 'Payoneer Checkout', note: 'বিদেশি কাস্টমারের জন্য — অ্যাকাউন্ট পেলে চালু করা যাবে' },
];
