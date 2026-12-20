// Opens Razorpay's payment window. Only the order page and the plan page are allowed to load it.
let loading;
export const loadRazorpay = () => (loading ??= new Promise((ok, no) => {
  const s = document.createElement('script');
  s.src = 'https://checkout.razorpay.com/v1/checkout.js';
  s.onload = ok;
  s.onerror = () => { loading = null; s.remove(); no(new Error('The payment window could not open. Check your internet and try again.')); };
  document.head.append(s);
}));

const UPI_ONLY = { display: { blocks: { upi: { name: 'Pay by UPI', instruments: [{ method: 'upi' }] } }, sequence: ['block.upi'], preferences: { show_default_blocks: false } } };
export async function openRazorpay(p, { upiOnly, seconds, done, closed, ...more }) {
  await loadRazorpay();
  new Razorpay({
    key: p.key, order_id: p.orderId, amount: p.amount, currency: 'INR', theme: { color: '#c4155a' }, ...(seconds && { timeout: seconds }), ...(upiOnly && { config: UPI_ONLY }),
    handler: done, modal: { ondismiss: closed }, ...more,
  }).open();
}
