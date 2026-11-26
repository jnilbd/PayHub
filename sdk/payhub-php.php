<?php
/**
 * PayHub PHP client — keep your secret key on the server only.
 *
 *   require 'payhub-php.php';
 *   $ph = new PayHub('sk_live_...', 'https://payhub.jnilbd.workers.dev');
 *   $p  = $ph->createPayment(['amount'=>1250,'order_id'=>'A1001','success_url'=>'https://shop.com/thanks'], 'A1001');
 *   header('Location: ' . $p['checkout_url']);
 *
 *   // webhook endpoint
 *   $raw = file_get_contents('php://input');
 *   if (!PayHub::verifyWebhook($raw, $_SERVER['HTTP_X_PAYHUB_SIGNATURE'] ?? '', 'whsec_...')) { http_response_code(400); exit; }
 *   $evt = json_decode($raw, true);
 *   $p = $ph->getPayment($evt['data']['id']);   // always re-fetch before fulfilling
 *   if ($p['status'] === 'paid') { mark_order_paid($p['order_id']); }
 */
class PayHub {
    private $key; private $base;
    public function __construct($secretKey, $apiBase = 'https://payhub.jnilbd.workers.dev') { $this->key = $secretKey; $this->base = rtrim($apiBase, '/'); }

    private function req($method, $path, $body = null, $idem = null) {
        $ch = curl_init($this->base . $path);
        $h = ['Authorization: Bearer ' . $this->key, 'Content-Type: application/json', 'Accept: application/json'];
        if ($idem) $h[] = 'Idempotency-Key: ' . $idem;
        curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_CUSTOMREQUEST => $method, CURLOPT_HTTPHEADER => $h, CURLOPT_TIMEOUT => 30, CURLOPT_SSL_VERIFYPEER => true]);
        if ($body !== null) curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode($body));
        $res = curl_exec($ch); $code = curl_getinfo($ch, CURLINFO_HTTP_CODE); $err = curl_error($ch); curl_close($ch);
        if ($res === false) throw new Exception('PayHub network error: ' . $err);
        $j = json_decode($res, true);
        if ($code >= 400) throw new Exception('PayHub: ' . ($j['error'] ?? $code));
        return $j;
    }
    public function createPayment(array $data, $idempotencyKey = null) { return $this->req('POST', '/v1/payments', $data, $idempotencyKey); }
    public function getPayment($id) { return $this->req('GET', '/v1/payments/' . rawurlencode($id)); }
    public function findByOrder($orderId) { return $this->req('GET', '/v1/payments?order_id=' . rawurlencode($orderId))['data']; }
    public function refund($id, $amount = null, $reason = '', $recordOnly = false) { return $this->req('POST', '/v1/payments/' . rawurlencode($id) . '/refund', array_filter(['amount' => $amount, 'reason' => $reason, 'record_only' => $recordOnly])); }
    public function methods() { return $this->req('GET', '/v1/methods')['data']; }

    public static function verifyWebhook($raw, $header, $secret, $tolerance = 300) {
        parse_str(str_replace(',', '&', $header), $m);
        if (empty($m['t']) || empty($m['v1']) || abs(time() - (int)$m['t']) > $tolerance) return false;
        return hash_equals(hash_hmac('sha256', $m['t'] . '.' . $raw, $secret), $m['v1']);
    }
}
