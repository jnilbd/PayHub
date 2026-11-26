// Manual payments: customer sends money to the merchant's OWN number / bank account and submits TrxID.
// Auto-confirmed when the merchant's phone (PayHub SMS app) reports a matching incoming SMS; otherwise admin approves.
export const CHANNELS = {
  bkash: 'bKash', nagad: 'Nagad', rocket: 'Rocket', upay: 'Upay', tap: 'Tap', cellfin: 'CellFin', bank: 'ব্যাংক ট্রান্সফার',
};

export default {
  id: 'manual',
  name: 'ম্যানুয়াল (সেন্ড মানি / ব্যাংক)',
  kind: 'manual',
  // config: { channels: [{channel, number, type, note}], bank: {bank, account_name, account_no, branch, routing}, auto_approve_max }
  fields: [],
  async create() { return { redirect: null, ref: null }; },
  async query() { return { status: 'pending' }; },
  async refund() { throw new Error('ম্যানুয়াল পেমেন্টের টাকা আপনাকে নিজে ফেরত পাঠাতে হবে; এখানে রিফান্ড হিসেবে রেকর্ড করুন।'); },
};
