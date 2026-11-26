package com.payhub.sms

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import androidx.work.*
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.TimeUnit
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

/** Credentials are kept in EncryptedSharedPreferences (Android Keystore-backed AES). */
object Store {
    private var sp: SharedPreferences? = null
    fun prefs(ctx: Context): SharedPreferences = sp ?: EncryptedSharedPreferences.create(
        ctx, "payhub_secure",
        MasterKey.Builder(ctx).setKeyScheme(MasterKey.KeyScheme.AES256_GCM).build(),
        EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
        EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
    ).also { sp = it }

    fun server(c: Context) = prefs(c).getString("server", "") ?: ""
    fun device(c: Context) = prefs(c).getString("device", "") ?: ""
    fun secret(c: Context) = prefs(c).getString("secret", "") ?: ""
    fun merchant(c: Context) = prefs(c).getString("merchant", "") ?: ""
    fun paired(c: Context) = device(c).isNotEmpty() && secret(c).isNotEmpty()

    fun log(c: Context, line: String) {
        val arr = JSONArray(prefs(c).getString("log", "[]"))
        val out = JSONArray().put(line)
        for (i in 0 until minOf(arr.length(), 29)) out.put(arr.getString(i))
        prefs(c).edit().putString("log", out.toString()).apply()
    }
    fun logs(c: Context): List<String> {
        val arr = JSONArray(prefs(c).getString("log", "[]"))
        return (0 until arr.length()).map { arr.getString(it) }
    }
}

object Api {
    /** Only real MFS sender IDs are forwarded; everything else (personal SMS, OTPs from others) stays on the phone. */
    private val SENDERS = listOf(Regex("^bkash$", RegexOption.IGNORE_CASE), Regex("^nagad$", RegexOption.IGNORE_CASE),
        Regex("^16216$"), Regex("^rocket$", RegexOption.IGNORE_CASE), Regex("^upay$", RegexOption.IGNORE_CASE),
        Regex("^tap$", RegexOption.IGNORE_CASE), Regex("^cellfin$", RegexOption.IGNORE_CASE), Regex("^ibbl$", RegexOption.IGNORE_CASE))
    private val RECEIVED = Regex("(received|money received|cash in|payment received|জমা|পেয়েছেন)", RegexOption.IGNORE_CASE)

    fun shouldForward(sender: String, body: String) = SENDERS.any { it.matches(sender.trim()) } && RECEIVED.containsMatchIn(body)

    private fun hmac(secret: String, msg: String): String {
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(secret.toByteArray(), "HmacSHA256"))
        return mac.doFinal(msg.toByteArray()).joinToString("") { "%02x".format(it) }
    }

    fun post(url: String, body: String, headers: Map<String, String> = emptyMap()): Pair<Int, String> {
        val u = URL(url)
        require(u.protocol == "https") { "https only" }
        val c = u.openConnection() as HttpURLConnection
        c.connectTimeout = 15000; c.readTimeout = 20000; c.requestMethod = "POST"; c.doOutput = true
        c.setRequestProperty("Content-Type", "application/json")
        headers.forEach { (k, v) -> c.setRequestProperty(k, v) }
        c.outputStream.use { it.write(body.toByteArray()) }
        val code = c.responseCode
        val text = (if (code < 400) c.inputStream else c.errorStream)?.bufferedReader()?.use { it.readText() } ?: ""
        c.disconnect()
        return code to text
    }

    fun signed(ctx: Context, path: String, body: String): Pair<Int, String> {
        val ts = System.currentTimeMillis().toString()
        return post(Store.server(ctx).trimEnd('/') + path, body, mapOf(
            "X-Device" to Store.device(ctx), "X-Time" to ts, "X-Sig" to hmac(Store.secret(ctx), "$ts.$body")))
    }

    fun pair(ctx: Context, server: String, code: String, name: String): String {
        val (st, txt) = post(server.trimEnd('/') + "/device/pair", JSONObject().put("code", code.trim().uppercase()).put("name", name).toString())
        val j = JSONObject(txt)
        if (st != 200) throw Exception(j.optString("error", "pair failed ($st)"))
        Store.prefs(ctx).edit().putString("server", server.trimEnd('/')).putString("device", j.getString("device_id"))
            .putString("secret", j.getString("secret")).putString("merchant", j.optString("merchant")).apply()
        schedulePing(ctx)
        return j.optString("merchant")
    }

    fun enqueue(ctx: Context, sender: String, body: String, at: Long) {
        val data = workDataOf("sender" to sender, "body" to body, "at" to at)
        val req = OneTimeWorkRequestBuilder<SendWorker>().setInputData(data)
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS).build()
        WorkManager.getInstance(ctx).enqueue(req)
    }

    fun schedulePing(ctx: Context) {
        val req = PeriodicWorkRequestBuilder<PingWorker>(15, TimeUnit.MINUTES)
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()).build()
        WorkManager.getInstance(ctx).enqueueUniquePeriodicWork("ping", ExistingPeriodicWorkPolicy.UPDATE, req)
    }
}

class SendWorker(ctx: Context, p: WorkerParameters) : Worker(ctx, p) {
    override fun doWork(): Result {
        if (!Store.paired(applicationContext)) return Result.failure()
        val sender = inputData.getString("sender") ?: return Result.failure()
        val body = inputData.getString("body") ?: return Result.failure()
        val at = inputData.getLong("at", System.currentTimeMillis())
        return try {
            val (st, txt) = Api.signed(applicationContext, "/device/sms", JSONObject().put("sender", sender).put("body", body).put("received_at", at).toString())
            val time = java.text.SimpleDateFormat("dd MMM HH:mm", java.util.Locale.US).format(java.util.Date(at))
            when {
                st == 200 -> {
                    val j = JSONObject(txt)
                    val p = j.optJSONObject("parsed")
                    Store.log(applicationContext, "$time  ✅ $sender ${p?.optString("trx") ?: ""} ৳${p?.optLong("amount")?.div(100) ?: ""}" + if (j.optString("matched").isNotEmpty() && j.optString("matched") != "null") " → অর্ডার কনফার্ম" else "")
                    Result.success()
                }
                st == 401 -> { Store.log(applicationContext, "$time  ⛔ ডিভাইস বাতিল/অনুমতি নেই"); Result.failure() }
                runAttemptCount < 20 -> Result.retry()
                else -> { Store.log(applicationContext, "$time  ❌ পাঠানো যায়নি ($st)"); Result.failure() }
            }
        } catch (e: Exception) { if (runAttemptCount < 20) Result.retry() else Result.failure() }
    }
}

class PingWorker(ctx: Context, p: WorkerParameters) : Worker(ctx, p) {
    override fun doWork(): Result = try {
        if (Store.paired(applicationContext)) Api.signed(applicationContext, "/device/ping", "{}")
        Result.success()
    } catch (e: Exception) { Result.retry() }
}
