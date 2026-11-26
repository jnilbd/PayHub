<?php
/**
 * Plugin Name: PayHub for WooCommerce
 * Description: bKash, Nagad, কার্ড/ব্যাংক (SSLCOMMERZ, aamarPay, shurjoPay) ও সেন্ড মানি — এক চেকআউটে। টাকা সরাসরি আপনার নিজের মার্চেন্ট অ্যাকাউন্টে যায়।
 * Version: 1.0.0
 * Author: PayHub
 * Requires PHP: 7.4
 * WC requires at least: 6.0
 */
if (!defined('ABSPATH')) exit;

add_action('plugins_loaded', function () {
    if (!class_exists('WC_Payment_Gateway')) return;

    class WC_Gateway_PayHub extends WC_Payment_Gateway {
        public function __construct() {
            $this->id = 'payhub';
            $this->method_title = 'PayHub';
            $this->method_description = 'bKash, Nagad, কার্ড, ব্যাংক ও সেন্ড মানি — PayHub চেকআউট।';
            $this->has_fields = false;
            $this->supports = ['products', 'refunds'];
            $this->init_form_fields();
            $this->init_settings();
            $this->title = $this->get_option('title');
            $this->description = $this->get_option('description');
            add_action('woocommerce_update_options_payment_gateways_' . $this->id, [$this, 'process_admin_options']);
            add_action('woocommerce_api_payhub', [$this, 'webhook']);
            add_action('woocommerce_api_payhub_return', [$this, 'customer_return']);
        }

        public function init_form_fields() {
            $this->form_fields = [
                'enabled' => ['title' => 'চালু', 'type' => 'checkbox', 'label' => 'PayHub চালু করুন', 'default' => 'no'],
                'title' => ['title' => 'নাম', 'type' => 'text', 'default' => 'bKash / Nagad / কার্ড / ব্যাংক'],
                'description' => ['title' => 'বর্ণনা', 'type' => 'textarea', 'default' => 'নিরাপদ পেমেন্ট পেজে গিয়ে আপনার পছন্দের মাধ্যমে পেমেন্ট করুন।'],
                'api_base' => ['title' => 'API ঠিকানা', 'type' => 'text', 'default' => 'https://payhub.jnilbd.workers.dev'],
                'secret_key' => ['title' => 'Secret API key', 'type' => 'password', 'description' => 'PayHub ড্যাশবোর্ড → API Key (sk_live_… বা টেস্টের জন্য sk_test_…)'],
                'webhook_secret' => ['title' => 'Webhook secret', 'type' => 'password', 'description' => 'PayHub ড্যাশবোর্ডে Webhook URL দিন: ' . home_url('/?wc-api=payhub')],
            ];
        }

        private function api($method, $path, $body = null, $idem = null) {
            $args = ['method' => $method, 'timeout' => 30, 'headers' => ['Authorization' => 'Bearer ' . $this->get_option('secret_key'), 'Content-Type' => 'application/json']];
            if ($idem) $args['headers']['Idempotency-Key'] = $idem;
            if ($body !== null) $args['body'] = wp_json_encode($body);
            $r = wp_remote_request(rtrim($this->get_option('api_base'), '/') . $path, $args);
            if (is_wp_error($r)) throw new Exception($r->get_error_message());
            $j = json_decode(wp_remote_retrieve_body($r), true);
            if (wp_remote_retrieve_response_code($r) >= 400) throw new Exception($j['error'] ?? 'PayHub error');
            return $j;
        }

        public function process_payment($order_id) {
            $order = wc_get_order($order_id);
            try {
                $return = add_query_arg(['wc-api' => 'payhub_return', 'order' => $order_id, 'key' => $order->get_order_key()], home_url('/'));
                $p = $this->api('POST', '/v1/payments', [
                    'amount' => (float)$order->get_total(), 'order_id' => 'WC-' . $order->get_order_number(),
                    'success_url' => $return, 'cancel_url' => wc_get_checkout_url(),
                    'description' => get_bloginfo('name') . ' #' . $order->get_order_number(),
                    'customer' => ['name' => trim($order->get_billing_first_name() . ' ' . $order->get_billing_last_name()), 'phone' => $order->get_billing_phone(), 'email' => $order->get_billing_email(), 'address' => $order->get_billing_address_1(), 'city' => $order->get_billing_city()],
                    'metadata' => ['wc_order_id' => $order_id],
                ], 'WC-' . $order_id . '-' . md5($order->get_total()));
                $order->update_meta_data('_payhub_payment_id', $p['id']);
                $order->save();
                return ['result' => 'success', 'redirect' => $p['checkout_url']];
            } catch (Exception $e) {
                wc_add_notice('পেমেন্ট শুরু করা যায়নি: ' . esc_html($e->getMessage()), 'error');
                return ['result' => 'failure'];
            }
        }

        /** Re-fetch from PayHub (never trust query params) and update the order. */
        private function sync(WC_Order $order) {
            $pid = $order->get_meta('_payhub_payment_id');
            if (!$pid) return null;
            $p = $this->api('GET', '/v1/payments/' . rawurlencode($pid));
            if ($p['status'] === 'paid' && !$order->is_paid()) {
                if (abs((float)$p['amount'] - (float)$order->get_total()) > 0.01) { $order->update_status('on-hold', 'PayHub: পরিমাণ মেলেনি'); return $p; }
                $order->payment_complete($p['transaction_id'] ?: $pid);
                $order->add_order_note('PayHub: ' . $p['method'] . ' দিয়ে পেমেন্ট সফল। TrxID: ' . $p['transaction_id']);
            } elseif ($p['status'] === 'verifying' && $order->get_status() === 'pending') {
                $order->update_status('on-hold', 'PayHub: সেন্ড মানি যাচাই চলছে');
            } elseif (in_array($p['status'], ['failed', 'cancelled', 'expired']) && !$order->is_paid() && $order->get_status() !== 'cancelled') {
                $order->update_status('failed', 'PayHub: ' . $p['status']);
            }
            return $p;
        }

        public function customer_return() {
            $order = wc_get_order(absint($_GET['order'] ?? 0));
            if (!$order || !hash_equals($order->get_order_key(), (string)($_GET['key'] ?? ''))) wp_die('Invalid order', 400);
            try { $this->sync($order); } catch (Exception $e) {}
            wp_safe_redirect($order->is_paid() || $order->get_status() === 'on-hold' ? $this->get_return_url($order) : wc_get_checkout_url());
            exit;
        }

        public function webhook() {
            $raw = file_get_contents('php://input');
            parse_str(str_replace(',', '&', $_SERVER['HTTP_X_PAYHUB_SIGNATURE'] ?? ''), $m);
            $ok = !empty($m['t']) && !empty($m['v1']) && abs(time() - (int)$m['t']) <= 300
                && hash_equals(hash_hmac('sha256', $m['t'] . '.' . $raw, $this->get_option('webhook_secret')), $m['v1']);
            if (!$ok) { status_header(400); exit('bad signature'); }
            $evt = json_decode($raw, true);
            $wcId = absint($evt['data']['metadata']['wc_order_id'] ?? 0);
            $order = $wcId ? wc_get_order($wcId) : null;
            if ($order && $order->get_meta('_payhub_payment_id') === ($evt['data']['id'] ?? '')) { try { $this->sync($order); } catch (Exception $e) { status_header(500); exit; } }
            status_header(200); exit('ok');
        }

        public function process_refund($order_id, $amount = null, $reason = '') {
            $order = wc_get_order($order_id);
            $pid = $order->get_meta('_payhub_payment_id');
            if (!$pid) return new WP_Error('payhub', 'PayHub payment নেই');
            try { $this->api('POST', '/v1/payments/' . rawurlencode($pid) . '/refund', ['amount' => (float)$amount, 'reason' => $reason]); return true; }
            catch (Exception $e) { return new WP_Error('payhub', $e->getMessage() . ' — গেটওয়ে প্যানেল থেকে ফেরত দিয়ে PayHub ড্যাশবোর্ডে রেকর্ড করুন।'); }
        }
    }

    add_filter('woocommerce_payment_gateways', function ($g) { $g[] = 'WC_Gateway_PayHub'; return $g; });
});
