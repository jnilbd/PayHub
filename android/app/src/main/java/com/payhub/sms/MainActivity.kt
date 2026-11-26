package com.payhub.sms

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.widget.*

class MainActivity : Activity() {
    private val teal = Color.parseColor("#0F766E")
    private lateinit var root: LinearLayout

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        val sv = ScrollView(this)
        root = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(20), dp(28), dp(20), dp(28)) }
        sv.addView(root); setContentView(sv)
        askPermissions()
        render()
    }

    override fun onResume() { super.onResume(); render() }

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()
    private fun text(s: String, size: Float = 15f, bold: Boolean = false, color: Int = Color.parseColor("#0F172A")) =
        TextView(this).apply { text = s; textSize = size; setTextColor(color); if (bold) typeface = Typeface.DEFAULT_BOLD; setPadding(0, dp(6), 0, dp(6)) }
    private fun button(s: String, onClick: () -> Unit) = Button(this).apply {
        text = s; setTextColor(Color.WHITE); isAllCaps = false; textSize = 16f
        background = GradientDrawable().apply { setColor(teal); cornerRadius = dp(12).toFloat() }
        layoutParams = LinearLayout.LayoutParams(-1, dp(52)).apply { topMargin = dp(12) }
        setOnClickListener { onClick() }
    }
    private fun input(hint: String, type: Int = InputType.TYPE_CLASS_TEXT) = EditText(this).apply { this.hint = hint; inputType = type; textSize = 16f }

    private fun render() {
        root.removeAllViews()
        root.addView(text("PayHub SMS", 26f, true, teal))
        root.addView(text("সেন্ড মানির টাকা এলে অর্ডার নিজে থেকেই কনফার্ম করে", 14f, color = Color.GRAY))
        val smsOk = checkSelfPermission(Manifest.permission.RECEIVE_SMS) == PackageManager.PERMISSION_GRANTED
        if (!smsOk) {
            root.addView(text("⚠️ SMS পড়ার অনুমতি দরকার। শুধু bKash/Nagad/Rocket/Upay-এর \"টাকা গ্রহণ\" SMS সার্ভারে যায় — আপনার ব্যক্তিগত কোনো SMS কোথাও পাঠানো হয় না।", 14f, color = Color.parseColor("#B45309")))
            root.addView(button("অনুমতি দিন") { askPermissions() })
        }
        if (!Store.paired(this)) renderPair() else renderStatus()
    }

    private fun renderPair() {
        root.addView(text("ফোন যুক্ত করুন", 19f, true))
        root.addView(text("PayHub ড্যাশবোর্ড → SMS অ্যাপ → \"নতুন ফোন যুক্ত করুন\" থেকে ঠিকানা ও কোড নিন।", 14f, color = Color.GRAY))
        val server = input("সার্ভার ঠিকানা (https://…)", InputType.TYPE_TEXT_VARIATION_URI).apply { setText("https://payhub.jnilbd.workers.dev") }
        val code = input("পেয়ারিং কোড (যেমন 123456-ABCD)")
        val name = input("এই ফোনের নাম").apply { setText(Build.MANUFACTURER + " " + Build.MODEL) }
        root.addView(server); root.addView(code); root.addView(name)
        val msg = text("", 14f)
        root.addView(button("যুক্ত করুন") {
            msg.text = "যুক্ত হচ্ছে…"
            Thread {
                val r = try { "✅ যুক্ত হয়েছে: " + Api.pair(this, server.text.toString().trim(), code.text.toString(), name.text.toString()) } catch (e: Exception) { "❌ " + (e.message ?: "সমস্যা") }
                runOnUiThread { msg.text = r; if (r.startsWith("✅")) render() }
            }.start()
        })
        root.addView(msg)
    }

    private fun renderStatus() {
        root.addView(text("✅ চালু আছে — ${Store.merchant(this)}", 18f, true, Color.parseColor("#166534")))
        root.addView(text("সার্ভার: ${Store.server(this)}", 13f, color = Color.GRAY))
        val pm = getSystemService(POWER_SERVICE) as PowerManager
        if (!pm.isIgnoringBatteryOptimizations(packageName)) {
            root.addView(text("⚠️ ব্যাটারি সেভার অ্যাপ বন্ধ করে দিতে পারে। নিচের বোতামে \"Allow\" দিন।", 14f, color = Color.parseColor("#B45309")))
            root.addView(button("ব্যাটারি অপ্টিমাইজেশন বন্ধ করুন") {
                startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName")))
            })
        }
        val res = text("", 14f)
        root.addView(button("সংযোগ পরীক্ষা করুন") {
            res.text = "পরীক্ষা হচ্ছে…"
            Thread {
                val r = try { val (st, _) = Api.signed(this, "/device/ping", "{}"); if (st == 200) "✅ সার্ভারের সাথে সংযোগ ঠিক আছে" else "❌ সার্ভার উত্তর: $st" } catch (e: Exception) { "❌ ইন্টারনেট/সার্ভার পাওয়া যাচ্ছে না" }
                runOnUiThread { res.text = r }
            }.start()
        })
        root.addView(res)
        root.addView(text("সাম্প্রতিক", 17f, true).apply { setPadding(0, dp(18), 0, dp(4)) })
        val logs = Store.logs(this)
        if (logs.isEmpty()) root.addView(text("এখনো কোনো পেমেন্ট SMS আসেনি", 14f, color = Color.GRAY))
        logs.forEach { root.addView(text(it, 14f)) }
        root.addView(View(this).apply { layoutParams = LinearLayout.LayoutParams(-1, dp(24)) })
        root.addView(Button(this).apply {
            text = "এই ফোন আলাদা করুন"; isAllCaps = false
            setOnClickListener {
                android.app.AlertDialog.Builder(this@MainActivity).setMessage("এই ফোন থেকে আর পেমেন্ট যাচাই হবে না। নিশ্চিত?")
                    .setPositiveButton("হ্যাঁ") { _, _ -> Store.prefs(this@MainActivity).edit().clear().apply(); render() }
                    .setNegativeButton("না", null).show()
            }
        })
    }

    private fun askPermissions() {
        val need = mutableListOf(Manifest.permission.RECEIVE_SMS)
        if (Build.VERSION.SDK_INT >= 33) need.add(Manifest.permission.POST_NOTIFICATIONS)
        val missing = need.filter { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
        if (missing.isNotEmpty()) requestPermissions(missing.toTypedArray(), 1)
    }

    override fun onRequestPermissionsResult(rc: Int, p: Array<out String>, r: IntArray) { super.onRequestPermissionsResult(rc, p, r); render() }
}
